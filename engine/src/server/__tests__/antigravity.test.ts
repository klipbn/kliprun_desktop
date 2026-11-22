import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { AntigravityAdapter } from "../antigravity/adapter";
import { parseAntigravityProcesses, parseAntigravityFiles } from "../antigravity/liveness";
import { BoardService } from "../boardService";
import { StatusHistoryStore } from "../history";
import { registerSessionRoute, registerTerminalLinksRoute } from "../routes/api";
import { UsageImporter } from "../usage/importer";
import { parseRecentSessionsQuery } from "../usage/recent";
import { UsageStore } from "../usage/store";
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
