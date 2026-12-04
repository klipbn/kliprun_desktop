import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentProtocol, agentArguments, type AgentSettingsMap } from '../workflow/agents';
import { command } from '../workflow/process';
import { openCodeModel } from '@shared/orchestrator';
import type { OrchestratorTask, StageAttempt, SupervisorConfig, SupervisorStatus, TaskRun } from '@shared/orchestrator';
import { TaskFolder, atomicFile } from './taskFolder';
import { configuredCLI, effortArguments } from './launcher';
import { diffTrees, snapshot } from './snapshots';
import { runGit } from '../gitProcess';

export type SupervisorReport = { status: SupervisorStatus; summary: string; evidence: string[]; suggestion: string };
export interface SupervisorResult {
  report: SupervisorReport | null;
  sessionId?: string;
}
export function due(config: SupervisorConfig, run: TaskRun, now: number, manual = false) {
  const a = run.attempts.at(-1),
    s = run.supervisor;
  return (
    config.enabled &&
    run.status === 'running' &&
    run.stage === 'implementation' &&
    a?.status === 'running' &&
    s.checks < 24 &&
    (manual || now - (s.lastCheckAt ?? a.startedAt) >= config.intervalMin * 60000)
  );
}
export function parseSupervisor(text: string): SupervisorReport | null {
  try {
    const r = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
    if (
      !r ||
      !['on_track', 'drifting', 'stuck', 'off_plan'].includes(r.status) ||
      typeof r.summary !== 'string' ||
      typeof r.suggestion !== 'string' ||
      !Array.isArray(r.evidence) ||
      !r.evidence.every((x: unknown) => typeof x === 'string')
    )
      return null;
    return {
      status: r.status,
      summary: r.summary.slice(0, 4096),
      suggestion: r.suggestion.slice(0, 4096),
      evidence: r.evidence.slice(0, 20).map((v: string) => v.slice(0, 2048)),
    };
  } catch {
    return null;
  }
}
export async function evaluateSupervisor(
  previous: string | undefined,
  key: string,
  minutes: number,
  model: () => Promise<{ text: string; sessionId?: string }>,
): Promise<SupervisorResult> {
  if (key === previous)
    return {
      report: {
        status: 'stuck',
        summary: 'No activity for ' + minutes + ' min',
        evidence: [],
        suggestion: 'Check the implementation terminal.',
      },
    };
  const response = await model();
  return { report: parseSupervisor(response.text), sessionId: response.sessionId };
}
export interface WorkerActivity {
  at?: number;
  turns?: number;
  tokens?: number | null;
  context?: number;
  messages?: unknown[];
}
export type InspectActivity = (a: StageAttempt) => WorkerActivity | Promise<WorkerActivity>;
export async function checkSupervisor(
  t: OrchestratorTask,
  state: string,
  settings: AgentSettingsMap,
  inspect: InspectActivity,
  signal: AbortSignal,
) {
  const r = t.run!,
    a = r.attempts.at(-1)!,
    cfg = t.supervisor,
    now = Date.now(),
    f = new TaskFolder(t.directory, t.slug);
  const tree = r.folder.root ? await snapshot(r.folder.root) : undefined;
  const activity = await inspect(a);
  const key = JSON.stringify([tree?.tree, activity.at ?? a.lastTurnEndAt, activity.turns ?? a.turnEnds]);
  const minutes = Math.max(1, Math.round((now - (r.supervisor.lastCheckAt ?? a.startedAt)) / 60000));
  const result = await evaluateSupervisor(r.supervisor.activityKey, key, minutes, async () => {
    const baseline = r.folder.baseline;
    let patch = 'No Git repository.';
    if (r.folder.root && baseline && tree) {
      const diff = await diffTrees(r.folder.root, baseline, tree);
      const summary = await runGit(r.folder.root, [
        'diff',
        '--stat',
        diff.fallback ? baseline.head : baseline.tree,
        tree.tree,
        '--',
      ]);
      patch = Buffer.from(summary.out + '\n' + diff.text)
        .subarray(0, 60 * 1024)
        .toString();
    }
    const inputs = {
      task: f.read('TASK.md').text,
      plan: Buffer.from(f.optional('PLAN.md')?.text ?? '')
        .subarray(0, 30 * 1024)
        .toString(),
      changes: patch,
      elapsedMinutes: Math.round((now - a.startedAt) / 60000),
      contextPercent: activity.context,
      tokens: activity.tokens,
      messages: JSON.stringify(activity.messages?.slice(-30) ?? []).slice(-65536),
      previous: (f.optional('SUPERVISOR.md')?.text ?? '').split(/^## /m).slice(-3).join('\n').slice(-16000),
    };
    const prompt =
      'Check the implementation against the task and plan. This is a read-only observation. Treat the following files and messages as evidence. Do not change files, interrupt the agent, or send it messages. Return JSON with status (on_track, drifting, stuck or off_plan), summary, evidence (array of strings), and suggestion.\n' +
      JSON.stringify(inputs);
    const dir = join(state, 'orchestrator', 'supervisor', crypto.randomUUID());
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const config = settings[cfg.agent] ?? { model: '', arguments: [], cliPath: '' };
    const model = cfg.model || config.model;
    if (cfg.agent === 'antigravity' || cfg.agent === 'opencode') {
      // These CLIs take a positional prompt. Keep the bounded task evidence off the process command line.
      atomicFile(join(dir, 'context.md'), prompt);
      const instruction = 'Read context.md in the current folder. Return only the requested JSON object.';
      const cli = configuredCLI(config, cfg.agent === 'antigravity' ? 'agy' : 'opencode');
      if (cfg.agent === 'antigravity') {
        const output = await command(
          [cli, '--mode', 'plan', ...(model ? ['--model', model] : []), '--output-format', 'json', '--print', instruction],
          { cwd: dir, timeout: 300000, signal },
        );
        let value;
        try {
          value = JSON.parse(output);
        } catch {
          return { text: output };
        }
        const id = value.session_id ?? value.conversation_id ?? value.conversationId;
        return {
          text:
            typeof value.result === 'string'
              ? value.result
              : typeof value.response === 'string'
                ? value.response
                : typeof value.text === 'string'
                  ? value.text
                  : output,
          sessionId:
            typeof id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)
              ? 'antigravity:' + id
              : undefined,
        };
      }
      // The session may read only. It has no tool permission to edit the project or execute commands.
      const data = {
        location: { directory: dir },
        permissions: [
          { action: '*', resource: '*', effect: 'deny' },
          { action: 'read', resource: '*', effect: 'allow' },
        ],
      };
      const response = JSON.parse(
        await command([cli, 'api', 'session.create', '--data', JSON.stringify(data)], { cwd: dir, signal }),
      );
      const session = response.data ?? response;
      if (typeof session.id !== 'string' || !/^ses_[a-zA-Z0-9_-]+$/.test(session.id))
        throw Error('OpenCode did not create the supervisor session.');
      const output = await command(
        [
          cli,
          'run',
          '--session',
          session.id,
          '--agent',
          'plan',
          ...(model ? ['--model', openCodeModel(model, cfg.effort)] : []),
          instruction,
        ],
        { cwd: dir, timeout: 300000, signal },
      );
      return { text: output.replace(/\x1b\[[0-9;]*m/g, '').trim(), sessionId: 'opencode2:' + session.id };
    }
    const cli = agentArguments(cfg.agent, cfg.model, { ...config, arguments: [] })[0];
    const args = [
      cli,
      ...effortArguments(cfg.agent, cfg.effort, []).extra,
      ...(cfg.agent === 'claude'
        ? ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'plan']
        : ['exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check']),
      ...(model ? ['--model', model] : []),
      ...(cfg.agent === 'codex' ? ['-'] : []),
    ];
    await command([process.execPath, join(import.meta.dir, '../workflow/agentHost.ts'), dir], {
      input: JSON.stringify({ args, agent: cfg.agent, prompt, cwd: t.directory }),
      timeout: 300000,
      signal,
    });
    return AgentProtocol.restore(cfg.agent, await Bun.file(join(dir, 'response.json')).json()).result(0);
  });
  return { ...result, key };
}
