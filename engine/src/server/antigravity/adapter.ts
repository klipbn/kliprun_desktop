import { existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { CardPayload, ContextUsage, DetailMessage, SessionDetailPayload } from "@shared/types";
import { contextLimit } from "../modelLimits";
import { scrub } from "../security";
import type { TerminalLink } from "../terminalLinks";
import { repositoryOf } from "../vcs";
import type { AntigravityProcess } from "./liveness";
import { antigravityConversation, antigravityHome, antigravitySummaries, antigravitySummaryPath, type AntigravityIndexedMessage, type AntigravitySummary } from "./storage";
import { antigravityTranscriptPath, readAntigravityTranscript, type AntigravityTranscript } from "./transcript";

const EFFORT_SUFFIX = /-(?:low|medium|high|xhigh|max)$/i;

function antigravityProvider(baseModel: string): string | null {
  if (/^gemini-/i.test(baseModel)) return "google";
  if (/^claude-/i.test(baseModel)) return "anthropic";
  if (/^gpt-/i.test(baseModel)) return "openai";
  return null;
}

function defaultAntigravityContextLimit(baseModel: string): number | null {
  if (/^gemini-(?:[34](?:\.\d+)?-|2\.5-|pro-orchestrator\b)/i.test(baseModel)) return 1_048_576;
  if (/^claude-(?:opus|sonnet)-(?:[5-9]|4-[6-9])\b/i.test(baseModel)) return 1_000_000;
  if (/^claude-/i.test(baseModel)) return 200_000;
  if (/^gpt-oss-120b\b/i.test(baseModel)) return 131_072;
  return null;
}

export function antigravityContextUsage(model: string | null | undefined, used: number | null | undefined): ContextUsage | null {
  if (!model || !used || !(used > 0)) return null;
  const baseModel = model.replace(EFFORT_SUFFIX, "");
  const provider = antigravityProvider(baseModel);
  const candidates = [
    `antigravity/${model}`,
    ...(baseModel !== model ? [`antigravity/${baseModel}`] : []),
    ...(provider ? [`${provider}/${model}`, ...(baseModel !== model ? [`${provider}/${baseModel}`] : [])] : []),
    model,
  ];
  let limit: number | null = null;
  for (const ref of candidates) {
    limit = contextLimit(ref);
    if (limit !== null) break;
  }
  limit ??= defaultAntigravityContextLimit(baseModel);
  if (!limit) return null;
  return { model, percent: Math.min(100, Math.round((used / limit) * 100)), used, limit };
}

function mergeMessages(entries: AntigravityIndexedMessage[], transcript: AntigravityTranscript | null): DetailMessage[] {
  if (!transcript || transcript.steps.size === 0) return entries.map(entry => entry.message);
  const merged: Array<{ step: number; message: DetailMessage }> = [];
  const seenAssistantSteps = new Set<number>();
  for (const { step, message } of entries) {
    const stepInfo = transcript.steps.get(step);
    if (stepInfo && stepInfo.role === message.role) {
      if (message.role === "assistant") {
        seenAssistantSteps.add(step);
        merged.push({
          step,
          message: { ...message, created: stepInfo.created, model: stepInfo.model, usage: stepInfo.usage, tools: stepInfo.tools, error: stepInfo.error },
        });
      } else {
        merged.push({ step, message: { ...message, created: stepInfo.created } });
      }
    } else {
      if (message.role === "assistant") seenAssistantSteps.add(step);
      merged.push({ step, message });
    }
  }
  for (const stepInfo of transcript.steps.values()) {
    if (stepInfo.role !== "assistant" || seenAssistantSteps.has(stepInfo.step)) continue;
    if (!stepInfo.tools.length && !stepInfo.error && !stepInfo.text) continue;
    merged.push({
      step: stepInfo.step,
      message: {
        role: "assistant", agent: "Antigravity", created: stepInfo.created, started: null, completed: null,
        duration_ms: null, model: stepInfo.model, cost: null, usage: stepInfo.usage,
        text: stepInfo.text, tools: stepInfo.tools, error: stepInfo.error,
      },
    });
  }
  return merged.sort((a, b) => b.step - a.step).map(entry => entry.message);
}

export class AntigravityAdapter {
  private processes: AntigravityProcess[] = [];
  private confirmed: CardPayload[] = [];
  private links: TerminalLink[] = [];
  private lastSummaries = new Map<string, AntigravitySummary>();
  private transcripts = new Map<string, { identity: string; transcript: AntigravityTranscript }>();
  diagnostics: string[] = [];

  constructor(readonly home = antigravityHome()) {}
  setProcesses(processes: AntigravityProcess[]): void { this.processes = processes; }
  completedTurn(sessionId: string) {
    const id = sessionId.replace(/^antigravity:/, "");
    const row = antigravityConversation(this.home,id);
    if (!row || row.summary.status !== "CASCADE_RUN_STATUS_IDLE" || row.summary.killed || row.summary.busy || !row.summary.steps) return;
    const {summary,entries}=row;
    return {sessionId,at:summary.session.updated_at,key:"agy:"+summary.lastInput+":"+summary.steps,
      message:entries.find(e=>e.message.role==="assistant")?.message.text??""};
  }
  terminalLinks(): TerminalLink[] { return this.links; }
  historyCards(): CardPayload[] { return this.confirmed; }

  private readTranscript(id: string, cache: boolean): AntigravityTranscript | null {
    const path = antigravityTranscriptPath(this.home, id);
    if (!path) return null;
    try {
      const stat = statSync(path);
      const identity = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
      const cached = this.transcripts.get(id);
      if (cached?.identity === identity) return cached.transcript;
      const transcript = readAntigravityTranscript(path, `antigravity:${id}`);
      if (cache) this.transcripts.set(id, { identity, transcript });
      return transcript;
    } catch {
      this.transcripts.delete(id);
      return null;
    }
  }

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
    const activeIds = new Set(uniqueIds);
    for (const id of this.transcripts.keys()) if (!activeIds.has(id)) this.transcripts.delete(id);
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
      const transcript = summary && process.sessionId ? this.readTranscript(process.sessionId, true) : null;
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
        error: null, last_tool: transcript?.lastTool ?? null, message_count: transcript?.messageCount ?? 0, finished_at: finished,
        tokens_total: transcript?.tokens ?? null, model_ref: transcript?.model ?? null,
        context: antigravityContextUsage(transcript?.model, transcript?.contextTokens), branch: scrub(repositoryOf(directory).branch),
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
    const rawId = sessionId.startsWith("antigravity:") ? sessionId.slice("antigravity:".length) : "";
    let conversation = null;
    try { conversation = rawId ? antigravityConversation(this.home, rawId) : null; }
    catch { /* A missing or incompatible source must not affect other agents. */ }
    const transcript = rawId ? this.readTranscript(rawId, this.transcripts.has(rawId)) : null;
    const session = conversation?.summary.session;
    const directory = session?.directory ?? "";
    const repository = repositoryOf(directory);
    return { source: "antigravity", session_id: sessionId, title: session?.title ?? "", directory,
      branch: scrub(repository.branch), repository_url: repository.url, mrs: [],
      messages: mergeMessages(conversation?.entries ?? [], transcript),
      models: transcript?.models ?? [], kanban_history: [], exists: !!session };
  }

  watchPaths(): string[] {
    if (!this.processes.length) return [];
    const dbPath = antigravitySummaryPath(this.home);
    const paths: string[] = [];
    if (existsSync(dbPath)) paths.push(dbPath, `${dbPath}-wal`);
    for (const { sessionId } of this.processes) {
      const transcript = sessionId ? antigravityTranscriptPath(this.home, sessionId) : null;
      if (transcript) paths.push(transcript);
    }
    return [...new Set(paths)];
  }

  close(): void { this.processes = []; this.confirmed = []; this.links = []; this.lastSummaries.clear(); this.transcripts.clear(); }
}
