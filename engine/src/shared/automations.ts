import { EFFORT_AGENTS, ORCHESTRATOR_AGENTS, type OrchestratorAgent } from './orchestrator';

export type AutomationMode = 'background' | 'terminal';
export type MissedRunPolicy = 'skip' | 'catch_up_once';
export type NotifyPolicy = 'alert_or_error' | 'always' | 'never';
export type AutomationRunStatus = 'running' | 'ok' | 'alert' | 'error' | 'stopped';
export type AutomationTrigger = 'schedule' | 'manual' | 'catch_up';

export type AutomationSchedule =
  | { kind: 'interval'; everyMinutes: number }
  | { kind: 'daily'; time: string; weekdaysOnly?: boolean }
  | { kind: 'weekly'; days: number[]; time: string }
  | { kind: 'once'; runAt: number }
  | { kind: 'cron'; expression: string };

export interface AutomationInput {
  id?: string;
  title: string;
  prompt: string;
  directory: string;
  agent: OrchestratorAgent;
  model: string;
  effort?: string;
  mode: AutomationMode;
  enabled: boolean;
  schedule: AutomationSchedule;
  missedRunPolicy: MissedRunPolicy;
  notify: NotifyPolicy;
  timeoutMinutes: number;
}

export interface Automation extends Omit<AutomationInput, 'id'> {
  id: string;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: AutomationRunStatus | null;
  createdAt: number;
  updatedAt: number;
}

export interface AutomationRun {
  id: string;
  automationId: string;
  automationTitle: string;
  trigger: AutomationTrigger;
  mode: AutomationMode;
  agent: OrchestratorAgent;
  model: string;
  effort?: string;
  status: AutomationRunStatus;
  startedAt: number;
  finishedAt: number | null;
  summary: string;
  output: string;
  error?: string;
  gitDiff?: string;
  sessionId?: string;
  launchId?: string;
  unread: boolean;
}

export interface RoutineGroup {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface RoutinePlacement {
  groupId: string;
  favorite: boolean;
}

export interface AutomationBoard {
  automations: Automation[];
  groups: RoutineGroup[];
  placements: Record<string, RoutinePlacement>;
  inbox: AutomationRun[];
  unreadCount: number;
  alertCount: number;
  runningCount: number;
}

export interface AutomationTemplate {
  id: string;
  label: string;
  title: string;
  prompt: string;
  schedule: AutomationSchedule;
  notify: NotifyPolicy;
  mode: AutomationMode;
}

export const AUTOMATION_TEMPLATES: readonly AutomationTemplate[] = [
  {
    id: 'morning-digest',
    label: 'Morning digest',
    title: 'Morning digest',
    prompt:
      'Prepare a concise morning briefing for today: summarize recent changes, open blockers, and top priorities. Keep it scannable with bullet points.',
    schedule: { kind: 'daily', time: '09:00', weekdaysOnly: true },
    notify: 'always',
    mode: 'background',
  },
  {
    id: 'repo-ci-check',
    label: 'Repo & CI check',
    title: 'Repo & CI check',
    prompt:
      'Check git status, recent commits, and run the project test suite. Report only real failures, broken checks, or unexpected regressions.',
    schedule: { kind: 'interval', everyMinutes: 120 },
    notify: 'alert_or_error',
    mode: 'background',
  },
  {
    id: 'daily-changelog',
    label: 'Daily changelog',
    title: 'Daily changelog',
    prompt:
      'Summarize all commits and notable work done in this folder over the last 24 hours as a clean Markdown changelog grouped by topic.',
    schedule: { kind: 'daily', time: '18:00', weekdaysOnly: true },
    notify: 'always',
    mode: 'background',
  },
];

export function defaultAutomationInput(): AutomationInput {
  return {
    title: '',
    prompt: '',
    directory: '',
    agent: 'claude',
    model: '',
    effort: '',
    mode: 'background',
    enabled: true,
    schedule: { kind: 'daily', time: '09:00', weekdaysOnly: true },
    missedRunPolicy: 'skip',
    notify: 'alert_or_error',
    timeoutMinutes: 15,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseTime(time: string): { hour: number; minute: number } | null {
  const m = TIME_RE.exec(time);
  if (!m) return null;
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

interface ParsedCron {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domWild: boolean;
  dowWild: boolean;
}

function parseCronField(field: string, min: number, max: number, map7To0 = false): Set<number> | null {
  const result = new Set<number>();
  for (const rawPart of field.split(',')) {
    const part = rawPart.trim();
    if (!part) return null;
    const [rangePart, stepPart, extra] = part.split('/');
    if (extra !== undefined) return null;
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return null;
      step = Number(stepPart);
      if (step < 1 || step > max - min + 1) return null;
    }
    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [a, b, more] = rangePart.split('-');
      if (more !== undefined || !/^\d+$/.test(a) || !/^\d+$/.test(b)) return null;
      start = Number(a);
      end = Number(b);
      if (start < min || end > max || start > end) return null;
    } else {
      if (!/^\d+$/.test(rangePart)) return null;
      start = Number(rangePart);
      end = stepPart !== undefined ? max : start;
      if (start < min || start > max) return null;
    }
    for (let v = start; v <= end; v += step) {
      result.add(map7To0 && v === 7 ? 0 : v);
    }
  }
  return result.size > 0 ? result : null;
}

export function parseCron(expression: string): ParsedCron | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = parseCronField(parts[0], 0, 59);
  const hour = parseCronField(parts[1], 0, 23);
  const dom = parseCronField(parts[2], 1, 31);
  const month = parseCronField(parts[3], 1, 12);
  const dow = parseCronField(parts[4], 0, 7, true);
  if (!minute || !hour || !dom || !month || !dow) return null;
  return {
    minute,
    hour,
    dom,
    month,
    dow,
    domWild: parts[2] === '*',
    dowWild: parts[4] === '*',
  };
}

export function validateCron(expression: string): boolean {
  return parseCron(expression) !== null;
}

/**
 * Computes the next scheduled fire timestamp strictly after `fromMs` in local time.
 * Returns null if a one-shot schedule is already in the past or if a schedule is invalid.
 */
export function nextRunAfter(schedule: AutomationSchedule, fromMs: number): number | null {
  if (!Number.isFinite(fromMs)) return null;
  if (schedule.kind === 'interval') {
    if (!Number.isInteger(schedule.everyMinutes) || schedule.everyMinutes < 1 || schedule.everyMinutes > 10080) {
      return null;
    }
    return fromMs + schedule.everyMinutes * 60_000;
  }
  if (schedule.kind === 'once') {
    if (!Number.isFinite(schedule.runAt)) return null;
    return schedule.runAt > fromMs ? schedule.runAt : null;
  }
  if (schedule.kind === 'daily') {
    const parsed = parseTime(schedule.time);
    if (!parsed) return null;
    const base = new Date(fromMs);
    for (let offset = 0; offset <= 7; offset++) {
      const candidate = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate() + offset,
        parsed.hour,
        parsed.minute,
        0,
        0,
      );
      if (candidate.getTime() <= fromMs) continue;
      const day = candidate.getDay();
      if (schedule.weekdaysOnly && (day === 0 || day === 6)) continue;
      return candidate.getTime();
    }
    return null;
  }
  if (schedule.kind === 'weekly') {
    const parsed = parseTime(schedule.time);
    if (!parsed || !Array.isArray(schedule.days) || schedule.days.length === 0) return null;
    const allowed = new Set(schedule.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
    if (allowed.size === 0) return null;
    const base = new Date(fromMs);
    for (let offset = 0; offset <= 8; offset++) {
      const candidate = new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate() + offset,
        parsed.hour,
        parsed.minute,
        0,
        0,
      );
      if (candidate.getTime() <= fromMs) continue;
      if (allowed.has(candidate.getDay())) return candidate.getTime();
    }
    return null;
  }
  if (schedule.kind === 'cron') {
    const cron = parseCron(schedule.expression);
    if (!cron) return null;
    const cursor = new Date(Math.floor(fromMs / 60_000) * 60_000 + 60_000);
    const limitYear = cursor.getFullYear() + 2;
    while (cursor.getFullYear() <= limitYear) {
      if (!cron.month.has(cursor.getMonth() + 1)) {
        cursor.setMonth(cursor.getMonth() + 1, 1);
        cursor.setHours(0, 0, 0, 0);
        continue;
      }
      const domMatch = cron.dom.has(cursor.getDate());
      const dowMatch = cron.dow.has(cursor.getDay());
      const dayOk =
        cron.domWild && cron.dowWild
          ? true
          : cron.domWild
            ? dowMatch
            : cron.dowWild
              ? domMatch
              : domMatch || dowMatch;
      if (!dayOk) {
        cursor.setDate(cursor.getDate() + 1);
        cursor.setHours(0, 0, 0, 0);
        continue;
      }
      if (!cron.hour.has(cursor.getHours())) {
        cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
        continue;
      }
      if (!cron.minute.has(cursor.getMinutes())) {
        cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
        continue;
      }
      return cursor.getTime();
    }
    return null;
  }
  return null;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function describeSchedule(schedule: AutomationSchedule): string {
  switch (schedule.kind) {
    case 'interval':
      if (schedule.everyMinutes % 60 === 0) {
        const hours = schedule.everyMinutes / 60;
        return hours === 1 ? 'Every hour' : `Every ${hours}h`;
      }
      return `Every ${schedule.everyMinutes}m`;
    case 'daily':
      return `${schedule.weekdaysOnly ? 'Weekdays' : 'Daily'} ${schedule.time}`;
    case 'weekly': {
      const days = [...new Set(schedule.days)]
        .filter((d) => d >= 0 && d <= 6)
        .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
        .map((d) => DAY_NAMES[d]);
      return `${days.join(', ') || 'Weekly'} ${schedule.time}`;
    }
    case 'once':
      return 'Once · ' + new Date(schedule.runAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    case 'cron':
      return `Cron ${schedule.expression.trim()}`;
  }
}

export function validateAutomation(input: AutomationInput): string[] {
  const issues: string[] = [];
  if (typeof input?.title !== 'string' || !input.title.trim() || input.title.length > 200)
    issues.push('Enter a title (1–200 characters).');
  if (typeof input?.prompt !== 'string' || !input.prompt.trim())
    issues.push('Enter a prompt.');
  if (typeof input?.directory !== 'string' || !input.directory.startsWith('/') || input.directory.includes('\0'))
    issues.push('Choose an absolute working folder.');
  if (!ORCHESTRATOR_AGENTS.includes(input?.agent))
    issues.push('Choose a supported agent.');
  if (typeof input?.model !== 'string' || input.model.length > 256 || /[\x00-\x1f]/.test(input.model) || input.model.startsWith('-'))
    issues.push('Invalid model.');
  if (input?.effort) {
    if (!EFFORT_AGENTS.includes(input.agent) || !/^[a-z][a-z0-9_-]{0,31}$/i.test(input.effort))
      issues.push('Invalid effort.');
    if (input.agent === 'opencode' && !input.model)
      issues.push('Choose an OpenCode model to set its effort.');
  }
  if (!['background', 'terminal'].includes(input?.mode))
    issues.push('Choose background or terminal mode.');
  if (!['skip', 'catch_up_once'].includes(input?.missedRunPolicy))
    issues.push('Invalid missed-run policy.');
  if (!['alert_or_error', 'always', 'never'].includes(input?.notify))
    issues.push('Invalid notification policy.');
  if (!Number.isInteger(input?.timeoutMinutes) || input.timeoutMinutes < 1 || input.timeoutMinutes > 120)
    issues.push('Timeout must be 1–120 minutes.');

  const s = input?.schedule;
  if (!s || typeof s !== 'object') {
    issues.push('Choose a schedule.');
  } else if (s.kind === 'interval') {
    if (!Number.isInteger(s.everyMinutes) || s.everyMinutes < 1 || s.everyMinutes > 10080)
      issues.push('Interval must be 1–10080 minutes.');
  } else if (s.kind === 'daily') {
    if (!parseTime(s.time)) issues.push('Enter a valid HH:MM time.');
  } else if (s.kind === 'weekly') {
    if (!parseTime(s.time)) issues.push('Enter a valid HH:MM time.');
    if (!Array.isArray(s.days) || s.days.length === 0 || s.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
      issues.push('Choose at least one weekday.');
  } else if (s.kind === 'once') {
    if (!Number.isFinite(s.runAt) || s.runAt <= 0) issues.push('Choose a valid date and time.');
  } else if (s.kind === 'cron') {
    if (typeof s.expression !== 'string' || !validateCron(s.expression))
      issues.push('Enter a valid 5-field cron expression.');
  } else {
    issues.push('Invalid schedule.');
  }
  return issues;
}
