export type StageKey = 'plan' | 'implementation' | 'review';
export const STAGES: readonly StageKey[] = ['plan', 'implementation', 'review'];
export const ORCHESTRATOR_AGENTS = ['claude', 'codex', 'opencode', 'antigravity'] as const;
export type OrchestratorAgent = (typeof ORCHESTRATOR_AGENTS)[number];
export const agentNames: Record<OrchestratorAgent, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
};

/** Agents whose reasoning effort is set apart from the model. Antigravity encodes it in the model ID. */
export const EFFORT_AGENTS: readonly OrchestratorAgent[] = ['claude', 'codex', 'opencode'];
export const DEFAULT_EFFORTS: Partial<Record<OrchestratorAgent, readonly string[]>> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high', 'xhigh'],
  opencode: ['low', 'medium', 'high', 'xhigh', 'max'],
};
export interface StageConfig {
  enabled: boolean;
  agent: OrchestratorAgent;
  model: string;
  /** Empty or missing uses the agent default. OpenCode applies it as the model variant. */
  effort?: string;
  pauseAfter: boolean;
}
export type SupervisorStatus = 'on_track' | 'drifting' | 'stuck' | 'off_plan';
export interface SupervisorConfig {
  enabled: boolean;
  agent: OrchestratorAgent;
  model: string;
  effort?: string;
  intervalMin: 10 | 20 | 30 | 60;
  onAlert: 'notify' | 'hold';
  alertAfter: number; // 1..5
}
export interface OrchestratorTask {
  id: string;
  slug: string;
  title: string;
  description: string;
  directory: string;
  folderIdentity?: string;
  stages: Record<StageKey, StageConfig>;
  maxReturns: number;
  supervisor: SupervisorConfig;
  closeTerminals: 'on_done' | 'never';
  order: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  revision: number;
  run: TaskRun | null;
  previousRuns: TaskRun[];
}
export type RunStatus = 'running' | 'queued' | 'waiting_human' | 'needs_attention' | 'completed' | 'stopped';
export type WaitReason =
  | 'gate'
  | 'hold'
  | 'agent_waiting'
  | 'agent_needs_input'
  | 'no_app'
  | 'return_limit'
  | 'session_closed'
  | 'stage_changed_files'
  | 'branch_changed'
  | 'launch_failed'
  | 'error';
export type AttemptStatus = 'launching' | 'running' | 'waiting' | 'done' | 'failed' | 'interrupted' | 'superseded';
export interface TreeSnapshot {
  head: string;
  tree: string;
  branch: string;
  at: number;
}
export interface StageAttempt {
  id: string;
  stage: StageKey;
  round: number;
  agent: OrchestratorAgent;
  model: string;
  effort?: string;
  status: AttemptStatus;
  startedAt: number;
  finishedAt?: number;
  completedBy?: 'agent' | 'user';
  launchId: string;
  promptFile: string;
  outputFile: string;
  verdict?: 'approved' | 'changes_requested' | 'needs_input';
  sessionId?: string;
  pid?: number;
  processStamp?: string;
  turnEnds: number;
  lastTurnEndAt?: number;
  error?: string;
  warnings: string[];
  eventsAfter?: number;
  closedAt?: number;
  lastMessage?: string;
  processedEvents?: string[];
  readCheckSkipped?: boolean;
  resumedFrom?: string;
  firstMessage?: string;
  foreground?: boolean;
  staleFile?: boolean;
  before?: TreeSnapshot;
  after?: TreeSnapshot;
}
export interface TaskRun {
  id: string;
  startedAt: number;
  finishedAt?: number;
  status: RunStatus;
  stage: StageKey | null;
  wait?: { reason: WaitReason; message: string; since: number };
  hold: { source: 'user' | 'manual_work' | 'supervisor'; since: number } | null;
  manualWork?: { stage: StageKey; since: number };
  round: number;
  extraReturns?: number;
  pendingSend?: { sendId: string; launchId: string; text: string; interrupt: boolean; delivered?: boolean };
  returns: number;
  attempts: StageAttempt[];
  folder: { key: string; root?: string; branch?: string; baseline?: TreeSnapshot; lockedAt?: number; queuedAt?: number };
  supervisorSessions?: { sessionId: string; agent: OrchestratorAgent; model: string; round: number; at: number }[];
  supervisor: {
    lastSuggestion?: string;
    alertAt?: number;
    alertStatus?: SupervisorStatus;
    dismissedAt?: number;
    lastCheckAt?: number;
    activityKey?: string;
    lastStatus?: SupervisorStatus;
    consecutiveAlerts: number;
    checks: number;
  };
}
export type OrchestratorColumn = 'todo' | 'plan' | 'implementation' | 'review' | 'done';

export type TaskSettings = Pick<OrchestratorTask, 'stages' | 'supervisor' | 'maxReturns' | 'closeTerminals'>;
export type TaskInput = TaskSettings & Pick<OrchestratorTask, 'title' | 'description' | 'directory'>;
export type Verdict = NonNullable<StageAttempt['verdict']>;
export function defaultSettings(): TaskSettings {
  return {
    stages: {
      plan: { enabled: true, agent: 'claude', model: '', effort: '', pauseAfter: true },
      implementation: { enabled: true, agent: 'codex', model: '', effort: '', pauseAfter: false },
      review: { enabled: true, agent: 'claude', model: '', effort: '', pauseAfter: true },
    },
    maxReturns: 3,
    closeTerminals: 'on_done',
    supervisor: { enabled: false, agent: 'codex', model: '', effort: '', intervalMin: 20, onAlert: 'notify', alertAfter: 2 },
  };
}
const integer = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const agentConfig = (s: StageConfig | SupervisorConfig) =>
  s &&
  typeof s.enabled === 'boolean' &&
  ORCHESTRATOR_AGENTS.includes(s.agent) &&
  typeof s.model === 'string' &&
  s.model.length <= 256 &&
  !/[\x00-\x1f]/.test(s.model) &&
  !s.model.startsWith('-') &&
  (!s.effort || (EFFORT_AGENTS.includes(s.agent) && /^[a-z][a-z0-9_-]{0,31}$/i.test(s.effort)));
/** OpenCode selects effort through the provider/model#variant reference. */
export function openCodeModel(model: string, effort?: string) {
  return effort && model ? model.replace(/#[^#]*$/, '') + '#' + effort : model;
}
export function validateTask(t: TaskInput): string[] {
  const issues: string[] = [];
  if (typeof t?.title !== 'string' || !t.title.trim() || t.title.length > 200)
    issues.push('Enter a title (1–200 characters).');
  if (typeof t?.description !== 'string' || !t.description.trim()) issues.push('Enter a description.');
  if (typeof t?.directory !== 'string' || !t.directory.startsWith('/') || t.directory.includes('\0'))
    issues.push('Choose an absolute working folder.');
  for (const k of STAGES) {
    const s = t?.stages?.[k];
    if (!s || !agentConfig(s) || typeof s.pauseAfter !== 'boolean' || (k === 'implementation' && !s.enabled))
      issues.push('Invalid ' + k + ' settings.');
  }
  for (const s of [...STAGES.map((k) => t?.stages?.[k]), t?.supervisor])
    if (s?.enabled && s.agent === 'opencode' && s.effort && !s.model)
      issues.push('Choose an OpenCode model to set its effort.');
  if (!integer(t?.maxReturns, 0, 10)) issues.push('Choose 0–10 automatic returns.');
  const s = t?.supervisor;
  if (
    !agentConfig(s) ||
    ![10, 20, 30, 60].includes(s.intervalMin) ||
    !integer(s.alertAfter, 1, 5) ||
    !['notify', 'hold'].includes(s.onAlert)
  )
    issues.push('Invalid supervisor settings.');
  if (!['never', 'on_done'].includes(t?.closeTerminals)) issues.push('Invalid terminal policy.');
  return issues;
}
export function slugFor(title: string, used: ReadonlySet<string> = new Set()): string {
  const alphabet = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
  const latin = [
    'a',
    'b',
    'v',
    'g',
    'd',
    'e',
    'yo',
    'zh',
    'z',
    'i',
    'y',
    'k',
    'l',
    'm',
    'n',
    'o',
    'p',
    'r',
    's',
    't',
    'u',
    'f',
    'kh',
    'ts',
    'ch',
    'sh',
    'shch',
    '',
    'y',
    '',
    'e',
    'yu',
    'ya',
  ];
  const base =
    title
      .toLowerCase()
      .replace(/[а-яё]/g, (ch) => latin[alphabet.indexOf(ch)])
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 48)
      .replace(/^-|-$/g, '') || 'task';
  let slug = base;
  for (let i = 2; used.has(slug); i++) {
    const suffix = '-' + i;
    slug = base.slice(0, 48 - suffix.length).replace(/-$/, '') + suffix;
  }
  return slug;
}
export function taskColumn(run: Pick<TaskRun, 'stage' | 'status'> | null): OrchestratorColumn {
  if (!run || run.status === 'stopped') return 'todo';
  return run.status === 'completed' ? 'done' : (run.stage ?? 'todo');
}
export const stageLabel = (key: StageKey | 'supervisor') => key[0].toUpperCase() + key.slice(1);
export function sessionTitle(
  title: string,
  a: Pick<StageAttempt, 'round' | 'agent' | 'model' | 'status'> & { stage: StageKey | 'supervisor' },
  actualModel?: string | null,
) {
  return (
    (a.status === 'done' ? '✓ ' : '') +
    title.replace(/[\r\n]+/g, ' ').slice(0, 60) +
    ' · ' +
    stageLabel(a.stage) +
    (a.round > 1 ? ' #' + a.round : '') +
    ' · ' +
    (a.model || actualModel || agentNames[a.agent])
  );
}
export function parseStageFile(
  text: string,
  stage: StageKey,
  round: number,
): { status: 'done' | 'needs_input'; verdict?: Verdict } {
  const lines = text.replace(/\r\n/g, '\n').split('\n'),
    end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end < 1) throw Error('Missing or incomplete front matter.');
  const fields = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const entry = line.split('#')[0].trim();
    if (!entry) continue;
    const pair = /^([\w-]+):\s*(.*?)$/.exec(entry);
    if (!pair || fields.has(pair[1])) throw Error('Invalid or duplicate front matter field.');
    fields.set(pair[1], pair[2]);
  }
  if (fields.get('kliprun') !== stage) throw Error('Incorrect stage in front matter.');
  if (stage !== 'plan' && fields.get('round') !== String(round)) throw Error('Incorrect round in front matter.');
  const status = fields.get('status');
  if (status !== 'done' && status !== 'needs_input') throw Error('Expected status: done or needs_input.');
  if (stage !== 'review' || status === 'needs_input') return { status };
  const verdict = fields.get('verdict');
  if (verdict !== 'approved' && verdict !== 'changes_requested' && verdict !== 'needs_input')
    throw Error('Invalid review verdict.');
  if (verdict === 'changes_requested' && !/^\s*(?:[-*]\s+)?R-\d+\s+\[blocking\]\s+\S/m.test(lines.slice(end + 1).join('\n')))
    throw Error('Review needs a [blocking] finding.');
  return { status, verdict };
}
