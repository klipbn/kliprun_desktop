import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  nextRunAfter,
  validateAutomation,
  type Automation,
  type AutomationBoard,
  type AutomationInput,
  type AutomationRun,
  type AutomationTrigger,
} from '@shared/automations';
import { agentNames, openCodeModel, type OrchestratorAgent } from '@shared/orchestrator';
import { agentArguments, visibleArguments, type AgentSettingsMap } from '../workflow/agents';
import { AgentProtocol } from '../workflow/protocol';
import { command } from '../workflow/process';
import { configuredCLI, effortArguments } from '../orchestrator/launcher';
import { diffTrees, snapshot, workspace } from '../orchestrator/snapshots';
import { atomicFile } from '../orchestrator/taskFolder';
import { AutomationStore } from './store';

const MAX_CONCURRENT_BACKGROUND = 3;
const MISSED_RUN_GRACE_MS = 2 * 60_000;
const ALERT_INSTRUCTION =
  '\n\n[KlipRun Automation] If you find an issue, failure, or item requiring immediate user attention, begin the first line of your final response with [ALERT]. Otherwise respond normally.';

export interface AutomationLaunch {
  launchId: string;
  automationId: string;
  runId: string;
  title: string;
  source: OrchestratorAgent;
  directory: string;
  argv: string[];
  promptFile: string;
  message: string;
  foreground: boolean;
}

export interface AutomationNotice {
  id: string;
  automationId: string;
  runId: string;
  title: string;
  text: string;
  kind: 'done' | 'attention' | 'error';
}

export interface AutomationStatus {
  launches: AutomationLaunch[];
  notices: AutomationNotice[];
}

function summarize(text: string): string {
  const cleaned = text
    .replace(/^\s*\[ALERT\]\s*/i, '')
    .replace(/^#+\s*/gm, '')
    .trim();
  const firstLine = cleaned.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  return firstLine.length > 180 ? firstLine.slice(0, 179) + '…' : firstLine;
}

function escapePromptLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

function checkDirectory(path: string) {
  if (realpathSync(path) !== path) throw Error(`Automation folder has moved: ${path}`);
}

function createArtifactDirectory(workspace: string, kind: 'runs' | 'launches', id: string) {
  checkDirectory(workspace);
  let parent = workspace;
  for (const part of ['automations', kind]) {
    parent = join(parent, part);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    checkDirectory(parent);
  }
  const directory = join(parent, id);
  mkdirSync(directory, { mode: 0o700 });
  // Only this run's files should be hidden from Git, even in a project with its own automations/.
  atomicFile(join(directory, '.gitignore'), '*\n');
  return directory;
}

function recordFailure(run: AutomationRun, cause: unknown) {
  run.status = 'error';
  run.error = cause instanceof Error ? cause.message : String(cause);
  run.summary = run.error.slice(0, 180);
  run.unread = true;
}

export class AutomationRunner {
  private active = new Map<string, { automationId: string; controller: AbortController }>();
  private queuedLaunches = new Map<string, AutomationLaunch>();
  private notices: AutomationNotice[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  onChange = () => {};

  constructor(
    readonly store: AutomationStore,
    readonly settings: () => AgentSettingsMap,
  ) {
    // Recover any runs interrupted by an earlier crash/restart.
    for (const run of this.store.listRuns(undefined, 200)) {
      if (run.status === 'running') {
        run.status = 'stopped';
        run.finishedAt = Date.now();
        run.error = 'KlipRun restarted before the run finished.';
        run.summary = run.error;
        this.store.saveRun(run);
      }
    }
  }

  startScheduler(intervalMs = 15_000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
  }

  async shutdown() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const { controller } of this.active.values()) controller.abort();
    this.active.clear();
  }

  board(): AutomationBoard {
    const automations = this.store.listAutomations();
    const inbox = this.store.listRuns(undefined, 80);
    let unreadCount = 0;
    let alertCount = 0;
    let runningCount = 0;
    for (const run of inbox) {
      if (run.unread) unreadCount++;
      if (run.unread && (run.status === 'alert' || run.status === 'error')) alertCount++;
      if (run.status === 'running') runningCount++;
    }
    return { automations, groups: this.store.groups(), placements: this.store.placements(), inbox, unreadCount, alertCount, runningCount };
  }

  runs(automationId: string) {
    this.store.getAutomation(automationId);
    return this.store.listRuns(automationId, 50);
  }

  status(): AutomationStatus {
    return {
      launches: [...this.queuedLaunches.values()],
      notices: this.notices.splice(0),
    };
  }

  async save(input: AutomationInput, groupId?: string): Promise<Automation> {
    const issues = validateAutomation(input);
    if (issues.length) throw Error(issues.join(' '));
    const info = await workspace(input.directory);
    const now = Date.now();
    const existing = input.id ? this.store.getAutomation(input.id) : null;
    const enabled = input.enabled !== false;
    const nextRunAt = enabled ? nextRunAfter(input.schedule, now) : null;
    const automation: Automation = {
      id: existing?.id ?? crypto.randomUUID(),
      title: input.title.trim(),
      prompt: input.prompt,
      directory: info.directory,
      agent: input.agent,
      model: input.model,
      effort: input.effort ?? '',
      mode: input.mode,
      enabled,
      schedule: input.schedule,
      missedRunPolicy: input.missedRunPolicy,
      notify: input.notify,
      timeoutMinutes: input.timeoutMinutes,
      nextRunAt,
      lastRunAt: existing?.lastRunAt ?? null,
      lastStatus: existing?.lastStatus ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.store.saveAutomation(automation, groupId);
    this.onChange();
    return automation;
  }

  toggle(id: string, enabled: boolean): Automation {
    const a = this.store.getAutomation(id);
    a.enabled = enabled;
    a.nextRunAt = enabled ? nextRunAfter(a.schedule, Date.now()) : null;
    a.updatedAt = Date.now();
    this.store.saveAutomation(a);
    this.onChange();
    return a;
  }

  remove(id: string) {
    for (const [runId, entry] of this.active) {
      if (entry.automationId === id) {
        entry.controller.abort();
        this.active.delete(runId);
      }
    }
    for (const [launchId, launch] of this.queuedLaunches) {
      if (launch.automationId === id) this.queuedLaunches.delete(launchId);
    }
    this.store.deleteAutomation(id);
    this.onChange();
  }

  markRead(runId: string) {
    const run = this.store.markRunRead(runId);
    this.onChange();
    return run;
  }

  markAllRead() {
    this.store.markAllRead();
    this.onChange();
  }

  stopRun(runId: string) {
    const entry = this.active.get(runId);
    if (entry) {
      entry.controller.abort();
      this.active.delete(runId);
    }
    const run = this.store.getRun(runId);
    if (run.status === 'running') {
      run.status = 'stopped';
      run.finishedAt = Date.now();
      run.summary = 'Stopped by user.';
      this.store.saveRun(run);
      this.updateAutomationLast(run.automationId, run);
      this.onChange();
    }
    return run;
  }

  private hasActiveRun(automationId: string): boolean {
    for (const entry of this.active.values()) {
      if (entry.automationId === automationId) return true;
    }
    return false;
  }

  async tick(now = Date.now()) {
    for (const a of this.store.listAutomations()) {
      if (!a.enabled || a.nextRunAt === null || a.nextRunAt > now) continue;
      const late = now - a.nextRunAt > MISSED_RUN_GRACE_MS;
      const next = a.schedule.kind === 'once' ? null : nextRunAfter(a.schedule, now);
      a.nextRunAt = next;
      if (a.schedule.kind === 'once') a.enabled = false;
      a.updatedAt = now;
      this.store.saveAutomation(a);

      if (this.hasActiveRun(a.id)) continue;
      if (late && a.missedRunPolicy === 'skip') continue;
      if (a.mode === 'background' && this.active.size >= MAX_CONCURRENT_BACKGROUND) continue;

      await this.execute(a, late ? 'catch_up' : 'schedule');
    }
  }

  async triggerManual(id: string): Promise<AutomationRun> {
    const a = this.store.getAutomation(id);
    if (this.hasActiveRun(a.id)) throw Error('This automation is already running.');
    return this.execute(a, 'manual');
  }

  private updateAutomationLast(automationId: string, run: AutomationRun) {
    try {
      const a = this.store.getAutomation(automationId);
      a.lastRunAt = run.startedAt;
      a.lastStatus = run.status;
      a.updatedAt = Date.now();
      this.store.saveAutomation(a);
    } catch {
      /* Automation was deleted while run finished. */
    }
  }

  private pushNotice(a: Automation, run: AutomationRun) {
    if (a.notify === 'never') return;
    if (a.notify === 'alert_or_error' && run.status !== 'alert' && run.status !== 'error') return;
    const kind: AutomationNotice['kind'] =
      run.status === 'error' ? 'error' : run.status === 'alert' ? 'attention' : 'done';
    const text =
      run.status === 'error'
        ? run.error || 'Automation failed.'
        : run.summary || (run.status === 'alert' ? 'Attention needed.' : 'Automation finished.');
    this.notices.push({
      id: run.id,
      automationId: a.id,
      runId: run.id,
      title: a.title,
      text: text.slice(0, 220),
      kind,
    });
    if (this.notices.length > 50) this.notices.splice(0, this.notices.length - 50);
  }

  private async execute(a: Automation, trigger: AutomationTrigger): Promise<AutomationRun> {
    const run: AutomationRun = {
      id: crypto.randomUUID(),
      automationId: a.id,
      automationTitle: a.title,
      trigger,
      mode: a.mode,
      agent: a.agent,
      model: a.model,
      effort: a.effort,
      status: 'running',
      startedAt: Date.now(),
      finishedAt: null,
      summary: a.mode === 'terminal' ? 'Opening terminal tab…' : 'Running…',
      output: '',
      unread: false,
    };
    this.store.saveRun(run);
    this.updateAutomationLast(a.id, run);
    this.onChange();

    if (a.mode === 'terminal') {
      try {
        this.launchVisible(a, run, a.prompt, true);
      } catch (e) {
        recordFailure(run, e);
        run.finishedAt = Date.now();
        this.store.saveRun(run);
        this.updateAutomationLast(a.id, run);
        this.pushNotice(a, run);
        this.onChange();
      }
      return run;
    }

    const controller = new AbortController();
    this.active.set(run.id, { automationId: a.id, controller });
    void this.runBackground(a, run, controller);
    return run;
  }

  private async runBackground(a: Automation, run: AutomationRun, controller: AbortController) {
    let runDir: string | undefined;
    const timeoutMs = a.timeoutMinutes * 60_000;
    const timer = setTimeout(() => controller.abort(new Error(`Timed out after ${a.timeoutMinutes}m.`)), timeoutMs);
    let gitRoot: string | undefined;
    let before: Awaited<ReturnType<typeof snapshot>> | undefined;
    try {
      const info = await workspace(a.directory);
      runDir = createArtifactDirectory(a.directory, 'runs', run.id);
      gitRoot = info.root;
      if (gitRoot) {
        before = await snapshot(gitRoot).catch(() => undefined);
      }
      const prompt = a.notify === 'alert_or_error' ? a.prompt + ALERT_INSTRUCTION : a.prompt;
      atomicFile(join(runDir, 'prompt.md'), prompt);
      const result = await this.invokeHeadless(a, prompt, runDir, timeoutMs, controller.signal);
      const output = result.text.trim();
      const isAlert = /^\s*\[ALERT\]/i.test(output);

      let gitDiff: string | undefined;
      if (gitRoot && before) {
        const after = await snapshot(gitRoot).catch(() => undefined);
        if (after && after.tree !== before.tree) {
          const diff = await diffTrees(gitRoot, before, after).catch(() => undefined);
          if (diff?.text.trim()) gitDiff = diff.text;
        }
      }

      if (controller.signal.aborted) {
        run.status = 'stopped';
        run.summary = 'Stopped by user.';
      } else {
        run.status = isAlert ? 'alert' : 'ok';
        run.output = output;
        run.summary = summarize(output) || 'Completed with no output.';
        run.sessionId = result.sessionId;
        run.gitDiff = gitDiff;
        run.unread = true;
      }
    } catch (e) {
      if (controller.signal.aborted && !(controller.signal.reason instanceof Error && /Timed out/.test(controller.signal.reason.message))) {
        run.status = 'stopped';
        run.summary = 'Stopped by user.';
      } else {
        recordFailure(run, controller.signal.reason instanceof Error ? controller.signal.reason : e);
      }
    } finally {
      clearTimeout(timer);
      if (runDir) {
        try {
          checkDirectory(runDir);
          atomicFile(join(runDir, 'report.md'), run.output || run.error || run.summary);
          if (run.gitDiff) atomicFile(join(runDir, 'changes.diff'), run.gitDiff);
        } catch (e) {
          recordFailure(run, e);
        }
      }
      this.active.delete(run.id);
      run.finishedAt = Date.now();
      this.store.saveRun(run);
      this.updateAutomationLast(a.id, run);
      this.pushNotice(a, run);
      this.onChange();
    }
  }

  private async invokeHeadless(
    a: Automation,
    prompt: string,
    runDir: string,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<{ text: string; sessionId?: string }> {
    const allSettings = this.settings();
    const config = allSettings[a.agent] ?? { model: '', arguments: [], cliPath: '' };
    const model = a.model || config.model;

    if (a.agent === 'antigravity' || a.agent === 'opencode') {
      const promptPath = join(runDir, 'prompt.md');
      const instruction = `Read and execute the instructions in ${JSON.stringify(promptPath)}.`;
      const cli = configuredCLI(config, a.agent === 'antigravity' ? 'agy' : 'opencode');
      if (a.agent === 'antigravity') {
        const output = await command(
          [cli, ...(model ? ['--model', model] : []), '--output-format', 'json', '--print', instruction],
          { cwd: a.directory, timeout: timeoutMs, signal },
        );
        try {
          const value = JSON.parse(output);
          const id = value.session_id ?? value.conversation_id ?? value.conversationId;
          const text =
            typeof value.result === 'string'
              ? value.result
              : typeof value.response === 'string'
                ? value.response
                : typeof value.text === 'string'
                  ? value.text
                  : output;
          return {
            text,
            sessionId:
              typeof id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)
                ? 'antigravity:' + id
                : undefined,
          };
        } catch {
          return { text: output };
        }
      }
      const output = await command(
        [cli, 'run', ...(model ? ['--model', openCodeModel(model, a.effort)] : []), instruction],
        { cwd: a.directory, timeout: timeoutMs, signal },
      );
      return { text: output.replace(/\x1b\[[0-9;]*m/g, '').trim() };
    }

    const cli = agentArguments(a.agent, model, { ...config, arguments: [] })[0];
    const { args: filtered, extra } = effortArguments(a.agent, a.effort, config.arguments ?? []);
    const args = [
      cli,
      ...filtered,
      ...extra,
      ...(a.agent === 'claude'
        ? ['-p', '--output-format', 'stream-json', '--verbose']
        : ['exec', '--json', '--skip-git-repo-check']),
      ...(model ? ['--model', model] : []),
      ...(a.agent === 'codex' ? ['-'] : []),
    ];
    await command([process.execPath, join(import.meta.dir, '../workflow/agentHost.ts'), runDir], {
      input: JSON.stringify({ args, agent: a.agent, prompt, cwd: a.directory }),
      timeout: timeoutMs,
      signal,
    });
    const response = await Bun.file(join(runDir, 'response.json')).json();
    const parsed = AgentProtocol.restore(a.agent, response).result(0);
    return { text: parsed.text, sessionId: parsed.sessionId };
  }

  private launchVisible(
    a: Automation,
    run: AutomationRun,
    promptText: string,
    foreground: boolean,
    resumeSessionId?: string,
  ): AutomationLaunch {
    const launchId = crypto.randomUUID();
    const launchDir = createArtifactDirectory(a.directory, 'launches', launchId);
    const promptFile = join(launchDir, 'prompt.md');
    atomicFile(promptFile, promptText);

    const allSettings = this.settings();
    const config = allSettings[a.agent] ?? { model: '', arguments: [], cliPath: '' };
    const model = a.model || config.model;
    const { args, extra } = effortArguments(a.agent, a.effort, config.arguments ?? []);
    const message = resumeSessionId
      ? 'Continue from the automation run. Read ' + JSON.stringify(promptFile) + ' for context.'
      : 'Read ' + JSON.stringify(promptFile) + ' and follow the instructions.';

    let argv: string[];
    if (a.agent === 'opencode') {
      const cli = configuredCLI(config, 'opencode');
      const rawId = resumeSessionId?.replace(/^opencode2?:/, '');
      argv = [
        cli,
        ...(rawId ? ['--session', rawId] : []),
        ...(model ? ['--model', openCodeModel(model, a.effort)] : []),
        '--prompt',
        message,
      ];
    } else if (a.agent === 'antigravity') {
      const cli = configuredCLI(config, 'agy');
      argv = [cli, ...(model ? ['--model', model] : []), '--prompt-interactive', message];
    } else {
      const rawId = resumeSessionId?.replace(/^(?:claude|codex):/, '') || crypto.randomUUID();
      argv = visibleArguments(a.agent, model, { ...config, arguments: [] }, '/usr/bin/true', rawId);
      argv.splice(1, 0, ...args);
      argv.push(...extra);
      if (a.agent === 'codex' && resumeSessionId) argv.push('resume', rawId);
      if (a.agent === 'claude' && resumeSessionId) {
        const idx = argv.indexOf('--session-id');
        if (idx >= 0) argv[idx] = '--resume';
      }
    }

    const launch: AutomationLaunch = {
      launchId,
      automationId: a.id,
      runId: run.id,
      title: `⚡ ${escapePromptLine(a.title).slice(0, 56)} · ${model || agentNames[a.agent]}`,
      source: a.agent,
      directory: a.directory,
      argv,
      promptFile,
      message,
      foreground,
    };
    run.launchId = launchId;
    this.store.saveRun(run);
    this.queuedLaunches.set(launchId, launch);
    this.onChange();
    return launch;
  }

  async continueInTerminal(runId: string): Promise<AutomationLaunch> {
    const run = this.store.getRun(runId);
    const a = this.store.getAutomation(run.automationId);
    const context = [
      `# Automation: ${a.title}`,
      '',
      '## Original prompt',
      a.prompt,
      '',
      '## Last run output',
      run.output || run.error || run.summary,
    ].join('\n');
    return this.launchVisible(a, run, context, true, run.sessionId);
  }

  visible(action: string, body: { launchId?: string; reason?: string }) {
    const launchId = body.launchId;
    if (!launchId) throw Error('Missing launchId.');
    const launch = this.queuedLaunches.get(launchId);
    if (!launch) return;
    this.queuedLaunches.delete(launchId);

    if (action === 'claim') {
      try {
        const run = this.store.getRun(launch.runId);
        if (run.mode === 'terminal' && run.status === 'running') {
          run.status = 'ok';
          run.finishedAt = Date.now();
          run.summary = 'Opened in terminal tab.';
          run.output = 'Launched in an interactive terminal tab.';
          this.store.saveRun(run);
          this.updateAutomationLast(run.automationId, run);
          this.onChange();
        }
      } catch {
        /* Run removed. */
      }
    } else if (action === 'reject') {
      try {
        const run = this.store.getRun(launch.runId);
        if (run.mode === 'terminal' && run.status === 'running') {
          run.status = 'error';
          run.finishedAt = Date.now();
          run.error = body.reason || 'Could not open terminal tab.';
          run.summary = run.error;
          run.unread = true;
          this.store.saveRun(run);
          this.updateAutomationLast(run.automationId, run);
          this.onChange();
        }
      } catch {
        /* Run removed. */
      }
    }
  }
}
