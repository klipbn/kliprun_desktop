import { basename } from "node:path";
import type { CardPayload, SessionDetailPayload } from "@shared/types";
import { scrub } from "../security";
import type { TerminalLink } from "../terminalLinks";
import { repositoryOf } from "../vcs";
import type { AntigravityProcess } from "./liveness";
import { antigravityConversation, antigravityHome, antigravitySummaries, type AntigravitySummary } from "./storage";

export class AntigravityAdapter {
  private processes: AntigravityProcess[] = [];
  private confirmed: CardPayload[] = [];
  private links: TerminalLink[] = [];
  private lastSummaries = new Map<string, AntigravitySummary>();
  diagnostics: string[] = [];

  constructor(readonly home = antigravityHome()) {}
  setProcesses(processes: AntigravityProcess[]): void { this.processes = processes; }
  terminalLinks(): TerminalLink[] { return this.links; }
  historyCards(): CardPayload[] { return this.confirmed; }

  cards(): CardPayload[] {
    this.confirmed = [];
    this.links = [];
    this.diagnostics = [];
    const counts = new Map<string, number>();
    for (const { sessionId } of this.processes) {
      if (sessionId) counts.set(sessionId, (counts.get(sessionId) ?? 0) + 1);
    }
    let summaries = new Map<string, AntigravitySummary>();
    const uniqueIds = [...counts].filter(([, count]) => count === 1).map(([id]) => id);
    if (uniqueIds.length) {
      try {
        summaries = antigravitySummaries(this.home, uniqueIds);
        this.lastSummaries = new Map(summaries);
      } catch {
        this.diagnostics = ["Antigravity conversation index unavailable"];
        for (const id of uniqueIds) {
          const cached = this.lastSummaries.get(id);
          if (cached) summaries.set(id, cached);
        }
      }
    } else {
      this.lastSummaries.clear();
    }
    return this.processes.map(process => {
      const summary = process.sessionId ? summaries.get(process.sessionId) : undefined;
      const directory = summary?.session.directory || scrub(process.cwd);
      const running = !!summary && !summary.killed && (summary.busy || [
        "CASCADE_RUN_STATUS_RUNNING", "CASCADE_RUN_STATUS_BUSY", "CASCADE_RUN_STATUS_CANCELING",
      ].includes(summary.status));
      const finished = summary && !running && summary.steps > 0 &&
        (summary.killed || summary.status === "CASCADE_RUN_STATUS_IDLE") ? summary.session.updated_at || null : null;
      const stage = running ? "Working" : summary?.killed ? "Interrupted" : finished ? "Finished" : "Status unknown";
      const card: CardPayload = {
        source: "antigravity", session_id: summary?.session.id ?? `antigravity-terminal:${process.pid}`,
        directory, directory_name: basename(directory), title: summary?.session.title ?? `Antigravity · ${basename(directory)}`,
        prompt_snippet: summary?.preview || null, parent_id: null, agent: { name: "Antigravity" },
        column: running ? "running" : "idle", stage, stage_since: summary?.session.updated_at ?? 0,
        running_since: running ? summary.lastInput ?? (summary.session.updated_at || null) : null,
        last_event_at: summary?.session.updated_at ?? 0, reason: summary ? null : "Waiting for a confirmed Antigravity conversation.",
        error: null, last_tool: null, message_count: 0, finished_at: finished,
        tokens_total: null, model_ref: null, context: null, branch: scrub(repositoryOf(directory).branch),
        mrs: [], subagent_count: 0, subagent_active: 0, subagent_errors: 0, subagent_error_notes: [], children: [],
      };
      if (summary) {
        this.links.push({ session_id: card.session_id, pid: Number(process.pid) });
        if (summary.steps > 0) this.confirmed.push(card);
      } else {
        card.terminal = { pid: Number(process.pid), generation: "", session_id: null, candidates: [] };
      }
      return card;
    });
  }

  detail(sessionId: string): SessionDetailPayload {
    let conversation = null;
    try { conversation = antigravityConversation(this.home, sessionId.slice("antigravity:".length)); }
    catch { /* A missing or incompatible source must not affect other agents. */ }
    const session = conversation?.summary.session;
    const directory = session?.directory ?? "";
    const repository = repositoryOf(directory);
    return { source: "antigravity", session_id: sessionId, title: session?.title ?? "", directory,
      branch: scrub(repository.branch), repository_url: repository.url, mrs: [], messages: conversation?.messages ?? [],
      models: [], kanban_history: [], exists: !!session };
  }

  close(): void { this.processes = []; this.confirmed = []; this.links = []; this.lastSummaries.clear(); }
}
