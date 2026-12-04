import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { WorkflowAgentSettings } from '@shared/workflow';
import { homedir } from 'node:os';
import { HOOK_SCRIPT, visibleArguments, type AgentSettingsMap, processStamp, stopTerminalProcess } from '../workflow/agents';
import {
  openCodeModel,
  sessionTitle,
  type StageAttempt,
  type OrchestratorTask,
  type OrchestratorAgent,
} from '@shared/orchestrator';
import { atomicFile } from './taskFolder';

export interface Launch {
  launchId: string;
  taskId: string;
  source: OrchestratorAgent;
  title: string;
  directory: string;
  argv: string[];
  message: string;
  promptFile: string;
  foreground: boolean;
}
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export function launchFolder(state: string, id: string) {
  if (!uuid.test(id)) throw Error('Invalid launch ID.');
  return join(state, 'orchestrator', 'launches', id);
}
/** Replaces an effort from agent settings with the stage effort. */
export function effortArguments(agent: OrchestratorAgent, effort: string | undefined, args: string[]) {
  if (!effort || (agent !== 'claude' && agent !== 'codex')) return { args, extra: [] as string[] };
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const v = args[i];
    if (agent === 'claude' && v.startsWith('--effort=')) continue;
    if (
      (agent === 'claude' && v === '--effort') ||
      (agent === 'codex' && (v === '-c' || v === '--config') && args[i + 1]?.startsWith('model_reasoning_effort='))
    ) {
      i++;
      continue;
    }
    kept.push(v);
  }
  return {
    args: kept,
    extra: agent === 'claude' ? ['--effort', effort] : ['-c', 'model_reasoning_effort=' + JSON.stringify(effort)],
  };
}
export function configuredCLI(config: WorkflowAgentSettings | undefined, fallback: string) {
  return config?.cliPath.trim().replace(/^~\//, homedir() + '/') || fallback;
}
function storedSessionArguments(a: StageAttempt, directory: string, launchDir: string, config: WorkflowAgentSettings) {
  const openCode = a.agent === 'opencode',
    cli = configuredCLI(config, openCode ? 'opencode' : 'agy');
  const reserved = openCode
    ? ['--session', '-s', '--continue', '-c', '--prompt', 'run', '--standalone', '--server']
    : [
        '--conversation',
        '-r',
        '--resume',
        '--continue',
        '-c',
        '-i',
        '--prompt-interactive',
        '-p',
        '--print',
        '--prompt',
        '--output-format',
        '--remote-agent',
      ];
  if (config.arguments.some((v) => reserved.includes(v.split('=')[0])))
    throw Error('This option conflicts with the owned interactive session.');
  if (!openCode) {
    const argv = [cli, ...config.arguments];
    if (a.resumedFrom) {
      const id = a.resumedFrom.replace(/^antigravity:/, '');
      if (!uuid.test(id)) throw Error('Invalid Antigravity conversation.');
      argv.push('--conversation', id);
      a.sessionId = a.resumedFrom;
    }
    if (a.model || config.model) argv.push('--model', a.model || config.model);
    return [...argv, '--prompt-interactive'];
  }
  const raw =
    a.resumedFrom?.replace(/^opencode2:/, '') ??
    'ses_' +
      (0xffffffffffffn - ((BigInt(Date.now()) * 4096n) % 0x1000000000000n)).toString(16).padStart(12, '0') +
      randomBytes(8).toString('hex').slice(0, 14);
  if (!/^ses_[a-zA-Z0-9_-]+$/.test(raw)) throw Error('Invalid OpenCode session.');
  a.sessionId = 'opencode2:' + raw;
  const argv = [cli, ...config.arguments, '--session', raw, '--prompt'];
  if (!a.model || a.resumedFrom) return argv;
  // OpenCode 2 accepts a model on session.create, but its interactive CLI rejects --model.
  const ref = /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(openCodeModel(a.model, a.effort));
  if (!ref) throw Error('Use provider/model or provider/model#variant for OpenCode.');
  const body = {
    id: raw,
    location: { directory },
    model: { providerID: ref[1], id: ref[2], ...(ref[3] ? { variant: ref[3] } : {}) },
  };
  const script = join(launchDir, 'open-session.sh');
  atomicFile(
    script,
    '#!/bin/sh\nset -eu\n"$1" api session.create --data ' + quote(JSON.stringify(body)) + ' >/dev/null\nexec "$@"\n',
    0o700,
  );
  return [script, ...argv];
}
export function createLaunch(
  state: string,
  t: OrchestratorTask,
  a: StageAttempt,
  settings: AgentSettingsMap,
  configHome?: string,
) {
  const dir = launchFolder(state, a.launchId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const hook = join(dir, 'done.sh'),
    config = settings[a.agent] ?? { cliPath: '', arguments: [], model: '' },
    { args, extra } = effortArguments(a.agent, a.effort, config.arguments);
  let argv: string[];
  if (a.agent === 'opencode' || a.agent === 'antigravity') argv = storedSessionArguments(a, t.directory, dir, config);
  else {
    const forbidden =
      a.agent === 'claude'
        ? ['-p', '--print', '--output-format', '--session-id', '--resume', '--continue']
        : ['exec', '--json', 'resume'];
    if (args.some((v) => forbidden.includes(v.split('=')[0])))
      throw Error('Agent settings contain an incompatible interactive launch option.');
    let script = HOOK_SCRIPT;
    if (a.agent === 'codex') {
      const path = join(configHome ?? process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'config.toml');
      if (existsSync(path)) {
        const original = (Bun.TOML.parse(readFileSync(path, 'utf8')) as { notify?: unknown }).notify;
        if (
          original !== undefined &&
          !(Array.isArray(original) && original.every((v) => typeof v === 'string' && !v.includes('\0')))
        )
          throw Error('Invalid Codex notify command.');
        if (Array.isArray(original) && original.length) script += 'exec ' + original.map(quote).join(' ') + ' "$@"\n';
      }
    }
    atomicFile(hook, script, 0o700);
    const session = a.resumedFrom?.replace(/^(?:claude|codex):/, '') || crypto.randomUUID();
    if (!uuid.test(session)) throw Error('Invalid session ID.');
    argv = visibleArguments(a.agent, a.model, { ...config, arguments: [] }, hook, session);
    const permission = a.agent === 'codex' ? '--sandbox' : '--permission-mode';
    if (args.some((v) => v === permission || v.startsWith(permission + '=') || (a.agent === 'codex' && v === '-s')))
      argv.splice(argv.indexOf(permission), 2);
    argv.splice(1, 0, ...args);
    argv.push(...extra);
    if (a.agent === 'codex') {
      argv.push('-c', 'tui.terminal_title=["session-id"]');
      if (a.resumedFrom) argv.push('resume', session);
    } else {
      a.sessionId = 'claude:' + session;
      if (a.resumedFrom) argv[argv.indexOf('--session-id')] = '--resume';
    }
  }
  const launch: Launch = {
    launchId: a.launchId,
    taskId: t.id,
    title: sessionTitle(t.title, a),
    source: a.agent,
    directory: t.directory,
    argv,
    promptFile: join(t.directory, '.kliprun', 'tasks', t.slug, a.promptFile),
    message: a.firstMessage!,
    foreground: !!a.foreground,
  };
  atomicFile(join(dir, 'launch.json'), JSON.stringify(launch));
  return launch;
}
export function readLaunch(state: string, id: string): Launch {
  return JSON.parse(readFileSync(join(launchFolder(state, id), 'launch.json'), 'utf8'));
}
export function turnEvents(state: string, a: StageAttempt) {
  const dir = launchFolder(state, a.launchId),
    processed = new Set(a.processedEvents);
  return readdirSync(dir)
    .filter((name) => /^done-\w+\.json$/.test(name) && !processed.has(name))
    .flatMap((name) => {
      const path = join(dir, name),
        info = statSync(path);
      if (info.mtimeMs < (a.eventsAfter ?? a.startedAt) || info.size > 2 * 1024 * 1024) return [];
      let event;
      try {
        event = JSON.parse(readFileSync(path, 'utf8'));
      } catch {
        return [];
      }
      if (!event || (a.agent === 'codex' ? event.type !== 'agent-turn-complete' : event.hook_event_name !== 'Stop'))
        return [];
      const raw = a.agent === 'codex' ? event['thread-id'] : event.session_id;
      if (typeof raw !== 'string' || !uuid.test(raw)) return [];
      const sessionId = a.agent + ':' + raw;
      if (a.sessionId && sessionId !== a.sessionId) return [];
      // Codex title generation uses a different thread but quotes the task prompt in its input.
      // Only the primary turn receives the launch message as a complete user message.
      if (
        a.agent === 'codex' &&
        !a.sessionId &&
        (!Array.isArray(event['input-messages']) || !event['input-messages'].includes(a.firstMessage))
      )
        return [];
      const message = a.agent === 'codex' ? event['last-assistant-message'] : event.last_assistant_message;
      return [{ name, at: info.mtimeMs, sessionId, message: typeof message === 'string' ? message : '' }];
    })
    .sort((a, b) => a.at - b.at);
}
export async function alive(a: StageAttempt) {
  if (!a.pid || !a.processStamp) return false;
  return (await processStamp(a.pid))?.slice(0, 24) === a.processStamp.slice(0, 24);
}
export async function stopOwned(state: string, a: StageAttempt) {
  if (!a.pid || !a.processStamp) return;
  const marker = a.agent === 'claude' || a.agent === 'codex' ? a.launchId : readLaunch(state, a.launchId).message;
  await stopTerminalProcess(a.pid, a.processStamp, marker);
}
