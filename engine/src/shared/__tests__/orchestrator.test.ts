import { expect, test } from 'bun:test';
import { slugFor, parseStageFile, taskColumn, defaultSettings, validateTask } from '../orchestrator';

test('task folders are stable, transliterated and bounded including suffixes', () => {
  expect(slugFor('[ABC-123] Исправить редирект логина')).toBe('abc-123-ispravit-redirekt-logina');
  expect(slugFor('!?')).toBe('task');
  expect(slugFor('a'.repeat(70), new Set(['a'.repeat(48)]))).toBe('a'.repeat(46) + '-2');
});
test('review completion requires the matching stage, round and a blocking finding', () => {
  const file =
    '---\nkliprun: review\nround: 2\nstatus: done # complete\nunknown: anything\nverdict: changes_requested\n---\n';
  expect(() => parseStageFile(file, 'review', 2)).toThrow(/blocking/);
  expect(() => parseStageFile(file, 'review', 1)).toThrow(/round/i);
  expect(() => parseStageFile(file, 'plan', 2)).toThrow(/stage/i);
  expect(parseStageFile(file + 'R-1 [blocking] app.ts:1 — incorrect count', 'review', 2).verdict).toBe('changes_requested');
  expect(() => parseStageFile(file.replace('status: done', 'status: done\nstatus: needs_input'), 'review', 2)).toThrow();
});
test('settings reject a disabled implementation and nonintegral limits', () => {
  const input = { ...defaultSettings(), title: 'a', description: 'b', directory: '/tmp' };
  expect(validateTask(input)).toEqual([]);
  expect(validateTask({ ...input, maxReturns: 0.5 }).length).toBeGreaterThan(0);
  input.stages.implementation.enabled = false;
  expect(validateTask(input).length).toBeGreaterThan(0);
});
test('waiting and queued tasks keep their stage column', () => {
  expect(taskColumn(null)).toBe('todo');
  for (const status of ['running', 'queued', 'waiting_human', 'needs_attention'] as const)
    expect(taskColumn({ status, stage: 'implementation' })).toBe('implementation');
  expect(taskColumn({ status: 'completed', stage: 'review' })).toBe('done');
  expect(taskColumn({ status: 'stopped', stage: 'plan' })).toBe('todo');
});
