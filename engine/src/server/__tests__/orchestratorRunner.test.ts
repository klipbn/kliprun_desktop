import { afterEach, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings } from '@shared/orchestrator';
import { OrchestratorStore } from '../orchestrator/store';
import { OrchestratorRunner } from '../orchestrator/runner';
import { parseAgentSettings } from '../workflow/agents';
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'kr-orch-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const store = new OrchestratorStore(join(dir, 'tasks.sqlite3'));
  cleanups.push(() => store.close());
  const cli = join(dir, 'fake-cli');
  writeFileSync(
    cli,
    `#!/usr/bin/env bun
const fs = require('node:fs'), args = process.argv.slice(2);
const prompt = fs.readFileSync(args.at(-1).match(/Read (.*?\\.md) and/)[1], 'utf8');
const output = prompt.match(/Write (\\.kliprun\\/tasks\\/[^\\s]+?\\.md):/)[1];
const file = output.split('/').at(-1), stage = file.split(/[.-]/)[0].toLowerCase(), round = +(file.match(/-(\\d+)/)||[])[1] || 1;
const hook = JSON.parse(args.find(a => a.startsWith('notify=')).slice(7))[0];
const verdict = stage==='review' ? (round===1?'changes_requested':'approved') : null;
fs.writeFileSync(output,'---\\nkliprun: '+stage+'\\nround: '+round+'\\nstatus: done\\n'+(verdict?'verdict: '+verdict+'\\n':'')+'---\\nR-1 [blocking] app.ts:1 — fix count');
const result = Bun.spawnSync([hook,JSON.stringify({type:'agent-turn-complete','thread-id':process.env.SESSION_ID,'input-messages':[args.at(-1)],'last-assistant-message':'Done'})]);
process.exit(result.exitCode);
`,
  );
  chmodSync(cli, 0o700);
  const settings = parseAgentSettings({ codex: { cliPath: cli, arguments: [], model: '' } });
  const runner = new OrchestratorRunner(store, dir, () => settings, dir);
  return { dir, store, runner, cli };
}
test('a report task gets a brief-first Plan and hands data collection to Implementation', async () => {
  const { dir, runner } = setup();
  const task = await runner.save({
    ...defaultSettings(), title: 'Weekly report', description: 'Summarize my Jira work for the past two weeks.', directory: dir,
  });
  const started = (await runner.action(task.id, 'start', { runId: null }))!;
  const plan = started.run!.attempts[0];
  const instructions = runner.readFile(task.id, plan.promptFile).text;
  expect(instructions).toContain('draft PLAN.md directly');
  expect(instructions).toMatch(/leave .*data collection.* to Implementation/i);
  expect(instructions).toContain('during Plan');
  expect(instructions).not.toContain('Investigate the code.');
  expect(instructions).toContain('kliprun: plan\nstatus: done');
});

test('terminal hooks drive plan, two review rounds and final gate with one implementation launch', async () => {
  const { dir, runner, cli } = setup(),
    settings = defaultSettings();
  for (const stage of Object.values(settings.stages)) stage.agent = 'codex';
  const task = await runner.save({ ...settings, title: 'Repair', description: 'Fix count', directory: dir });
  await runner.action(task.id, 'start', { runId: null });
  const id = runner.get(task.id).run!.id;
  const sessions = new Map<string, string>();
  for (const stage of ['plan', 'implementation', 'review', 'implementation', 'review'] as const) {
    const status = await runner.status(true);
    const a = runner.get(task.id).run!.attempts.at(-1)!;
    expect(a.stage).toBe(stage);
    const launch = status.launches[0];
    if (launch) {
      sessions.set(a.launchId, crypto.randomUUID());
      await runner.visible('claim', { launchId: a.launchId, pid: process.pid });
    } else {
      expect(stage).toBe('implementation');
      expect(status.sends).toHaveLength(1);
      await runner.visible('sent', { sendId: status.sends[0].sendId, ok: true });
    }
    const args = launch?.argv ?? runner.launch(a.launchId).argv;
    const line = launch?.message ?? status.sends[0].text;
    const child = Bun.spawnSync([cli, ...args.slice(1), line], {
      cwd: dir,
      env: { ...process.env, SESSION_ID: sessions.get(a.launchId) },
    });
    expect(child.stderr.toString()).toBe('');
    expect(child.exitCode).toBe(0);
    await runner.tick();
    if (stage === 'plan') await runner.action(task.id, 'approve', { runId: id });
  }
  expect(runner.get(task.id).run!.wait?.reason).toBe('gate');
  await runner.action(task.id, 'approve', { runId: id });
  expect(runner.get(task.id).run!.status).toBe('completed');
  expect(sessions.size).toBe(4);
});

test('API checks origin, task revision, run identity and files at the plan gate', async () => {
  const { runner, dir } = setup();
  const { Hono } = await import('hono');
  const { registerOrchestrator } = await import('../orchestrator/routes');
  const app = new Hono();
  registerOrchestrator(app, runner);
  const post = (path: string, data: unknown, origin?: string) =>
    app.request('http://localhost/api/orchestrator/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(data),
    });
  const task = { title: 'Inspect', description: 'Check paths', directory: dir, ...defaultSettings() };
  expect((await post('tasks', { task }, 'https://elsewhere.example')).status).toBe(403);
  const res = await post('tasks', { task });
  expect(res.status).toBe(200);
  const saved = (await res.json()) as { id: string; revision: number };
  expect((await post('tasks', { task: { ...task, id: saved.id }, revision: 0 })).status).toBe(409);
  expect((await post('tasks/' + saved.id + '/start', { runId: null })).status).toBe(200);
  expect((await post('tasks/' + saved.id + '/stop', { runId: null })).status).toBe(409);
  expect((await app.request('http://localhost/api/orchestrator/tasks/' + saved.id + '/files/TASK.md')).status).toBe(200);
});

test('manual completion, partial-file restart, queue release and reopen preserve history', async () => {
  const { runner, dir } = setup(),
    settings = defaultSettings();
  settings.stages.plan.enabled = false;
  settings.stages.review.enabled = false;
  const task = await runner.save({ ...settings, title: 'First', description: 'one', directory: dir });
  const other = await runner.save({ ...settings, title: 'Second', description: 'two', directory: dir });
  const start = async (id: string) => (await runner.action(id, 'start', { runId: null }))!.run!;
  const r = await start(task.id);
  await start(other.id);
  expect(runner.get(other.id).run!.status).toBe('queued');
  const a = r.attempts[0],
    path = join(dir, '.kliprun', 'tasks', task.slug, a.outputFile);
  writeFileSync(path, 'partial');
  await runner.action(task.id, 'restart-stage', { runId: r.id });
  expect(runner.files(task.id).some((f) => f.startsWith('history/IMPLEMENTATION-1-'))).toBe(true);
  const active = runner.get(task.id).run!.attempts.at(-1)!;
  await runner.visible('claim', { launchId: active.launchId, pid: process.pid });
  writeFileSync(path, 'Updated count.');
  await runner.action(task.id, 'finish-stage', { runId: r.id });
  expect(runner.get(task.id).run!.status).toBe('completed');
  expect(runner.readFile(task.id, a.outputFile).text).toContain('completed_by: user');
  expect(runner.get(other.id).run!.attempts).toHaveLength(1);
  await runner.action(task.id, 'reopen', { runId: r.id });
  expect(runner.get(task.id).run).toBeNull();
  expect(runner.get(task.id).previousRuns[0].id).toBe(r.id);
});

test('post-restart hook after a question completes the original attempt, and gate edit checks revision', async () => {
  const { runner, store, dir } = setup(),
    settings = defaultSettings();
  const t = await runner.save({ ...settings, title: 'Plan', description: 'ask first', directory: dir });
  const r = (await runner.action(t.id, 'start', { runId: null }))!.run!,
    a = r.attempts[0];
  await runner.visible('claim', { launchId: a.launchId, pid: process.pid });
  const hook = join(dir, 'orchestrator', 'launches', a.launchId, 'done.sh');
  const signal = () =>
    expect(
      Bun.spawnSync([hook], {
        stdin: Buffer.from(
          JSON.stringify({
            hook_event_name: 'Stop',
            session_id: a.sessionId!.slice(7),
            last_assistant_message: 'Question?',
          }),
        ),
      }).exitCode,
    ).toBe(0);
  signal();
  await runner.tick();
  expect(runner.get(t.id).run!.wait?.reason).toBe('agent_waiting');
  const path = join(dir, '.kliprun', 'tasks', t.slug, 'PLAN.md');
  writeFileSync(path, '---\nkliprun: plan\nstatus: needs_input\n---\nQuestion?');
  signal();
  await runner.tick();
  expect(runner.get(t.id).run!.wait?.reason).toBe('agent_needs_input');
  writeFileSync(path, '---\nkliprun: plan\nstatus: done\n---\nA plan.');
  const restored = new OrchestratorRunner(store, dir, runner.settings, dir);
  await restored.tick();
  expect(restored.get(t.id).run!.wait?.reason).toBe('agent_needs_input');
  signal();
  await restored.tick();
  expect(restored.get(t.id).run!.wait?.reason).toBe('gate');
  await restored.edit(t.id, 'PLAN.md', 'Updated plan', r.id, restored.get(t.id).revision);
  await expect(restored.edit(t.id, 'TASK.md', 'illegal', r.id, restored.get(t.id).revision)).rejects.toThrow();
  await restored.action(t.id, 'return', { runId: r.id, target: 'plan', comment: 'Explain the scope.' });
  expect(restored.files(t.id)).toContain('history/PLAN-1.md');
  expect(restored.readFile(t.id, 'HUMAN.md').text).toContain('Explain the scope.');
});

test('PID conflicts and ambiguous terminal candidates preserve the original card title', async () => {
  const { runner, dir } = setup(),
    settings = defaultSettings();
  const { SessionIndex } = await import('../orchestrator/sessionIndex');
  const t = await runner.save({ ...settings, title: 'Exact', directory: dir, description: 'x' });
  await runner.action(t.id, 'start', { runId: null });
  const task = runner.get(t.id);
  const a = task.run!.attempts[0];
  a.pid = 55;
  const index = new SessionIndex([task]);
  expect(index.title(a.sessionId!)).toBe('Exact · Plan · Claude Code');
  const other = structuredClone(task);
  other.id = 'different';
  expect(new SessionIndex([task, other]).title(a.sessionId!)).toBeUndefined();
});

test('review limit, manual return, completed-session input and release of a Workflow-owned folder', async () => {
  const { dir, runner } = setup(),
    settings = defaultSettings();
  const t = await runner.save({ ...settings, maxReturns: 0, title: 'Limits', description: 'Check count', directory: dir });
  const run = (await runner.action(t.id, 'start', { runId: null }))!.run!;
  const action = (s: string, b = {}) => runner.action(t.id, s, { runId: run.id, ...b });
  const complete = async (verdict?: 'approved' | 'changes_requested') => {
    const a = runner.get(t.id).run!.attempts.at(-1)!;
    await runner.visible('claim', { launchId: a.launchId, pid: process.pid });
    writeFileSync(join(dir, '.kliprun', 'tasks', t.slug, a.outputFile), 'R-1 [blocking] app:1 — update');
    await action('finish-stage', verdict ? { verdict } : {});
  };
  await runner.status(true);
  await complete();
  runner.workflowOwner = () => 'Existing workflow';
  await action('approve');
  expect(runner.get(t.id).run!.status).toBe('queued');
  runner.workflowOwner = () => undefined;
  await runner.tick();
  expect(runner.owner(dir) ?? runner.owner(runner.get(t.id).run!.folder.key)).toBe(t.title);
  await runner.visible('input', { launchId: run.attempts[0].launchId });
  expect(runner.get(t.id).run!.hold?.source).toBe('manual_work');
  await complete();
  expect(runner.get(t.id).run!.wait?.reason).toBe('hold');
  await action('continue', { mode: 'next' });
  await complete('changes_requested');
  expect(runner.get(t.id).run!.wait?.reason).toBe('return_limit');
  await action('one-more-round');
  expect(runner.get(t.id).run!.round).toBe(2);
  await complete();
  await complete('approved');
  await action('return', { target: 'review', comment: 'Recheck' });
  expect(runner.get(t.id).run!.round).toBe(2);
  await complete('approved');
  await action('return', { target: 'implementation', comment: 'One more manual round' });
  expect(runner.get(t.id).run!.returns).toBe(1);
  await action('stop', { closeTerminals: false });
  expect(runner.get(t.id).previousRuns[0].status).toBe('stopped');
});

test('Git stage checks flag plan edits, capture a dirty baseline diff and detect a branch switch', async () => {
  const { dir, runner } = setup(),
    git = async (...args: string[]) => (await import('../gitProcess')).runGit(dir, args);
  await git('init', '-q');
  await git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '--allow-empty',
    '-m',
    'Initial',
  );
  const t = await runner.save({ ...defaultSettings(), title: 'Git', description: 'Change color', directory: dir });
  const run = (await runner.action(t.id, 'start', { runId: null }))!.run!;
  const claim = async () => {
    const a = runner.get(t.id).run!.attempts.at(-1)!;
    await runner.visible('claim', { launchId: a.launchId, pid: process.pid });
    writeFileSync(join(dir, '.kliprun', 'tasks', t.slug, a.outputFile), 'result');
  };
  await claim();
  writeFileSync(join(dir, 'dirty'), 'existing');
  await runner.action(t.id, 'finish-stage', { runId: run.id });
  expect(runner.get(t.id).run!.wait?.reason).toBe('stage_changed_files');
  await runner.action(t.id, 'continue', { runId: run.id, mode: 'next' });
  await claim();
  writeFileSync(join(dir, 'new'), 'delta');
  await runner.action(t.id, 'finish-stage', { runId: run.id });
  expect(runner.readFile(t.id, 'changes/round-1.diff').text).toContain('+delta');
  await claim();
  await git('switch', '-c', 'replacement');
  await runner.action(t.id, 'finish-stage', { runId: run.id, verdict: 'approved' });
  expect(runner.get(t.id).run!.wait?.reason).toBe('branch_changed');
});

test('read-only supervisor host, streaks, notification, manual send and session naming', async () => {
  const { runner, dir, cli } = setup(),
    settings = defaultSettings();
  settings.stages.plan.enabled = false;
  settings.supervisor = { ...settings.supervisor, enabled: true, alertAfter: 2, onAlert: 'hold' };
  const sid = crypto.randomUUID();
  writeFileSync(
    cli,
    '#!/usr/bin/env bun\n' +
      'const args=process.argv.slice(2);if(!args.includes("read-only")||!args.includes("exec"))process.exit(1);\n' +
      'console.log(JSON.stringify({type:"thread.started",thread_id:' +
      JSON.stringify(sid) +
      '}));\n' +
      'console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:JSON.stringify({status:"drifting",summary:"Fixture evidence",evidence:["wrong file"],suggestion:"Restore scope."})}}));\n' +
      'console.log(JSON.stringify({type:"turn.completed"}));',
  );
  const t = await runner.save({ ...settings, title: 'Supervise', description: 'Change count', directory: dir });
  const r = (await runner.action(t.id, 'start', { runId: null }))!.run!;
  await runner.visible('claim', { launchId: r.attempts[0].launchId, pid: process.pid });
  const check = async () => {
    const last = runner.get(t.id).run!.supervisor.lastCheckAt;
    await runner.supervisorAction(t.id, 'check', { runId: r.id });
    for (let i = 0; i < 200; i++) {
      if (
        runner.files(t.id).includes('SUPERVISOR.md') &&
        runner.get(t.id).run!.supervisor.lastCheckAt !== last &&
        runner.readFile(t.id, 'SUPERVISOR.md').text.split(/^## /m).length > runner.get(t.id).run!.supervisor.checks
      )
        return;
      await Bun.sleep(10);
    }
    throw Error('Supervisor did not complete.');
  };
  await check();
  expect(runner.get(t.id).run!.supervisor.lastStatus).toBe('drifting');
  await check();
  expect(runner.get(t.id).run!.supervisor.lastStatus).toBe('stuck');
  const task = runner.get(t.id);
  expect(task.run!.hold?.source).toBe('supervisor');
  expect((await runner.status()).sends).toHaveLength(0);
  expect((await runner.status()).notices.some((n) => n.text.includes('Supervisor: stuck'))).toBe(true);
  await runner.supervisorAction(t.id, 'send', { runId: r.id, interrupt: true });
  expect((await runner.status()).sends.at(-1)?.interrupt).toBe(true);
  const { SessionIndex } = await import('../orchestrator/sessionIndex');
  expect(new SessionIndex([task]).title('codex:' + sid)).toContain('Supervisor');
  await runner.supervisorAction(t.id, 'dismiss', { runId: r.id });
  expect((await runner.status()).notices.some((n) => n.text.includes('Supervisor: stuck'))).toBe(false);
});

test('a reopened draft moved to a new project never adopts or deletes another task folder', async () => {
  const { dir, runner } = setup(),
    settings = defaultSettings();
  const first = await runner.save({ ...settings, title: 'Keep', directory: dir, description: 'task' });
  const run = (await runner.action(first.id, 'start', { runId: null }))!.run!;
  await runner.action(first.id, 'stop', { runId: run.id });
  const { mkdirSync, readFileSync } = await import('node:fs');
  const newProject = join(dir, 'new-project');
  const foreign = join(newProject, '.kliprun/tasks/keep');
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, 'TASK.md'), 'Other task');
  const moved = await runner.save({ ...runner.get(first.id), directory: newProject }, runner.get(first.id).revision);
  await runner.action(moved.id, 'delete', { runId: null, deleteFolder: true });
  expect(readFileSync(join(foreign, 'TASK.md'), 'utf8')).toBe('Other task');
});

test('a PID shared by two board rows does not rename either unresolved session', async () => {
  const { dir, runner } = setup();
  const t = await runner.save({ ...defaultSettings(), title: 'Collision', description: 'test', directory: dir });
  await runner.action(t.id, 'start', { runId: null });
  const data = runner.get(t.id),
    a = data.run!.attempts[0];
  delete a.sessionId;
  a.pid = 42;
  const { SessionIndex } = await import('../orchestrator/sessionIndex');
  const { COLUMNS } = await import('@shared/types');
  const cards = ['claude:first', 'claude:second'].map((session_id) => ({
    session_id,
    title: 'Untouched',
    children: [],
    terminal: { pid: 42, session_id, candidates: [] },
  }));
  const board = {
    columns: Object.fromEntries(
      COLUMNS.map((k) => [k, { cards: k === 'running' ? cards : [], count: k === 'running' ? 2 : 0 }]),
    ),
  } as unknown as import('@shared/types').BoardPayload;
  const result = new SessionIndex([data]).board(board);
  expect(result.columns.running.cards.map((c) => c.title)).toEqual(['Untouched', 'Untouched']);
});

test('engine restart never re-launches a dead session and a missing app retains its unclaimed launch', async () => {
  const { runner, store, dir } = setup();
  const t = await runner.save({ ...defaultSettings(), title: 'Recover', description: 'Inspect file', directory: dir });
  const r = (await runner.action(t.id, 'start', { runId: null }))!.run!;
  expect(r.wait?.reason).toBe('no_app');
  const restored = new OrchestratorRunner(store, dir, runner.settings, dir);
  expect((await restored.status(true)).launches[0].launchId).toBe(r.attempts[0].launchId);
  const child = Bun.spawn(['/bin/sleep', '30']);
  try {
    await restored.visible('claim', { launchId: r.attempts[0].launchId, pid: child.pid });
  } finally {
    child.kill();
    await child.exited;
  }
  const restarted = new OrchestratorRunner(store, dir, runner.settings, dir);
  await restarted.tick();
  expect(restarted.get(t.id).run!.wait?.reason).toBe('session_closed');
  expect((await restarted.status(true)).launches).toHaveLength(0);
  await restarted.action(t.id, 'resume-session', { runId: r.id });
  const launch = (await restarted.status(true)).launches[0];
  expect(launch.argv).toContain('--resume');
  expect(launch.launchId).not.toBe(r.attempts[0].launchId);
  await restarted.visible('reject', { launchId: launch.launchId, reason: 'Resume unavailable' });
  const fallback = (await restarted.status(true)).launches[0];
  expect(fallback.argv).toContain('--session-id');
});

test('Codex title-generation notify cannot claim the attempt before its real interactive turn', async () => {
  const { runner, dir } = setup();
  const settings = defaultSettings();
  settings.stages.plan.enabled = false;
  settings.stages.review.enabled = false;
  const t = await runner.save({ ...settings, title: 'Title helper', description: 'Fixture', directory: dir });
  const r = (await runner.action(t.id, 'start', { runId: null }))!.run!,
    a = r.attempts[0];
  await runner.visible('claim', { launchId: a.launchId, pid: process.pid });
  const hook = join(dir, 'orchestrator', 'launches', a.launchId, 'done.sh');
  const emit = (id: string, input: string) =>
    Bun.spawnSync([
      hook,
      JSON.stringify({
        type: 'agent-turn-complete',
        'thread-id': id,
        'input-messages': [input],
        'last-assistant-message': 'Output',
      }),
    ]);
  emit(crypto.randomUUID(), 'Generate a concise task title for: ' + a.firstMessage);
  await runner.tick();
  expect(runner.get(t.id).run!.attempts[0].sessionId).toBeUndefined();
  expect(runner.get(t.id).run!.attempts[0].turnEnds).toBe(0);
  const main = crypto.randomUUID();
  emit(main, a.firstMessage!);
  await runner.tick();
  expect(runner.get(t.id).run!.wait?.reason).toBe('agent_waiting');
  writeFileSync(
    join(dir, '.kliprun/tasks', t.slug, a.outputFile),
    '---\nkliprun: implementation\nround: 1\nstatus: done\n---\nFixed.',
  );
  emit(main, 'Answer to a follow-up question');
  await runner.tick();
  expect(runner.get(t.id).run!.status).toBe('completed');
});

test('a second run archives the original task files under a numbered history directory', async () => {
  const { runner, dir } = setup();
  const t = await runner.save({ ...defaultSettings(), title: 'Repeat', directory: dir, description: 'Run twice' });
  const first = (await runner.action(t.id, 'start', { runId: null }))!.run!;
  await runner.action(t.id, 'stop', { runId: first.id });
  await runner.action(t.id, 'start', { runId: null });
  expect(runner.files(t.id)).toContain('history/run-1/TASK.md');
  expect(runner.files(t.id)).toContain('history/run-1/prompts/01-plan.md');
  expect(runner.readFile(t.id, 'TASK.md').text).toContain('Run twice');
});

for (const agent of ['opencode', 'antigravity'] as const)
  test(agent + ' completes only on fresh evidence from its own session and the stage file', async () => {
    const { runner, dir } = setup(),
      config = defaultSettings();
    config.stages.plan.enabled = false;
    config.stages.review.enabled = false;
    config.stages.implementation.agent = agent;
    const t = await runner.save({ ...config, title: agent, description: 'Write OK', directory: dir });
    const r = (await runner.action(t.id, 'start', { runId: null }))!.run!,
      a = r.attempts[0];
    const launch = (await runner.status(true)).launches[0];
    expect(launch.argv).toContain(agent === 'opencode' ? '--prompt' : '--prompt-interactive');
    await runner.visible('claim', { launchId: launch.launchId, pid: process.pid });
    const sid = a.sessionId ?? 'antigravity:' + crypto.randomUUID();
    if (!a.sessionId) await runner.visible('session', { launchId: a.launchId, sessionId: sid });
    writeFileSync(
      join(dir, '.kliprun/tasks', t.slug, a.outputFile),
      '---\nkliprun: implementation\nround: 1\nstatus: done\n---\nOK',
    );
    await runner.tick();
    expect(runner.get(t.id).run!.status).toBe('running');
    runner.storeTurn = () => ({ sessionId: sid, at: a.startedAt - 100, key: 'old', message: 'OK' });
    await runner.tick();
    expect(runner.get(t.id).run!.status).toBe('running');
    runner.storeTurn = () => ({ sessionId: sid, at: Date.now(), key: 'finished', message: 'OK' });
    await runner.tick();
    expect(runner.get(t.id).run!.status).toBe('completed');
  });

test('stage effort replaces the agent setting in Claude, Codex and OpenCode launches', async () => {
  const { dir, store } = setup();
  const settings = parseAgentSettings({
    claude: { cliPath: '/usr/bin/true', model: '', arguments: ['--effort', 'low'] },
    codex: { cliPath: '/usr/bin/true', model: '', arguments: ['-c', 'model_reasoning_effort="low"'] },
    opencode: { cliPath: '/usr/bin/true', model: '', arguments: [] },
  });
  const runner = new OrchestratorRunner(store, dir, () => settings, dir);
  const cases = [
    ['claude', 'opus', 'max'],
    ['codex', 'gpt-6.2-astra', 'xhigh'],
    ['opencode', 'openai/gpt-6-astra#low', 'high'],
  ] as const;
  for (const [agent, model, effort] of cases) {
    const config = defaultSettings(),
      project = mkdtempSync(join(dir, agent + '-'));
    config.stages.plan.enabled = false;
    config.stages.review.enabled = false;
    Object.assign(config.stages.implementation, { agent, model, effort });
    const t = await runner.save({ ...config, title: agent, description: 'Effort', directory: project });
    const a = (await runner.action(t.id, 'start', { runId: null }))!.run!.attempts[0];
    expect(a.effort).toBe(effort);
    expect(runner.readFile(t.id, 'TASK.md').text).toContain(model + ' · ' + effort + ' effort');
    const argv = runner.launch(a.launchId).argv;
    if (agent === 'claude') {
      expect(argv.filter((v) => v === '--effort')).toHaveLength(1);
      expect(argv[argv.indexOf('--effort') + 1]).toBe('max');
    } else if (agent === 'codex') {
      expect(argv).toContain('model_reasoning_effort="xhigh"');
      expect(argv).not.toContain('model_reasoning_effort="low"');
    } else expect(readFileSync(argv[0], 'utf8')).toContain('"model":{"providerID":"openai","id":"gpt-6-astra","variant":"high"}');
  }
  const invalid = defaultSettings();
  invalid.stages.plan = { ...invalid.stages.plan, agent: 'antigravity', effort: 'high' };
  invalid.stages.implementation = { ...invalid.stages.implementation, agent: 'opencode', effort: 'high' };
  await expect(runner.save({ ...invalid, title: 'Invalid', description: 'Effort', directory: dir })).rejects.toThrow(
    /Invalid plan settings[\s\S]*Choose an OpenCode model to set its effort/,
  );
});

test('a failing Git snapshot skips the Plan file check but still blocks Implementation', async () => {
  const { dir, runner } = setup(),
    git = async (...args: string[]) => (await import('../gitProcess')).runGit(dir, args);
  await git('init', '-q');
  await git('config', 'filter.broken.clean', 'false');
  await git('config', 'filter.broken.required', 'true');
  writeFileSync(join(dir, '.gitattributes'), '*.dat filter=broken\n');
  writeFileSync(join(dir, 'data.dat'), 'unreadable');
  const t = await runner.save({ ...defaultSettings(), title: 'Broken Git', description: 'Plan it', directory: dir });
  const run = (await runner.action(t.id, 'start', { runId: null }))!.run!,
    plan = run.attempts[0];
  expect(plan.status).toBe('launching');
  expect(plan.readCheckSkipped).toBe(true);
  expect(plan.warnings[0]).toStartWith('Project file check skipped:');
  await runner.visible('claim', { launchId: plan.launchId, pid: process.pid });
  writeFileSync(join(dir, '.kliprun/tasks', t.slug, 'PLAN.md'), '---\nkliprun: plan\nstatus: done\n---\nPlan');
  await runner.action(t.id, 'finish-stage', { runId: run.id });
  expect(runner.get(t.id).run!.wait?.reason).toBe('gate');
  await runner.action(t.id, 'approve', { runId: run.id });
  expect(runner.get(t.id).run!.wait?.reason).toBe('launch_failed');
});
