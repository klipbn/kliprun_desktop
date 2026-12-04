import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit } from '../gitProcess';
import { snapshotTree } from '../workflow/git';

let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('a snapshot reuses the repository stat cache, so clean filters run only for changed files', async () => {
  dir = mkdtempSync(join(tmpdir(), 'kr-snapshot-'));
  const git = (...args: string[]) => runGit(dir, args),
    counter = join(dir, 'filter-runs');
  await git('init', '-q');
  await git('config', 'filter.count.clean', `sh -c 'echo "$1" >> "${counter}"; cat' - %f`);
  await git('config', 'filter.count.required', 'true');
  writeFileSync(join(dir, '.git/info/exclude'), 'filter-runs\n');
  writeFileSync(join(dir, '.gitattributes'), '*.ipynb filter=count\n');
  const past = new Date(Date.now() - 3600_000);
  for (const name of ['a.ipynb', 'b.ipynb', 'c.ipynb', '.gitattributes']) {
    if (name !== '.gitattributes') writeFileSync(join(dir, name), name);
    utimesSync(join(dir, name), past, past);
  }
  await git('add', '--all');
  await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '-m', 'Initial');
  const head = (await git('rev-parse', 'HEAD')).out.trim();
  writeFileSync(join(dir, 'b.ipynb'), 'changed');
  writeFileSync(join(dir, 'new.txt'), 'untracked');
  rmSync(counter, { force: true });
  const tree = await snapshotTree(dir, head);
  // Git may filter a changed file more than once; unchanged notebooks must not reach the filter.
  expect([...new Set(readFileSync(counter, 'utf8').trim().split('\n'))]).toEqual(['b.ipynb']);
  await git('add', '--all');
  expect(tree).toBe((await git('write-tree')).out.trim());
});
