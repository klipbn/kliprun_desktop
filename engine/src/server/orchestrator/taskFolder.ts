import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { runGit } from '../gitProcess';
const limit = 2 * 1024 * 1024;
const allowed =
  /^(?:TASK\.md|PLAN\.md|HUMAN\.md|SUPERVISOR\.md|(?:IMPLEMENTATION|REVIEW)-[1-9]\d{0,2}\.md|prompts\/[a-zA-Z0-9_-]+\.md|changes\/round-[1-9]\d{0,2}(?:-delta)?\.diff|history\/(?:[\w-]+\/)*[\w.-]+)$/;
const ownedDirs = ['prompts', 'changes', 'history'] as const;
const excludeEntries = [
  'TASK.md',
  'PLAN.md',
  'HUMAN.md',
  'SUPERVISOR.md',
  'IMPLEMENTATION-*.md',
  'REVIEW-*.md',
  'prompts/',
  'changes/',
  'history/',
] as const;
const escapeExcludeSegment = (segment: string) => segment.replace(/[\\*?[\]]/g, '\\$&');
export function atomicFile(path: string, data: string, mode = 0o600) {
  const tmp = join(dirname(path), '.tmp-' + crypto.randomUUID());
  try {
    writeFileSync(tmp, data, { mode, flag: 'wx' });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
function directory(path: string, create: boolean) {
  if (create && !existsSync(path)) mkdirSync(path, { mode: 0o700 });
  if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw Error('Unsafe task directory.');
}
function removeEmptyDirs(dir: string) {
  if (!existsSync(dir)) return;
  const info = lstatSync(dir);
  if (!info.isDirectory() || realpathSync(dir) !== dir) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmptyDirs(join(dir, entry.name));
  }
  if (readdirSync(dir).length === 0) rmdirSync(dir);
}
export class TaskFolder {
  readonly path: string;
  readonly directory: string;
  constructor(root: string) {
    this.directory = realpathSync(root);
    this.path = this.directory;
  }
  private base() {
    directory(this.path, false);
  }
  identity() {
    this.base();
    const info = lstatSync(this.path, { bigint: true });
    return [info.dev, info.ino, info.birthtimeNs].join(':');
  }
  async create() {
    this.base();
    for (const sub of ownedDirs) directory(join(this.path, sub), true);
    const [top, check] = await Promise.all([
      runGit(this.directory, ['rev-parse', '--show-toplevel'], { allowFailure: true }),
      runGit(this.directory, ['rev-parse', '--git-path', 'info/exclude'], { allowFailure: true }),
    ]);
    if (!top.code && !check.code) {
      const toplevel = realpathSync(top.out.trimEnd());
      const rel = relative(toplevel, this.directory);
      const prefix =
        rel && !rel.startsWith('..')
          ? '/' + rel.split(sep).map(escapeExcludeSegment).join('/') + '/'
          : '/';
      const patterns = excludeEntries.map((entry) => prefix + entry);
      const exclude = resolve(this.directory, check.out.trimEnd());
      mkdirSync(dirname(exclude), { recursive: true });
      if (realpathSync(dirname(exclude)) !== dirname(exclude)) throw Error('Unsafe Git exclude directory.');
      const fd = openSync(exclude, constants.O_CREAT | constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW, 0o644);
      try {
        const info = fstatSync(fd);
        if (!info.isFile() || info.nlink !== 1) throw Error('Unsafe Git exclude file.');
        const contents = readFileSync(fd, 'utf8');
        const existing = new Set(contents.split(/\r?\n/));
        const missing = patterns.filter((pattern) => !existing.has(pattern));
        if (missing.length)
          writeFileSync(fd, (contents && !contents.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
      } finally {
        closeSync(fd);
      }
    }
  }
  private file(name: string, create = false) {
    if (!allowed.test(name) || name.includes('..')) throw Error('Invalid task file.');
    this.base();
    let parent = this.path;
    for (const part of name.split('/').slice(0, -1)) {
      parent = join(parent, part);
      directory(parent, create);
    }
    const path = join(this.path, name);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info && (!info.isFile() || info.nlink !== 1 || realpathSync(path) !== path)) throw Error('Unsafe task file.');
    return path;
  }
  read(name: string) {
    const fd = openSync(this.file(name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1) throw Error('Unsafe task file.');
      const bytes = Buffer.alloc(Math.min(limit, info.size));
      const n = readSync(fd, bytes, 0, bytes.length, 0);
      return { text: bytes.toString('utf8', 0, n), mtime: info.mtimeMs, truncated: info.size > limit };
    } finally {
      closeSync(fd);
    }
  }
  optional(name: string) {
    try {
      return this.read(name);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  write(name: string, data: string) {
    atomicFile(this.file(name, true), data);
  }
  append(name: string, data: string) {
    const old = this.optional(name);
    if (old?.truncated) throw Error('Task log exceeds the size limit.');
    this.write(name, (old?.text ?? '') + data);
  }
  move(name: string, target: string) {
    renameSync(this.file(name), this.file(target, true));
  }
  list() {
    this.base();
    const files: string[] = [];
    const visit = (dir: string, prefix: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const name = prefix + e.name;
        if (e.isDirectory() && (['prompts', 'changes', 'history'].includes(name) || name.startsWith('history/')))
          visit(join(dir, e.name), name + '/');
        else if (e.isFile() && allowed.test(name) && !name.includes('..')) files.push(name);
      }
    };
    visit(this.path, '');
    return files.sort();
  }
  remove() {
    this.base();
    for (const name of this.list()) rmSync(this.file(name), { force: true });
    for (const sub of ownedDirs) removeEmptyDirs(join(this.path, sub));
  }
}
