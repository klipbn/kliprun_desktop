import type { StoredTurn } from './storedTurns';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  defaultSettings,
  parseStageFile,
  sessionTitle,
  slugFor,
  STAGES,
  stageLabel,
  taskColumn,
  validateTask,
} from '@shared/orchestrator';
import type {
  OrchestratorTask,
  StageAttempt,
  StageKey,
  TaskInput,
  TaskRun,
  WaitReason,
  Verdict,
} from '@shared/orchestrator';
import { processStamp, type AgentSettingsMap } from '../workflow/agents';
import { runGit } from '../gitProcess';
import { alive, createLaunch, readLaunch, stopOwned, turnEvents, type Launch } from './launcher';
import { taskBrief, stagePrompt } from './prompts';
import { diffTrees, snapshot, workspace } from './snapshots';
import { OrchestratorStore } from './store';
import { TaskFolder } from './taskFolder';
import { checkSupervisor, due, type InspectActivity } from './supervisor';

type Action = {
  runId?: unknown;
  comment?: string;
  target?: StageKey;
  verdict?: Verdict;
  on?: boolean;
  mode?: string;
  closeTerminals?: boolean;
  order?: number;
  deleteFolder?: boolean;
};
type Visible = { launchId?: string; pid?: number; reason?: string; sendId?: string; ok?: boolean; sessionId?: string };
const last = (t: OrchestratorTask) => t.run!.attempts.at(-1)!;
const uid = () => crypto.randomUUID();
const folder = (t: OrchestratorTask) => {
  const f = new TaskFolder(t.directory, t.slug);
  if (f.directory !== t.directory || (t.folderIdentity && existsSync(f.path) && f.identity() !== t.folderIdentity))
    throw Error('Task folder was replaced. Restore the original folder before continuing.');
  return f;
};
async function ensureFolder(t: OrchestratorTask) {
  const f = folder(t);
  if (!existsSync(f.path) || !f.optional('TASK.md')) {
    await f.create();
    t.folderIdentity = f.identity();
    f.write('TASK.md', taskBrief(t));
  }
  return f;
}
async function stageSnapshot(a: StageAttempt, root: string) {
  try {
    return await snapshot(root);
  } catch (e) {
    // Plan and Review only read the project, so a slow or broken Git must not block them.
    if (a.stage === 'implementation') throw e;
    a.readCheckSkipped = true;
    a.warnings.push('Project file check skipped: ' + (e as Error).message);
  }
}
const active = (t: OrchestratorTask) => t.run && !['completed', 'stopped'].includes(t.run.status);
const conflict = (a: string, b: string) =>
  a === b || a.startsWith(b.endsWith('/') ? b : b + '/') || b.startsWith(a.endsWith('/') ? a : a + '/');
const waitFor = (r: TaskRun, reason: WaitReason, message: string) => {
  r.status = ['gate', 'hold', 'agent_waiting', 'agent_needs_input', 'no_app'].includes(reason)
    ? 'waiting_human'
    : 'needs_attention';
  r.wait = { reason, message, since: Date.now() };
};
export class OrchestratorRunner {
  private pending: Promise<unknown> = Promise.resolve();
  private hostAt = 0;
  private recovered = new Set<string>();
  private closes: string[];
  private checks = new Map<string, { attempt: string; controller: AbortController; job: Promise<void> }>();
  inspectActivity: InspectActivity = () => ({});
  async shutdown() {
    for (const check of this.checks.values()) check.controller.abort();
    await Promise.allSettled([...this.checks.values()].map((c) => c.job));
    await this.idle();
  }
  private tasks: Map<string, OrchestratorTask>;
  workflowOwner: (key: string) => string | undefined = () => undefined;
  sessionForAntigravityPID: (pid: number) => string | undefined = () => undefined;
  storeTurn: (a: StageAttempt) => StoredTurn | undefined | Promise<StoredTurn | undefined> = () => undefined;
  actualModel: (id: string) => string | undefined = () => undefined;
  lastAgentResponse: (a: StageAttempt) => string | undefined | Promise<string | undefined> = () => undefined;
  onChange = () => {};
  constructor(
    readonly store: OrchestratorStore,
    readonly state: string,
    readonly settings: () => AgentSettingsMap,
    private readonly configHome?: string,
  ) {
    this.tasks = new Map(store.list().map((t) => [t.id, t]));
    this.closes = store.value('closes', []);
    for (const t of this.tasks.values()) {
      if (!active(t)) continue;
      this.recovered.add(t.run!.id);
      if (t.run!.pendingSend?.delivered) {
        delete t.run!.pendingSend;
        waitFor(t.run!, 'agent_waiting', 'Delivery was not confirmed. Remind the agent to continue.');
        if (last(t)) last(t).status = 'waiting';
        this.persist(t);
      }
    }
  }
  private serialize<T>(job: () => Promise<T>): Promise<T> {
    const p = this.pending.then(job);
    this.pending = p.catch(() => {});
    return p;
  }
  idle() {
    return this.pending;
  }
  private persist(t: OrchestratorTask) {
    this.store.save(t);
    this.onChange();
  }
  private task(id: string) {
    const t = this.tasks.get(id);
    if (!t) throw Error('Task not found.');
    return t;
  }
  get(id: string) {
    return this.store.get(id);
  }
  list() {
    return this.store.list();
  }
  board() {
    const tasks = this.list();
    const queue = tasks
      .filter((t) => t.run?.status === 'queued')
      .sort((a, b) => a.run!.folder.queuedAt! - b.run!.folder.queuedAt!);
    return {
      tasks: tasks.map((t) => ({
        ...t,
        column: taskColumn(t.run),
        queuedBehind:
          t.run?.status === 'queued'
            ? (this.owner(t.run.folder.key, t.id) ?? this.workflowOwner(t.run.folder.key))
            : undefined,
        queuePosition: queue.some((x) => x.id === t.id)
          ? queue.filter((x) => conflict(x.run!.folder.key, t.run!.folder.key)).findIndex((x) => x.id === t.id) + 1
          : undefined,
      })),
      selection: this.store.ui(),
    };
  }
  owner(key: string, except?: string) {
    return [...this.tasks.values()].find(
      (t) => t.id !== except && active(t) && t.run!.folder.lockedAt && conflict(key, t.run!.folder.key),
    )?.title;
  }
  writerStarted(key: string) {
    for (const other of this.tasks.values()) {
      const r = other.run,
        plan = r?.attempts.at(-1);
      if (
        r?.stage === 'plan' &&
        plan?.stage === 'plan' &&
        !plan.finishedAt &&
        !plan.readCheckSkipped &&
        conflict(key, r.folder.key)
      ) {
        plan.readCheckSkipped = true;
        this.persist(other);
      }
    }
  }
  save(value: TaskInput & { id?: string }, revision?: number) {
    return this.serialize(async () => {
      const issues = validateTask(value);
      if (issues.length) throw Error(issues.join(' '));
      const info = await workspace(value.directory);
      const input: TaskInput = {
        title: value.title.trim(),
        description: value.description,
        directory: info.directory,
        ...defaultSettings(),
        stages: Object.fromEntries(
          STAGES.map((k) => {
            const { agent, model, effort = '', enabled, pauseAfter } = value.stages[k];
            return [k, { agent, model, effort, enabled, pauseAfter }];
          }),
        ) as TaskInput['stages'],
        maxReturns: value.maxReturns,
        supervisor: { ...value.supervisor, effort: value.supervisor.effort ?? '' },
        closeTerminals: value.closeTerminals,
      };
      const old = value.id ? this.task(value.id) : undefined;
      if (old && old.revision !== revision) throw Error('Task changed. Reload before saving.');
      if (old?.run) {
        if (old.title !== input.title || old.directory !== input.directory || old.description !== input.description)
          throw Error('Identity can only change in To Do.');
        for (const k of STAGES) {
          const before = old.stages[k],
            after = input.stages[k];
          if (
            before.enabled !== after.enabled ||
            (k !== 'implementation' &&
              old.run.attempts.some((a) => a.stage === k) &&
              (before.agent !== after.agent ||
                before.model !== after.model ||
                (before.effort ?? '') !== after.effort))
          )
            throw Error('This stage has already started or its availability is locked.');
        }
      }
      const now = Date.now();
      const t = old ?? {
        id: uid(),
        slug: '',
        run: null,
        previousRuns: [],
        archived: false,
        order: now,
        revision: 0,
        createdAt: now,
        updatedAt: now,
        ...input,
      };
      if (!t.slug || t.directory !== input.directory || (!t.folderIdentity && t.title !== input.title)) {
        delete t.folderIdentity;
        t.slug = this.newSlug(input, t.id);
      }
      Object.assign(t, input);
      this.persist(t);
      this.tasks.set(t.id, t);
      const { stages, maxReturns, supervisor, closeTerminals } = input;
      this.store.updateUI({ lastSettings: { stages, maxReturns, supervisor, closeTerminals } });
      return this.get(t.id);
    });
  }
  private newSlug(t: TaskInput, id: string) {
    const parent = join(t.directory, '.kliprun', 'tasks');
    const used = new Set(
      [...this.tasks.values()].filter((v) => v.id !== id && v.directory === t.directory).map((v) => v.slug),
    );
    if (existsSync(parent)) for (const name of readdirSync(parent)) used.add(name);
    return slugFor(t.title, used);
  }
  launch(id: string) {
    return readLaunch(this.state, id);
  }
  private async closeLaunch(a: StageAttempt) {
    if (a.closedAt || this.closes.includes(a.launchId)) return;
    a.closedAt = Date.now();
    this.closes.push(a.launchId);
    this.store.put('closes', this.closes);
    if (Date.now() - this.hostAt > 15000) await stopOwned(this.state, a);
  }
  private async complete(t: OrchestratorTask) {
    const r = t.run!;
    r.status = 'completed';
    r.finishedAt = Date.now();
    delete r.wait;
    delete r.folder.lockedAt;
    r.hold = null;
    if (t.closeTerminals === 'on_done') for (const a of r.attempts) await this.closeLaunch(a);
  }
  private async begin(
    t: OrchestratorTask,
    stage: StageKey,
    mode: 'next' | 'restart' | 'resume' | 'return' = 'next',
    foreground = false,
  ) {
    const r = t.run!,
      previous = r.attempts.findLast((a) => a.stage === stage);
    r.stage = stage;
    delete r.wait;
    delete r.pendingSend;
    if (stage === 'implementation' && !r.folder.lockedAt) {
      const owner = this.owner(r.folder.key, t.id) ?? this.workflowOwner(r.folder.key);
      if (owner) {
        r.status = 'queued';
        r.folder.queuedAt ??= Date.now();
        return;
      }
      r.folder.lockedAt = Date.now();
      delete r.folder.queuedAt;
      this.writerStarted(r.folder.key);
    }
    const a: StageAttempt = {
      id: uid(),
      launchId: uid(),
      stage,
      round: r.round,
      agent: t.stages[stage].agent,
      model: t.stages[stage].model,
      effort: t.stages[stage].effort ?? '',
      status: 'launching',
      startedAt: Date.now(),
      foreground,
      turnEnds: 0,
      warnings: [],
      promptFile:
        'prompts/' +
        String(r.attempts.length + 1).padStart(2, '0') +
        '-' +
        stage +
        (stage === 'plan' ? '' : '-' + r.round) +
        '.md',
      outputFile: stage === 'plan' ? 'PLAN.md' : stage.toUpperCase() + '-' + r.round + '.md',
    };
    const f = folder(t);
    try {
      await ensureFolder(t);
      if (stage === 'plan' && (this.owner(r.folder.key, t.id) || this.workflowOwner(r.folder.key)))
        a.readCheckSkipped = true;
      if (r.folder.root && !a.readCheckSkipped) a.before = await stageSnapshot(a, r.folder.root);
      if (stage === 'implementation') {
        const oldReview = r.attempts.findLast((x) => x.stage === 'review' && x.round < r.round);
        if (oldReview) await this.closeLaunch(oldReview);
        r.supervisor = { checks: 0, consecutiveAlerts: 0 };
        r.folder.baseline ??= a.before;
        r.folder.branch ??= a.before?.branch;
      }
      if (stage === 'review' && previous && mode !== 'resume') await this.closeLaunch(previous);
      const output = f.optional(a.outputFile);
      if (output && mode !== 'resume')
        f.move(a.outputFile, 'history/' + a.outputFile.slice(0, -3) + '-attempt-' + (r.attempts.length + 1) + '.md');
      f.write(a.promptFile, stagePrompt(t, a, f.list()));
      const prefix =
        mode === 'resume'
          ? 'KlipRun restarted this session. Continue the stage: read '
          : mode === 'return' && stage === 'plan'
            ? 'The user returned the plan with comments. Read '
            : stage === 'implementation' && r.round > 1 && mode === 'next'
              ? 'Review round ' + (r.round - 1) + ' requested changes. Read '
              : 'Read ';
      a.firstMessage = prefix + '.kliprun/tasks/' + t.slug + '/' + a.promptFile + ' and follow it exactly.';
      const reusable =
        previous &&
        mode !== 'restart' &&
        (stage !== 'review' || mode === 'resume') &&
        previous.agent === a.agent &&
        previous.model === a.model &&
        (previous.effort ?? '') === a.effort;
      if (
        reusable &&
        mode !== 'resume' &&
        previous.turnEnds &&
        !previous.closedAt &&
        !this.closes.includes(previous.launchId) &&
        (await alive(previous))
      ) {
        a.launchId = previous.launchId;
        a.pid = previous.pid;
        a.sessionId = previous.sessionId;
        a.processStamp = previous.processStamp;
        a.processedEvents = [...(previous.processedEvents ?? [])];
        a.status = 'launching';
        r.pendingSend = { sendId: uid(), launchId: a.launchId, text: a.firstMessage, interrupt: false };
      } else {
        if (reusable && previous.sessionId) a.resumedFrom = previous.sessionId;
        createLaunch(this.state, t, a, this.settings(), this.configHome);
      }
      r.status = 'running';
      if (!r.pendingSend && Date.now() - this.hostAt > 15000) waitFor(r, 'no_app', 'Open KlipRun to continue.');
    } catch (e) {
      a.status = 'failed';
      a.error = (e as Error).message;
      waitFor(r, 'launch_failed', a.error);
    }
    r.attempts.push(a);
  }
  private async advance(t: OrchestratorTask) {
    const r = t.run!,
      a = last(t);
    r.hold = null;
    delete r.manualWork;
    delete r.wait;
    if (a.stage === 'review' && a.verdict === 'changes_requested') {
      if (r.returns >= t.maxReturns + (r.extraReturns ?? 0)) {
        waitFor(r, 'return_limit', 'Review still requests changes after ' + r.round + ' rounds.');
        return;
      }
      r.returns++;
      r.round++;
      await this.begin(t, 'implementation');
      return;
    }
    if (a.stage === 'plan') {
      if (r.attempts.some((x) => x.stage === 'implementation')) r.round++;
      await this.begin(t, 'implementation');
    } else if (a.stage === 'implementation' && t.stages.review.enabled) await this.begin(t, 'review');
    else await this.complete(t);
  }
  private async after(t: OrchestratorTask) {
    const r = t.run!,
      a = last(t);
    if (a.stage === 'review' && a.verdict === 'needs_input') {
      a.status = 'waiting';
      waitFor(r, 'agent_needs_input', 'The reviewer needs your input.');
      return;
    }
    if (r.hold || (t.stages[a.stage].pauseAfter && a.verdict !== 'changes_requested')) {
      waitFor(r, r.hold ? 'hold' : 'gate', stageLabel(a.stage) + ' ready for review');
      return;
    }
    await this.advance(t);
  }
  private async finish(t: OrchestratorTask, by: 'agent' | 'user', exited = false, turnAt?: number) {
    const a = last(t),
      r = t.run!,
      f = folder(t);
    try {
      const file = f.optional(a.outputFile);
      if (!file || file.mtime < a.startedAt || (!exited && turnAt !== undefined && file.mtime > turnAt + 1))
        throw Error('The agent ended its turn without an updated ' + a.outputFile + '.');
      const parsed = parseStageFile(file.text, a.stage, a.round);
      if (parsed.status === 'needs_input' || parsed.verdict === 'needs_input') {
        if (exited) throw Error('The session closed while waiting for input.');
        a.status = 'waiting';
        waitFor(r, 'agent_needs_input', 'The agent needs your input.');
        return;
      }
      a.verdict = parsed.verdict;
    } catch (e) {
      a.status = exited ? 'interrupted' : 'waiting';
      waitFor(r, exited ? 'session_closed' : 'agent_waiting', (e as Error).message);
      return;
    }
    a.status = 'done';
    a.finishedAt = Date.now();
    a.completedBy = by;
    delete a.staleFile;
    if (r.folder.root && a.before) a.after = await stageSnapshot(a, r.folder.root);
    if (r.folder.root && a.before && a.after) {
      if (a.stage !== 'plan' && a.after.branch !== r.folder.baseline?.branch) {
        waitFor(r, 'branch_changed', 'Working branch changed.');
        return;
      }
      if (a.stage === 'plan' && (this.owner(r.folder.key, t.id) || this.workflowOwner(r.folder.key)))
        a.readCheckSkipped = true;
      if (a.stage !== 'implementation' && !a.readCheckSkipped && a.before.tree !== a.after.tree) {
        const paths = (await runGit(r.folder.root, ['diff', '--name-only', a.before.tree, a.after.tree, '--'])).out.trim();
        waitFor(r, 'stage_changed_files', stageLabel(a.stage) + ' changed project files: ' + paths);
        return;
      }
      if (a.stage === 'implementation') {
        const base = r.folder.baseline!;
        const prev = r.attempts.findLast((x) => x.stage === 'implementation' && x.round < a.round && x.after)?.after ?? base;
        if (prev.tree === a.after.tree) a.warnings.push('No file changes in this round.');
        for (const [from, suffix] of [[base, ''], ...(a.round > 1 ? [[prev, '-delta']] : [])] as const) {
          const d = await diffTrees(r.folder.root, from as typeof base, a.after);
          f.write('changes/round-' + a.round + suffix + '.diff', d.text);
          if (d.fallback) a.warnings.push('Baseline tree expired. Diff uses the saved HEAD.');
        }
      }
    }
    await this.after(t);
  }
  private message(t: OrchestratorTask, text: string, interrupt = false) {
    const r = t.run!,
      a = last(t);
    if (r.pendingSend || !a?.pid || a.closedAt || this.closes.includes(a.launchId))
      throw Error('The terminal is unavailable or already has a pending message.');
    r.pendingSend = { sendId: uid(), launchId: a.launchId, text, interrupt };
  }
  action(id: string, action: string, b: Action) {
    return this.serialize(async () => {
      const t = this.task(id),
        r = t.run;
      if (b.runId !== (r?.id ?? null)) throw Error('Run changed. Reload before continuing.');
      if (b.comment !== undefined && typeof b.comment !== 'string') throw Error('Invalid comment.');
      if (action === 'start' && !r) {
        const info = await workspace(t.directory);
        if (!t.folderIdentity && existsSync(folder(t).path)) t.slug = this.newSlug(t, t.id);
        const f = folder(t);
        await f.create();
        t.folderIdentity = f.identity();
        if (t.previousRuns.length) {
          const files = f.list();
          const runNumber =
            1 + files.reduce((latest, path) => Math.max(latest, Number(/^history\/run-(\d+)\//.exec(path)?.[1] ?? 0)), 0);
          const dest = 'history/run-' + runNumber + '/';
          for (const file of files.filter((p) => !p.startsWith('history/run-'))) f.move(file, dest + file);
        }
        t.run = {
          id: uid(),
          startedAt: Date.now(),
          status: 'running',
          stage: null,
          round: 1,
          hold: null,
          returns: 0,
          attempts: [],
          folder: { key: info.key, root: info.root },
          supervisor: { consecutiveAlerts: 0, checks: 0 },
        };
        if (info.root)
          t.run.folder.branch = (
            await runGit(info.root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFailure: true })
          ).out.trim();
        f.write('TASK.md', taskBrief(t));
        await this.begin(t, t.stages.plan.enabled ? 'plan' : 'implementation', 'next', true);
      } else if (action === 'delete' && (!r || r.status === 'completed')) {
        if (b.deleteFolder === true && t.folderIdentity && existsSync(folder(t).path)) folder(t).remove();
        this.store.delete(id);
        this.tasks.delete(id);
        this.onChange();
        return;
      } else if (action === 'reorder' && !r && Number.isFinite(b.order)) t.order = b.order!;
      else if (action === 'archive' && r?.status === 'completed') t.archived = true;
      else if ((action === 'reopen' && r?.status === 'completed') || (action === 'stop' && active(t))) {
        if (action === 'stop') {
          if (b.closeTerminals !== false) for (const a of r!.attempts) await this.closeLaunch(a);
          for (const a of r!.attempts)
            if (['running', 'waiting', 'launching'].includes(a.status)) {
              a.status = 'interrupted';
              a.finishedAt = Date.now();
            }
          r!.finishedAt = Date.now();
          r!.status = 'stopped';
          delete r!.folder.lockedAt;
          delete r!.pendingSend;
        }
        t.previousRuns = [r!, ...t.previousRuns].slice(0, 10);
        t.run = null;
        t.archived = false;
      } else if (!r || !active(t)) throw Error('Action is unavailable.');
      else {
        const a = last(t),
          f = folder(t),
          reason = r.wait?.reason;
        await ensureFolder(t);
        if (action === 'hold' && typeof b.on === 'boolean' && (r.status === 'running' || r.hold))
          r.hold = b.on ? { source: 'user', since: Date.now() } : null;
        else if (action === 'approve' && (reason === 'hold' || reason === 'gate')) {
          if (b.comment?.trim())
            f.append('HUMAN.md', '\n## ' + new Date().toISOString() + ' · Approve\n\n' + b.comment + '\n');
          await this.advance(t);
        } else if (
          action === 'return' &&
          (r.status === 'needs_attention' || reason === 'gate' || reason === 'hold') &&
          b.target &&
          STAGES.includes(b.target) &&
          t.stages[b.target].enabled &&
          STAGES.indexOf(b.target) <= STAGES.indexOf(r.stage!) &&
          b.comment?.trim()
        ) {
          f.append(
            'HUMAN.md',
            '\n## ' + new Date().toISOString() + ' · Return to ' + stageLabel(b.target) + '\n\n' + b.comment + '\n',
          );
          if (b.target === 'implementation') r.round++;
          if (b.target === 'plan') {
            r.returns = 0;
            if (f.optional('PLAN.md'))
              f.move(
                'PLAN.md',
                'history/PLAN-' + (1 + f.list().filter((p) => /^history\/PLAN-\d+\.md$/.test(p)).length) + '.md',
              );
          }
          r.hold = null;
          delete r.manualWork;
          await this.begin(t, b.target, 'return');
        } else if (action === 'remind' && reason === 'agent_waiting')
          this.message(
            t,
            'KlipRun: this stage finishes only when you write ' +
              a.outputFile +
              ' with status: done (see .kliprun/tasks/' +
              t.slug +
              '/' +
              a.promptFile +
              '). If you are blocked, ask the user here.',
          );
        else if (action === 'finish-stage' && a && ['running', 'waiting'].includes(a.status)) {
          const body = f.optional(a.outputFile)?.text ?? (a.lastMessage || (await this.lastAgentResponse(a)));
          if (!body?.trim()) throw Error('No stage file or agent response is available.');
          if (a.stage === 'review' && !['approved', 'changes_requested', 'needs_input'].includes(b.verdict ?? ''))
            throw Error('Select a review verdict.');
          const header = [
            '---',
            'kliprun: ' + a.stage,
            ...(a.stage === 'plan' ? [] : ['round: ' + a.round]),
            'status: done',
            'completed_by: user',
            ...(a.stage === 'review' ? ['verdict: ' + b.verdict] : []),
            '---',
          ].join('\n');
          const text = header + '\n' + body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
          parseStageFile(text, a.stage, a.round);
          f.write(a.outputFile, text);
          await this.finish(t, 'user');
        } else if (
          (action === 'restart-stage' &&
            a &&
            (a.status !== 'done' || reason === 'stage_changed_files' || reason === 'branch_changed')) ||
          (action === 'continue' && r.manualWork && b.mode === 'restart')
        ) {
          a.status = 'superseded';
          a.finishedAt = Date.now();
          await this.closeLaunch(a);
          delete r.manualWork;
          r.hold = null;
          await this.begin(t, a.stage, 'restart');
        } else if (action === 'resume-session' && reason === 'session_closed') {
          await this.begin(t, a.stage, 'resume');
        } else if (
          action === 'continue' &&
          (reason === 'stage_changed_files' || reason === 'branch_changed' || (r.manualWork && a.status === 'done')) &&
          b.mode === 'next'
        ) {
          delete r.manualWork;
          await this.advance(t);
        } else if (action === 'one-more-round' && reason === 'return_limit') {
          r.extraReturns = (r.extraReturns ?? 0) + 1;
          await this.advance(t);
        } else if (action === 'accept-as-is' && reason === 'return_limit') {
          a.verdict = 'approved';
          a.completedBy = 'user';
          await this.complete(t);
        } else throw Error('Action is unavailable in the current state.');
      }
      this.persist(t);
      await this.drain();
      return this.get(id);
    });
  }
  private async drain() {
    const queued = [...this.tasks.values()]
      .filter((t) => t.run?.status === 'queued')
      .sort((a, b) => a.run!.folder.queuedAt! - b.run!.folder.queuedAt!);
    for (const t of queued)
      if (!this.owner(t.run!.folder.key, t.id) && !this.workflowOwner(t.run!.folder.key)) {
        await this.begin(t, 'implementation');
        this.persist(t);
      }
  }
  status(host = false) {
    return this.serialize(async () => {
      if (host) this.hostAt = Date.now();
      const launches: Launch[] = [],
        sends: NonNullable<TaskRun['pendingSend']>[] = [],
        renames: { launchId: string; title: string; done: boolean; inputContext?: string }[] = [],
        notices: { id: string; taskId: string; text: string }[] = [];
      for (const t of this.tasks.values()) {
        const r = t.run;
        if (!r) continue;
        const a = last(t);
        if (r.supervisor.alertAt && !r.supervisor.dismissedAt)
          notices.push({
            id: r.id + ':supervisor:' + r.supervisor.alertAt,
            taskId: t.id,
            text: t.title + ' · Supervisor: ' + (r.supervisor.alertStatus ?? r.supervisor.lastStatus),
          });
        if (r.pendingSend) {
          sends.push({ ...r.pendingSend });
          if (host && !r.pendingSend.delivered) {
            r.pendingSend.delivered = true;
            if (a.status === 'launching') a.eventsAfter = Date.now();
            this.persist(t);
          }
        } else if (a?.status === 'launching' && active(t)) launches.push(this.launch(a.launchId));
        const latest = new Map(r.attempts.map((a) => [a.launchId, a]));
        for (const a of latest.values())
          if (!a.closedAt)
            renames.push({
              launchId: a.launchId,
              title: sessionTitle(t.title, a, a.sessionId && !a.model ? this.actualModel(a.sessionId) : undefined),
              done: a.status === 'done' && !!active(t),
              inputContext: last(t)?.id + ':' + r.status,
            });
        if ((r.wait && r.wait.reason !== 'no_app') || r.status === 'completed')
          notices.push({
            id: [r.id, a?.id, r.wait?.since ?? r.finishedAt, r.wait?.reason ?? 'done'].join(':'),
            taskId: t.id,
            text:
              t.title +
              ' · ' +
              (!r.wait
                ? 'Done'
                : r.wait.reason === 'return_limit'
                  ? r.wait.message
                  : r.status === 'needs_attention'
                    ? stageLabel(r.stage!) + ' needs attention: ' + r.wait.message
                    : ['agent_waiting', 'agent_needs_input'].includes(r.wait.reason)
                      ? stageLabel(r.stage!) + ' is waiting for you'
                      : r.wait.message),
          });
      }
      return {
        launches,
        sends,
        renames,
        closes: [...this.closes],
        notices,
        revision: Math.max(0, ...[...this.tasks.values()].map((t) => t.updatedAt)),
      };
    });
  }
  visible(action: string, b: Visible) {
    return this.serialize(async () => {
      if (action === 'closed' && b.launchId) {
        for (const t of this.tasks.values()) {
          const attempts = [...(t.run?.attempts ?? []), ...t.previousRuns.flatMap((r) => r.attempts)].filter(
            (a) => a.launchId === b.launchId && !a.closedAt,
          );
          if (attempts.length) {
            for (const a of attempts) a.closedAt = Date.now();
            this.persist(t);
          }
        }
        this.closes = this.closes.filter((id) => id !== b.launchId);
        this.store.put('closes', this.closes);
        return;
      }
      for (const t of this.tasks.values()) {
        if (!active(t)) continue;
        const r = t.run!,
          a = last(t);
        if (action === 'sent' && r.pendingSend && r.pendingSend.sendId === b.sendId) {
          delete r.pendingSend;
          if (b.ok === true) {
            if (a.status === 'launching') {
              a.status = 'running';
              r.status = 'running';
              delete r.wait;
            }
          } else {
            a.status = 'waiting';
            waitFor(r, 'agent_waiting', b.reason || 'Message not delivered. Use Remind agent.');
          }
          this.persist(t);
          return;
        }
        if (!b.launchId) continue;
        const tab = r.attempts.findLast((x) => x.launchId === b.launchId);
        if (!tab) continue;
        if (action === 'input') {
          if (tab !== a && tab.status === 'done') {
            r.manualWork = { stage: tab.stage, since: Date.now() };
            if (r.status === 'running') r.hold = { since: Date.now(), source: 'manual_work' };
          }
        } else if (
          action === 'session' &&
          (tab.agent === 'codex' || tab.agent === 'antigravity') &&
          typeof b.sessionId === 'string' &&
          b.sessionId.startsWith(tab.agent + ':') &&
          /^(?:codex|antigravity):[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(b.sessionId) &&
          (!tab.sessionId || tab.sessionId === b.sessionId)
        )
          tab.sessionId = b.sessionId;
        else if (
          tab === a &&
          a.status === 'launching' &&
          !r.pendingSend &&
          action === 'claim' &&
          Number.isSafeInteger(b.pid) &&
          b.pid! > 1
        ) {
          a.pid = b.pid;
          a.processStamp = await processStamp(b.pid!);
          if (!a.processStamp) throw Error('Cannot verify terminal process.');
          a.status = 'running';
          r.status = 'running';
          delete r.wait;
        } else if (tab === a && a.status === 'launching' && action === 'reject') {
          a.status = 'failed';
          a.error = b.reason || 'Terminal launch rejected.';
          if (a.resumedFrom) await this.begin(t, a.stage, 'restart');
          else waitFor(r, 'launch_failed', a.error);
        } else throw Error('Stale or invalid terminal operation.');
        this.persist(t);
        return;
      }
      throw Error('Terminal request is no longer active.');
    });
  }
  tick() {
    return this.serialize(async () => {
      for (const t of this.tasks.values()) {
        const r = t.run,
          a = r?.attempts.at(-1);
        if (!r || !a || !active(t)) continue;
        if (a.status === 'launching' && !r.pendingSend && Date.now() - this.hostAt > 15000 && r.wait?.reason !== 'no_app') {
          waitFor(r, 'no_app', 'Open KlipRun to continue.');
          this.persist(t);
        }
        if (!['running', 'waiting'].includes(a.status) || r.pendingSend) continue;
        try {
          if (a.agent === 'antigravity' && !a.sessionId && a.pid) {
            const confirmed = this.sessionForAntigravityPID(a.pid);
            if (confirmed) {
              a.sessionId = confirmed;
              this.persist(t);
            }
          }
          const stored = a.agent === 'opencode' || a.agent === 'antigravity';
          const event = stored ? await this.storeTurn(a) : undefined;
          if (event?.error && event.at >= (a.eventsAfter ?? a.startedAt) && a.sessionId === event.sessionId) {
            a.status = 'failed';
            a.error = event.error;
            waitFor(r, 'error', event.error);
            this.persist(t);
            continue;
          }
          const events = stored
            ? event &&
              event.at >= (a.eventsAfter ?? a.startedAt) &&
              (!a.sessionId || event.sessionId === a.sessionId) &&
              !a.processedEvents?.includes(event.key)
              ? [{ ...event, name: event.key }]
              : []
            : turnEvents(this.state, a);
          const live = await alive(a),
            recovery = this.recovered.delete(r.id);
          if (events.length) {
            a.turnEnds += events.length;
            a.processedEvents = [...(a.processedEvents ?? []), ...events.map((e) => e.name)];
            const e = events.at(-1)!;
            a.sessionId = e.sessionId;
            a.lastTurnEndAt = e.at;
            a.lastMessage = e.message;
            await this.finish(t, 'agent', !live, e.at);
            this.persist(t);
          } else if (!live) {
            if (!recovery && a.resumedFrom && a.turnEnds === 0 && !folder(t).optional(a.outputFile)) {
              a.status = 'failed';
              a.error = 'Could not resume the previous session.';
              a.finishedAt = Date.now();
              await this.closeLaunch(a);
              await this.begin(t, a.stage, 'restart');
            } else if (recovery) {
              a.status = 'interrupted';
              waitFor(r, 'session_closed', 'The terminal closed before KlipRun recovered.');
            } else await this.finish(t, 'agent', true);
            this.persist(t);
          } else if (!a.staleFile) {
            const f = folder(t).optional(a.outputFile);
            if (f && f.mtime >= a.startedAt && Date.now() - f.mtime >= 120000) {
              try {
                if (parseStageFile(f.text, a.stage, a.round).status === 'done') {
                  a.staleFile = true;
                  this.persist(t);
                }
              } catch {
                /* Still being written. */
              }
            }
          }
        } catch (e) {
          a.status = 'failed';
          waitFor(r, 'error', (e as Error).message);
          this.persist(t);
        }
      }
      await this.drain();
      for (const [id, check] of this.checks) {
        const t = this.tasks.get(id);
        if (
          !t?.run ||
          !t.supervisor.enabled ||
          t.run.status !== 'running' ||
          last(t)?.id !== check.attempt ||
          last(t)?.status !== 'running'
        )
          check.controller.abort();
      }
      for (const t of this.tasks.values())
        if (t.run && !this.checks.has(t.id) && due(t.supervisor, t.run, Date.now())) this.startCheck(t);
    });
  }
  supervisorAction(id: string, action: string, body: { runId?: string; interrupt?: boolean }) {
    return this.serialize(async () => {
      const t = this.task(id),
        r = t.run;
      if (!r || r.id !== body.runId || !t.supervisor.enabled) throw Error('Supervisor is unavailable for this run.');
      if (action === 'check') {
        if (!due(t.supervisor, r, Date.now(), true) || this.checks.has(id))
          throw Error('No implementation is available for a check.');
        this.startCheck(t);
      } else if (action === 'dismiss') {
        r.supervisor.dismissedAt = Date.now();
        this.persist(t);
      } else if (
        action === 'send' &&
        r.stage === 'implementation' &&
        last(t).status === 'running' &&
        r.supervisor.lastSuggestion
      ) {
        const note = r.supervisor.lastSuggestion.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
        this.message(
          t,
          'Supervisor note (' +
            new Date(r.supervisor.lastCheckAt!).toISOString() +
            '): ' +
            note +
            ' Details: .kliprun/tasks/' +
            t.slug +
            '/SUPERVISOR.md',
          body.interrupt === true,
        );
        this.persist(t);
      } else throw Error('Supervisor action is unavailable.');
    });
  }
  private startCheck(t: OrchestratorTask) {
    const original = structuredClone(t),
      r = t.run!,
      attempt = last(t),
      now = Date.now();
    const controller = new AbortController();
    r.supervisor.checks++;
    r.supervisor.lastCheckAt = now;
    this.persist(t);
    const job = checkSupervisor(original, this.state, this.settings(), this.inspectActivity, controller.signal)
      .catch(() => ({ report: null, key: undefined, sessionId: undefined }))
      .then((result) =>
        this.serialize(async () => {
          if (
            controller.signal.aborted ||
            this.tasks.get(t.id)?.run?.id !== r.id ||
            last(t).id !== attempt.id ||
            last(t).status !== 'running' ||
            !t.supervisor.enabled
          )
            return;
          const s = r.supervisor,
            report = result.report,
            config = original.supervisor;
          const log = folder(t),
            time = new Date(now).toISOString(),
            label = report?.status ?? 'invalid supervisor output';
          const elapsed = Math.round((now - attempt.startedAt) / 60000);
          log.append(
            'SUPERVISOR.md',
            '\n## ' +
              time +
              ' · ' +
              label +
              ' · ' +
              config.agent +
              ' ' +
              config.model +
              ' · Implementation #' +
              attempt.round +
              ' (' +
              elapsed +
              ' min)\n\n' +
              (report
                ? [report.summary, ...report.evidence.map((s) => '- ' + s), report.suggestion].join('\n')
                : 'invalid supervisor output') +
              '\n',
          );
          s.activityKey = result.key;
          if (result.sessionId)
            (r.supervisorSessions ??= []).push({
              sessionId: result.sessionId,
              agent: config.agent,
              model: config.model,
              round: attempt.round,
              at: now,
            });
          if (report) {
            s.lastStatus = report.status;
            s.lastSuggestion = report.suggestion;
          }
          s.consecutiveAlerts = report && report.status !== 'on_track' ? s.consecutiveAlerts + 1 : 0;
          if (s.consecutiveAlerts === config.alertAfter) {
            s.alertAt = now;
            s.alertStatus = report?.status;
            delete s.dismissedAt;
            if (config.onAlert === 'hold' && !r.hold) r.hold = { source: 'supervisor', since: now };
          }
          this.persist(t);
        }),
      )
      .catch((e) => console.warn('[orchestrator supervisor]', e instanceof Error ? e.message : 'Check failed.'))
      .finally(() => this.checks.delete(t.id));
    this.checks.set(t.id, { attempt: attempt.id, controller, job });
  }
  files(id: string) {
    const t = this.task(id);
    return (t.run || t.previousRuns.length) && existsSync(folder(t).path) ? folder(t).list() : [];
  }
  readFile(id: string, name: string) {
    if (!this.files(id).includes(name)) throw Error('Unknown task file.');
    return folder(this.task(id)).read(name);
  }
  edit(id: string, name: string, text: string, runId: unknown, revision: unknown) {
    return this.serialize(async () => {
      const t = this.task(id);
      if (
        t.run?.id !== runId ||
        t.revision !== revision ||
        !t.run ||
        !['gate', 'hold'].includes(t.run.wait?.reason ?? '') ||
        last(t).outputFile !== name ||
        typeof text !== 'string'
      )
        throw Error('Only the current completed file can be edited at its gate. Refresh and try again.');
      folder(t).write(name, text);
      this.persist(t);
    });
  }
}
