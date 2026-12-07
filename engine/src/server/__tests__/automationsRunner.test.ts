import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultAutomationInput } from '@shared/automations';
import { AutomationStore } from '../automations/store';
import { AutomationRunner } from '../automations/runner';
import { registerAutomations } from '../automations/routes';
import { parseAgentSettings } from '../workflow/agents';
import { runGit } from '../gitProcess';

const cleanups: (() => void)[] = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

function setup(fakeReply = 'All checks passed.') {
  const state = mkdtempSync(join(tmpdir(), 'kr-auto-'));
  cleanups.push(() => rmSync(state, { recursive: true, force: true }));
  const dir = join(state, 'selected project');
  mkdirSync(dir);
  const store = new AutomationStore(join(state, 'automations.sqlite3'));
  cleanups.push(() => store.close());
  const cli = join(state, 'fake-codex');
  writeFileSync(
    cli,
    `#!/usr/bin/env bun
const fs = require('node:fs');
const prompt = fs.readFileSync(0, 'utf8');
if (process.env.TOUCH_FILE) fs.writeFileSync(process.env.TOUCH_FILE, 'changed\\n');
const reply = process.env.FAKE_REPLY || ${JSON.stringify(fakeReply)};
console.log(JSON.stringify({ type: 'thread.started', thread_id: '11111111-1111-4111-8111-111111111111' }));
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }));
console.log(JSON.stringify({ type: 'turn.completed' }));
`,
  );
  chmodSync(cli, 0o700);
  const settings = parseAgentSettings({ codex: { cliPath: cli, arguments: [], model: '' } });
  const runner = new AutomationRunner(store, () => settings);
  cleanups.push(() => void runner.shutdown());
  return { dir, state, store, runner };
}

async function waitForRunDone(runner: AutomationRunner, runId: string) {
  for (let i = 0; i < 200; i++) {
    const run = runner.store.getRun(runId);
    if (run.status !== 'running') return run;
    await Bun.sleep(20);
  }
  throw Error('Run did not finish in time.');
}

test('background automation runs headlessly, detects [ALERT], captures git diff, and emits notice', async () => {
  const { dir, state, runner } = setup('[ALERT] Build failed on main');
  await runGit(dir, ['init', '-q']);
  writeFileSync(join(dir, 'app.txt'), 'v1\n');
  await runGit(dir, ['-c', 'user.name=Test', '-c', 'user.email=t@example.invalid', 'add', 'app.txt']);
  await runGit(dir, ['-c', 'user.name=Test', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init']);

  const saved = await runner.save({
    ...defaultAutomationInput(),
    title: 'CI watch',
    prompt: 'Check build',
    directory: dir,
    agent: 'codex',
    notify: 'alert_or_error',
  });

  process.env.TOUCH_FILE = join(dir, 'app.txt');
  try {
    const started = await runner.triggerManual(saved.id);
    const done = await waitForRunDone(runner, started.id);
    expect(done.status).toBe('alert');
    expect(done.summary).toBe('Build failed on main');
    expect(done.sessionId).toBe('codex:11111111-1111-4111-8111-111111111111');
    expect(done.gitDiff).toContain('+changed');
    expect(done.gitDiff).not.toContain('automations/');
    expect(done.unread).toBe(true);

    const artifacts = join(dir, 'automations', 'runs', done.id);
    expect(readFileSync(join(artifacts, 'prompt.md'), 'utf8')).toContain('Check build');
    expect(readFileSync(join(artifacts, 'report.md'), 'utf8')).toContain('[ALERT] Build failed on main');
    expect(readFileSync(join(artifacts, 'changes.diff'), 'utf8')).toBe(done.gitDiff!);
    expect(existsSync(join(artifacts, 'response.json'))).toBe(true);

    const status = runner.status();
    expect(status.notices).toHaveLength(1);
    expect(status.notices[0].kind).toBe('attention');
    expect(status.notices[0].runId).toBe(done.id);

    // Continue in terminal enqueues a visible launch resuming the session
    const launch = await runner.continueInTerminal(done.id);
    expect(launch.promptFile).toBe(join(saved.directory, 'automations', 'launches', launch.launchId, 'prompt.md'));
    expect(readFileSync(launch.promptFile, 'utf8')).toContain(done.output);
    expect(launch.message).toContain(launch.promptFile);
    expect(launch.argv).toContain('resume');
    expect(runner.status().launches).toHaveLength(1);
    runner.visible('claim', { launchId: launch.launchId });
    expect(runner.status().launches).toHaveLength(0);
    expect(existsSync(join(state, 'automations'))).toBe(false);
    expect((await runGit(dir, ['status', '--porcelain'])).out.trim()).toBe('M app.txt');
  } finally {
    delete process.env.TOUCH_FILE;
  }
});

test('scheduler respects missedRunPolicy (skip vs catch_up_once) and terminal mode launches', async () => {
  const { dir, runner } = setup('Quiet OK');
  const skipTask = await runner.save({
    ...defaultAutomationInput(),
    title: 'Skip missed',
    prompt: 'Check',
    directory: dir,
    agent: 'codex',
    missedRunPolicy: 'skip',
  });
  const catchTask = await runner.save({
    ...defaultAutomationInput(),
    title: 'Catch up',
    prompt: 'Check',
    directory: dir,
    agent: 'codex',
    mode: 'terminal',
    missedRunPolicy: 'catch_up_once',
  });

  // Backdate both nextRunAt by 10 minutes (beyond 2m grace window)
  const past = Date.now() - 10 * 60_000;
  for (const id of [skipTask.id, catchTask.id]) {
    const a = runner.store.getAutomation(id);
    a.nextRunAt = past;
    runner.store.saveAutomation(a);
  }

  await runner.tick();
  expect(runner.runs(skipTask.id)).toHaveLength(0);
  expect(runner.runs(catchTask.id)).toHaveLength(1);
  expect(runner.runs(catchTask.id)[0].trigger).toBe('catch_up');

  const launches = runner.status().launches;
  expect(launches).toHaveLength(1);
  const launch = launches[0];
  expect(launch.promptFile).toBe(join(catchTask.directory, 'automations', 'launches', launch.launchId, 'prompt.md'));
  expect(launch.message).toContain(launch.promptFile);
  expect(readFileSync(launch.promptFile, 'utf8')).toBe('Check');
  runner.visible('claim', { launchId: launches[0].launchId });
  expect(runner.runs(catchTask.id)[0].status).toBe('ok');
});

test('terminal launch records an error if the selected folder cannot hold artifacts', async () => {
  const { dir, runner } = setup();
  const saved = await runner.save({
    ...defaultAutomationInput(), title: 'Check', prompt: 'Check', directory: dir, mode: 'terminal',
  });
  writeFileSync(join(dir, 'automations'), 'existing project file');
  const run = await runner.triggerManual(saved.id);
  expect(run.status).toBe('error');
  expect(runner.runs(saved.id)[0].error).toBeTruthy();
  expect(runner.status().launches).toHaveLength(0);
  expect(readFileSync(join(dir, 'automations'), 'utf8')).toBe('existing project file');
});

test('HTTP routes enforce origin checks and CRUD lifecycle', async () => {
  const { dir, runner } = setup();
  const { Hono } = await import('hono');
  const app = new Hono();
  registerAutomations(app, runner);

  const payload = {
    automation: {
      ...defaultAutomationInput(),
      title: 'API routine',
      prompt: 'Check status',
      directory: dir,
      agent: 'codex',
    },
  };
  const cross = await app.request('http://localhost/api/automations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify(payload),
  });
  expect(cross.status).toBe(403);

  const created = await app.request('http://localhost/api/automations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  expect(created.status).toBe(200);
  const saved = (await created.json()) as { id: string };

  const boardRes = await app.request('http://localhost/api/automations');
  expect(boardRes.status).toBe(200);
  expect(((await boardRes.json()) as { automations: unknown[] }).automations).toHaveLength(1);

  const toggled = await app.request(`http://localhost/api/automations/${saved.id}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  });
  expect(toggled.status).toBe(200);
  expect(((await toggled.json()) as { enabled: boolean }).enabled).toBe(false);

  const deleted = await app.request(`http://localhost/api/automations/${saved.id}`, { method: 'DELETE' });
  expect(deleted.status).toBe(200);
  expect(runner.board().automations).toHaveLength(0);
});
