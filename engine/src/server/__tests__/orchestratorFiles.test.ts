import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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
  const folder = new TaskFolder(info.directory, 'hello');
  await folder.create();
  await folder.write('TASK.md', 'test');
  const before = await snapshot(info.root!);
  await writeFile(join(repo, 'new-file'), 'after');
  const after = await snapshot(info.root!);
  const diff = await diffTrees(info.root!, before, after);
  expect(diff.text).toContain('+after');
  expect(diff.text).not.toContain('dirty');
  expect((await runGit(repo, ['status', '--porcelain'])).out).not.toContain('.kliprun');
  expect((await runGit(repo, ['ls-files'])).out).toBe('');
});
test('task files reject traversal and symlinks inside and above the task directory', async () => {
  const root = await temp(),
    outside = await temp(),
    folder = new TaskFolder(root, 'hello');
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
  await symlink(outside, join(fresh, '.kliprun'));
  await expect(new TaskFolder(fresh, 'hi').create()).rejects.toThrow();
});
