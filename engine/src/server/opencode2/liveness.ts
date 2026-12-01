import { canonicalPath } from "../codex/liveness";
import { scanOpenCodeTuis, type CommandRunner, type OpenCodeVersionProbe } from "../liveness";

export interface OpenCode2LivenessOptions {
  run?: CommandRunner;
  versionProbe?: OpenCodeVersionProbe;
}

export interface OpenCode2Terminals {
  fallbackDirectories: Set<string>;
  sessionPids: Map<string, number | null>;
}

/** Prefer session IDs supplied to the CLI. A folder only helps recover tabs with no exact ID. */
export async function scanOpenCode2Terminals(options: OpenCode2LivenessOptions = {}): Promise<OpenCode2Terminals | null> {
  const processes = await scanOpenCodeTuis(options.versionProbe, options.run);
  if (processes === null) return null;
  const fallbackDirectories = new Set<string>(), sessionPids = new Map<string, number | null>();
  for (const process of processes) {
    if (process.major !== 2 || !process.cwd) continue;
    if (process.sessionID) {
      // Multiple TUIs can resume the same session. Keep the card and omit the ambiguous PID.
      sessionPids.set(process.sessionID, sessionPids.has(process.sessionID) ? null : Number(process.pid));
    } else fallbackDirectories.add(canonicalPath(process.cwd));
  }
  return { fallbackDirectories, sessionPids };
}
