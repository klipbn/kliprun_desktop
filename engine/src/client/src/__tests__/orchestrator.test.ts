import { expect, test } from 'bun:test';
import { dropAction } from '../orchestrator/board';
import { defaultSettings, type OrchestratorTask } from '@shared/orchestrator';
test('dragging is a state-dependent command and respects disabled stages', () => {
  const task = { ...defaultSettings(), run: null } as OrchestratorTask;
  expect(dropAction(task, 'plan')).toBe('start');
  task.stages.plan.enabled = false;
  expect(dropAction(task, 'plan')).toBeNull();
  expect(dropAction(task, 'implementation')).toBe('start');
  task.run = { stage: 'review', status: 'waiting_human', wait: { reason: 'gate' } } as NonNullable<OrchestratorTask['run']>;
  expect(dropAction(task, 'implementation')).toBe('return');
  expect(dropAction(task, 'done')).toBe('approve');
  task.run.status = 'running';
  delete task.run.wait;
  expect(dropAction(task, 'done')).toBeNull();
});
