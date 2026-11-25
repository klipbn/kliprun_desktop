import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Hono } from "hono";
import { AntigravityAdapter, antigravityContextUsage } from "../antigravity/adapter";
import { parseAntigravityProcesses, parseAntigravityFiles } from "../antigravity/liveness";
import { antigravityTranscriptPath } from "../antigravity/transcript";
import { BoardService } from "../boardService";
import { StatusHistoryStore } from "../history";
import { registerSessionRoute, registerTerminalLinksRoute } from "../routes/api";
import { buildDashboard } from "../usage/aggregate";
import { UsageImporter } from "../usage/importer";
import { parseRecentSessionsQuery } from "../usage/recent";
import { UsageStore } from "../usage/store";
import { parseStatsFilters } from "../usage/time";
import { linkedSessionId } from "@shared/sessionLink";
import type { SessionDetailPayload } from "@shared/types";
import type { TerminalLink } from "../terminalLinks";

const id = "287d9000-0000-7000-8000-000000000001";
const other = "287d9000-0000-7000-8000-000000000002";
const namespaced = `antigravity:${id}`;
const directory = "/demo/KlipRun trial";
const at = Date.parse("2026-11-22T15:25:01Z");
const homes: string[] = [];
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }); });

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "kliprun-antigravity-")); homes.push(home);
  const db = new Database(join(home, "conversation_summaries.db"));
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER, last_modified_time TEXT,
      workspace_uris TEXT, status TEXT, parent_conversation_id TEXT, not_fully_idle INTEGER, killed INTEGER, last_user_input_time TEXT
    );
    CREATE TABLE conversations_fts (
      conversation_id TEXT, chunk_index INTEGER, user_body TEXT, agent_body TEXT,
      user_step_byte_offsets BLOB, agent_step_byte_offsets BLOB
    );`);
  db.query("INSERT INTO conversation_summaries VALUES (?, ?, ?, 5, ?, ?, 'CASCADE_RUN_STATUS_RUNNING', '', 1, 0, ?)")
    .run(id, "Проверить поиск", "Latest preview", "2026-11-22 15:25:01.123456+00:00", '["file:///demo/KlipRun%20trial"]', "2026-11-22 15:25:00+00:00");
  const firstInput = "Привет\nвторая строка\n";
  db.query("INSERT INTO conversations_fts VALUES (?, 0, ?, ?, ?, ?)").run(id,
    firstInput + "Next prompt\n", "\nAnswer token=example-private\n",
    Buffer.from(JSON.stringify([[0, 0], [3, Buffer.byteLength(firstInput)]])),
    Buffer.from(JSON.stringify([[1, 0], [4, 1]])));
  const adapter = new AntigravityAdapter(home);
  return { home, db, adapter };
}

test("Antigravity liveness ignores non-interactive invocations and only uses a unique open presence descriptor", () => {
  expect(parseAntigravityProcesses([
    "42 ttys001 /home/demo/.local/bin/agy --model gemini-4-neon",
    "43 ttys002 agy --conversation=" + id,
    "44 ttys003 agy --print=demo",
    "45 ttys004 agy --model gemini -p demo",
    "46 ttys005 agy acp",
    "47 ?? agy",
    "48 ttys005 gemini",
    "49 ttys005 agy --prompt-interactive help",
    "50 ttys005 agy --prompt=demo",
  ].join("\n"))).toEqual(["42", "43", "49"]);
  const home = "/demo/.gemini/antigravity-cli";
  const fields = (pid: string, descriptors: string[]) => [`p${pid}`, "fcwd", `n${directory}`, ...descriptors].join("\0") + "\0\n";
  const files = fields("42", ["f6", `n${home}/presence/${id}.lock`, "f7", `n${home}/conversations/${other}.db`])
    + fields("43", ["f6", `n${home}/presence/${id}.lock`, "f7", `n${home}/presence/${other}.lock`])
    + fields("49", ["f6", `n/demo/elsewhere/presence/${id}.lock`]);
  expect(parseAntigravityFiles(files, ["42", "43", "49"], home)).toEqual([
    { pid: "42", cwd: directory, sessionId: id }, { pid: "43", cwd: directory }, { pid: "49", cwd: directory },
  ]);
});

test("Antigravity board and details use CLI status and UTF-8 transcript offsets", async () => {
  const { db, adapter } = fixture();
  const service = new BoardService({ antigravity: adapter, history: new StatusHistoryStore(":memory:") });
  const app = new Hono();
  registerSessionRoute(app, service); registerTerminalLinksRoute(app, service);
  try {
    adapter.setProcesses([{ pid: "42", cwd: directory, sessionId: id }, { pid: "43", cwd: directory }]);
    expect(service.getBoard().data.columns.running.cards).toMatchObject([{ session_id: namespaced, source: "antigravity", stage: "Working" }]);
    expect(service.getBoard().data.columns.idle.cards).toMatchObject([{ terminal: { pid: 43, session_id: null } }]);
    const payload = await (await app.request("/api/terminal-links")).json() as { links: TerminalLink[] };
    expect(payload.links).toContainEqual({ session_id: namespaced, pid: 42 });
    const detail = await (await app.request(`/api/session/${namespaced}`)).json() as SessionDetailPayload;
    expect(detail).toMatchObject({ exists: true, directory, title: "Проверить поиск", models: [] });
    expect(detail.messages.map(message => [message.role, message.text])).toEqual([
      ["assistant", "Answer token=[redacted]"], ["user", "Next prompt"], ["user", "Привет\nвторая строка"],
    ]);
    db.exec("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_IDLE', not_fully_idle=0");
    service.invalidate();
    expect(service.getBoard().data.columns.idle.cards).toContainEqual(expect.objectContaining({ session_id: namespaced, finished_at: at + 123 }));
    adapter.setProcesses([{ pid: "42", cwd: directory, sessionId: id }, { pid: "43", cwd: directory, sessionId: id }]);
    service.invalidate();
    expect(service.terminalLinks().filter(link => link.session_id === namespaced)).toEqual([]);
    adapter.setProcesses([]);
    service.invalidate();
    expect(service.getBoard().data.columns.idle.cards.filter(card => card.source === "antigravity")).toEqual([]);
    expect(await (await app.request(`/api/session/${namespaced}`)).json()).toMatchObject({ exists: true });
    expect((await app.request("/api/session/antigravity:invalid")).status).toBe(400);
  } finally { service.stop(); db.close(); }
});

test("Antigravity history is searchable and deep links preserve the source", async () => {
  const { home, db } = fixture();
  const store = new UsageStore(":memory:");
  try {
    const importer = new UsageImporter({ antigravityHome: home, opencodePath: join(home, "missing"), codexHome: home, claudeHome: home }, store);
    await importer.runOnce();
    const result = store.recentSessions(parseRecentSessionsQuery(new URL("http://localhost/?source=antigravity&search=поиск")));
    expect(result.sessions).toMatchObject([{ id: namespaced, directory, source: "antigravity", updated_at: at + 123 }]);
    expect(store.dataset().events).toEqual([]);
    expect(linkedSessionId(`?session=${namespaced}`)).toBe(namespaced);
  } finally { db.close(); store.close(); }
});

test("Antigravity keeps sessions when WAL sidecars are absent after a clean close or on transient index errors", () => {
  const { home, db, adapter } = fixture();
  const dbPath = join(home, "conversation_summaries.db");
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  if (existsSync(`${dbPath}-wal`)) unlinkSync(`${dbPath}-wal`);
  if (existsSync(`${dbPath}-shm`)) unlinkSync(`${dbPath}-shm`);
  expect(existsSync(`${dbPath}-wal`)).toBe(false);
  expect(existsSync(`${dbPath}-shm`)).toBe(false);

  adapter.setProcesses([{ pid: "42", cwd: directory, sessionId: id }]);
  expect(adapter.cards()).toMatchObject([{ session_id: namespaced, title: "Проверить поиск", column: "running", stage: "Working" }]);
  expect(adapter.diagnostics).toEqual([]);
  expect(adapter.terminalLinks()).toEqual([{ session_id: namespaced, pid: 42 }]);
  expect(adapter.detail(namespaced)).toMatchObject({ exists: true, title: "Проверить поиск" });

  // Simulate a transient unreadable index while the process is still alive: keep the last confirmed card.
  writeFileSync(dbPath, "not a sqlite file");
  expect(adapter.cards()).toMatchObject([{ session_id: namespaced, title: "Проверить поиск", column: "running", stage: "Working" }]);
  expect(adapter.diagnostics).toEqual(["Antigravity conversation index unavailable"]);
  expect(adapter.terminalLinks()).toEqual([{ session_id: namespaced, pid: 42 }]);

  // Once the process exits, the cached summary is cleared and no card remains.
  adapter.setProcesses([]);
  expect(adapter.cards()).toEqual([]);
  expect(adapter.terminalLinks()).toEqual([]);
});

function writeTranscript(home: string, conversationId: string, lines: Array<Record<string, unknown> | string>): string {
  const path = antigravityTranscriptPath(home, conversationId)!;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map(line => typeof line === "string" ? line : JSON.stringify(line)).join("\n") + "\n");
  return path;
}

test("Antigravity populates card model/tokens, detail models, enriched messages, and watchPaths from transcript.jsonl", () => {
  const { home, db, adapter } = fixture();
  const transcriptPath = writeTranscript(home, id, [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-11-22T15:25:00Z", content: "<USER_REQUEST>\nПривет\n</USER_REQUEST>" },
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:01Z", model: "gemini-4-neon-medium", input_tokens: 1000, cache_read_tokens: 200, output_tokens: 50, tool_calls: [{ name: "run_command", args: { cmd: "never-leak-secret-arg" } }] },
    { step_index: 3, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-11-22T15:25:02Z", content: "<USER_REQUEST>\nNext prompt\n</USER_REQUEST>" },
    { step_index: 4, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:03Z", model: "gemini-4-neon-xhigh", input_tokens: 400, cache_read_tokens: 1200, output_tokens: 100, content: "Answer token=example-private" },
    { step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "ERROR", created_at: "2026-11-22T15:25:04Z", model: "gemini-4-neon-xhigh", input_tokens: 50, cache_read_tokens: 0, output_tokens: 10, error: "failed token=secret-err" },
  ]);
  try {
    adapter.setProcesses([{ pid: "42", cwd: directory, sessionId: id }]);
    expect(adapter.cards()[0]).toMatchObject({
      session_id: namespaced, model_ref: "gemini-4-neon-xhigh", tokens_total: 3010, last_tool: "run_command", message_count: 5,
      context: { model: "gemini-4-neon-xhigh", used: 60, limit: 1_048_576, percent: 0 },
    });
    expect(adapter.watchPaths()).toContain(transcriptPath);
    const detail = adapter.detail(namespaced);
    expect(detail.models).toEqual([
      { model: "gemini-4-neon-medium", turns: 1, cost: null, tokens: { input: 1000, output: 50, reasoning: 0, cache_read: 200, cache_write: 0, total: 1250 } },
      { model: "gemini-4-neon-xhigh", turns: 2, cost: null, tokens: { input: 450, output: 110, reasoning: 0, cache_read: 1200, cache_write: 0, total: 1760 } },
    ]);
    expect(detail.messages.filter(m => m.role === "user").map(m => [m.text, m.created])).toEqual([
      ["Next prompt", Date.parse("2026-11-22T15:25:02Z")],
      ["Привет\nвторая строка", Date.parse("2026-11-22T15:25:00Z")],
    ]);
    const step4 = detail.messages.find(m => m.role === "assistant" && m.text.startsWith("Answer"));
    expect(step4).toMatchObject({ model: "gemini-4-neon-xhigh", created: Date.parse("2026-11-22T15:25:03Z"), usage: { total: 1700, input: 400, cache_read: 1200, output: 100 } });
    const step1 = detail.messages.find(m => m.tools.some(t => t.tool === "run_command"));
    expect(step1).toMatchObject({ role: "assistant", model: "gemini-4-neon-medium", usage: { total: 1250 } });
    expect(JSON.stringify(detail)).not.toContain("never-leak-secret-arg");
    expect(JSON.stringify(detail)).not.toContain("secret-err");
    expect(JSON.stringify(detail)).not.toContain("<USER_REQUEST>");
  } finally { db.close(); }
});

test("Antigravity usage importer indexes models, tokens, and turns idempotently and handles updates and missing transcripts", async () => {
  const { home, db } = fixture();
  const transcriptPath = writeTranscript(home, id, [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-11-22T15:25:00Z", content: "First" },
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:01Z", model: "gemini-4-neon-medium", input_tokens: 1000, cache_read_tokens: 200, output_tokens: 50 },
    { step_index: 3, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-11-22T15:25:02Z", content: "Second" },
    { step_index: 4, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:03Z", model: "gemini-4-neon-xhigh", input_tokens: 400, cache_read_tokens: 1200, output_tokens: 100 },
  ]);
  const store = new UsageStore(":memory:");
  try {
    const importer = new UsageImporter({ antigravityHome: home, opencodePath: join(home, "missing"), codexHome: home, claudeHome: home }, store);
    const first = await importer.runOnce();
    store.setCheckpoint("sources", first);
    expect(first.find(s => s.source === "antigravity")).toMatchObject({ state: "ready", indexed: 1, total: 1, skipped: 0, message: null });
    expect(store.officeUsage([namespaced]).rows).toEqual([{ session_id: namespaced, tokens: 2950, incomplete: false }]);

    const filters = parseStatsFilters(new URL("http://localhost/?from=0&to=1800000000000&timezone=UTC&source=antigravity"));
    const dashboard = buildDashboard(store.dataset(), filters, Date.parse("2026-11-22T16:00:00Z"));
    expect(dashboard.summary.tokens).toEqual({ total: 2950, input: 1400, output: 150, reasoning: 0, cache_read: 1400, cache_write: 0, other: 0 });
    expect(dashboard.summary.calls).toBe(2);
    expect(dashboard.summary.turns).toBe(2);
    expect(dashboard.breakdowns.model.map(m => [m.key, m.tokens.total, m.calls, m.turns])).toEqual([
      ["gemini-4-neon-xhigh", 1700, 1, 1],
      ["gemini-4-neon-medium", 1250, 1, 1],
    ]);

    // Malformed line, duplicate step update (RUNNING -> DONE), and unterminated trailing write.
    const trailing = JSON.stringify({ step_index: 6, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:06Z", model: "gemini-4-neon-xhigh", input_tokens: 10, cache_read_tokens: 20, output_tokens: 5 }) + "\n";
    appendFileSync(transcriptPath,
      "broken json\n"
      + JSON.stringify({ step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "RUNNING", created_at: "2026-11-22T15:25:04Z", model: "gemini-4-neon-xhigh", input_tokens: 0, cache_read_tokens: 0, output_tokens: 0 }) + "\n"
      + JSON.stringify({ step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:05Z", model: "gemini-4-neon-xhigh", input_tokens: 100, cache_read_tokens: 300, output_tokens: 25 }) + "\n"
      + trailing.slice(0, -4));
    const second = await importer.runOnce();
    expect(second.find(s => s.source === "antigravity")).toMatchObject({ state: "ready", indexed: 1, skipped: 1, message: null });
    expect(store.officeUsage([namespaced]).rows[0].tokens).toBe(3375);

    // Unchanged run reuses checkpoint and preserves skipped count.
    const cached = await importer.runOnce();
    expect(cached.find(s => s.source === "antigravity")?.skipped).toBe(1);

    // Finishing the trailing line indexes step 6 without duplicating earlier steps.
    appendFileSync(transcriptPath, trailing.slice(-4));
    await importer.runOnce();
    expect(store.officeUsage([namespaced]).rows[0].tokens).toBe(3410);

    // Adding a second session without a transcript surfaces partial transcript availability.
    db.query("INSERT INTO conversation_summaries VALUES (?, ?, ?, 2, ?, ?, 'CASCADE_RUN_STATUS_IDLE', '', 0, 0, ?)")
      .run(other, "No transcript", "Preview", "2026-11-22 15:30:00+00:00", '["file:///demo/KlipRun%20trial"]', "2026-11-22 15:29:00+00:00");
    const partial = await importer.runOnce();
    expect(partial.find(s => s.source === "antigravity")).toMatchObject({ state: "ready", indexed: 2, total: 2, message: "1 transcript unavailable" });
  } finally { db.close(); store.close(); }
});

test("Large Antigravity transcripts stay bounded on live cards while statistics index complete usage", async () => {
  const { home, db, adapter } = fixture();
  const filler = JSON.stringify({ step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-11-22T15:25:01Z", content: "x".repeat(800_000) });
  writeTranscript(home, id, [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-11-22T15:25:00Z", content: "Big session" },
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:01Z", model: "gemini-4-neon-medium", input_tokens: 500, cache_read_tokens: 0, output_tokens: 50 },
    filler, filler, filler, filler, filler, filler,
    { step_index: 9, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-11-22T15:25:09Z", model: "gemini-4-neon-xhigh", input_tokens: 100, cache_read_tokens: 400, output_tokens: 50 },
  ]);
  const store = new UsageStore(":memory:");
  try {
    adapter.setProcesses([{ pid: "42", cwd: directory, sessionId: id }]);
    expect(adapter.cards()[0]).toMatchObject({
      model_ref: "gemini-4-neon-xhigh", tokens_total: null,
      context: { model: "gemini-4-neon-xhigh", used: 550, limit: 1_048_576, percent: 0 },
    });
    const importer = new UsageImporter({ antigravityHome: home, opencodePath: join(home, "missing"), codexHome: home, claudeHome: home }, store);
    await importer.runOnce();
    expect(store.officeUsage([namespaced]).rows[0].tokens).toBe(1100);
  } finally { db.close(); store.close(); }
});

test("Antigravity context usage resolves catalog limits, overrides, and built-in fallbacks while keeping raw model names", () => {
  const dir = mkdtempSync(join(tmpdir(), "kliprun-agy-limits-")); homes.push(dir);
  const prevModels = process.env.KLIPRUN_BUN_MODELS;
  const prevOverrides = process.env.KLIPRUN_BUN_MODEL_LIMITS;
  const modelsPath = join(dir, "models.json");
  const overridesPath = join(dir, "model-limits.json");
  process.env.KLIPRUN_BUN_MODELS = modelsPath;
  process.env.KLIPRUN_BUN_MODEL_LIMITS = overridesPath;
  try {
    writeFileSync(modelsPath, JSON.stringify({
      google: { models: { "gemini-4-neon": { limit: { context: 1_048_576 } } } },
      anthropic: { models: { "claude-opus-5-5": { limit: { context: 1_000_000 } } } },
    }));
    writeFileSync(overridesPath, JSON.stringify({}));
    expect(antigravityContextUsage("gemini-4-neon-xhigh", 262_144)).toEqual({
      model: "gemini-4-neon-xhigh", percent: 25, used: 262_144, limit: 1_048_576,
    });
    expect(antigravityContextUsage("claude-opus-5-5-medium", 100_000)).toEqual({
      model: "claude-opus-5-5-medium", percent: 10, used: 100_000, limit: 1_000_000,
    });
    // Built-in fallbacks cover Antigravity aliases absent from models.json.
    expect(antigravityContextUsage("gemini-pro-orchestrator-neon", 104_858)).toEqual({
      model: "gemini-pro-orchestrator-neon", percent: 10, used: 104_858, limit: 1_048_576,
    });
    expect(antigravityContextUsage("gpt-oss-120b-medium", 65_536)).toEqual({
      model: "gpt-oss-120b-medium", percent: 50, used: 65_536, limit: 131_072,
    });
    expect(antigravityContextUsage("unknown-model", 1000)).toBeNull();
    expect(antigravityContextUsage("gemini-4-neon-xhigh", 0)).toBeNull();

    // User overrides under antigravity/* or exact model override defaults and catalog.
    writeFileSync(overridesPath, JSON.stringify({ "antigravity/gemini-4-neon-xhigh": 512_000, "antigravity/*": 256_000 }));
    expect(antigravityContextUsage("gemini-4-neon-xhigh", 256_000)).toEqual({
      model: "gemini-4-neon-xhigh", percent: 50, used: 256_000, limit: 512_000,
    });
    expect(antigravityContextUsage("gemini-3.8-flash-medium", 64_000)).toEqual({
      model: "gemini-3.8-flash-medium", percent: 25, used: 64_000, limit: 256_000,
    });
  } finally {
    if (prevModels === undefined) delete process.env.KLIPRUN_BUN_MODELS; else process.env.KLIPRUN_BUN_MODELS = prevModels;
    if (prevOverrides === undefined) delete process.env.KLIPRUN_BUN_MODEL_LIMITS; else process.env.KLIPRUN_BUN_MODEL_LIMITS = prevOverrides;
  }
});
