import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { CONVERSATION_UUID } from "@shared/sessionLink";
import { canonicalPath, scanProcessCommand } from "../codex/liveness";

export interface AntigravityProcess { pid: string; cwd: string; sessionId?: string }

const NON_INTERACTIVE = new Set(["-p", "--print", "--prompt", "--version", "-v", "--help", "-h", "--input-format", "--output-format"]);
const VALUE_FLAGS = new Set(["--add-dir", "--agent", "--conversation", "--effort", "--log-file", "--mode", "--model", "--project", "--settings", "-i", "--prompt-interactive"]);

export function parseAntigravityProcesses(output: string): string[] {
  return output.split("\n").flatMap(line => {
    const match = line.trim().match(/^(\d+)\s+(\S+)\s+(.+)$/);
    if (!match || ["??", "?", "-"].includes(match[2])) return [];
    const args = match[3].match(/"[^"]*"|'[^']*'|\S+/g)?.map(arg => arg.replace(/^(['"])(.*)\1$/, "$2")) ?? [];
    if (basename(args[0] ?? "") !== "agy") return [];
    for (let i = 1; i < args.length; i++) {
      const flag = args[i].split("=", 1)[0];
      if (NON_INTERACTIVE.has(flag) || !flag.startsWith("-")) return [];
      if (flag === "-i" || flag === "--prompt-interactive") break;
      if (VALUE_FLAGS.has(flag) && flag === args[i]) i++;
    }
    return [match[1]];
  });
}

export function parseAntigravityFiles(output: string, pids: string[], home: string): AntigravityProcess[] {
  const presence = canonicalPath(join(home, "presence"));
  const processes = new Map<string, { cwd: string; ids: Set<string> }>();
  let current: { cwd: string; ids: Set<string> } | undefined, fd = "";
  for (const field of output.split("\0")) {
    const line = field.replace(/^\n/, "");
    if (line.startsWith("p")) {
      const pid = line.slice(1);
      current = pids.includes(pid) ? { cwd: "", ids: new Set() } : undefined;
      if (current) processes.set(pid, current);
      fd = "";
    } else if (line.startsWith("f")) fd = line.slice(1);
    else if (current && line.startsWith("n/")) {
      const path = line.slice(1);
      if (fd === "cwd") current.cwd = path;
      // Locks on disk and open conversation databases alone do not identify the active chat.
      if (!/^\d+$/.test(fd) || !path.endsWith(".lock")) continue;
      const id = basename(path, ".lock");
      if (CONVERSATION_UUID.test(id) && canonicalPath(dirname(path)) === presence) current.ids.add(id);
    }
  }
  return [...processes].flatMap(([pid, { cwd, ids }]) => cwd ? [{ pid, cwd, ...(ids.size === 1 ? { sessionId: [...ids][0] } : {}) }] : []);
}

export async function scanAntigravityCli(home: string): Promise<AntigravityProcess[]> {
  if (!existsSync(home)) return [];
  const pids = parseAntigravityProcesses(await scanProcessCommand(["ps", "-axww", "-o", "pid=,tty=,command="])).slice(0, 100);
  if (!pids.length) return [];
  const output = await scanProcessCommand(["lsof", "-n", "-P", "-a", "-p", pids.join(","), "-F0pnf"], 7000);
  return parseAntigravityFiles(output, pids, home);
}
