import { canonicalPath } from "../codex/liveness";
import { scanOpenCodeTuis, type CommandRunner, type OpenCodeVersionProbe } from "../liveness";

export interface OpenCode2LivenessOptions {
  run?: CommandRunner;
  versionProbe?: OpenCodeVersionProbe;
}

/** Return live V2 TUI directories, or null when process evidence is unavailable. */
export async function scanOpenCode2TuiCwds(options: OpenCode2LivenessOptions = {}): Promise<Set<string> | null> {
  const processes = await scanOpenCodeTuis(options.versionProbe, options.run);
  if (processes === null) return null;
  return new Set(processes.filter(process => process.major === 2 && process.cwd).map(process => canonicalPath(process.cwd!)));
}
