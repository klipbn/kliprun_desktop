import { expect, test } from 'bun:test';
import { parseSupervisor, evaluateSupervisor, due } from '../orchestrator/supervisor';
import { defaultSettings, type TaskRun } from '@shared/orchestrator';

test('scheduler restores the last check, enforces its cap and excludes waiting attempts', () => {
  const s = defaultSettings().supervisor;
  s.enabled = true;
  s.intervalMin = 10;
  const run = {
    stage: 'implementation',
    status: 'running',
    attempts: [{ status: 'running', startedAt: 1 }],
    supervisor: { lastCheckAt: 600001, checks: 1 },
  } as TaskRun;
  expect(due(s, run, 900001)).toBe(false);
  expect(due(s, run, 1200001)).toBe(true);
  run.supervisor.checks = 24;
  expect(due(s, run, 1200001)).toBe(false);
  run.supervisor.checks = 1;
  run.attempts[0].status = 'waiting';
  expect(due(s, run, 1200001)).toBe(false);
});
test('no activity produces a stuck result without invoking the model', async () => {
  let calls = 0;
  const result = await evaluateSupervisor('same', 'same', 20, async () => {
    calls++;
    return { text: 'unexpected' };
  });
  expect(result.report?.status).toBe('stuck');
  expect(calls).toBe(0);
});
test('invalid model output never raises an alert, fenced JSON retains evidence', () => {
  expect(parseSupervisor('unclear')).toBeNull();
  const report = {
    status: 'off_plan' as const,
    summary: 'Different file',
    evidence: ['changed palette'],
    suggestion: 'Check the plan',
  };
  expect(parseSupervisor('```json\n' + JSON.stringify(report) + '\n```')).toEqual(report);
  expect(parseSupervisor(JSON.stringify({ ...report, evidence: 'missing array' }))).toBeNull();
});
