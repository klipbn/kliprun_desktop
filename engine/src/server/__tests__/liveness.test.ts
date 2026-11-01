import { describe, expect, test } from "bun:test";
import { isTuiCommand } from "../liveness";
import { openTuiSessions, openCodeMajorVersionText, tuiCwds } from "../liveness";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test('fresh busy and retry heartbeats belong only to the exact live terminal session', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'kliprun-opencode-live-')));
  // A disposable process with OpenCode's argv shape; no agent or user session is started.
  // Keep the system executable in place so macOS code signing does not kill a copied Mach-O.
  const child = Bun.spawn(['/bin/zsh', '-c', 'exec -a opencode /bin/sleep 30'], { cwd: directory });
  const session = 'ses_fixture_busy', file = join(directory, 'instance.json');
  const heartbeat = (status: string, extra: object = {}) => writeFileSync(file, JSON.stringify({
    pid: child.pid, directory, heartbeatAt: new Date().toISOString(), currentSessionID: session, currentSessionStatus: status, statusOk: true, ...extra,
  }));
  try {
    heartbeat('busy');
    const busy = await openTuiSessions(directory, async () => 1);
    expect(busy.sessionIds.has(session)).toBe(true);
    expect(busy.busyIds?.has(session)).toBe(true);
    expect(busy.sessionPids?.get(session)).toBe(String(child.pid));
    heartbeat('retry'); expect((await openTuiSessions(directory, async () => 1)).busyIds?.has(session)).toBe(true);
    heartbeat('idle'); expect((await openTuiSessions(directory, async () => 1)).busyIds?.has(session)).toBe(false);
    for (const extra of [{ heartbeatAt: new Date(Date.now() - 60_000).toISOString() }, { headless: true }, { directory: '/unrelated-project' }, { statusOk: false }]) {
      heartbeat('busy', extra); expect((await openTuiSessions(directory, async () => 1)).busyIds?.has(session)).toBe(false);
    }
    child.kill(); await child.exited;
    heartbeat('busy'); expect((await openTuiSessions(directory, async () => 1)).busyIds?.has(session)).toBe(false);
  } finally { child.kill(); await child.exited; rmSync(directory, { recursive: true, force: true }); }
});

test('confirmed V2 processes stay out of the V1 directory fallback', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'kliprun-opencode-version-')));
  const child = Bun.spawn(['/bin/zsh', '-c', 'exec -a opencode /bin/sleep 30'], { cwd: directory });
  try {
    expect(await tuiCwds(async () => 2)).toEqual(new Map());
    expect((await tuiCwds(async () => 1)).get(String(child.pid))).toBe(directory);
    expect((await tuiCwds(async () => null)).get(String(child.pid))).toBe(directory);
  } finally {
    child.kill(); await child.exited; rmSync(directory, { recursive: true, force: true });
  }
});

test('OpenCode version output distinguishes V2 from V1 and unknown wrappers', () => {
  expect(openCodeMajorVersionText('opencode v2.2.5\n')).toBe(2);
  expect(openCodeMajorVersionText('1.9.9\n')).toBe(1);
  expect(openCodeMajorVersionText('node v22.0.0\n')).toBeNull();
  expect(openCodeMajorVersionText('sleep: illegal option\n')).toBeNull();
});

describe("isTuiCommand", () => {
  test("bare opencode is a TUI", () => {
    expect(isTuiCommand("opencode")).toBe(true);
    expect(isTuiCommand("/usr/local/bin/opencode")).toBe(true);
    expect(isTuiCommand("opencode attach")).toBe(true);
    expect(isTuiCommand("opencode --port 1234")).toBe(true);
  });

  test("non-interactive subcommands are never a TUI", () => {
    expect(isTuiCommand("opencode run ls")).toBe(false);
    expect(isTuiCommand("opencode serve")).toBe(false);
    expect(isTuiCommand("opencode mcp")).toBe(false);
    expect(isTuiCommand("/opt/opencode serve --port 1")).toBe(false);
  });

  test("other binaries are not a TUI", () => {
    expect(isTuiCommand("bun run server.ts")).toBe(false);
    expect(isTuiCommand("vim")).toBe(false);
    expect(isTuiCommand("node opencode-wrapper.js")).toBe(false);
    expect(isTuiCommand("")).toBe(false);
  });
});
