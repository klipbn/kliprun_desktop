/**
 * Board assembly pipeline: liveness + DB reads + classifier + history + cache.
 * Single instance per server process. All OpenCode access is read-only.
 */
import { BOARD_CACHE_TTL_MS, LIVENESS_INTERVAL_MS } from "@shared/constants";
import { createHash } from "node:crypto";
import { COLUMNS, type BoardPayload, type CardPayload, type KanbanInterval, type SessionDetailPayload } from "@shared/types";
import { Engine } from "./classifier";
import { StatusHistoryStore, type HistoryCard } from "./history";
import { openTuiSessions, type TuiLiveness } from "./liveness";
import { querySession } from "./storage/queries";
import { repositoryOf } from "./vcs";
import { sessionMrLinks } from "./mergeRequests";
import { CodexAdapter, type CodexTerminalRunState } from "./codex/adapter";
import { scanCodexCli, type CliProcess } from "./codex/liveness";
import type { UsageObservation } from "@shared/usage";
import { exactTerminalLinks, type TerminalLink } from "./terminalLinks";
import { ClaudeAdapter } from "./claude/adapter";
import { scanClaudeCli, type ClaudeProcess } from "./claude/liveness";
import { AntigravityAdapter } from "./antigravity/adapter";
import { scanAntigravityCli, type AntigravityProcess } from "./antigravity/liveness";
import type { OpenCode2Adapter } from "./opencode2/adapter";
import { scrub } from "./security";

type BoardEngine = Pick<Engine, "rebuild" | "board" | "setTuiLiveness" | "sessionDirectory" | "detail"> & {
  historyCards(): Array<HistoryCard & Partial<{ title: string; parent_id: string | null; agent: string | null; model: string | null }>>;
};

/** Merge visible trees without changing either source's cached payload. */
function combineBoard(board: BoardPayload, codex: CardPayload[], now: number): BoardPayload {
  const columns = { ...board.columns };
  const visible: CardPayload[] = [];
  const visit = (card: CardPayload) => { visible.push(card); card.children.forEach(visit); };
  for (const key of COLUMNS) {
    const cards = [...board.columns[key].cards, ...codex.filter(card => card.column === key)];
    cards.sort(key === "attention" ? (a, b) => a.stage_since - b.stage_since
      : key === "running" ? (a, b) => b.last_event_at - a.last_event_at
      : (a, b) => (b.finished_at ?? b.stage_since) - (a.finished_at ?? a.stage_since));
    const before = visible.length;
    cards.forEach(visit);
    columns[key] = { ...board.columns[key], cards, count: visible.length - before };
  }
  const names = new Map<string, boolean>();
  for (const card of visible) if (card.agent) names.set(card.agent.name, (names.get(card.agent.name) ?? false) || card.column !== "idle");
  const agents = [...names].sort(([a], [b]) => a.localeCompare(b)).map(([name, working]) => ({ name, working, on_board: true }));
  return { columns, agents, agent_stats: { working: agents.filter(a => a.working).length, resting: agents.filter(a => !a.working).length },
    project_count: new Set(visible.map(card => card.directory)).size, generated_at: now };
}

interface BoardCacheEntry {
  data: BoardPayload;
  etag: string;
  livenessAt: number;
}

export interface BoardResult {
  data: BoardPayload;
  etag: string;
  notModified: boolean;
}

export class BoardService {
  orchestratorSessions?: () => import("./orchestrator/sessionIndex").SessionIndex;
  readonly engine: BoardEngine;
  readonly history: StatusHistoryStore;
  readonly codex: CodexAdapter;
  readonly claude: ClaudeAdapter;
  readonly antigravity: AntigravityAdapter;
  readonly openCode2?: OpenCode2Adapter;
  private cache: BoardCacheEntry | null = null;
  private runningOrder: string[] = [];
  private building = false;
  private livenessTimer: Timer | null = null;
  private lastLiveness: TuiLiveness | null = null;
  private livenessChanged = false;
  private scanning = false;
  private stopped = false;
  private codexScanError: string | null = null;
  private claudeScanError: string | null = null;
  private antigravityScanError: string | null = null;
  private openCode2ScanError: string | null = null;
  /** OpenCode 2 snapshot revision included in the last board build. */
  private builtOpenCode2Revision: number | undefined;
  readonly startedAt = Date.now();
  private readonly observe?: (observation: UsageObservation) => void;
  private readonly scanLiveness: () => Promise<TuiLiveness>;
  private readonly scanCodex: () => Promise<CliProcess[]>;
  private readonly scanClaude: () => Promise<ClaudeProcess[]>;
  private readonly scanAntigravity: () => Promise<AntigravityProcess[]>;

  constructor(options: { engine?: BoardEngine; history?: StatusHistoryStore; codex?: CodexAdapter; claude?: ClaudeAdapter; antigravity?: AntigravityAdapter; openCode2?: OpenCode2Adapter; observe?: (observation: UsageObservation) => void;
    scanLiveness?: () => Promise<TuiLiveness>; scanCodex?: () => Promise<CliProcess[]>; scanClaude?: () => Promise<ClaudeProcess[]>;
    scanAntigravity?: () => Promise<AntigravityProcess[]> } = {}) {
    this.engine = options.engine ?? new Engine();
    this.history = options.history ?? new StatusHistoryStore();
    this.codex = options.codex ?? new CodexAdapter();
    this.claude = options.claude ?? new ClaudeAdapter();
    this.antigravity = options.antigravity ?? new AntigravityAdapter();
    this.openCode2 = options.openCode2;
    this.observe = options.observe;
    this.scanLiveness = options.scanLiveness ?? openTuiSessions;
    this.scanCodex = options.scanCodex ?? scanCodexCli;
    this.scanClaude = options.scanClaude ?? scanClaudeCli;
    this.scanAntigravity = options.scanAntigravity ?? (() => scanAntigravityCli(this.antigravity.home));
  }

  start(): void {
    if (this.livenessTimer) return;
    // Recover a crashed monitor at its last sample, never at this startup time.
    this.history.closeOpenIntervals();
    void this.refreshLiveness();
    this.livenessTimer = setInterval(() => {
      void this.refreshLiveness();
    }, LIVENESS_INTERVAL_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.livenessTimer) clearInterval(this.livenessTimer);
    this.livenessTimer = null;
    const intervals = this.history.closeOpenIntervals();
    if (intervals.length) this.observe?.({ at: Math.max(...intervals.map(i => i.exited_at!)), intervals, cards: [] });
    this.history.close();
    this.codex.close();
    this.claude.close();
    this.antigravity.close();
    this.openCode2?.close();
  }

  private async refreshLiveness(): Promise<void> {
    if (this.scanning || this.stopped) return;
    this.scanning = true;
    try {
      const openCode2Refresh = this.openCode2 ? Promise.resolve().then(() => this.openCode2!.refresh()) : Promise.resolve();
      const previousOpenCode2Error = this.openCode2ScanError;
      void openCode2Refresh.then(() => { this.openCode2ScanError = null; }).catch(error => {
        this.openCode2ScanError = scrub(error instanceof Error ? error.message : String(error));
      }).finally(() => {
        if (this.stopped || !this.openCode2) return;
        // The periodic build below already samples the board; rebuild again only for a new V2 snapshot.
        if (this.openCode2.revision !== undefined && this.openCode2.revision === this.builtOpenCode2Revision
          && this.openCode2ScanError === previousOpenCode2Error) return;
        this.cache = null;
        this.buildBoard(Date.now());
      });
      const [openCode, codex, claude, antigravity] = await Promise.allSettled([this.scanLiveness(), this.scanCodex(), this.scanClaude(), this.scanAntigravity()]);
      if (this.stopped) return;
      if (codex.status === "fulfilled") {
        this.codex.setProcesses(codex.value);
        this.codexScanError = null;
      } else {
        // A failed scan cannot confirm that the previously observed terminals exited.
        this.codexScanError = "Codex CLI process scan unavailable";
      }
      if (claude.status === "fulfilled") {
        this.claude.setProcesses(claude.value);
        this.claudeScanError = null;
      } else this.claudeScanError = "Claude Code CLI process scan unavailable";
      if (antigravity.status === "fulfilled") {
        this.antigravity.setProcesses(antigravity.value);
        this.antigravityScanError = null;
      } else this.antigravityScanError = "Antigravity CLI process scan unavailable";
      this.cache = null;
      if (openCode.status === "fulfilled") {
        const liveness = openCode.value;
        this.lastLiveness = liveness;
        const changed = this.engine.setTuiLiveness(liveness);
        if (changed) {
          this.livenessChanged = true;
          this.cache = null;
        }
      }
      // Sampling is independent of /api/board and browser visibility.
      this.buildBoard(Date.now());
    } catch (error) {
      console.warn("[board] liveness scan failed:", error instanceof Error ? error.message : error);
    } finally { this.scanning = false; }
  }

  /** Hermes watcher fast-path: refresh liveness immediately on fs events. */
  refreshLivenessNow(): Promise<void> {
    return this.refreshLiveness();
  }

  invalidate(): void {
    this.cache = null;
  }

  getLivenessAge(): number {
    return this.lastLiveness ? Date.now() - this.startedAt : -1;
  }

  tuiCount(): number {
    return this.lastLiveness?.directories.size ?? 0;
  }

  codexDiagnostics(): string[] {
    return [...(this.codexScanError ? [this.codexScanError] : []), ...this.codex.diagnostics];
  }

  claudeDiagnostics(): string[] {
    return [...(this.claudeScanError ? [this.claudeScanError] : []), ...this.claude.diagnostics];
  }

  antigravityDiagnostics(): string[] {
    return [...(this.antigravityScanError ? [this.antigravityScanError] : []), ...this.antigravity.diagnostics];
  }

  openCode2Diagnostics(): string[] {
    return [...(this.openCode2ScanError ? [this.openCode2ScanError] : []), ...this.openCode2?.diagnostics ?? []];
  }

  terminalLinks(): TerminalLink[] {
    const board = this.getBoard().data;
    const visible = new Set<string>();
    const visit = (card: CardPayload) => { visible.add(card.session_id); card.children.forEach(visit); };
    for (const key of COLUMNS) board.columns[key].cards.forEach(visit);
    const openCode = exactTerminalLinks(this.lastLiveness?.sessionPids ?? new Map(), [], []);
    return [...openCode, ...(this.openCode2?.terminalLinks() ?? []), ...this.codex.terminalLinks(), ...this.claude.terminalLinks(), ...this.antigravity.terminalLinks()].filter(link => visible.has(link.session_id));
  }

  selectCodexTerminalSession(pid: number, sessionId: string | null, generation: string): boolean {
    this.getBoard();
    if (!this.codex.selectTerminalSession(pid, sessionId, generation)) return false;
    this.invalidate();
    return true;
  }

  codexTerminals(): Array<{ pid: number; generation: string }> {
    return this.codex.terminals();
  }

  observeCodexTerminalSession(pid: number, prefix: string | null, generation: string, runState: CodexTerminalRunState | null = null): boolean {
    this.getBoard();
    const resolved = this.codex.observeTerminalSession(pid, prefix, generation, runState);
    this.invalidate();
    return resolved;
  }

  getBoard(ifNoneMatch?: string | null): BoardResult {
    const now = Date.now();
    if (!this.cache || now - this.cache.livenessAt >= BOARD_CACHE_TTL_MS || this.livenessChanged) {
      this.buildBoard(now);
    }
    const cache = this.cache;
    if (!cache) {
      const empty = this.engine.board(now);
      return { data: empty, etag: `"empty"`, notModified: false };
    }
    if (ifNoneMatch && ifNoneMatch === cache.etag) {
      return { data: cache.data, etag: cache.etag, notModified: true };
    }
    return { data: cache.data, etag: cache.etag, notModified: false };
  }

  private buildBoard(now: number): void {
    if (this.building) return;
    this.building = true;
    this.builtOpenCode2Revision = this.openCode2?.revision;
    try {
      try { this.engine.rebuild(now); } catch (error) {
        console.warn("[board] OpenCode rebuild failed:", error instanceof Error ? error.message : error);
      }
      const codex = this.codex.cards(now);
      const claude = this.claude.cards(now);
      const antigravity = this.antigravity.cards();
      const openCode2 = this.openCode2?.cards(now) ?? [];
      const codexSessions = this.codex.historyCards();
      const claudeSessions = this.claude.historyCards();
      const antigravitySessions = this.antigravity.historyCards();
      const openCode2Sessions = this.openCode2?.historyCards() ?? [];
      const openCodeHistory = this.engine.historyCards();
      const intervals = this.history.record([...openCodeHistory, ...[...codexSessions, ...claudeSessions, ...openCode2Sessions, ...antigravitySessions].map(card => ({ sessionId: card.session_id, directory: card.directory, column: card.column }))], now);
      this.observe?.({ at: now, intervals, cards: [
        ...openCodeHistory.map(card => ({ session_id: card.sessionId, source: "opencode" as const, parent_id: card.parent_id ?? null, title: card.title ?? "Session", directory: card.directory, agent: card.agent ?? null, model: card.model ?? null })),
        ...codexSessions.map(card => ({ session_id: card.session_id, source: "codex" as const, parent_id: card.parent_id, title: card.title, directory: card.directory, agent: card.agent?.name ?? null, model: this.codex.usageModel(card) })),
        ...claudeSessions.map(card => ({ session_id: card.session_id, source: "claude" as const, parent_id: card.parent_id, title: card.title, directory: card.directory, agent: card.agent?.name ?? null, model: card.model_ref })),
        ...openCode2Sessions.map(card => ({ session_id: card.session_id, source: "opencode" as const, parent_id: card.parent_id, title: card.title, directory: card.directory, agent: card.agent?.name ?? null, model: card.model_ref })),
        ...antigravitySessions.map(card => ({ session_id: card.session_id, source: card.source, parent_id: card.parent_id, title: card.title, directory: card.directory, agent: card.agent?.name ?? null, model: card.model_ref })),
      ] });
      const combined = combineBoard(this.engine.board(now), [...codex, ...claude, ...openCode2, ...antigravity], now);
      const data = this.orchestratorSessions?.().board(combined) ?? combined;
      const running = data.columns.running.cards;
      const present = new Set(running.map(card => card.session_id));
      this.runningOrder = this.runningOrder.filter(id => present.has(id));
      const known = new Set(this.runningOrder);
      this.runningOrder.push(...running.filter(card => !known.has(card.session_id)).map(card => card.session_id));
      const positions = new Map(this.runningOrder.map((id, index) => [id, index]));
      running.sort((a, b) => positions.get(a.session_id)! - positions.get(b.session_id)!);
      const etag = `"${createHash("sha1").update(JSON.stringify({ ...data, generated_at: 0 })).digest("hex").slice(0, 16)}"`;
      this.cache = { data, etag, livenessAt: now };
      this.livenessChanged = false;
    } catch (error) {
      console.warn("[board] rebuild failed:", error instanceof Error ? error.message : error);
    } finally {
      this.building = false;
    }
  }

  private presentDetail(detail: SessionDetailPayload): SessionDetailPayload {
    return { ...detail, title: this.orchestratorSessions?.().title(detail.session_id, detail.models[0]?.model) ?? detail.title,
      kanban_history: this.history.get(detail.session_id, Date.now()) };
  }

  async getOpenCode2SessionDetail(sessionId: string): Promise<SessionDetailPayload> {
    this.getBoard();
    if (!this.openCode2) return { source: "opencode", session_id: sessionId, title: "", directory: "", branch: null,
      repository_url: null, mrs: [], messages: [], models: [], kanban_history: [], exists: false };
    const detail = await this.openCode2.detail(sessionId);
    return this.presentDetail(detail);
  }

  getSessionDetail(sessionId: string): SessionDetailPayload {
    if (sessionId.startsWith("antigravity:")) {
      this.getBoard();
      return this.presentDetail(this.antigravity.detail(sessionId));
    }
    if (sessionId.startsWith("claude:")) {
      this.getBoard();
      const detail = this.claude.detail(sessionId, Date.now());
      return this.presentDetail(detail);
    }
    if (sessionId.startsWith("codex:")) {
      this.getBoard();
      const detail = this.codex.detail(sessionId, Date.now());
      return this.presentDetail(detail);
    }
    const row = querySession(sessionId);
    const directory = this.engine.sessionDirectory(sessionId) ?? row?.directory ?? "";
    if (!row) {
      return {
        source: "opencode",
        session_id: sessionId,
        title: "",
        directory,
        branch: null,
        mrs: [],
        messages: [],
        models: [],
        kanban_history: [],
        exists: false,
      };
    }
    const detail = this.engine.detail(sessionId);
    const kanbanHistory: KanbanInterval[] = this.history.get(sessionId, Date.now());
    const repository = repositoryOf(directory);
    return {
      source: "opencode",
      session_id: sessionId,
      title: row.title,
      directory,
      branch: repository.branch,
      repository_url: repository.url,
      mrs: sessionMrLinks(sessionId),
      messages: detail.messages,
      models: detail.models,
      kanban_history: kanbanHistory,
      exists: true,
    };
  }
}
