import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AgentNode, StepResult, WorkflowAgent, WorkflowAgentSettings, WorkflowAttempt, WorkflowRun } from '@shared/workflow';
import { AgentProtocol } from './protocol';
export { AgentProtocol } from './protocol';
import { agentEnvironment, command } from './process';
import { VISIBLE_SOURCES, type VisibleAgents, type VisibleSource } from './visible';

export type AgentSettingsMap = Record<WorkflowAgent, WorkflowAgentSettings> & {antigravity?:WorkflowAgentSettings};
export function parseAgentSettings(raw: unknown): AgentSettingsMap {
  const values = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result = {} as AgentSettingsMap;
  for (const source of ['codex', 'opencode', 'claude', 'antigravity'] as const) {
    if(source==='antigravity' && !values.antigravity) continue;
    const value = (values[source] ?? { cliPath: '', model: '', arguments: [] }) as WorkflowAgentSettings;
    if (!value || typeof value.cliPath !== 'string' || value.cliPath.length > 4096 || value.cliPath.includes('\0') || value.cliPath.startsWith('-') || typeof value.model !== 'string' || value.model.length > 256 || value.model.includes('\0') ||
      !Array.isArray(value.arguments) || value.arguments.length > 100 || !value.arguments.every(v => typeof v === 'string' && v.length < 4096 && !v.includes('\0'))) throw Error('Invalid desktop agent settings.');
    result[source] = structuredClone(value);
  }
  return result;
}
function checkedSettings(source: WorkflowAgent, settings: WorkflowAgentSettings) {
  // Interactive/resume/output flags would break ownership or the completion protocol.
  const allowed: Record<WorkflowAgent, Set<string>> = { codex: new Set(['-c', '--config', '-p', '--profile']), opencode: new Set(['--variant', '--agent']), claude: new Set(['--effort', '--agent']) };
  for (let i = 0; i < settings.arguments.length; i += 2) {
    const flag = settings.arguments[i], value = settings.arguments[i + 1];
    if (!allowed[source].has(flag) || !value || value.startsWith('-') || (flag === '-c' || flag === '--config') && !/^model_(reasoning_effort|reasoning_summary|verbosity)=/.test(value)) throw Error(`Launch argument ${flag} is not supported in Workflow. Use agent settings compatible with structured execution.`);
  }
  const configured = settings.cliPath.trim().replace(/^~\//, `${homedir()}/`);
  const cli = configured || (source === 'codex' && Bun.which('codex-vk', { PATH: agentEnvironment().PATH }) ? 'codex-vk' : source);
  return { cli };
}
export function agentArguments(source: WorkflowAgent, model: string, settings: WorkflowAgentSettings): string[] {
  const { cli } = checkedSettings(source, settings);
  const chosen = model.trim() || settings.model.trim();
  const selection = chosen ? ['--model', chosen] : [];
  if (source === 'codex') return [cli, ...settings.arguments, 'exec', '--json', '--color', 'never', '--sandbox', 'workspace-write', '--skip-git-repo-check', ...selection, '-'];
  if (source === 'opencode') return [cli, 'run', '--format', 'json', ...settings.arguments, ...selection];
  return [cli, '--print', '--verbose', '--output-format', 'stream-json', '--permission-mode', 'acceptEdits', ...settings.arguments, ...selection];
}
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
/** Interactive launch for a terminal tab: the prompt is appended by the app; the turn-complete hook reports the result. */
export function visibleArguments(source: VisibleSource, model: string, settings: WorkflowAgentSettings, hook: string, claudeSessionId: string): string[] {
  const { cli } = checkedSettings(source, settings);
  const chosen = model.trim() || settings.model.trim();
  const selection = chosen ? ['--model', chosen] : [];
  if (source === 'claude') {
    const hooks = { hooks: { Stop: [{ hooks: [{ type: 'command', command: shellQuote(hook) }] }] } };
    return [cli, '--session-id', claudeSessionId, '--permission-mode', 'acceptEdits', '--settings', JSON.stringify(hooks), ...settings.arguments, ...selection];
  }
  return [cli, ...settings.arguments, '-c', `notify=[${JSON.stringify(hook)}]`, '--sandbox', 'workspace-write', ...selection];
}

export function attemptDirectory(stateDirectory: string, runId: string, attemptId: string) {
  if (![runId, attemptId].every(v => /^[a-zA-Z0-9_-]{1,100}$/.test(v))) throw Error('Invalid run or attempt ID.');
  return join(stateDirectory, 'workflow-runs', runId, attemptId);
}
export async function processStamp(pid: number): Promise<string | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try { return (await command(['/bin/ps', '-p', String(pid), '-o', 'lstart=', '-o', 'command='])).trim() || undefined; } catch { return; }
}
export async function ownedProcessAlive(attempt: WorkflowAttempt) {
  if (attempt.visible) {
    // A terminal tab outlives its step; only an unfinished attempt still owns the folder.
    if (!attempt.processMarker || await Bun.file(join(attempt.processMarker, 'exit.json')).exists() || await consumeVisibleCompletion(attempt)) return false;
    // The shell becomes the agent after exec, so compare only the start time.
    const started = (stamp?: string) => stamp?.slice(0, 24);
    return !!attempt.pid && !!attempt.processStamp && started(await processStamp(attempt.pid)) === started(attempt.processStamp);
  }
  if (attempt.processMarker) {
    if (await Bun.file(join(attempt.processMarker, 'exit.json')).exists()) return false;
    // The marker is persisted before spawn, so even a crash before saving the PID is recoverable.
    const processes = await command(['/bin/ps', '-axo', 'command=']);
    return processes.split('\n').some(line => line.includes('workflow/agentHost.ts') && line.includes(attempt.processMarker!));
  }
  if (!attempt.pid || !attempt.processStamp) return false;
  return await processStamp(attempt.pid) === attempt.processStamp;
}
export async function recoverAgentResult(_run: WorkflowRun, node: AgentNode, attempt: WorkflowAttempt): Promise<StepResult | null> {
  if (!attempt.processMarker) return null;
  const file = Bun.file(join(attempt.processMarker, 'exit.json'));
  if (!await file.exists() && attempt.visible) await consumeVisibleCompletion(attempt);
  if (!await file.exists()) return null;
  const { code, finishedAt } = await file.json(); if (code !== 0) return null;
  if (typeof finishedAt === 'number' && Number.isFinite(finishedAt) && finishedAt >= attempt.startedAt) attempt.finishedAt = finishedAt;
  const saved = Bun.file(join(attempt.processMarker, 'response.json'));
  if (await saved.exists()) { try { return AgentProtocol.restore(node.agent, await saved.json()).result(code); } catch { return null; } }
  const protocol = new AgentProtocol(node.agent);
  for (const line of (await readFile(join(attempt.processMarker, 'events.jsonl'), 'utf8')).split('\n')) if (line.trim()) protocol.feed(JSON.parse(line));
  try { return protocol.result(code); } catch { return null; }
}
const VISIBLE_NOTE = 'This session runs in a terminal tab the user is watching, and they can approve tool permissions there. Complete the whole task in this one turn; end your turn only with the final answer. If you are truly blocked, begin the final answer with NEEDS_INPUT: and explain what is needed.';
// Each firing gets its own file: Codex also reports helper turns (such as thread titles) that must not be mistaken for the answer.
export const HOOK_SCRIPT = '#!/bin/sh\ntmp="$(mktemp "$(dirname "$0")/done-XXXXXXXX")" || exit 1\nif [ "$#" -gt 0 ]; then printf \'%s\' "$1" > "$tmp"; else cat > "$tmp"; fi\nmv "$tmp" "$tmp.json"\n';
const exists = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

/** A forkpty tab owns its process group. Recheck its start stamp before signalling it. */
export async function stopTerminalProcess(pid:number, stamp?:string, commandMarker?:string) {
  if(pid<=1 || pid===process.pid || !stamp)return;
  const current=await processStamp(pid);
  if(!current || current.slice(0,24)!==stamp.slice(0,24) || commandMarker&&!current.includes(commandMarker))return;
  const group=Number((await command(['/bin/ps','-p',String(pid),'-o','pgid=']).catch(()=>'' )).trim());
  const target=group===pid?-pid:pid;
  try{process.kill(target,'SIGTERM');}catch{return;}
  for(let i=0;i<6&&exists(target);i++)await Bun.sleep(250);
  if(exists(target))try{process.kill(target,'SIGKILL');}catch{/* Already closed. */}
}

/** Reconcile hook evidence even when the engine that launched the terminal is gone. */
async function consumeVisibleCompletion(attempt: WorkflowAttempt): Promise<AgentProtocol | undefined> {
  const directory = attempt.processMarker;
  if (!directory) return;
  const configFile = Bun.file(join(directory, 'visible.json'));
  if (!await configFile.exists()) return;
  const config = await configFile.json() as { source: VisibleSource; heading: string; sessionId: string };
  for (const name of (await readdir(directory)).filter(n => /^done-\w+\.json$/.test(n)).sort()) {
    let payload: Record<string, unknown>;
    try { payload = await Bun.file(join(directory, name)).json(); } catch { continue; }
    if (!payload || typeof payload !== 'object') continue;
    const claude = config.source === 'claude';
    if (claude) {
      if (payload.hook_event_name !== 'Stop' || payload.session_id && payload.session_id !== config.sessionId || typeof payload.last_assistant_message !== 'string') continue;
    } else if (config.source !== 'codex' || payload.type !== 'agent-turn-complete' || typeof payload['thread-id'] !== 'string' ||
      !Array.isArray(payload['input-messages']) || !payload['input-messages'].some(m => typeof m === 'string' && m.startsWith(config.heading)) || typeof payload['last-assistant-message'] !== 'string') continue;
    const protocol = new AgentProtocol(config.source);
    const text = String(claude ? payload.last_assistant_message : payload['last-assistant-message']);
    if (claude) {
      protocol.feed({ session_id: config.sessionId });
      protocol.feed({ type: 'result', subtype: 'success', is_error: false, result: text });
    } else {
      protocol.feed({ type: 'thread.started', thread_id: payload['thread-id'] });
      protocol.feed({ type: 'item.completed', item: { type: 'agent_message', text } });
      protocol.feed({ type: 'turn.completed' });
    }
    await record(directory, 'response.json', protocol.snapshot());
    await record(directory, 'exit.json', { code: 0, finishedAt: Date.now() });
    attempt.sessionId = protocol.sessionId ?? attempt.sessionId;
    return protocol;
  }
}

/** Runs a card in an app terminal tab and waits for the CLI's own turn-complete hook. Undefined means no app accepted the tab. */
async function runVisible(visible: VisibleAgents, stateDirectory: string, run: WorkflowRun, node: AgentNode, prompt: string, signal: AbortSignal, attempt: WorkflowAttempt, persist: () => void): Promise<StepResult | undefined> {
  const source = node.agent as VisibleSource;
  const directory = attemptDirectory(stateDirectory, run.id, attempt.id); await mkdir(directory, { recursive: true, mode: 0o700 });
  const hook = join(directory, 'done.sh'), promptFile = join(directory, 'prompt.md');
  await writeFile(hook, HOOK_SCRIPT, { mode: 0o700 }); await chmod(hook, 0o700);
  await writeFile(promptFile, `${prompt}\n\n${VISIBLE_NOTE}`, { mode: 0o600 });
  const claudeSession = crypto.randomUUID();
  const argv = visibleArguments(source, node.model, run.agentSettings?.[node.agent] ?? { cliPath: '', model: '', arguments: [] }, hook, claudeSession);
  await record(directory, 'visible.json', { source, heading: `Read the full Workflow task from ${promptFile}.`, sessionId: claudeSession });
  signal.throwIfAborted();
  const pid = await visible.request({ attemptId: attempt.id, runId: run.id, workflowId: run.workflowId, workflowName: run.snapshot.name, title: node.title, source, directory: run.workspace.directory, argv, promptFile }, signal);
  if (!pid) { signal.throwIfAborted(); return undefined; }
  attempt.visible = true; attempt.processMarker = directory; attempt.pid = pid; attempt.processStamp = await processStamp(pid);
  attempt.lastActivityAt = Date.now(); if (source === 'claude') attempt.sessionId = `claude:${claudeSession}`; persist();
  const exit = (code: number, error?: string) => record(directory, 'exit.json', { code, finishedAt: Date.now(), ...(error ? { error } : {}) });
  const stop = async () => {
    await stopTerminalProcess(pid,attempt.processStamp);
    await exit(130, 'Interrupted.');
  };
  let closedAt = 0;
  for (;;) {
    if (signal.aborted) { await stop(); throw Error('Agent interrupted.'); }
    const protocol = await consumeVisibleCompletion(attempt);
    if (protocol) return protocol.result(0);
    // Give the hook a moment to land if the agent exited right after its last turn.
    if (!exists(pid)) { closedAt ||= Date.now(); if (Date.now() - closedAt > 1500) { await exit(1, 'Terminal closed.'); throw Error('The agent terminal was closed before the agent finished. Resume starts a new terminal.'); } }
    await Bun.sleep(300);
  }
}
async function record(directory: string, name: string, value: unknown) {
  const path = join(directory, name);
  await writeFile(path + '.tmp', JSON.stringify(value), { mode: 0o600 }); await rename(path + '.tmp', path);
}

export function createAgentAdapter(stateDirectory: string, visible?: VisibleAgents) {
  return async (run: WorkflowRun, node: AgentNode, prompt: string, signal: AbortSignal, attempt: WorkflowAttempt, persist: () => void): Promise<StepResult> => {
    if (visible && (VISIBLE_SOURCES as readonly string[]).includes(node.agent)) {
      const result = await runVisible(visible, stateDirectory, run, node, prompt, signal, attempt, persist);
      if (result) return result;
    }
    const directory = attemptDirectory(stateDirectory, run.id, attempt.id); await mkdir(directory, { recursive: true, mode: 0o700 });
    const args = agentArguments(node.agent, node.model, run.agentSettings?.[node.agent] ?? { cliPath: '', model: '', arguments: [] });
    signal.throwIfAborted();
    attempt.processMarker = directory; persist();
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'agentHost.ts'), directory], { env: agentEnvironment(), detached: true,
      stdin: new TextEncoder().encode(JSON.stringify({ args, agent: node.agent, prompt, cwd: run.workspace.directory })), stdout: 'pipe', stderr: 'pipe' });
    attempt.pid = child.pid; persist();
    let killed = false, killTimer: ReturnType<typeof setTimeout> | undefined;
    const kill = (name: NodeJS.Signals) => { try { process.kill(-child.pid, name); } catch { if (child.exitCode === null) child.kill(name); } };
    const stop = () => { killed = true; kill('SIGTERM'); killTimer = setTimeout(() => kill('SIGKILL'), 1500); };
    signal.addEventListener('abort', stop, { once: true }); if (signal.aborted) stop();
    const decoder = new TextDecoder(); let pending = '';
    const event = async (line: string) => {
      if (!line.trim()) return;
      const value = JSON.parse(line) as { sessionId?: string; lastActivityAt?: number };
      if (value.sessionId) attempt.sessionId = value.sessionId;
      if (value.lastActivityAt) attempt.lastActivityAt = value.lastActivityAt;
      persist();
    };
    const stdout = async () => {
      for await (const chunk of child.stdout) {
        pending += decoder.decode(chunk, { stream: true });
        if (pending.length > 65536) throw Error('Invalid agent progress record.');
        let end: number;
        while ((end = pending.indexOf('\n')) >= 0) { const line = pending.slice(0, end); pending = pending.slice(end + 1); await event(line); }
      }
      pending += decoder.decode(); await event(pending);
    };
    const stderr = async () => { for await (const _chunk of child.stderr) { /* Host diagnostics are summarized in the exit record. */ } };
    try {
      const [, , code] = await Promise.all([stdout(), stderr(), child.exited]);
      if (killed) throw Error('Agent interrupted.');
      const exit = await Bun.file(join(directory, 'exit.json')).json();
      if (code || exit.code) throw Error(exit.error || `Agent exited with code ${exit.code ?? code}.`);
      return AgentProtocol.restore(node.agent, await Bun.file(join(directory, 'response.json')).json()).result(code);
    } catch (error) {
      stop(); await child.exited; throw error;
    } finally { signal.removeEventListener('abort', stop); if (killed) kill('SIGKILL'); if (killTimer) clearTimeout(killTimer); }
  };
}

type CodexCatalogEntry = { slug?: unknown; visibility?: unknown; supported_reasoning_levels?: unknown };
async function codexCatalog(): Promise<CodexCatalogEntry[]> {
  const home = process.env.CODEX_HOME ?? join(homedir(), '.codex');
  const paths = new Set<string>();
  try {
    const config = Bun.TOML.parse(await readFile(join(home, 'config.toml'), 'utf8')) as { model_catalog_json?: unknown };
    const path = config.model_catalog_json;
    if (typeof path === 'string' && path.trim()) paths.add(resolve(home, path.replace(/^~\//, homedir() + '/')));
  } catch { /* Codex can run without a user config. */ }
  paths.add(join(home, 'models_cache.json'));
  for (const path of paths) {
    try {
      const catalog = JSON.parse(await readFile(path, 'utf8'));
      if (Array.isArray(catalog?.models)) return catalog.models.filter((entry: CodexCatalogEntry) =>
        typeof entry?.slug === 'string' && entry.slug.trim() && entry.visibility !== 'hide' && entry.visibility !== 'hidden');
    } catch { /* Try the default cache when the configured catalog is unavailable. */ }
  }
  return [];
}
export async function availableCodexModels(configuredModel: string): Promise<string[]> {
  const models = new Set(configuredModel ? [configuredModel] : []);
  for (const entry of await codexCatalog()) models.add(entry.slug as string);
  return [...models];
}
/** Reasoning levels per Codex model, as listed in its catalog. */
export async function codexReasoningLevels(): Promise<Record<string, string[]>> {
  const levels: Record<string, string[]> = {};
  for (const entry of await codexCatalog()) {
    const list = Array.isArray(entry.supported_reasoning_levels) ? entry.supported_reasoning_levels : [];
    const names = list.map(level => typeof level === 'string' ? level : (level as { effort?: unknown })?.effort)
      .filter((level): level is string => typeof level === 'string' && /^[a-z][a-z0-9_-]{0,31}$/i.test(level));
    if (names.length) levels[entry.slug as string] = names;
  }
  return levels;
}

export async function availableModels(settings: AgentSettingsMap, includeOpenCode = true): Promise<Record<WorkflowAgent, string[]>> {
  const codex = await availableCodexModels(settings.codex.model);
  const models = { opencode: new Set<string>(), claude: new Set(['sonnet', 'opus', 'haiku']) };
  for (const source of ['opencode', 'claude'] as const) if (settings[source].model) models[source].add(settings[source].model);
  if (includeOpenCode) try {
    const cli = settings.opencode.cliPath.trim().replace(/^~\//, `${homedir()}/`) || 'opencode';
    const output = await command([cli, 'models'], { timeout: 10_000 });
    for (const line of output.split('\n')) if (/^[\w.-]+\/[^\s]+$/.test(line.trim())) models.opencode.add(line.trim());
  } catch { /* Offline/missing agents do not prevent editing a workflow. */ }
  return { codex, opencode: [...models.opencode], claude: [...models.claude] };
}
export async function readAttemptResponses(stateDirectory: string, runId: string, attemptId: string) {
  const path = join(attemptDirectory(stateDirectory, runId, attemptId), 'response.json');
  const file = Bun.file(path);
  if (!await file.exists()) return { messages: [], truncated: false };
  if (file.size > 2 * 1024 * 1024) throw Error('Saved response exceeds the supported size.');
  const value = await file.json();
  return { messages: Array.isArray(value.messages) ? value.messages : [], truncated: value.truncated === true };
}
