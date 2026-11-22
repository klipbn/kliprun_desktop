import { afterEach, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardService } from "../boardService";
import { CodexAdapter } from "../codex/adapter";
import { StatusHistoryStore } from "../history";
import { registerBoardRoute, registerSessionRoute, registerTerminalLinksRoute } from "../routes/api";
import { closeAllSSEConnections, registerStreamRoute } from "../routes/stream";
import { Watcher } from "../watcher";
import type { UsageObservation } from "@shared/usage";
import type { BoardPayload, CardPayload } from "@shared/types";
import { UsageStore } from "../usage/store";
import { buildDashboard } from "../usage/aggregate";

const dirs: string[] = [];
const services: BoardService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.stop();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(observe?: (observation: UsageObservation) => void) {
  const home = mkdtempSync(join(tmpdir(), "kliprun-board-")); dirs.push(home);
  const id = "01900000-0000-7000-8000-000000000001";
  const rollout = join(home, `rollout-${id}.jsonl`);
  const db = new Database(join(home, "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, cwd TEXT, title TEXT, source TEXT, rollout_path TEXT, updated_at INTEGER, archived INTEGER)");
  db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?)").run(id, home, "Codex fixture", "cli", rollout, Date.now() / 1000, 0);
  db.close();
  const event = (type: string) => JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg", payload: { type } }) + "\n";
  writeFileSync(rollout, event("task_started"));
  const codex = new CodexAdapter(home, join(home, "hermes"));
  codex.setProcesses([{ pid: "10", cwd: home, rollouts: [rollout] }]);
  const opencode: CardPayload = { ...codex.cards(Date.now())[0], source: "opencode", session_id: "ses_test", title: "OpenCode fixture", agent: { name: "build" } };
  const board: BoardPayload = { columns: { attention: { title: "Needs attention", count: 0, cards: [] },
    running: { title: "Running", count: 1, cards: [opencode] }, idle: { title: "IDLE", count: 0, cards: [] } },
    agents: [{ name: "build", working: true, on_board: true }], agent_stats: { working: 1, resting: 0 }, project_count: 1, generated_at: 0 };
  const engine = { rebuild: (_now: number) => {}, board: (_now: number) => board,
    historyCards: () => [{ sessionId: "ses_test", directory: home, column: "running" }],
    setTuiLiveness: () => false, sessionDirectory: () => home, detail: () => ({ messages: [], models: [] }) };
  const service = new BoardService({ codex, history: new StatusHistoryStore(":memory:"), engine, observe }); services.push(service);
  const app = new Hono(); registerBoardRoute(app, service); registerSessionRoute(app, service); registerTerminalLinksRoute(app, service);
  return { app, service, codex, home, rollout, event, engine, id: `codex:${id}` };
}

test("session details expose the live branch and its browser URL", async () => {
  const { app, home, id } = fixture();
  Bun.spawnSync(["git", "init", "-q", home]);
  Bun.spawnSync(["git", "-C", home, "config", "remote.origin.url", "git@github.com:demo/project.git"]);
  writeFileSync(join(home, ".git", "HEAD"), "ref: refs/heads/feature/details\n");
  const detail = await (await app.request(`/api/session/${id}`)).json();
  expect(detail).toMatchObject({ branch: "feature/details", repository_url: "https://github.com/demo/project/tree/feature%2Fdetails" });
  writeFileSync(join(home, ".git", "HEAD"), "ref: refs/heads/main\n");
  expect(await (await app.request(`/api/session/${id}`)).json()).toMatchObject({ branch: "main", repository_url: "https://github.com/demo/project/tree/main" });
});

test("Codex children reach the board and history with parent links but without terminal ownership", () => {
  const observations: UsageObservation[] = [];
  const { service, home, event, id } = fixture(value => observations.push(value));
  const childId = "01900000-0000-7000-8000-000000000002";
  const path = join(home, `rollout-${childId}.jsonl`);
  writeFileSync(path, event("task_started"));
  const db = new Database(join(home, "state_5.sqlite"));
  db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?)").run(childId, home, "Child fixture",
    JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: id.slice(6), depth: 1 } } }), path, Date.now() / 1000, 0);
  db.close();
  const board = service.getBoard().data;
  expect(board.columns.running.count).toBe(3);
  expect(board.columns.running.cards.find(card => card.session_id === id)).toMatchObject({ subagent_count: 1,
    children: [{ session_id: `codex:${childId}`, parent_id: id }] });
  expect(service.terminalLinks()).toEqual([{ session_id: id, pid: 10 }]);
  expect(observations.at(-1)?.cards).toContainEqual(expect.objectContaining({ session_id: `codex:${childId}`, parent_id: id }));
  appendFileSync(path, event("task_complete"));
  service.invalidate();
  expect(service.getBoard().data.columns.running.count).toBe(2);
  expect(observations.at(-1)?.cards).toContainEqual(expect.objectContaining({ session_id: `codex:${childId}`, parent_id: id }));
  expect(service.history.get(`codex:${childId}`, Date.now()).some(interval => interval.column === "idle")).toBe(true);
});

test("native title observations validate process generation and update terminal links", async () => {
  const { app, codex, home, id } = fixture();
  codex.setProcesses([{ pid: "10", startedAt: "generation-1", cwd: home, rollouts: [] }]);
  const report = (prefix: unknown, generation = "generation-1") => app.request("/api/codex/terminal-observation", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pid: 10, generation, session_prefix: prefix }),
  });
  expect((await report(id.slice(6), "stale")).status).toBe(409);
  expect((await report("short")).status).toBe(400);
  expect((await report(id.slice(6))).status).toBe(200);
  const payload = await (await app.request("/api/terminal-links")).json() as { links: unknown[]; codex_terminals: unknown[] };
  expect(payload.links).toContainEqual({ session_id: id, pid: 10 });
  expect(payload.codex_terminals).toEqual([{ pid: 10, generation: "generation-1" }]);
  expect((await report(null)).status).toBe(200);
  const cleared = await (await app.request("/api/terminal-links")).json() as { links: unknown[] };
  expect(cleared.links).not.toContainEqual({ session_id: id, pid: 10 });
});

test("a Codex approval prompt reported by its terminal moves the card to Attention and back", async () => {
  const { app, service, codex, home, id } = fixture();
  codex.setProcesses([{ pid: "10", startedAt: "generation-1", cwd: home, rollouts: [] }]);
  const report = (extra: Record<string, unknown>) => app.request("/api/codex/terminal-observation", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pid: 10, generation: "generation-1", session_prefix: id.slice(6), ...extra }),
  });
  const card = () => [...service.getBoard().data.columns.attention.cards, ...service.getBoard().data.columns.running.cards]
    .find(row => row.session_id === id);
  expect((await report({})).status).toBe(200);
  expect(card()).toMatchObject({ column: "running", stage: "Working" });

  // Malformed states are rejected without changing the card.
  for (const invalid of [{ run_state: "waiting", run_state_since: Date.now() }, { run_state: "blocked" },
    { run_state: "blocked", run_state_since: Date.now(), run_kind: "Permission!" }, { run_state: "blocked", run_state_since: Date.now() + 3_600_000 }]) {
    expect((await report(invalid)).status).toBe(400);
  }
  expect(card()).toMatchObject({ column: "running" });

  const blockedAt = Date.now();
  expect((await report({ run_state: "blocked", run_kind: "permission", run_state_since: blockedAt })).status).toBe(200);
  expect(card()).toMatchObject({ column: "attention", stage: "Waiting for permission", stage_since: blockedAt,
    reason: "Codex is waiting for approval in its terminal." });

  expect((await report({ run_state: "working", run_kind: null, run_state_since: blockedAt + 1 })).status).toBe(200);
  expect(card()).toMatchObject({ column: "running", stage: "Working" });
});

test("Running keeps arrival order across events and appends entering cards", () => {
  const { service, engine } = fixture();
  const column = engine.board(0).columns.running;
  const original = column.cards[0];
  const second = { ...original, session_id: "ses_second", last_event_at: 0 };
  column.cards = [original, second];
  const firstOrder = service.getBoard().data.columns.running.cards.map(card => card.session_id);
  second.last_event_at = Date.now() + 10000;
  column.cards.reverse(); service.invalidate();
  expect(service.getBoard().data.columns.running.cards.map(card => card.session_id)).toEqual(firstOrder);
  column.cards.unshift({ ...original, session_id: "ses_new", last_event_at: Date.now() + 20000 });
  service.invalidate();
  expect(service.getBoard().data.columns.running.cards.map(card => card.session_id)).toEqual([...firstOrder, "ses_new"]);
  column.cards = column.cards.filter(card => card.session_id !== "ses_second"); service.invalidate(); service.getBoard();
  column.cards.unshift(second); service.invalidate();
  expect(service.getBoard().data.columns.running.cards.at(-1)!.session_id).toBe("ses_second");
});

test("historical Codex details remain available after the terminal exits", () => {
  const { service, codex, id, home } = fixture();
  service.getBoard(); codex.setProcesses([]); service.invalidate();
  expect(service.getSessionDetail(id)).toMatchObject({ exists: true, title: "Codex fixture", directory: home });
});

test("explicit terminal chat selection resolves one card without recording placeholder statistics", async () => {
  const observations: UsageObservation[] = [];
  const { app, service, home, rollout, id } = fixture(value => observations.push(value));
  const second = "01900000-0000-7000-8000-000000000002";
  const db = new Database(join(home, "state_5.sqlite"));
  db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?)").run(second, home, "Other chat", "cli", rollout, Date.now() / 1000, 0);
  db.close();
  service.codex.setProcesses([{ pid: "10", cwd: home, rollouts: [], daemonSessionIds: [id.slice(6), second] }]);
  service.invalidate();
  const unresolved = service.getBoard().data.columns.idle.cards[0];
  expect(unresolved.terminal?.session_id).toBe(null);
  const select = (payload: unknown) => app.request("/api/codex/terminal-session", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  expect((await select({ pid: 10, generation: "", session_id: id })).status).toBe(200);
  expect(service.getBoard().data.columns.running.cards.map(card => card.session_id)).toEqual(["ses_test", id]);
  expect(service.terminalLinks()).toContainEqual({ session_id: id, pid: 10 });
  expect(service.history.get(unresolved.session_id, Date.now())).toEqual([]);
  expect(observations.flatMap(value => value.cards).some(card => card.session_id === unresolved.session_id)).toBe(false);
  expect((await select({ pid: 10, generation: "old-process", session_id: id })).status).toBe(409);
  expect((await select({ pid: 999, generation: "", session_id: id })).status).toBe(409);
  expect((await select({ pid: 10, generation: "", session_id: "codex:../invalid" })).status).toBe(400);
  expect((await select({ pid: 10, generation: "" })).status).toBe(400);
  expect((await select({ pid: 10, generation: "", session_id: null })).status).toBe(200);
  expect(service.getBoard().data.columns.idle.cards[0].terminal?.session_id).toBe(null);
});

test("combined API counts both sources, serves namespaced details, updates ETag and history", async () => {
  const { app, service, rollout, event, id } = fixture();
  const response = await app.request("/api/board");
  expect(response.status).toBe(200);
  const board = await response.json() as BoardPayload;
  expect(board.columns.running.count).toBe(2);
  expect(board.project_count).toBe(1);
  expect(board.agent_stats.working).toBe(2);
  const tag = response.headers.get("etag")!;
  expect((await app.request("/api/board", { headers: { "If-None-Match": tag } })).status).toBe(304);
  service.invalidate();
  expect((await app.request("/api/board", { headers: { "If-None-Match": tag } })).status).toBe(304);
  appendFileSync(rollout, event("task_complete")); service.invalidate();
  const changed = await app.request("/api/board", { headers: { "If-None-Match": tag } });
  expect(changed.status).toBe(200);
  expect((await changed.json() as BoardPayload).columns.idle.cards[0].session_id).toBe(id);
  const detail = await app.request(`/api/session/${encodeURIComponent(id)}`);
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ source: "codex", exists: true,
    kanban_history: [{ column: "running", current: false }, { column: "idle", current: true }] });
  expect((await app.request(`/api/session/${encodeURIComponent("codex:../invalid")}`)).status).toBe(400);
});

test("Codex card links to its sole CLI process when the shared daemon owns the session files", () => {
  const { service, codex, home, id } = fixture();
  codex.setProcesses([{ pid: "10", cwd: home, rollouts: [] }]);
  service.invalidate();
  expect(service.terminalLinks()).toContainEqual({ session_id: id, pid: 10 });
  codex.setProcesses([
    { pid: "10", cwd: home, rollouts: [] },
    { pid: "11", cwd: home, rollouts: [] },
  ]);
  service.invalidate();
  expect(service.terminalLinks()).not.toContainEqual({ session_id: id, pid: 10 });
});

test("async Codex questions update the board API and keep attention until a user reply", async () => {
  const at = Date.parse("2026-10-18T09:00:00Z");
  setSystemTime(at);
  try {
    const { app, service, rollout, id } = fixture();
    const initial = await app.request("/api/board");
    const initialTag = initial.headers.get("etag")!;
    const append = (type: string, payload: Record<string, unknown>, offset: number) => {
      appendFileSync(rollout, JSON.stringify({ timestamp: new Date(at + offset).toISOString(), type, payload }) + "\n");
      setSystemTime(at + offset); service.invalidate();
    };
    append("response_item", { type: "function_call", name: "request_user_input_async", call_id: "q" }, 1000);
    append("response_item", { type: "function_call_output", call_id: "q", output: '{"accepted":true}' }, 2000);
    const waiting = await app.request("/api/board", { headers: { "If-None-Match": initialTag } });
    expect(waiting.status).toBe(200);
    const card = (await waiting.json() as BoardPayload).columns.attention.cards[0];
    expect(card).toMatchObject({ session_id: id, column: "attention", stage: "Waiting for input", stage_since: at + 1000, running_since: null });
    append("event_msg", { type: "task_complete" }, 3000);
    expect(service.getBoard().data.columns.attention.cards[0]).toMatchObject({ session_id: id, stage_since: at + 1000, finished_at: null });
    append("event_msg", { type: "task_started" }, 4000);
    append("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Proceed" }] }, 5000);
    const resumed = await app.request("/api/board", { headers: { "If-None-Match": waiting.headers.get("etag")! } });
    expect(resumed.status).toBe(200);
    const board = await resumed.json() as BoardPayload;
    expect(board.columns.attention.count).toBe(0);
    expect(board.columns.running.cards.find(card => card.session_id === id)).toMatchObject({ stage: "Working", stage_since: at + 5000 });
  } finally { setSystemTime(); }
});

test("Hermes waiting changes the API ETag and excludes the wait from observed Running statistics", async () => {
  const at = Date.parse("2026-10-11T18:20:00Z");
  const observed: UsageObservation[] = [];
  setSystemTime(at);
  try {
    const { app, service, home, id } = fixture(value => observed.push(value));
    const response = await app.request("/api/board");
    const tag = response.headers.get("etag")!;
    const base = join(home, "hermes");
    mkdirSync(join(base, "sessions"), { recursive: true });
    const path = join(base, "sessions", `${createHash("sha256").update(id.slice(6)).digest("hex")}.json`);
    const update = (status: string, time: number) => {
      const iso = new Date(time).toISOString();
      writeFileSync(join(base, "watcher.json"), JSON.stringify({ heartbeatAt: iso, daemon: { connected: true, checkedAt: iso } }));
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, source: "codex", sessionID: id.slice(6), directory: home,
        status, updatedAt: iso, waitingSince: status === "waiting" ? new Date(at + 1000).toISOString() : null,
        active: { id: "turn-1" }, daemon: { observedAt: iso } }));
      setSystemTime(time); service.invalidate();
    };
    update("waiting", at + 1000);
    const waiting = await app.request("/api/board", { headers: { "If-None-Match": tag } });
    expect(waiting.status).toBe(200);
    expect((await waiting.json() as BoardPayload).columns.attention.cards[0].session_id).toBe(id);
    const waitingTag = waiting.headers.get("etag")!;
    update("waiting", at + 20_000);
    expect((await app.request("/api/board", { headers: { "If-None-Match": waitingTag } })).status).toBe(304);
    update("busy", at + 21_000);
    expect((await app.request("/api/board", { headers: { "If-None-Match": waitingTag } })).status).toBe(200);
    setSystemTime(at + 22_000); service.invalidate(); service.getBoard();
    expect(service.history.get(id, at + 22_000)).toMatchObject([
      { column: "running", duration_ms: 1000, current: false },
      { column: "attention", duration_ms: 20_000, current: false },
      { column: "running", duration_ms: 1000, current: true },
    ]);
    const usage = new UsageStore(":memory:");
    try {
      observed.forEach(value => usage.observe(value));
      const data = buildDashboard(usage.dataset(), { from: at, to: at + 22_000, timezone: "UTC", sources: ["codex"],
        agents: [], models: [], projects: [], role: "all", granularity: "day" }, at + 22_000);
      expect(data.summary.running_ms).toBe(2000);
      expect(data.summary.active_ms).toBe(2000);
    } finally { usage.close(); }
  } finally { setSystemTime(); }
});

test("Codex disappearance closes its observed interval without removing OpenCode", async () => {
  const { service, codex, id } = fixture();
  service.getBoard(); codex.setProcesses([]); service.invalidate();
  expect(service.getBoard().data.columns.running.count).toBe(1);
  expect(service.history.get(id, Date.now())[0].current).toBe(false);
});

test("failed Codex scan preserves cards and history until a successful scan confirms exit", async () => {
  const { engine, codex, home, rollout, id } = fixture();
  let fail = false;
  let exited = false;
  const service = new BoardService({ engine, codex, history: new StatusHistoryStore(":memory:"),
    scanLiveness: async () => ({ directories: new Set([home]), sessionIds: new Set(["ses_test"]),
      waitingIds: new Set(), busyIds: new Set(), fallbackDirectories: new Set(), sessionDirectories: new Map() }),
    scanClaude: async () => [],
    scanAntigravity: async () => [],
    scanCodex: async () => {
      if (fail) throw new Error("CLI process scan unavailable");
      return exited ? [] : [{ pid: "10", cwd: home, rollouts: [rollout] }];
    },
  });
  services.push(service);
  await service.refreshLivenessNow();
  const initial = service.getBoard();
  expect(initial.data.columns.running.count).toBe(2);
  fail = true;
  await service.refreshLivenessNow();
  expect(service.getBoard(initial.etag).notModified).toBe(true);
  expect(service.history.get(id, Date.now()).at(-1)?.current).toBe(true);
  expect(service.codexDiagnostics()).toContain("Codex CLI process scan unavailable");
  fail = false;
  await service.refreshLivenessNow();
  expect(service.getBoard().data.columns.running.count).toBe(2);
  expect(service.codexDiagnostics()).not.toContain("Codex CLI process scan unavailable");
  exited = true;
  await service.refreshLivenessNow();
  expect(service.getBoard().data.columns.running.cards.map(card => card.session_id)).toEqual(["ses_test"]);
  expect(service.history.get(id, Date.now()).at(-1)?.current).toBe(false);
});

test("Hermes status replacement pushes SSE and refreshes the board without a journal change", async () => {
  const { app, service, home, id } = fixture();
  const base = join(home, "hermes");
  const sessions = join(base, "sessions");
  mkdirSync(sessions, { recursive: true });
  service.getBoard();
  const watcher = new Watcher(join(home, "missing.db"), join(home, "missing-opencode-hermes"), () => service.codex.watchPaths());
  registerStreamRoute(app, watcher, service);
  watcher.start();
  const stream = await app.request("/api/stream");
  const reader = stream.body!.getReader();
  let timeout: Timer | undefined;
  try {
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("event: connected");
    const iso = new Date().toISOString();
    writeFileSync(join(base, "watcher.json"), JSON.stringify({ heartbeatAt: iso, daemon: { connected: true, checkedAt: iso } }));
    const temporary = join(sessions, "state.tmp");
    writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, source: "codex", sessionID: id.slice(6), directory: home,
      status: "waiting", updatedAt: iso, waitingSince: iso, daemon: { observedAt: iso } }));
    renameSync(temporary, join(sessions, `${createHash("sha256").update(id.slice(6)).digest("hex")}.json`));
    const update = await Promise.race([reader.read(), new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("No Hermes SSE update")), 2000);
    })]);
    expect(new TextDecoder().decode(update.value)).toContain("event: board-update");
    expect((await (await app.request("/api/board")).json() as BoardPayload).columns.attention.cards[0].session_id).toBe(id);
  } finally {
    clearTimeout(timeout); closeAllSSEConnections(); await reader.cancel(); watcher.stop();
  }
});

test("unavailable Codex storage leaves OpenCode usable", () => {
  const { service, home } = fixture();
  rmSync(join(home, "state_5.sqlite"));
  expect(service.getBoard().data.columns.running.cards.map(c => c.source)).toEqual(["opencode"]);
  expect(service.getBoard().data.columns.idle.cards[0]?.terminal?.session_id).toBe(null);
  expect(service.codex.diagnostics.length).toBeGreaterThan(0);
});

test("failing OpenCode rebuild leaves Codex usable", () => {
  const { service, engine } = fixture();
  engine.rebuild = () => { throw new Error("fixture failure"); };
  service.invalidate();
  expect(service.getBoard().data.columns.running.cards.map(c => c.source)).toContain("codex");
});

test("liveness sampling records Running without browser requests and publishes raw observations", async () => {
  const { engine, home, codex } = fixture();
  const observed: UsageObservation[] = [];
  const history = new StatusHistoryStore(":memory:");
  const service = new BoardService({ engine, codex, history, observe: value => observed.push(value),
    scanLiveness: async () => ({ directories: new Set([home]), sessionIds: new Set(["ses_test"]), waitingIds: new Set(), busyIds: new Set(), fallbackDirectories: new Set(), sessionDirectories: new Map() }),
    scanCodex: async () => [],
  });
  services.push(service);
  await service.refreshLivenessNow();
  expect(history.get("ses_test", Date.now())[0].column).toBe("running");
  expect(observed[0].intervals[0]).toMatchObject({ session_id: "ses_test", column_name: "running" });
});
