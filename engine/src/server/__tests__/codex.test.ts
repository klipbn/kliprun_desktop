import { STALE_STREAM_MS } from "@shared/constants";
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexAdapter } from "../codex/adapter";
import { parseCliProcesses, parseDaemonProcesses, parseCodexFiles, matchCliSessions, type CliProcess } from "../codex/liveness";
import { RolloutReader } from "../codex/rollout";
import { CodexStorage, type CodexThread } from "../codex/storage";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function temp() { const dir = mkdtempSync(join(tmpdir(), "kliprun-codex-")); dirs.push(dir); return dir; }
const id = "01900000-0000-7000-8000-000000000001";
const t = 1_800_000_000_000;
function event(type: string, payload: Record<string, unknown>, at = t) {
  return JSON.stringify({ timestamp: new Date(at).toISOString(), type, payload }) + "\n";
}
function thread(overrides: Partial<CodexThread> = {}): CodexThread {
  return { id, cwd: "/project", title: "CLI task", source: "cli", rollout_path: `/logs/rollout-${overrides.id ?? id}.jsonl`,
    updated_at: t / 1000, model: null, ...overrides };
}
function cli(pid = "10"): CliProcess { return { pid, cwd: "/project", rollouts: [] }; }

describe("Codex CLI membership", () => {
  test("title observations distinguish two terminals using one daemon in the same directory", () => {
    const dir = temp(); const { db } = database(dir);
    const first = "01900000-0000-7000-8000-111110000001";
    const second = "01900000-0000-7000-8000-222220000002";
    for (const key of [first, second]) db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)")
      .run(key, "/project", key, "cli", join(dir, `${key}.jsonl`), t / 1000, 0, null);
    db.close();
    const adapter = new CodexAdapter(dir);
    adapter.setProcesses([cli("10"), cli("11")].map(p => ({ ...p, startedAt: "generation-1", daemonSessionIds: [first, second] })));
    adapter.cards(t);
    expect(adapter.terminalLinks()).toEqual([]);
    expect(adapter.observeTerminalSession(10, first.slice(0, 29), "generation-1")).toBe(true);
    expect(adapter.observeTerminalSession(11, second.slice(0, 29), "generation-1")).toBe(true);
    expect(adapter.cards(t).map(card => card.session_id)).toEqual([`codex:${first}`, `codex:${second}`]);
    expect(adapter.terminalLinks()).toEqual([{ session_id: `codex:${first}`, pid: 10 }, { session_id: `codex:${second}`, pid: 11 }]);
    adapter.close();
  });
  test("colliding title prefixes clear an old link instead of choosing a historical chat", () => {
    const dir = temp(); const { db } = database(dir);
    const first = "01900000-0000-7000-8000-000000000001";
    const second = "01900000-0000-7000-8000-000000000002";
    for (const key of [first, second]) db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)")
      .run(key, "/project", key, "cli", join(dir, `${key}.jsonl`), t / 1000, 0, null);
    db.close();
    const adapter = new CodexAdapter(dir);
    adapter.setProcesses([{ ...cli(), startedAt: "generation-1", writerSessionIds: [first] }]);
    adapter.cards(t);
    expect(adapter.observeTerminalSession(10, first, "generation-1")).toBe(true);
    expect(adapter.observeTerminalSession(10, first.slice(0, 29), "generation-1")).toBe(false);
    expect(adapter.cards(t)[0].terminal?.session_id).toBe(null);
    expect(adapter.terminalLinks()).toEqual([]);
    adapter.close();
  });
  test("terminal title observations follow the displayed chat despite retained writer files", () => {
    const dir = temp(); const { db } = database(dir);
    const first = "01900000-0000-7000-8000-111110000001";
    const second = "01900000-0000-7000-8000-222220000002";
    for (const key of [first, second]) {
      db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(key, "/project", key, "cli", join(dir, `${key}.jsonl`), t / 1000, 0, null);
    }
    db.close();
    const adapter = new CodexAdapter(dir);
    const process = { ...cli(), startedAt: "generation-1", writerSessionIds: [first, second] };
    adapter.setProcesses([process]); adapter.cards(t);
    expect(adapter.observeTerminalSession(10, first.slice(0, 29), "generation-1")).toBe(true);
    expect(adapter.cards(t).map(card => card.session_id)).toEqual([`codex:${first}`]);
    expect(adapter.observeTerminalSession(10, second.slice(0, 29), "generation-1")).toBe(true);
    expect(adapter.cards(t).map(card => card.session_id)).toEqual([`codex:${second}`]);
    adapter.setProcesses([process]);
    expect(adapter.cards(t).map(card => card.session_id)).toEqual([`codex:${second}`]);
    expect(adapter.observeTerminalSession(10, null, "generation-1")).toBe(true);
    expect(adapter.cards(t)[0].terminal?.session_id).toBe(null);
    expect(adapter.observeTerminalSession(10, first, "generation-0")).toBe(false);
    adapter.setProcesses([{ ...process, startedAt: "generation-2" }]);
    expect(adapter.cards(t)[0].terminal?.session_id).toBe(null);
    adapter.close();
  });
  test("keeps both daemon-backed windows in one directory without choosing historical sessions", () => {
    const processes = [cli(), cli("11")].map(process => ({ ...process, daemonSessionIds: [id, "second"] }));
    const candidates = [thread({ id: "old" }), thread({ source: "vscode", originator: "codex-tui" }),
      thread({ id: "second", source: "vscode", originator: "codex-tui" })];
    const match = matchCliSessions(processes, candidates);
    expect(match.threads.map(row => row.id)).toEqual([id, "second"]);
    expect(match.diagnostics).toEqual([]);
    // Closing a window and unloading its thread leaves the other card visible.
    expect(matchCliSessions([{ ...processes[0], daemonSessionIds: [id] }], candidates).threads.map(row => row.id)).toEqual([id]);
  });
  test("keeps terminal links unresolved when daemon-loaded sessions and windows differ", () => {
    const candidates = [thread(), thread({ id: "second" }), thread({ id: "third" })];
    for (const loadedIds of [[id], [id, "second", "third"]]) {
      const processes = [cli(), cli("11")].map(process => ({ ...process, daemonSessionIds: loadedIds }));
      const match = matchCliSessions(processes, candidates);
      expect(match.threads).toEqual([]);
      expect(match.diagnostics).toHaveLength(2);
    }
    // Matching counts alone do not replace live descriptor evidence for each window.
    expect(matchCliSessions([{ ...cli(), daemonSessionIds: [id, "second"] }, cli("11")], candidates).threads).toEqual([]);
    expect(matchCliSessions([cli(), cli("11")], candidates.slice(0, 2)).threads).toEqual([]);
  });
  test("reserves exact CLI matches before resolving other windows regardless of process order", () => {
    const exact = { ...cli(), writerSessionIds: [id], daemonSessionIds: [id, "second"] };
    const shared = { ...cli("11"), daemonSessionIds: [id, "second"] };
    const candidates = [thread(), thread({ id: "second" }), thread({ id: "old" })];
    for (const processes of [[exact, shared], [shared, exact]]) {
      const match = matchCliSessions(processes, candidates);
      expect(match.threads.map(row => row.id)).toEqual([id, "second"]);
      expect(match.diagnostics).toEqual([]);
    }
    // The directly matched session must not also account for another terminal.
    const match = matchCliSessions([exact, { ...shared, daemonSessionIds: [id] }], candidates);
    expect(match.threads.map(row => row.id)).toEqual([id]);
    expect(match.diagnostics).toHaveLength(1);
  });
  test("selects the single daemon-loaded CLI session instead of hiding a resumed window", () => {
    const process = { ...cli(), daemonSessionIds: [id] };
    const candidates = [thread({ id: "old", updated_at: t + 100 }), thread()];
    expect(matchCliSessions([process], candidates).threads.map(row => row.id)).toEqual([id]);
    expect(matchCliSessions([cli()], candidates).threads).toEqual([]);
    expect(matchCliSessions([{ ...process, daemonSessionIds: ["old", id] }], candidates).threads).toEqual([]);
    expect(matchCliSessions([process, { ...process, pid: "11" }], candidates).threads).toEqual([]);
    expect(matchCliSessions([process], [thread({ source: "vscode", originator: "codex-desktop" }), candidates[0], thread({ id: "older" })]).threads).toEqual([]);
  });
  test("an exact CLI writer file takes precedence over shared-daemon candidates", () => {
    const process = { ...cli(), writerSessionIds: [id], daemonSessionIds: ["other"] };
    expect(matchCliSessions([process, cli("11")], [thread(), thread({ id: "other" })]).threads.map(row => row.id)).toEqual([id]);
  });
  test("uses only live Codex owners and the configured home's writer files", () => {
    const ps = "10 ttys001 /opt/codex resume\n20 ?? /opt/codex app-server --listen unix:// --managed-daemon\n21 ?? /opt/codex app-server --listen stdio://\n22 ?? /opt/other app-server --managed-daemon\n";
    expect(parseDaemonProcesses(ps)).toEqual(["20"]);
    const files = `p10\nfcwd\nn/project\np20\nf31\nn/codex-home/thread-writer-locks/${id}.lock\nf32\nn/another-home/thread-writer-locks/01900000-0000-7000-8000-000000000002.lock\np22\nf1\nn/codex-home/thread-writer-locks/01900000-0000-7000-8000-000000000003.lock\n`;
    const processes = parseCodexFiles(files, ["10"], ["20"], "/codex-home");
    expect(processes).toHaveLength(1);
    expect(processes[0]).toMatchObject({ pid: "10", daemonSessionIds: [id] });
    expect(parseCodexFiles("p10\nfcwd\nn/project\n", ["10"], ["20"], "/codex-home")[0].daemonSessionIds).toEqual([]);
  });
  test("recognizes daemon-backed TUI sessions without treating desktop sessions as CLI", () => {
    const tui = thread({ source: "vscode", originator: "codex-tui" });
    expect(matchCliSessions([cli()], [tui]).threads.map(row => row.id)).toEqual([id]);
    expect(matchCliSessions([cli()], [thread({ source: "vscode", originator: "codex-desktop" })]).threads).toEqual([]);
    expect(matchCliSessions([cli()], [tui, thread({ id: "second", source: "vscode", originator: "codex-tui" })]).threads).toEqual([]);
  });
  test("matches a daemon-backed code-mode thread persisted as codex_hermes_monitor", () => {
    const hermes = thread({ source: "vscode", originator: "codex_hermes_monitor" });
    const stale = [thread({ id: "old-1", source: "vscode", originator: "codex-tui" }), thread({ id: "old-2", source: "vscode", originator: "codex-tui" })];
    const process = { ...cli(), daemonSessionIds: [id, "phantom"] };
    const match = matchCliSessions([process], [hermes, ...stale]);
    expect(match.threads.map(row => row.id)).toEqual([id]);
    expect(match.diagnostics).toEqual([]);
    // Without the daemon-held lock nothing ties the terminal to the hermes thread.
    expect(matchCliSessions([cli()], [hermes, ...stale]).threads).toEqual([]);
  });
  test("excludes daemons, exec, other programs and processes without a terminal", () => {
    const ps = "10 ttys001 /opt/bin/codex --model test\n11 ?? /opt/bin/codex app-server\n12 ttys002 /opt/bin/codex exec hi\n13 ttys003 /opt/bin/opencode\n14 ttys004 /opt/bin/codex resume --last\n15 ttys005 /opt/bin/codex --config x=y mcp-server\n";
    expect(parseCliProcesses(ps)).toEqual(["10", "14"]);
  });
  test("matches the open rollout, not the latest unrelated session in the directory", () => {
    const process = { ...cli(), rollouts: [thread().rollout_path] };
    const result = matchCliSessions([process], [thread(), thread({ id: "other", updated_at: t })]);
    expect(result.threads.map(x => x.id)).toEqual([id]);
  });
  test("uses only an unambiguous CLI fallback; rejects app sessions and duplicate terminals", () => {
    expect(matchCliSessions([cli()], [thread()]).threads).toHaveLength(1);
    expect(matchCliSessions([cli()], [thread({ source: "vscode" })]).threads).toHaveLength(0);
    const ambiguous = matchCliSessions([cli()], [thread(), thread({ id: "other" })]);
    expect(ambiguous.threads).toHaveLength(0);
    expect(ambiguous.diagnostics.length).toBeGreaterThan(0);
    expect(matchCliSessions([cli(), cli("11")], [thread()]).threads).toHaveLength(0);
    expect(matchCliSessions([], [thread()]).threads).toHaveLength(0);
  });
});

describe("Codex rollout state", () => {
  test("bounds initial history and skips oversized JSON records while keeping later events", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("response_item", { type: "message", role: "assistant", content: [{ text: "x".repeat(5 * 1024 * 1024) }] }) +
      event("event_msg", { type: "task_started", turn_id: "new" }) +
      event("event_msg", { type: "task_complete", turn_id: "old" }));
    expect(new RolloutReader().read(path, t)).toMatchObject({ column: "running", messages: [], finishedAt: null });
  });
  test("does not reuse the previous model's context bar when the model changes", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("turn_context", { model: "first" }) +
      event("event_msg", { type: "token_count", info: { model_context_window: 10000, last_token_usage: { total_tokens: 2500 } } }));
    const reader = new RolloutReader();
    expect(reader.read(path, t).context?.model).toBe("first");
    appendFileSync(path, event("turn_context", { model: "second" }, t + 1));
    expect(reader.read(path, t + 1, "first").context).toBeNull();
  });
  test("summarizes recorded usage by model without counting repeated cumulative snapshots", () => {
    const path = join(temp(), "session.jsonl");
    const first = { input_tokens: 100, cached_input_tokens: 40, cache_write_input_tokens: 3,
      output_tokens: 20, reasoning_output_tokens: 5, total_tokens: 120 };
    const second = { input_tokens: 130, cached_input_tokens: 50, cache_write_input_tokens: 4,
      output_tokens: 27, reasoning_output_tokens: 7, total_tokens: 157 };
    writeFileSync(path, event("turn_context", { model: "first" }) +
      event("event_msg", { type: "token_count", info: { total_token_usage: first, last_token_usage: first } }, t + 1) +
      event("event_msg", { type: "token_count", info: { total_token_usage: first, last_token_usage: first } }, t + 2) +
      event("turn_context", { model: "second" }, t + 3) +
      event("event_msg", { type: "token_count", info: { total_token_usage: second,
        last_token_usage: { input_tokens: 30, cached_input_tokens: 10, cache_write_input_tokens: 1,
          output_tokens: 7, reasoning_output_tokens: 2, total_tokens: 37 } } }, t + 4));
    const state = new RolloutReader().read(path, t + 4);
    expect(state.models).toEqual([
      { model: "first", turns: 1, cost: null, tokens: { input: 100, output: 20, reasoning: 5,
        cache_read: 40, cache_write: 3, total: 120 } },
      { model: "second", turns: 1, cost: null, tokens: { input: 30, output: 7, reasoning: 2,
        cache_read: 10, cache_write: 1, total: 37 } },
    ]);
  });
  test("uses only the last recorded usage when the initial journal read starts in a bounded tail", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "ignored", text: "x".repeat(4 * 1024 * 1024) }) +
      event("turn_context", { model: "tail-model" }) +
      event("event_msg", { type: "token_count", info: {
        total_token_usage: { input_tokens: 9000, output_tokens: 1000, total_tokens: 10000 },
        last_token_usage: { input_tokens: 90, output_tokens: 10, total_tokens: 100 },
      } }));
    expect(new RolloutReader().read(path, t).models).toEqual([
      { model: "tail-model", turns: 1, cost: null, tokens: { input: 90, output: 10, reasoning: 0,
        cache_read: 0, cache_write: 0, total: 100 } },
    ]);
  });
  test("confirmed unanswered questions remain attention even after a long wait", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "task_started" }) + event("response_item", { type: "function_call", name: "request_user_input", call_id: "q" }));
    expect(new RolloutReader().read(path, t + 60 * 60_000).column).toBe("attention");
  });
  test.each(["request_user_input_async", "functions.request_user_input_async"])("%s waits for a user reply rather than the tool acknowledgement", name => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "task_started", turn_id: "a" }) +
      event("response_item", { type: "function_call", name, call_id: "q" }, t + 1));
    const reader = new RolloutReader();
    expect(reader.read(path, t + 1)).toMatchObject({ column: "attention", stage: "Waiting for input", since: t + 1 });
    appendFileSync(path, event("response_item", { type: "function_call_output", call_id: "q", output: '{"accepted":true}' }, t + 2) +
      event("response_item", { type: "function_call", name: "exec_command", call_id: "cmd" }, t + 3) +
      event("response_item", { type: "function_call_output", call_id: "cmd", output: "done" }, t + 4));
    expect(reader.read(path, t + 4)).toMatchObject({ column: "attention", since: t + 1 });
    appendFileSync(path, event("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "First option" }] }, t + 5));
    expect(reader.read(path, t + 5)).toMatchObject({ column: "running", stage: "Working", since: t + 5 });
    appendFileSync(path, event("response_item", { type: "function_call", name, call_id: "q2" }, t + 6) +
      event("response_item", { type: "function_call_output", call_id: "q2", output: '{"accepted":true}' }, t + 7) +
      event("event_msg", { type: "task_complete", turn_id: "a" }, t + 8));
    const later = t + 60 * 60_000;
    for (const current of [reader, new RolloutReader()]) {
      expect(current.read(path, later)).toMatchObject({ column: "attention", stage: "Waiting for input", since: t + 6, finishedAt: null });
    }
    appendFileSync(path, event("event_msg", { type: "task_started", turn_id: "b" }, later + 1) +
      event("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Continue" }] }, later + 2));
    expect(reader.read(path, later + 2)).toMatchObject({ column: "running", stage: "Working" });
    appendFileSync(path, event("event_msg", { type: "task_complete", turn_id: "b" }, later + 3));
    expect(reader.read(path, later + 3)).toMatchObject({ column: "idle", stage: "Finished", finishedAt: later + 3 });
  });
  test.each(['{"accepted":false}', "Error: question unavailable"])("an unsuccessful async question does not keep waiting: %s", output => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "task_started" }) +
      event("response_item", { type: "function_call", name: "request_user_input_async", call_id: "q" }, t + 1) +
      event("response_item", { type: "function_call_output", call_id: "q", output }, t + 2));
    expect(new RolloutReader().read(path, t + 2)).toMatchObject({ column: "running", stage: "Working", since: t + 2 });
  });
  test.each(["turn_aborted", "task_failed"])("%s cancels an outstanding async question", type => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "task_started" }) +
      event("response_item", { type: "function_call", name: "request_user_input_async", call_id: "q" }, t + 1) +
      event("response_item", { type: "function_call_output", call_id: "q", output: '{"accepted":true}' }, t + 2) +
      event("event_msg", { type }, t + 3));
    expect(new RolloutReader().read(path, t + 3)).toMatchObject({ column: "idle", stage: type === "task_failed" ? "Error" : "Interrupted" });
  });
  test("a failed async question leaves other questions waiting until a user event", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "task_started" }) +
      event("response_item", { type: "custom_tool_call", name: "functions.request_user_input_async", call_id: "first" }, t + 1) +
      event("response_item", { type: "custom_tool_call_output", call_id: "first", output: '{"accepted":true}' }, t + 2) +
      event("response_item", { type: "function_call", name: "request_user_input_async", call_id: "second" }, t + 3) +
      event("response_item", { type: "function_call_output", call_id: "second", output: '{"accepted":false}' }, t + 4));
    const reader = new RolloutReader();
    expect(reader.read(path, t + 4)).toMatchObject({ column: "attention", since: t + 1 });
    appendFileSync(path, event("event_msg", { type: "user_message", message: "Proceed" }, t + 5));
    expect(reader.read(path, t + 5)).toMatchObject({ column: "running", since: t + 5 });
    appendFileSync(path, event("response_item", { type: "function_call", name: "request_user_input_async", call_id: "third" }, t + 6));
    expect(reader.read(path, t + 6).column).toBe("attention");
    writeFileSync(path, event("event_msg", { type: "task_started" }, t + 7));
    expect(reader.read(path, t + 7).column).toBe("running");
  });
  test("tracks start, confirmed question, answer, completion and interruption incrementally", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "task_started", turn_id: "a" }));
    const reader = new RolloutReader();
    expect(reader.read(path, t).column).toBe("running");
    appendFileSync(path, event("response_item", { type: "function_call", name: "request_user_input", call_id: "q" }, t + 1));
    expect(reader.read(path, t + 1).column).toBe("attention");
    appendFileSync(path, event("response_item", { type: "function_call_output", call_id: "q", output: "ok" }, t + 2));
    expect(reader.read(path, t + 2).column).toBe("running");
    appendFileSync(path, event("event_msg", { type: "task_complete", turn_id: "a" }, t + 3));
    expect(reader.read(path, t + 3)).toMatchObject({ column: "idle", stage: "Finished", finishedAt: t + 3 });
    appendFileSync(path, event("event_msg", { type: "task_started", turn_id: "b" }, t + 4) + event("event_msg", { type: "turn_aborted", turn_id: "b" }, t + 5));
    expect(reader.read(path, t + 5)).toMatchObject({ column: "idle", stage: "Interrupted", finishedAt: null });
  });
  test("does not infer completion or permission waiting from silence or a pending command", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("event_msg", { type: "task_started" }) + event("response_item", { type: "function_call", name: "exec_command", call_id: "cmd" }));
    const reader = new RolloutReader();
    expect(reader.read(path, t).column).toBe("running");
    expect(reader.read(path, t + 16 * 60_000)).toMatchObject({ column: "idle", stage: "Status unknown", finishedAt: null });
  });
  test("handles incomplete writes, malformed JSON and truncation without replaying messages", () => {
    const path = join(temp(), "session.jsonl");
    const line = event("response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: "hello" }] });
    writeFileSync(path, "bad JSON\n" + line.slice(0, -2));
    const reader = new RolloutReader();
    expect(reader.read(path, t).messages).toHaveLength(0);
    appendFileSync(path, line.slice(-2));
    expect(reader.read(path, t).messages).toHaveLength(1);
    expect(reader.read(path, t).messages).toHaveLength(1);
    writeFileSync(path, event("event_msg", { type: "task_started" }));
    expect(reader.read(path, t)).toMatchObject({ column: "running", messages: [] });
  });
  test("uses explicit context usage and scrubs message secrets", () => {
    const path = join(temp(), "session.jsonl");
    writeFileSync(path, event("turn_context", { model: "actual-model" }) +
      event("event_msg", { type: "token_count", info: { model_context_window: 10000, last_token_usage: { total_tokens: 2500 }, total_token_usage: { total_tokens: 99000 } } }) +
      event("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "token=secret-value" }] }));
    const state = new RolloutReader().read(path, t);
    expect(state.context).toEqual({ model: "actual-model", percent: 25, used: 2500, limit: 10000 });
    expect(state.messages[0].text).toBe("token=[redacted]");
    expect(state.finishedAt).toBeNull();
  });
});

function database(dir: string) {
  const path = join(dir, "state_5.sqlite");
  const db = new Database(path);
  db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, cwd TEXT, title TEXT, source TEXT, rollout_path TEXT, updated_at INTEGER, archived INTEGER, model TEXT)");
  db.exec("CREATE INDEX idx_threads_archived_cwd ON threads(archived, cwd)");
  return { db, path };
}

describe("Codex terminal run state", () => {
  function approvalFixture() {
    const dir = temp(); const { db } = database(dir);
    const rollout = join(dir, `rollout-${id}.jsonl`);
    // A pending escalated command: the approval prompt itself is never journaled.
    writeFileSync(rollout, event("event_msg", { type: "task_started", turn_id: "turn-1" }, t)
      + event("response_item", { type: "function_call", name: "exec_command", call_id: "call-1",
        arguments: JSON.stringify({ cmd: "curl -sI https://example.com", sandbox_permissions: "require_escalated" }) }, t + 100));
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(id, "/project", "Approval task", "cli", rollout, t / 1000, 0, null);
    db.close();
    const adapter = new CodexAdapter(dir, join(dir, "hermes"));
    adapter.setProcesses([{ ...cli(), startedAt: "generation-1", writerSessionIds: [id] }]);
    adapter.cards(t);
    expect(adapter.observeTerminalSession(10, id, "generation-1")).toBe(true);
    return { adapter, rollout };
  }
  const blocked = (since: number, kind: string | null = "permission") => ({ state: "blocked" as const, kind, since });

  test("a blocked terminal keeps Attention through a silent journal and clears when Codex resumes", () => {
    const { adapter } = approvalFixture();
    expect(adapter.cards(t + 200)[0]).toMatchObject({ column: "running", stage: "Working" });
    adapter.observeTerminalSession(10, id, "generation-1", blocked(t + 150));
    expect(adapter.cards(t + 200)[0]).toMatchObject({ column: "attention", stage: "Waiting for permission", stage_since: t + 150 });
    // Long approvals outlive the journal's stale-stream rule.
    expect(adapter.cards(t + STALE_STREAM_MS + 60_000)[0]).toMatchObject({ column: "attention", stage: "Waiting for permission" });
    adapter.observeTerminalSession(10, id, "generation-1", { state: "working", kind: null, since: t + 5_000 });
    expect(adapter.cards(t + 5_100)[0]).toMatchObject({ column: "running", stage: "Working" });
    // An out-of-order older state is ignored.
    adapter.observeTerminalSession(10, id, "generation-1", blocked(t + 4_000));
    expect(adapter.cards(t + 5_200)[0]).toMatchObject({ column: "running" });
    adapter.close();
  });

  test("other blocking kinds ask for input, and a finished turn or newer journal activity wins", () => {
    const { adapter, rollout } = approvalFixture();
    adapter.observeTerminalSession(10, id, "generation-1", blocked(t + 150, "question"));
    expect(adapter.cards(t + 200)[0]).toMatchObject({ column: "attention", stage: "Waiting for input" });
    // The journal recording the tool call slightly after the prompt does not clear it.
    appendFileSync(rollout, event("event_msg", { type: "token_count", info: {} }, t + 1_000));
    expect(adapter.cards(t + 1_100)[0]).toMatchObject({ column: "attention" });
    // Clearly newer activity means the prompt was answered even if its terminal report was missed.
    appendFileSync(rollout, event("response_item", { type: "function_call_output", call_id: "call-1", output: "ok" }, t + 10_000));
    expect(adapter.cards(t + 10_100)[0]).toMatchObject({ column: "running", stage: "Working" });
    adapter.observeTerminalSession(10, id, "generation-1", blocked(t + 11_000));
    appendFileSync(rollout, event("event_msg", { type: "task_complete", turn_id: "turn-1" }, t + 11_500));
    expect(adapter.cards(t + 12_000)[0]).toMatchObject({ column: "idle", stage: "Finished" });
    adapter.close();
  });

  test("a restarted terminal process forgets the previous process's blocked state", () => {
    const { adapter } = approvalFixture();
    adapter.observeTerminalSession(10, id, "generation-1", blocked(t + 150));
    expect(adapter.cards(t + 200)[0]).toMatchObject({ column: "attention" });
    adapter.setProcesses([{ ...cli(), startedAt: "generation-2", writerSessionIds: [id] }]);
    adapter.cards(t + 300);
    expect(adapter.observeTerminalSession(10, id, "generation-2")).toBe(true);
    expect(adapter.cards(t + 400)[0]).toMatchObject({ column: "running" });
    adapter.close();
  });
});

describe("Codex storage and adapter", () => {
  test("shows Codex descendants without separate terminals and tracks their lifecycle like OpenCode", () => {
    const dir = temp(); const { db } = database(dir);
    const add = (key: string, parent: string | null, status: string, archived = 0) => {
      const path = join(dir, `${key}.jsonl`);
      const source = parent ? JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: parent,
        depth: 1, agent_path: `/root/${key}`, agent_nickname: key, agent_role: null } } }) : "cli";
      writeFileSync(path, event("event_msg", { type: "task_started" }) +
        (status === "running" ? "" : event("event_msg", { type: status })));
      db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)")
        .run(key, "/project", `${key} task`, source, path, t / 1000, archived, null);
      return path;
    };
    add(id, null, "running");
    const childPath = add("child", id, "running");
    const grandchildPath = add("grandchild", "child", "running");
    const waitingPath = add("waiting", id, "running");
    appendFileSync(waitingPath, event("response_item", { type: "function_call", name: "request_user_input", call_id: "q" }));
    add("done", id, "task_complete");
    add("failed", id, "task_failed");
    add("archived", id, "running", 1);
    add("foreign", "another-root", "running");
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)")
      .run("broken", "/project", "Invalid source", "{broken", childPath, t / 1000, 0, null);
    db.close();
    const adapter = new CodexAdapter(dir, join(dir, "hermes"));
    const process = { ...cli(), startedAt: "generation-1", writerSessionIds: [id], daemonSessionIds: [id, "child", "foreign"] };
    adapter.setProcesses([process]);
    const cards = adapter.cards(t);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ session_id: `codex:${id}`, subagent_count: 4, subagent_active: 2,
      subagent_errors: 1, children: [{ session_id: "codex:child", parent_id: `codex:${id}`,
        agent: { name: "child" }, subagent_count: 1, subagent_active: 1,
        children: [{ session_id: "codex:grandchild", parent_id: "codex:child" }] }] });
    expect(cards[1]).toMatchObject({ session_id: "codex:waiting", parent_id: `codex:${id}`, column: "attention" });
    expect(cards[0].subagent_error_notes[0]).toContain("failed task");
    expect(adapter.terminalLinks()).toEqual([{ session_id: `codex:${id}`, pid: 10 }]);
    expect(adapter.watchPaths()).toContain(grandchildPath);
    expect(adapter.watchPaths()).not.toContain(join(dir, "foreign.jsonl"));
    expect(adapter.detail("codex:child", t)).toMatchObject({ exists: true, title: "child task" });
    appendFileSync(childPath, event("event_msg", { type: "task_complete" }, t + 1));
    const completed = adapter.cards(t + 1);
    expect(completed.find(card => card.session_id === `codex:${id}`)).toMatchObject({ subagent_count: 4,
      subagent_active: 1, children: [] });
    expect(completed.find(card => card.session_id === "codex:grandchild")).toMatchObject({ column: "running", parent_id: "codex:child" });
    expect(completed.some(card => card.session_id === "codex:child")).toBe(false);
    expect(adapter.observeTerminalSession(10, null, "generation-1")).toBe(true);
    expect(adapter.cards(t + 2)).toMatchObject([{ terminal: { session_id: null }, children: [], subagent_count: 0 }]);
    expect(adapter.watchPaths()).not.toContain(childPath);
    adapter.setProcesses([]);
    expect(adapter.cards(t + 3)).toEqual([]);
    adapter.close();
  });
  test("keeps live terminals visible while session metadata is unavailable", () => {
    const adapter = new CodexAdapter(temp());
    adapter.setProcesses([cli(), cli("11")]);
    expect(adapter.cards(t)).toMatchObject([
      { session_id: "codex-terminal:10", terminal: { session_id: null, candidates: [] } },
      { session_id: "codex-terminal:11", terminal: { session_id: null, candidates: [] } },
    ]);
    expect(adapter.terminalLinks()).toEqual([]);
    expect(adapter.diagnostics.length).toBeGreaterThan(0);
    adapter.close();
  });
  test("uses the current Codex name and refreshes it on the next board read", () => {
    const dir = temp(); const { db } = database(dir);
    db.exec("ALTER TABLE threads ADD COLUMN name TEXT");
    const rollout = join(dir, "session.jsonl");
    writeFileSync(rollout, event("event_msg", { type: "task_started" }));
    db.query("INSERT INTO threads (id,cwd,title,source,rollout_path,updated_at,archived,model,name) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, "/project", "Original prompt", "cli", rollout, t / 1000, 0, null, "Current name");
    const adapter = new CodexAdapter(dir); adapter.setProcesses([cli()]);
    expect(adapter.cards(t)[0]?.title).toBe("Current name");
    expect(adapter.detail(`codex:${id}`, t).title).toBe("Current name");
    db.query("UPDATE threads SET name = ? WHERE id = ?").run("Renamed again", id);
    expect(adapter.cards(t + 1)[0]?.title).toBe("Renamed again");
    expect(adapter.detail(`codex:${id}`, t + 1).title).toBe("Renamed again");
    db.query("UPDATE threads SET name = ? WHERE id = ?").run("", id);
    expect(adapter.cards(t + 2)[0]?.title).toBe("Original prompt");
    adapter.close(); db.close();
  });
  test("loads a writer-referenced session even when it is outside the two historical candidates", () => {
    const dir = temp(); const { db } = database(dir);
    db.exec("ALTER TABLE threads ADD COLUMN originator TEXT");
    const rollout = join(dir, "session.jsonl");
    writeFileSync(rollout, event("event_msg", { type: "task_started" }));
    for (const key of ["old-a", "old-b", id]) {
      db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?)").run(key, "/project", key, "vscode", rollout, t / 1000, 0, null, "codex-tui");
    }
    db.close();
    const adapter = new CodexAdapter(dir);
    adapter.setProcesses([{ ...cli(), daemonSessionIds: [id] }]);
    expect(adapter.cards(t).map(card => card.session_id)).toEqual([`codex:${id}`]);
    expect(adapter.diagnostics).toEqual([]);
    adapter.setProcesses([cli()]);
    expect(adapter.cards(t + 1)).toMatchObject([{ terminal: { session_id: null } }]);
    adapter.close();
  });
  test("shows a daemon-backed CLI session recorded as vscode with originator codex-tui", () => {
    const dir = temp(); const { db } = database(dir);
    db.exec("ALTER TABLE threads ADD COLUMN originator TEXT");
    const rollout = join(dir, "session.jsonl");
    writeFileSync(rollout, event("event_msg", { type: "task_started" }));
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?)").run(id, "/project", "Daemon TUI", "vscode", rollout, t / 1000, 0, "actual-model", "codex-tui");
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?)").run("desktop", "/project", "Desktop session", "vscode", rollout, t / 1000, 0, "actual-model", "codex-desktop");
    db.close();
    const adapter = new CodexAdapter(dir); adapter.setProcesses([cli()]);
    expect(adapter.cards(t)).toMatchObject([{ session_id: `codex:${id}`, source: "codex", title: "Daemon TUI", column: "running" }]);
    expect(adapter.diagnostics).toEqual([]);
    adapter.close();
  });
  test("shows one unresolved terminal card and uses only an explicitly selected chat", () => {
    const dir = temp(); const { db } = database(dir);
    db.exec("ALTER TABLE threads ADD COLUMN originator TEXT");
    const second = "01900000-0000-7000-8000-000000000002";
    const desktop = "01900000-0000-7000-8000-000000000003";
    const elsewhere = "01900000-0000-7000-8000-000000000004";
    const rollout = join(dir, "session.jsonl");
    writeFileSync(rollout, event("event_msg", { type: "task_started" }));
    for (const [key, originator, cwd] of [[id, "codex-tui", "/project"], [second, "codex-tui", "/project"],
      ["history", "codex-tui", "/project"], [desktop, "codex-desktop", "/project"], [elsewhere, "codex-tui", "/other"]]) {
      db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?)").run(key, cwd, key, "vscode", rollout, t / 1000, 0, null, originator);
    }
    db.close();
    const adapter = new CodexAdapter(dir);
    const process = { ...cli(), startedAt: "generation-1", daemonSessionIds: [id, second, desktop, elsewhere] };
    adapter.setProcesses([process]);
    const unresolved = adapter.cards(t);
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]).toMatchObject({ stage: "Status unknown", terminal: { pid: 10, session_id: null,
      candidates: [{ session_id: `codex:${id}` }, { session_id: `codex:${second}` }] } });
    expect(adapter.terminalLinks()).toEqual([]);
    expect(adapter.selectTerminalSession(10, `codex:${second}`, "generation-1")).toBe(true);
    expect(adapter.cards(t + 1).map(card => card.session_id)).toEqual([`codex:${second}`]);
    expect(adapter.terminalLinks()).toEqual([{ session_id: `codex:${second}`, pid: 10 }]);
    adapter.setProcesses([process]);
    expect(adapter.cards(t + 2).map(card => card.session_id)).toEqual([`codex:${second}`]);
    adapter.setProcesses([{ ...process, daemonSessionIds: [id] }]);
    expect(adapter.cards(t + 2).map(card => card.session_id)).toEqual([`codex:${second}`]);
    adapter.setProcesses([process]);
    expect(adapter.selectTerminalSession(10, `codex:${desktop}`, "generation-1")).toBe(false);
    expect(adapter.selectTerminalSession(10, `codex:${elsewhere}`, "generation-1")).toBe(false);
    expect(adapter.selectTerminalSession(99, `codex:${id}`, "generation-1")).toBe(false);
    adapter.setProcesses([{ ...process, startedAt: "generation-2" }]);
    expect(adapter.cards(t + 3)[0]?.terminal?.session_id).toBe(null);
    expect(adapter.selectTerminalSession(10, `codex:${second}`, "generation-1")).toBe(false);
    expect(adapter.selectTerminalSession(10, `codex:${second}`, "generation-2")).toBe(true);
    adapter.setProcesses([{ ...process, startedAt: "generation-2", writerSessionIds: [id] }]);
    expect(adapter.cards(t + 4).map(card => card.session_id)).toEqual([`codex:${id}`]);
    adapter.setProcesses([{ ...process, startedAt: "generation-2" }]);
    expect(adapter.cards(t + 5)[0]?.terminal?.session_id).toBe(null);
    adapter.setProcesses([process, { ...process, pid: "11" }]);
    expect(adapter.cards(t + 6)).toHaveLength(2);
    expect(adapter.terminalLinks()).toEqual([]);
    expect(adapter.selectTerminalSession(10, `codex:${second}`, "generation-1")).toBe(true);
    adapter.cards(t + 7);
    expect(adapter.selectTerminalSession(11, `codex:${second}`, "generation-1")).toBe(false);
    adapter.setProcesses([]);
    expect(adapter.cards(t + 8)).toEqual([]);
    adapter.close();
  });
  test("shows a working code-mode daemon session persisted as codex_hermes_monitor", () => {
    const dir = temp(); const { db } = database(dir);
    db.exec("ALTER TABLE threads ADD COLUMN originator TEXT");
    const rollout = join(dir, "session.jsonl");
    writeFileSync(rollout, event("event_msg", { type: "task_started" }));
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?)").run(id, "/project", "Code mode task", "vscode", rollout, t / 1000, 0, "actual-model", "codex_hermes_monitor");
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?)").run("stale", "/project", "Stale TUI", "vscode", rollout, t / 1000, 0, null, "codex-tui");
    db.close();
    const adapter = new CodexAdapter(dir); adapter.setProcesses([{ ...cli(), daemonSessionIds: [id] }]);
    expect(adapter.cards(t)).toMatchObject([{ session_id: `codex:${id}`, source: "codex", title: "Code mode task", column: "running" }]);
    expect(adapter.diagnostics).toEqual([]);
    adapter.close();
  });
  test("malformed metadata does not take down other sessions", () => {
    const dir = temp(); const { db } = database(dir);
    const rollout = join(dir, "session.jsonl");
    writeFileSync(rollout, event("event_msg", { type: "task_started" }));
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(id, "/project", "healthy", "cli", rollout, t / 1000, 0, null);
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run("bad", "/other", null, "cli", rollout, t / 1000, 0, null);
    db.close();
    const adapter = new CodexAdapter(dir);
    adapter.setProcesses([cli(), { ...cli("11"), cwd: "/other" }]);
    expect(adapter.cards(t)).toMatchObject([{ title: "healthy" }, { terminal: { pid: 11, session_id: null } }]);
    adapter.close();
  });
  test("keeps context usage when the journal model falls outside the bounded tail", () => {
    const dir = temp(); const { db } = database(dir);
    const rollout = join(dir, `rollout-${id}.jsonl`);
    writeFileSync(rollout, event("turn_context", { model: "gpt-test" }) +
      event("response_item", { type: "ignored", text: "x".repeat(5 * 1024 * 1024) }) +
      event("event_msg", { type: "token_count", info: {
        model_context_window: 10000,
        last_token_usage: { total_tokens: 4300 },
        total_token_usage: { total_tokens: 900000 },
      } }));
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(id, "/project", "long task", "cli", rollout, t / 1000, 0, "gpt-test");
    db.close();
    const adapter = new CodexAdapter(dir); adapter.setProcesses([cli()]);
    const card = adapter.cards(t)[0];
    expect(card.context).toEqual({ model: "gpt-test", percent: 43, used: 4300, limit: 10000 });
    expect(card.tokens_total).toBe(900000);
    // A fallback for the current context must not assign historical model spend.
    expect(adapter.detail(`codex:${id}`, t).models).toEqual([]);
    adapter.close();
  });
  test("reads real SQLite and rollout fixtures without changing the source database", () => {
    const dir = temp();
    const { db, path } = database(dir);
    const rollout = join(dir, `rollout-${id}.jsonl`);
    writeFileSync(rollout, event("event_msg", { type: "task_started" }) +
      event("turn_context", { model: "gpt-test" }) +
      event("event_msg", { type: "token_count", info: { total_token_usage: {
        input_tokens: 12, output_tokens: 3, total_tokens: 15,
      } } }));
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(id, "/project", "token=secret", "cli", rollout, t / 1000, 0, "model");
    db.close();
    const before = readFileSync(path);
    const adapter = new CodexAdapter(dir);
    adapter.setProcesses([cli()]);
    const cards = adapter.cards(t);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ source: "codex", session_id: `codex:${id}`, column: "running", title: "token=[redacted]" });
    expect(adapter.detail(`codex:${id}`, t)).toMatchObject({ source: "codex", exists: true, models: [
      { model: "gpt-test", turns: 1, cost: null, tokens: { input: 12, output: 3, total: 15 } },
    ] });
    adapter.setProcesses([]);
    expect(adapter.cards(t + 1)).toHaveLength(0);
    adapter.close();
    expect(readFileSync(path)).toEqual(before);
  });
  test("missing and incompatible databases leave a terminal card with diagnostics", () => {
    const dir = temp();
    const adapter = new CodexAdapter(dir);
    adapter.setProcesses([cli()]);
    expect(adapter.cards(t)).toMatchObject([{ terminal: { session_id: null, candidates: [] } }]);
    expect(adapter.diagnostics.length).toBeGreaterThan(0);
    const db = new Database(join(dir, "state_5.sqlite"));
    db.exec("CREATE TABLE threads (id TEXT)"); db.close();
    expect(adapter.cards(t + 1)).toMatchObject([{ terminal: { session_id: null, candidates: [] } }]);
    expect(adapter.diagnostics.length).toBeGreaterThan(0);
    adapter.close();
  });
  test("a removed rollout becomes unknown instead of retaining its last successful status", () => {
    const dir = temp(); const { db } = database(dir);
    const rollout = join(dir, "session.jsonl");
    db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(id, "/project", "task", "cli", rollout, t / 1000, 0, null); db.close();
    writeFileSync(rollout, event("event_msg", { type: "task_complete" }));
    const adapter = new CodexAdapter(dir); adapter.setProcesses([cli()]);
    expect(adapter.cards(t)[0].stage).toBe("Finished");
    rmSync(rollout);
    expect(adapter.cards(t + 1)[0]).toMatchObject({ stage: "Status unknown", finished_at: null });
    adapter.close();
  });
  test("fallback queries retain ambiguity rather than selecting the newest CLI thread", () => {
    const dir = temp(); const { db } = database(dir);
    for (const key of [id, "other"]) db.query("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?)").run(key, "/project", "task", "cli", `/logs/${key}`, 100, 0, null);
    db.close();
    const storage = new CodexStorage(dir);
    expect(storage.candidates([cli()])).toHaveLength(2);
    storage.close();
  });
});
