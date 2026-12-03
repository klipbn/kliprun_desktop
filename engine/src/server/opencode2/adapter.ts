import { basename } from "node:path";
import type { OpenCodeClient, SessionInfo, SessionMessageInfo } from "@opencode/client";
import { STALE_STREAM_MS } from "@shared/constants";
import type { CardPayload, DetailMessage, ModelUsageSummary, SessionDetailPayload } from "@shared/types";
import { scrub } from "../security";
import { branchOf, repositoryOf } from "../vcs";
import type { TerminalLink } from "../terminalLinks";
import type { OpenCode2Terminals } from "./liveness";
import { canonicalPath } from "../codex/liveness";

export type OpenCode2Client = Pick<OpenCodeClient, "server" | "session" | "message" | "permission" | "form" | "event">;

export interface OpenCode2AdapterOptions {
  connect: () => Promise<OpenCode2Client | undefined>;
  liveTerminals?: () => Promise<OpenCode2Terminals | null>;
  requestTimeoutMs?: number;
  /** Minimum spacing of event-driven refreshes while events keep arriving (streaming). */
  eventRefreshIntervalMs?: number;
}

export function openCode2Model(model: SessionInfo["model"]): string | null {
  return model ? scrub(`${model.providerID}/${model.id}`) : null;
}

export function openCode2Tokens(tokens: SessionInfo["tokens"] | undefined): number | null {
  if (!tokens) return null;
  return tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write;
}

function tokenSummary(tokens: SessionInfo["tokens"]): ModelUsageSummary["tokens"] & { total: number } {
  return { input: tokens.input, output: tokens.output, reasoning: tokens.reasoning,
    cache_read: tokens.cache.read, cache_write: tokens.cache.write, total: openCode2Tokens(tokens)! };
}

function detailMessage(message: SessionMessageInfo): DetailMessage | null {
  if (message.type === "user") return { role: "user", agent: null, created: message.time.created, started: null, completed: null,
    duration_ms: null, model: null, cost: null, usage: null, text: scrub(message.text), tools: [], error: null };
  if (message.type === "compaction" && message.status !== "running") return {
    role: "assistant", agent: "compaction", created: message.time.created, started: message.time.created, completed: null,
    duration_ms: null, model: message.status === "completed" ? openCode2Model(message.model) : null,
    cost: message.cost ?? null, usage: message.tokens ? tokenSummary(message.tokens) : null,
    text: message.status === "completed" ? scrub(message.summary) : "", tools: [],
    error: message.status === "failed" ? scrub(message.error.message) : null,
  };
  if (message.type !== "assistant") return null;
  const started = message.time.created, completed = message.time.completed ?? null;
  return {
    role: "assistant",
    agent: scrub(message.agent),
    created: started,
    started,
    completed,
    duration_ms: completed === null ? null : Math.max(0, completed - started),
    model: openCode2Model(message.model),
    cost: message.cost ?? null,
    usage: message.tokens ? tokenSummary(message.tokens) : null,
    text: scrub(message.content.filter(part => part.type === "text").map(part => part.text).join("\n")),
    tools: message.content.filter(part => part.type === "tool").map(part => {
      const toolStarted = part.time.ran ?? part.time.created, ended = part.time.completed ?? null;
      return { tool: scrub(part.name), status: part.state.status, started: toolStarted, ended,
        duration_ms: ended === null ? null : Math.max(0, ended - toolStarted), skill_name: null };
    }),
    error: scrub(message.error?.message ?? null),
  };
}

function modelUsage(messages: SessionMessageInfo[]): ModelUsageSummary[] {
  const models = new Map<string, ModelUsageSummary>();
  for (const message of messages) {
    if (message.type !== "assistant" && (message.type !== "compaction" || message.status !== "completed")) continue;
    const ref = openCode2Model(message.model);
    if (!ref) continue;
    const current = models.get(ref) ?? { model: ref, turns: 0, cost: null,
      tokens: { input: 0, output: 0, reasoning: 0, cache_read: 0, cache_write: 0, total: 0 } };
    current.turns++;
    if (message.cost !== undefined) current.cost = (current.cost ?? 0) + message.cost;
    if (message.tokens) {
      const usage = tokenSummary(message.tokens);
      for (const key of ["input", "output", "reasoning", "cache_read", "cache_write", "total"] as const) current.tokens[key] += usage[key];
    }
    models.set(ref, current);
  }
  return [...models.values()];
}

function missingDetail(sessionId: string): SessionDetailPayload {
  return { source: "opencode", session_id: sessionId, title: "", directory: "", branch: null, repository_url: null,
    mrs: [], messages: [], models: [], kanban_history: [], exists: false };
}

async function allMessages(client: OpenCode2Client, sessionID: string, requestOptions: () => { signal: AbortSignal }): Promise<SessionMessageInfo[]> {
  const messages: SessionMessageInfo[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.message.list({ sessionID, limit: 100, ...(cursor ? { cursor } : { order: "asc" as const }) }, requestOptions());
    messages.push(...page.data);
    cursor = page.cursor.next ?? undefined;
  } while (cursor);
  return messages;
}

export class OpenCode2Adapter {
  private client: OpenCode2Client | undefined;
  private sessions = new Map<string, SessionInfo>();
  private messages = new Map<string, SessionMessageInfo[]>();
  private prompts = new Map<string, string>();
  private visible = new Set<string>();
  private active = new Set<string>();
  private attention = new Set<string>();
  private current: CardPayload[] = [];
  private lastSuccess = 0;
  private closed = false;
  private readonly abort = new AbortController();
  private eventTask: Promise<void> | null = null;
  private refreshInFlight: Promise<void> | null = null;
  private eventDrain: Promise<void> | null = null;
  private eventsDirty = false;
  private onChange: (() => void) | undefined;
  /** Last process scan; event-driven refreshes reuse it instead of spawning ps/lsof per event. */
  private lastLiveTerminals: OpenCode2Terminals | null | undefined;
  /** Live directories whose recovery already searched beyond the first session page. */
  private recoveredKey: string | null = null;
  private signature = "";
  diagnostics: string[] = [];
  /** Increments whenever cards or diagnostics change, so the board rebuilds only on real changes. */
  revision = 0;

  constructor(private readonly options: OpenCode2AdapterOptions) {}

  private requestOptions(): { signal: AbortSignal } {
    return { signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(this.options.requestTimeoutMs ?? 5000)]) };
  }

  start(onChange: () => void): void {
    if (this.eventTask || this.closed) return;
    this.onChange = onChange;
    this.eventTask = this.listen();
  }

  private queueRefresh(): void {
    this.eventsDirty = true;
    if (this.eventDrain) return;
    this.eventDrain = this.drainEvents().finally(() => { this.eventDrain = null; });
  }

  private async drainEvents(): Promise<void> {
    while (this.eventsDirty && !this.closed) {
      this.eventsDirty = false;
      const started = Date.now();
      await this.refresh(false);
      if (!this.closed) this.onChange?.();
      // A streaming turn emits many events per second; keep refreshing, but at most once per interval.
      const wait = (this.options.eventRefreshIntervalMs ?? 1000) - (Date.now() - started);
      if (this.eventsDirty && wait > 0 && !this.closed) await this.pause(wait);
    }
  }

  private pause(ms: number): Promise<void> {
    return new Promise(resolve => {
      const timer = setTimeout(resolve, ms);
      this.abort.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }

  private setDiagnostics(diagnostics: string[]): void {
    this.diagnostics = diagnostics;
    this.publish();
  }

  private publish(): void {
    const signature = JSON.stringify([this.current, this.diagnostics]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.revision++;
  }

  private async liveTerminalSnapshot(scanProcesses: boolean): Promise<OpenCode2Terminals | null> {
    if (!this.options.liveTerminals) return null;
    if (!scanProcesses && this.lastLiveTerminals !== undefined) return this.lastLiveTerminals;
    this.lastLiveTerminals = await this.options.liveTerminals();
    return this.lastLiveTerminals;
  }

  completedTurn(sessionId: string) {
    const id = sessionId.replace(/^opencode2:/, "");
    const row = this.sessions.get(id);
    if (!row?.time.idle || this.active.has(id) || this.attention.has(id) || !row.outcome) return;
    const reply = this.messages.get(id)?.findLast(m => m.type === "assistant" && m.time.completed);
    return {sessionId, at: row.time.idle, key: "opencode:" + row.time.idle,
      error:row.outcome==="succeeded"?undefined:scrub(reply?.type==="assistant" ? reply.error?.message??"OpenCode turn "+row.outcome : "OpenCode turn "+row.outcome),
      message: reply?.type === "assistant" ? reply.content.filter(p=>p.type==="text").map(p=>p.text).join("\n") : ""};
  }

  terminalLinks(): TerminalLink[] {
    const links: TerminalLink[] = [];
    for (const [id, pid] of this.lastLiveTerminals?.sessionPids ?? []) {
      if (pid !== null) links.push({ session_id: "opencode2:" + id, pid });
    }
    return links;
  }

  private async listen(): Promise<void> {
    while (!this.closed) {
      try {
        this.client ??= await this.options.connect();
        if (!this.client) throw new Error("OpenCode service is not running");
        for await (const event of this.client.event.subscribe({ signal: this.abort.signal })) {
          void event;
          if (this.closed) break;
          this.queueRefresh();
        }
        this.client = undefined;
      } catch (error) {
        this.client = undefined;
        if (!this.closed) this.setDiagnostics([scrub(error instanceof Error ? error.message : String(error))]);
      }
      if (!this.closed) await this.pause(1000);
    }
  }

  /** Polling refreshes rescan terminal processes; event-driven ones reuse the last scan. */
  refresh(scanProcesses = true): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = this.performRefresh(scanProcesses).finally(() => { this.refreshInFlight = null; });
    return this.refreshInFlight;
  }

  private async performRefresh(scanProcesses: boolean): Promise<void> {
    if (this.closed) return;
    try {
      this.client ??= await this.options.connect();
      const client = this.client;
      if (!client) throw new Error("OpenCode service is not running");
      const info = await client.server.info(this.requestOptions());
      if (!info.version.startsWith("2.")) throw new Error(`Unsupported OpenCode service version: ${info.version}`);
      const [listed, active, permissions, forms, liveTerminals] = await Promise.all([
        client.session.list({ limit: 100, order: "desc" }, this.requestOptions()),
        client.session.active(this.requestOptions()),
        client.permission.request.list(undefined, this.requestOptions()),
        client.form.list(undefined, this.requestOptions()),
        this.liveTerminalSnapshot(scanProcesses),
      ]);
      const liveDirectories = liveTerminals?.fallbackDirectories ?? null;
      const sessions = new Map(listed.data.map(row => [row.id, row]));
      this.active = new Set(Object.keys(active));
      const attention = new Set([...permissions.data, ...forms.data].map(row => row.sessionID));
      await Promise.all([...this.active].map(async sessionID => {
        const [sessionPermissions, sessionForms] = await Promise.all([
          client.permission.list({ sessionID }, this.requestOptions()),
          client.session.form.list({ sessionID }, this.requestOptions()),
        ]);
        if (sessionPermissions.length || sessionForms.length) attention.add(sessionID);
      }));
      this.attention = attention;
      const visible = new Set([...this.active, ...this.attention]);
      // Recover idle terminals when the monitor starts between turns. A shared
      // directory is visibility evidence only; it never identifies a terminal tab.
      const recoveredDirectories = new Set<string>();
      // Older pages are searched only when the set of open terminal directories changes;
      // afterwards recovered cards stay visible through the previous snapshot.
      const recoveryKey = liveDirectories ? JSON.stringify([...liveDirectories].sort()) : null;
      const searchOlderPages = recoveryKey !== null && recoveryKey !== this.recoveredKey;
      let page = listed;
      for (;;) {
        for (const row of page.data) {
          sessions.set(row.id, row);
          const directory = canonicalPath(row.location.directory);
          if (row.parentID || row.time.archived || !liveDirectories?.has(directory) || recoveredDirectories.has(directory)) continue;
          recoveredDirectories.add(directory);
          visible.add(row.id);
        }
        if (!page.cursor.next || !liveDirectories || !searchOlderPages || recoveredDirectories.size >= liveDirectories.size) break;
        page = await client.session.list({ limit: 100, cursor: page.cursor.next }, this.requestOptions());
      }
      const keepVisible = (id: string, row: SessionInfo): boolean => {
        if (this.active.has(id) || this.attention.has(id)) return true;
        if (liveTerminals?.sessionPids.has(id)) return !row.time.archived;
        if (liveDirectories === null) return true;
        return liveDirectories.has(canonicalPath(row.location.directory));
      };
      for (const id of new Set([...this.visible, ...visible, ...(liveTerminals?.sessionPids.keys() ?? [])])) {
        if (sessions.has(id)) {
          if (keepVisible(id, sessions.get(id)!)) visible.add(id);
          continue;
        }
        try {
          const row = await client.session.get({ sessionID: id }, this.requestOptions());
          sessions.set(id, row);
          if (keepVisible(id, row)) visible.add(id);
        } catch (error) {
          // A terminal can reserve a session ID before its first message creates the session.
          if (!this.active.has(id) && !this.attention.has(id) && error instanceof Error && error.name === "SessionNotFoundError") continue;
          throw error;
        }
      }
      // An active helper can outlive its parent's latest page of session history.
      for (const id of visible) {
        const parentID = sessions.get(id)?.parentID;
        if (!parentID || visible.has(parentID)) continue;
        if (!sessions.has(parentID)) {
          try { sessions.set(parentID, await client.session.get({ sessionID: parentID }, this.requestOptions())); }
          catch (error) {
            if (error instanceof Error && error.name === "SessionNotFoundError") continue;
            throw error;
          }
        }
        visible.add(parentID);
      }
      // Preserve helper summaries after their turns finish while their root is visible.
      let added: boolean;
      do {
        added = false;
        for (const row of sessions.values()) {
          if (!row.parentID || !visible.has(row.parentID) || visible.has(row.id)) continue;
          visible.add(row.id);
          added = true;
        }
      } while (added);
      const timeline = new Map<string, SessionMessageInfo[]>();
      const prompts = new Map<string, string>();
      await Promise.all([...visible].map(async id => {
        const [latest, firstUser] = await Promise.all([
          client.message.list({ sessionID: id, limit: 100, order: "desc" }, this.requestOptions()),
          client.message.list({ sessionID: id, type: "user", limit: 1, order: "asc" }, this.requestOptions()),
        ]);
        timeline.set(id, [...latest.data].reverse());
        const prompt = firstUser.data[0];
        if (prompt?.type === "user") prompts.set(id, scrub(prompt.text).slice(0, 240));
      }));
      if (this.closed) return;
      this.sessions = sessions;
      this.messages = timeline;
      this.prompts = prompts;
      this.visible = visible;
      this.recoveredKey = recoveryKey;
      this.lastSuccess = Date.now();
      this.current = this.buildCards();
      this.setDiagnostics([]);
    } catch (error) {
      if (!this.closed) {
        this.client = undefined;
        this.setDiagnostics([scrub(error instanceof Error ? error.message : String(error))]);
      }
    }
  }

  cards(now: number): CardPayload[] {
    const cards = this.snapshot(now).map(card => ({ ...card, children: [] as CardPayload[], subagent_error_notes: [] as string[] }));
    const byId = new Map(cards.map(card => [card.session_id, card]));
    const parents = new Map<string, CardPayload>();
    for (const card of cards) {
      const parent = card.parent_id ? byId.get(card.parent_id) : undefined;
      if (!parent) continue;
      const seen = new Set([card.session_id]);
      let ancestor: CardPayload | undefined = parent;
      while (ancestor && !seen.has(ancestor.session_id)) {
        seen.add(ancestor.session_id);
        ancestor = ancestor.parent_id ? byId.get(ancestor.parent_id) : undefined;
      }
      if (ancestor) continue;
      parents.set(card.session_id, parent);
      parent.subagent_count++;
      if (card.column !== "idle") parent.subagent_active++;
      if (card.stage === "Error") {
        parent.subagent_errors++;
        if (parent.subagent_error_notes.length < 3) parent.subagent_error_notes.push(`${card.title} — ${card.error ?? "failed"}`.slice(0, 160));
      }
      if (card.column !== "idle" && card.column === parent.column) parent.children.push(card);
    }
    return cards.filter(card => {
      const parent = parents.get(card.session_id);
      return !parent || card.column !== "idle" && card.column !== parent.column;
    });
  }

  private snapshot(now: number): CardPayload[] {
    if (this.lastSuccess && now - this.lastSuccess > STALE_STREAM_MS) {
      return this.current.map(card => ({ ...card, column: "idle", stage: "Status unknown", running_since: null,
        reason: "OpenCode service snapshot is stale.", finished_at: null }));
    }
    return this.current;
  }

  historyCards(): CardPayload[] {
    return this.snapshot(Date.now());
  }

  async detail(sessionId: string): Promise<SessionDetailPayload> {
    if (!/^opencode2:ses_[a-zA-Z0-9_-]+$/.test(sessionId)) return missingDetail(sessionId);
    try {
      this.client ??= await this.options.connect();
      const client = this.client;
      if (!client || this.closed) return missingDetail(sessionId);
      const rawId = sessionId.slice("opencode2:".length);
      const [row, messages] = await Promise.all([
        client.session.get({ sessionID: rawId }, this.requestOptions()),
        allMessages(client, rawId, () => this.requestOptions()),
      ]);
      const repository = repositoryOf(row.location.directory);
      return {
        source: "opencode",
        session_id: sessionId,
        title: scrub(row.title ?? "Session"),
        directory: scrub(row.location.directory),
        branch: scrub(repository.branch),
        repository_url: repository.url,
        mrs: [],
        messages: messages.map(detailMessage).filter(message => message !== null).reverse(),
        models: modelUsage(messages),
        kanban_history: [],
        exists: true,
      };
    } catch {
      return missingDetail(sessionId);
    }
  }

  close(): void {
    this.closed = true;
    this.abort.abort();
    this.eventsDirty = false;
    this.onChange = undefined;
    this.client = undefined;
    this.sessions.clear();
    this.messages.clear();
    this.prompts.clear();
    this.visible.clear();
    this.active.clear();
    this.attention.clear();
    this.current = [];
    this.publish();
  }

  private buildCards(): CardPayload[] {
    const cards: CardPayload[] = [];
    for (const id of this.visible) {
      const row = this.sessions.get(id);
      if (!row) continue;
      const messages = this.messages.get(id) ?? [];
      const firstUser = messages.find(message => message.type === "user");
      const assistants = messages.filter(message => message.type === "assistant");
      const latestAssistant = assistants.at(-1);
      const tools = assistants.flatMap(message => message.content.filter(part => part.type === "tool"));
      const column = this.attention.has(id) ? "attention" : this.active.has(id) ? "running" : "idle";
      const failed = row.outcome === "failed" || latestAssistant?.type === "assistant" && !!latestAssistant.error;
      const stage = column === "attention" ? "Waiting for input" : column === "running" ? "Working" : failed ? "Error" : "Finished";
      const lastEvent = Math.max(row.time.updated, ...messages.map(message => message.time.created));
      cards.push({
        source: "opencode",
        session_id: `opencode2:${row.id}`,
        directory: scrub(row.location.directory),
        directory_name: scrub(basename(row.location.directory)),
        title: scrub(row.title ?? "Session"),
        prompt_snippet: this.prompts.get(id) ?? (firstUser?.type === "user" ? scrub(firstUser.text).slice(0, 240) : null),
        parent_id: row.parentID ? `opencode2:${row.parentID}` : null,
        agent: row.agent ? { name: scrub(row.agent) } : null,
        column,
        stage,
        stage_since: column === "running" ? row.time.busy ?? row.time.updated : column === "attention" ? row.time.updated : row.time.idle ?? row.time.updated,
        running_since: column === "running" ? row.time.busy ?? null : null,
        last_event_at: lastEvent,
        reason: column === "attention" ? "OpenCode is waiting for input." : null,
        error: failed ? latestAssistant?.type === "assistant" ? scrub(latestAssistant.error?.message ?? "Turn failed") : "Turn failed" : null,
        last_tool: tools.length ? scrub(tools.at(-1)!.name) : null,
        message_count: messages.length,
        finished_at: column === "idle" ? row.time.idle ?? null : null,
        tokens_total: openCode2Tokens(row.tokens),
        model_ref: openCode2Model(latestAssistant?.type === "assistant" ? latestAssistant.model : row.model),
        context: null,
        branch: scrub(branchOf(row.location.directory)),
        mrs: [],
        subagent_count: 0,
        subagent_active: 0,
        subagent_errors: 0,
        subagent_error_notes: [],
        children: [],
      });
    }
    return cards;
  }
}
