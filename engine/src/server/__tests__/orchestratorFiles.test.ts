import { afterEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TaskFolder } from '../orchestrator/taskFolder';
import { workspace, snapshot, diffTrees } from '../orchestrator/snapshots';
import { runGit } from '../gitProcess';
const roots: string[] = [];
async function temp() {
  const p = await mkdtemp(join(tmpdir(), 'orchestrator-files-'));
  roots.push(p);
  return p;
}
afterEach(async () => {
  for (const p of roots.splice(0)) await rm(p, { recursive: true, force: true });
});
test('snapshots isolate dirty baseline, new files and task artifacts from the real index', async () => {
  const repo = await temp();
  await runGit(repo, ['init', '-q']);
  await writeFile(join(repo, 'dirty'), 'before');
  const info = await workspace(repo);
  const folder = new TaskFolder(info.directory);
  await folder.create();
  folder.write('TASK.md', 'test');
  folder.write('PLAN.md', 'plan');
  folder.write('prompts/01-plan.md', 'prompt');
  expect(existsSync(join(repo, 'TASK.md'))).toBe(true);
  expect(existsSync(join(repo, '.kliprun'))).toBe(false);
  const before = await snapshot(info.root!);
  await writeFile(join(repo, 'new-file'), 'after');
  const after = await snapshot(info.root!);
  const diff = await diffTrees(info.root!, before, after);
  expect(diff.text).toContain('+after');
  expect(diff.text).not.toContain('dirty');
  expect(diff.text).not.toContain('TASK.md');
  expect(diff.text).not.toContain('PLAN.md');
  const status = (await runGit(repo, ['status', '--porcelain', '-uall'])).out;
  expect(status).not.toContain('TASK.md');
  expect(status).not.toContain('PLAN.md');
  expect(status).not.toContain('prompts/');
  expect((await runGit(repo, ['ls-files'])).out).toBe('');
});
test('subdirectory task folder excludes only its own stage files and remove keeps user files', async () => {
  const repo = await temp();
  await runGit(repo, ['init', '-q']);
  const taskDir = join(repo, 'tasks', '[TRG-239255]');
  await mkdir(taskDir, { recursive: true });
  await writeFile(join(taskDir, 'notes.md'), 'user note');
  const info = await workspace(taskDir);
  const folder = new TaskFolder(info.directory);
  await folder.create();
  folder.write('TASK.md', 'brief');
  folder.write('PLAN.md', 'plan');
  folder.write('prompts/01-plan.md', 'prompt');
  folder.write('history/run-1/PLAN.md', 'old');
  const status = (await runGit(repo, ['status', '--porcelain', '-uall'])).out;
  expect(status).toContain('notes.md');
  expect(status).not.toContain('TASK.md');
  expect(status).not.toContain('PLAN.md');
  expect(status).not.toContain('prompts/');
  expect(status).not.toContain('history/');
  folder.remove();
  expect(existsSync(join(taskDir, 'TASK.md'))).toBe(false);
  expect(existsSync(join(taskDir, 'PLAN.md'))).toBe(false);
  expect(existsSync(join(taskDir, 'prompts'))).toBe(false);
  expect(existsSync(join(taskDir, 'history'))).toBe(false);
  expect(await readFile(join(taskDir, 'notes.md'), 'utf8')).toBe('user note');
});
test('task files reject traversal and symlinks inside and above the task directory', async () => {
  const root = await temp(),
    outside = await temp(),
    folder = new TaskFolder(root);
  await folder.create();
  await writeFile(join(outside, 'private'), 'private');
  await symlink(join(outside, 'private'), join(folder.path, 'PLAN.md'));
  expect(() => folder.read('PLAN.md')).toThrow();
  expect(() => folder.write('../escape', 'bad')).toThrow();
  expect(() => folder.write('PLAN.md', 'bad')).toThrow();
  expect(await readFile(join(outside, 'private'), 'utf8')).toBe('private');
  await symlink(outside, join(folder.path, 'history', 'outside'));
  expect(() => folder.read('history/outside/private')).toThrow();
  const fresh = await temp();
  await symlink(outside, join(fresh, 'prompts'));
  await expect(new TaskFolder(fresh).create()).rejects.toThrow();
});
