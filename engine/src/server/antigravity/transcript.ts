import { closeSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONVERSATION_UUID } from "@shared/sessionLink";
import type { ModelUsageSummary, ToolEntry } from "@shared/types";
import type { UsageEvent } from "@shared/usage";
import { scrub } from "../security";
import { normalizeAntigravityTokens, record } from "../usage/normalize";

const MAX_READ = 4 * 1024 * 1024;
const MAX_LINE = 1024 * 1024;
const MAX_STEPS = 200;

export function antigravityTranscriptPath(home: string, id: string): string | null {
  if (!CONVERSATION_UUID.test(id)) return null;
  return join(home, "brain", id, ".system_generated", "logs", "transcript.jsonl");
}

export interface AntigravityStepDetail {
  step: number;
  role: "user" | "assistant";
  created: number | null;
  model: string | null;
  usage: Record<string, unknown> | null;
  text: string;
  tools: ToolEntry[];
  error: string | null;
}

export interface AntigravityTranscript {
  model: string | null;
  tokens: number | null;
  contextTokens: number | null;
  lastTool: string | null;
  messageCount: number;
  models: ModelUsageSummary[];
  events: UsageEvent[];
  steps: Map<number, AntigravityStepDetail>;
  skipped: number;
}

export interface ReadAntigravityTranscriptOptions {
  maxBytes?: number;
  includeDetails?: boolean;
}

function parseTime(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && epoch >= 0 ? epoch : null;
}

function textValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function formatError(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return textValue(scrub(value))?.slice(0, 500) ?? null;
  const data = record(value);
  const message = textValue(data.message) ?? textValue(data.error);
  return message ? scrub(message).slice(0, 500) : null;
}

function parseTools(value: unknown, status: string | null, at: number | null): ToolEntry[] {
  if (!Array.isArray(value)) return [];
  const toolStatus = status === "ERROR" ? "error" : status === "RUNNING" ? "running" : "completed";
  const tools: ToolEntry[] = [];
  for (const item of value) {
    const name = textValue(record(item).name);
    if (!name) continue;
    // Never retain raw tool arguments or output.
    tools.push({ tool: scrub(name), status: toolStatus, started: at, ended: null, duration_ms: null, skill_name: null });
  }
  return tools;
}

/** Bounded for live board/detail reads; the statistics worker passes maxBytes = Infinity. */
export function readAntigravityTranscript(
  path: string,
  sessionId: string,
  options: ReadAntigravityTranscriptOptions = {},
): AntigravityTranscript {
  const maxBytes = options.maxBytes ?? MAX_READ;
  const includeDetails = options.includeDetails ?? true;
  const fileSize = statSync(path).size;
  const truncated = fileSize > maxBytes;
  const fd = openSync(path, "r");

  let model: string | null = null;
  let contextTokens: number | null = null;
  let lastTool: string | null = null;
  let skipped = 0;
  let lineIndex = 0;

  const events = new Map<string, UsageEvent>();
  const pendingTurns: UsageEvent[] = [];
  const usageByStep = new Map<string, { model: string; tokens: ModelUsageSummary["tokens"] }>();
  const steps = new Map<number, AntigravityStepDetail>();
  const messageSteps = new Set<string>();

  const consumeEntry = (entry: Record<string, unknown>): void => {
    const type = textValue(entry.type);
    const source = textValue(entry.source);
    const status = textValue(entry.status);
    const step = typeof entry.step_index === "number" && Number.isSafeInteger(entry.step_index) && entry.step_index >= 0
      ? entry.step_index : null;
    const stepKey = step !== null ? String(step) : `line:${lineIndex}`;
    const at = parseTime(entry.created_at);

    if (type === "USER_INPUT" && source === "USER_EXPLICIT") {
      messageSteps.add(`user:${stepKey}`);
      const turn: UsageEvent = {
        id: `${sessionId}:turn:${stepKey}`,
        session_id: sessionId,
        at,
        kind: "turn",
        agent: "Antigravity",
        model,
        tokens: null,
        cost: null,
        incomplete: at === null,
      };
      events.set(`turn:${stepKey}`, turn);
      pendingTurns.push(turn);
      if (includeDetails && step !== null) {
        steps.set(step, { step, role: "user", created: at, model: null, usage: null, text: "", tools: [], error: null });
        if (steps.size > MAX_STEPS) steps.delete(steps.keys().next().value!);
      }
      return;
    }

    if (type !== "PLANNER_RESPONSE") return;

    const rawModel = textValue(entry.model);
    const stepModel = rawModel ? scrub(rawModel) : null;
    if (stepModel) model = stepModel;

    const usage = normalizeAntigravityTokens(entry);
    const isEmptyRunning = status === "RUNNING" && (!usage || usage.tokens.total === 0);
    if (pendingTurns.length > 0 && (!isEmptyRunning || stepModel !== null)) {
      for (const turn of pendingTurns) turn.model = stepModel;
      pendingTurns.length = 0;
    }

    if (usage && !isEmptyRunning) {
      const { other: _other, ...tokens } = usage.tokens;
      usageByStep.set(stepKey, { model: stepModel ?? "unknown", tokens });
      contextTokens = tokens.total;
      events.set(`usage:${stepKey}`, {
        id: `${sessionId}:usage:${stepKey}`,
        session_id: sessionId,
        at,
        kind: "usage",
        agent: "Antigravity",
        model: stepModel,
        tokens: usage.tokens,
        cost: null,
        incomplete: usage.incomplete || at === null || stepModel === null,
      });
    }

    const tools = parseTools(entry.tool_calls, status, at);
    if (tools.length > 0) lastTool = tools[tools.length - 1]!.tool;
    const error = formatError(entry.error);
    const text = includeDetails && typeof entry.content === "string" ? scrub(entry.content.trim()).slice(0, 32_000) : "";
    if (!isEmptyRunning || tools.length > 0 || error !== null || text.length > 0) {
      messageSteps.add(`assistant:${stepKey}`);
    }

    if (includeDetails && step !== null) {
      steps.set(step, {
        step,
        role: "assistant",
        created: at,
        model: stepModel,
        usage: usage && !isEmptyRunning ? { ...usage.tokens } : null,
        text,
        tools,
        error,
      });
      if (steps.size > MAX_STEPS) steps.delete(steps.keys().next().value!);
    }
  };

  try {
    let offset = truncated ? Math.max(0, fileSize - maxBytes) : 0;
    let discardingHead = offset > 0;
    let oversized = false;
    let partial = Buffer.alloc(0);
    while (offset < fileSize) {
      const chunk = Buffer.alloc(Math.min(MAX_LINE, fileSize - offset));
      const length = readSync(fd, chunk, 0, chunk.length, offset);
      if (!length) break;
      offset += length;
      const data = Buffer.concat([partial, chunk.subarray(0, length)]);
      let start = 0;
      for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
        if (discardingHead) {
          discardingHead = false;
        } else if (oversized || end - start > MAX_LINE) {
          skipped++;
          oversized = false;
        } else if (end > start) {
          lineIndex++;
          try {
            const parsed: unknown = JSON.parse(data.subarray(start, end).toString("utf8"));
            if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
              consumeEntry(parsed as Record<string, unknown>);
            } else {
              skipped++;
            }
          } catch {
            skipped++;
          }
        }
        start = end + 1;
      }
      if (oversized || (!discardingHead && data.length - start > MAX_LINE)) {
        partial = Buffer.alloc(0);
        oversized = true;
      } else if (discardingHead && data.length - start > MAX_LINE) {
        partial = Buffer.alloc(0);
      } else {
        partial = Buffer.from(data.subarray(start));
      }
    }
  } finally {
    closeSync(fd);
  }

  const modelsMap = new Map<string, ModelUsageSummary>();
  for (const { model: usageModel, tokens } of usageByStep.values()) {
    const row = modelsMap.get(usageModel) ?? {
      model: usageModel,
      turns: 0,
      cost: null,
      tokens: { input: 0, output: 0, reasoning: 0, cache_read: 0, cache_write: 0, total: 0 },
    };
    row.turns++;
    row.tokens.input += tokens.input;
    row.tokens.output += tokens.output;
    row.tokens.reasoning += tokens.reasoning;
    row.tokens.cache_read += tokens.cache_read;
    row.tokens.cache_write += tokens.cache_write;
    row.tokens.total += tokens.total;
    modelsMap.set(usageModel, row);
  }
  const models = [...modelsMap.values()];
  const tokens = !truncated && usageByStep.size > 0
    ? models.reduce((sum, row) => sum + row.tokens.total, 0)
    : null;

  return { model, tokens, contextTokens, lastTool, messageCount: messageSteps.size, models, events: [...events.values()], steps, skipped };
}
