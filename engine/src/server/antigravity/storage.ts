import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CONVERSATION_UUID } from "@shared/sessionLink";
import type { DetailMessage } from "@shared/types";
import type { UsageSession } from "@shared/usage";
import { scrub } from "../security";

export const antigravityHome = () => process.env.KLIPRUN_BUN_ANTIGRAVITY_HOME ?? join(homedir(), ".gemini", "antigravity-cli");
export const antigravitySummaryPath = (home: string) => join(home, "conversation_summaries.db");

interface SummaryRow {
  conversation_id: string;
  title: string;
  preview: string;
  step_count: number;
  workspace_uris: string;
  last_modified_time: string;
  last_user_input_time: string;
  status: string;
  parent_conversation_id: string;
  not_fully_idle: number;
  killed: number;
}

export interface AntigravitySummary {
  session: UsageSession;
  lastInput: number | null;
  steps: number;
  preview: string;
  status: string;
  busy: boolean;
  killed: boolean;
}

function isCantOpen(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "SQLITE_CANTOPEN";
}

function runSummaryRead<T>(target: string, read: (db: Database) => T): T {
  const db = new Database(target, { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout = 500");
    return read(db);
  } finally { db.close(); }
}

function withSummaryDatabase<T>(home: string, read: (db: Database) => T): T | null {
  const path = antigravitySummaryPath(home);
  if (!existsSync(path)) return null;
  try {
    return runSummaryRead(path, read);
  } catch (error) {
    // A cleanly closed WAL database has no -wal/-shm sidecars; SQLite rejects readonly opens
    // without -shm unless opened with immutable=1 (safe only when no -wal sidecar exists).
    if (!isCantOpen(error) || existsSync(`${path}-wal`)) throw error;
    return runSummaryRead(`${pathToFileURL(path).href}?immutable=1`, read);
  }
}

function workspace(value: string): string {
  try {
    const uris: unknown = JSON.parse(value);
    const uri = Array.isArray(uris) ? uris[0] : null;
    if (typeof uri !== "string" || !uri.startsWith("file:")) return "";
    const path = fileURLToPath(uri);
    return !path.includes("\0") ? path : "";
  } catch { return ""; }
}

function time(value: string): number | null {
  const epoch = Date.parse(value?.replace(" ", "T"));
  return Number.isFinite(epoch) && epoch > 0 ? epoch : null;
}

function readSummaries(db: Database, ids?: string[]): Map<string, AntigravitySummary> {
  const result = new Map<string, AntigravitySummary>();
  if (ids?.length === 0) return result;
  const where = ids ? `WHERE conversation_id IN (${ids.map(() => "?").join(",")})` : "";
  const rows = db.query<SummaryRow, string[]>(`SELECT conversation_id, title, preview, step_count, workspace_uris,
    last_modified_time, last_user_input_time, status, parent_conversation_id, not_fully_idle, killed
    FROM conversation_summaries ${where}`).all(...ids ?? []);
  for (const row of rows) {
    const id = row.conversation_id;
    if (!CONVERSATION_UUID.test(id)) continue;
    const directory = workspace(row.workspace_uris);
    const updated = time(row.last_modified_time);
    const lastInput = time(row.last_user_input_time);
    result.set(id, {
      session: {
        id: `antigravity:${id}`, source: "antigravity", title: scrub(row.title || "Antigravity"),
        directory: scrub(directory), parent_id: CONVERSATION_UUID.test(row.parent_conversation_id) ? `antigravity:${row.parent_conversation_id}` : null,
        created_at: lastInput ?? updated ?? 0, updated_at: updated ?? lastInput ?? 0,
      },
      lastInput, steps: row.step_count, preview: scrub(row.preview), status: row.status, busy: !!row.not_fully_idle, killed: !!row.killed,
    });
  }
  return result;
}

export function antigravitySummaries(home: string, ids?: string[]): Map<string, AntigravitySummary> {
  return withSummaryDatabase(home, db => readSummaries(db, ids)) ?? new Map();
}

type Offsets = string | Uint8Array;
function indexedMessages(body: string, offsets: Offsets, role: string): Array<{ step: number; message: DetailMessage }> {
  if (!body || !offsets) return [];
  const bytes = Buffer.from(body);
  let positions: unknown;
  try { positions = JSON.parse(typeof offsets === "string" ? offsets : Buffer.from(offsets).toString()); }
  catch { return []; }
  if (!Array.isArray(positions) || !positions.every(pair => Array.isArray(pair) && pair.length === 2
    && pair.every(value => Number.isSafeInteger(value) && value >= 0))) return [];
  return positions.flatMap(([step, start], index) => {
    const end = positions[index + 1]?.[1] ?? bytes.length;
    if (start >= end || end > bytes.length) return [];
    // Antigravity indexes byte offsets into a UTF-8 body, including embedded newlines.
    const text = scrub(bytes.toString("utf8", start, end).trim());
    if (!text) return [];
    return [{ step, message: { role, text, agent: role === "assistant" ? "Antigravity" : null, created: null, started: null, completed: null,
      duration_ms: null, model: null, cost: null, usage: null, tools: [], error: null } }];
  });
}

export interface AntigravityIndexedMessage {
  step: number;
  message: DetailMessage;
}

export function antigravityConversation(home: string, id: string): { summary: AntigravitySummary; messages: DetailMessage[]; entries: AntigravityIndexedMessage[] } | null {
  if (!CONVERSATION_UUID.test(id)) return null;
  return withSummaryDatabase(home, db => {
    const summary = readSummaries(db, [id]).get(id);
    if (!summary) return null;
    let entries: AntigravityIndexedMessage[] = [];
    try {
      const chunks = db.query<{ user_body: string; agent_body: string; user_step_byte_offsets: Offsets; agent_step_byte_offsets: Offsets }, [string]>(
        `SELECT user_body, agent_body, user_step_byte_offsets, agent_step_byte_offsets
          FROM conversations_fts WHERE conversation_id = ? AND chunk_index >= 0`,
      ).all(id);
      entries = chunks.flatMap(chunk => [
        ...indexedMessages(chunk.user_body, chunk.user_step_byte_offsets, "user"),
        ...indexedMessages(chunk.agent_body, chunk.agent_step_byte_offsets, "assistant"),
      ]).sort((a, b) => b.step - a.step);
    } catch { /* The search index may be absent while Antigravity rebuilds it. */ }
    return { summary, entries, messages: entries.map(entry => entry.message) };
  });
}
