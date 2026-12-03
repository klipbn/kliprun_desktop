import { realpath, stat } from 'node:fs/promises';
import { snapshotTree } from '../workflow/git';
import { runGit } from '../gitProcess';
import type { TreeSnapshot } from '@shared/orchestrator';

export async function workspace(path: string) {
  const directory = await realpath(path);
  if (!(await stat(directory)).isDirectory()) throw Error('Choose an existing working folder.');
  const git = await runGit(directory, ['rev-parse', '--show-toplevel'], { allowFailure: true });
  const root = git.code === 0 ? await realpath(git.out.trimEnd()) : undefined;
  return { directory, root, key: root ?? directory };
}
export async function snapshot(root: string): Promise<TreeSnapshot> {
  const branch = (await runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFailure: true })).out.trim();
  const head = (await runGit(root, ['rev-parse', '--verify', 'HEAD'], { allowFailure: true })).out.trim();
  return { head, branch, tree: await snapshotTree(root, head), at: Date.now() };
}
export async function diffTrees(root: string, from: TreeSnapshot, to: TreeSnapshot) {
  const exists = await runGit(root, ['cat-file', '-e', from.tree], { allowFailure: true });
  const base = exists.code ? from.head : from.tree;
  if (!base) throw Error('The baseline Git object is unavailable.');
  const marker = '\n[Diff truncated at 2 MiB]\n',
    limit = 2 * 1024 * 1024 - Buffer.byteLength(marker);
  let truncated = false;
  const { out } = await runGit(root, ['diff', '--no-ext-diff', '--no-textconv', base, to.tree, '--'], {
    async readStdout(stream) {
      const chunks: Uint8Array[] = [];
      let left = limit;
      for await (const chunk of stream) {
        if (chunk.length > left) truncated = true;
        if (left) chunks.push(chunk.subarray(0, left));
        left = Math.max(0, left - chunk.length);
      }
      return Buffer.concat(chunks).toString('utf8') + (truncated ? marker : '');
    },
  });
  return { text: out, fallback: !!exists.code };
}
