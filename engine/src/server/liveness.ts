/**
 * Match OpenCode TUI processes to sessions via local Hermes heartbeats.
 * TUI detection: ps + lsof(cwd) + ~/.cache/opencode-hermes/instances.
 * Read-only: never touches OpenCode or Hermes files.
 */
import { readdir, readFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { HEARTBEAT_MAX_AGE_S } from "@shared/constants";

const EXCLUDED_SUBCOMMANDS = new Set(["mcp", "run", "serve"]);

export function isTuiCommand(command: string): boolean {
  const parts = command.trim().split(/\s+/);
  if (parts.length === 0 || basename(parts[0]) !== "opencode") return false;
  const positional = parts.slice(1).filter((a) => !a.startsWith("-"));
  return !(positional.length > 0 && EXCLUDED_SUBCOMMANDS.has(positional[0]));
}

async function runCommand(cmd: string[]): Promise<string | null> {
  try {
    const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    return out;
  } catch {
    return null;
  }
}

export function openCodeMajorVersionText(output: string): number | null {
  for (const line of output.split("\n")) {
    const match = line.trim().match(/^(?:opencode\s+)?v?(\d+)\.\d+\.\d+(?:\s|$)/i);
    if (match) return Number(match[1]);
  }
  return null;
}

export type OpenCodeVersionProbe = (executable: string) => Promise<number | null>;
const versionCache = new Map<string, { at: number; major: number | null }>();

export async function probeOpenCodeVersion(executable: string): Promise<number | null> {
  const cached = versionCache.get(executable);
  if (cached && Date.now() - cached.at < 60_000) return cached.major;
  let major: number | null = null;
  try {
    const proc = Bun.spawn([executable, "--version"], { stdout: "pipe", stderr: "pipe" });
    const output = await Promise.race([
      Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]).then(parts => parts.join("\n")),
      Bun.sleep(1000).then(() => null),
    ]);
    if (output === null) proc.kill();
    await proc.exited;
    // A slow first launch (for example right after an upgrade) is retried on the next scan.
    if (output === null) return null;
    major = openCodeMajorVersionText(output);
  } catch { /* Custom wrappers without version output retain legacy matching. */ }
  versionCache.set(executable, { at: Date.now(), major });
  return major;
}

/** Directories the embedded terminals put before the inherited PATH (see AgentLaunch). */
function agentSearchPath(): string[] {
  const home = homedir();
  return [join(home, ".local", "bin"), join(home, ".opencode", "bin"), join(home, ".bun", "bin"), "/opt/homebrew/bin", "/usr/local/bin",
    ...(process.env.PATH ?? "").split(":")].filter(Boolean);
}

/** Fallback only: argv0 as typed, resolved like the terminal that launched it. */
export function commandExecutable(command: string): string {
  const executable = command.trim().split(/\s+/)[0];
  if (executable.includes("/")) return executable;
  for (const directory of agentSearchPath()) {
    const candidate = join(directory, executable);
    if (existsSync(candidate)) return candidate;
  }
  return executable;
}

export type CommandRunner = (command: string[]) => Promise<string | null>;
export interface OpenCodeTuiProcess { pid: string; cwd: string | null; major: number | null; sessionID: string | null }

/**
 * Interactive OpenCode processes with their working directory and major
 * version, or null when process evidence is unavailable. The version comes
 * from the process image (lsof's first txt entry), so it does not depend on
 * argv0 or on the engine's minimal PATH.
 */
export async function scanOpenCodeTuis(versionProbe: OpenCodeVersionProbe = probeOpenCodeVersion, run: CommandRunner = runCommand): Promise<OpenCodeTuiProcess[] | null> {
  const output = await run(["ps", "-axo", "pid=,command="]);
  if (output === null) return null;
  const commands = new Map<string, string>();
  for (const rawLine of output.split("\n")) {
    const line = rawLine.trim();
    const spaceIndex = line.indexOf(" ");
    if (spaceIndex === -1) continue;
    const command = line.slice(spaceIndex + 1);
    if (isTuiCommand(command)) commands.set(line.slice(0, spaceIndex), command);
  }
  if (commands.size === 0) return [];
  // -a is mandatory: without it lsof ORs the selectors and returns every
  // process's files, not just the requested PIDs.
  const files = await run(["lsof", "-a", "-Fn", "-d", "cwd,txt", "-p", [...commands.keys()].join(",")]);
  if (files === null) return null;
  const found = new Map<string, { cwd: string | null; image: string | null }>();
  let current: { cwd: string | null; image: string | null } | undefined, descriptor = "";
  for (const line of files.split("\n")) {
    if (line.startsWith("p")) {
      const pid = line.slice(1);
      current = commands.has(pid) ? { cwd: null, image: null } : undefined;
      if (current) found.set(pid, current);
      descriptor = "";
    } else if (line.startsWith("f")) descriptor = line.slice(1);
    else if (current && line.startsWith("n/")) {
      if (descriptor === "cwd") current.cwd ??= line.slice(1);
      else if (descriptor === "txt") current.image ??= line.slice(1);
    }
  }
  const processes: OpenCodeTuiProcess[] = [];
  for (const [pid, command] of commands) {
    const files = found.get(pid);
    // A process that exited between ps and lsof has no directory to report.
    if (!files?.cwd) continue;
    // Embedded tabs put --session first. Later command text may be part of a quoted prompt.
    const sessionID = /^\S+\s+(?:--session|-s)(?:=|\s+)(ses_[A-Za-z0-9_-]+)(?:\s|$)/.exec(command)?.[1] ?? null;
    processes.push({ pid, cwd: files.cwd, sessionID, major: await versionProbe(files.image ?? commandExecutable(command)) });
  }
  return processes;
}

/** Map each live V1 (or unidentified) TUI PID to its resolved working directory. */
export async function tuiCwds(versionProbe?: OpenCodeVersionProbe, run?: CommandRunner): Promise<Map<string, string>> {
  const directories = new Map<string, string>();
  for (const process of await scanOpenCodeTuis(versionProbe, run) ?? []) {
    // Confirmed V2 terminals belong to the OpenCode 2 source, never the V1 directory fallback.
    if (process.major !== 2 && process.cwd) directories.set(process.pid, resolvePath(process.cwd));
  }
  return directories;
}

function resolvePath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export interface TuiLiveness {
  /** Hermes-matched live session ids. */
  sessionIds: Set<string>;
  /** Resolved cwds of running OpenCode TUI processes. */
  directories: Set<string>;
  /** Sessions whose Hermes status is "waiting" (attention). */
  waitingIds: Set<string>;
  /** Fresh Hermes busy/retry states tied to the exact live TUI PID and session. */
  busyIds: Set<string>;
  /** TUI cwds without a fresh Hermes match (fallback: keep latest session). */
  fallbackDirectories: Set<string>;
  /** session id -> TUI directory. */
  sessionDirectories: Map<string, string>;
  /** Only fresh Hermes PID matches, never directory guesses. */
  sessionPids?: Map<string, string>;
}

export function hermesInstancesDir(): string {
  return join(homedir(), ".cache", "opencode-hermes", "instances");
}

interface HermesMatch {
  heartbeatMs: number;
  sessionId: string;
  waiting: boolean;
  busy: boolean;
  directory: string;
}

export async function openTuiSessions(instancesDir?: string, versionProbe?: OpenCodeVersionProbe): Promise<TuiLiveness> {
  const cwds = await tuiCwds(versionProbe);
  const dir = instancesDir ?? hermesInstancesDir();
  const matched = new Map<string, HermesMatch>();

  let entries: string[] = [];
  try {
    entries = await readdir(dir);
  } catch {
    entries = [];
  }

  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(await readFile(join(dir, entry), "utf8")) as Record<string, unknown>;
    } catch {
      continue;
    }
    const pid = String(data.pid ?? "");
    if (!cwds.has(pid) || data.headless) continue;
    if (resolvePath(String(data.directory ?? "")) !== cwds.get(pid)) continue;
    const sessionId = data.currentSessionID;
    if (typeof sessionId !== "string" || !sessionId.startsWith("ses_")) continue;
    const heartbeatRaw = data.heartbeatAt;
    if (typeof heartbeatRaw !== "string") continue;
    const heartbeatMs = Date.parse(heartbeatRaw);
    if (!Number.isFinite(heartbeatMs)) continue;
    const age = (Date.now() - heartbeatMs) / 1000;
    if (!(age >= 0 && age <= HEARTBEAT_MAX_AGE_S)) continue;
    const existing = matched.get(pid);
    if (!existing || heartbeatMs > existing.heartbeatMs) {
      matched.set(pid, {
        heartbeatMs,
        sessionId,
        waiting: data.currentSessionStatus === "waiting",
        busy: data.statusOk !== false && (data.currentSessionStatus === "busy" || data.currentSessionStatus === "retry"),
        directory: cwds.get(pid)!,
      });
    }
  }

  const sessionDirectories = new Map<string, string>();
  const sessionPids = new Map<string, string>();
  const waitingIds = new Set<string>();
  const busyIds = new Set<string>();
  for (const [pid, match] of matched) {
    sessionDirectories.set(match.sessionId, match.directory);
    sessionPids.set(match.sessionId, pid);
    if (match.waiting) waitingIds.add(match.sessionId);
    if (match.busy) busyIds.add(match.sessionId);
  }
  const fallbackDirectories = new Set<string>();
  for (const [pid, directory] of cwds) {
    if (!matched.has(pid)) fallbackDirectories.add(directory);
  }

  return {
    sessionIds: new Set(sessionDirectories.keys()),
    directories: new Set(cwds.values()),
    waitingIds,
    busyIds,
    fallbackDirectories,
    sessionDirectories,
    sessionPids,
  };
}
