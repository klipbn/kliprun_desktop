import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FolderOpen, Sparkles, Terminal, Zap } from 'lucide-react';
import {
  AUTOMATION_TEMPLATES,
  defaultAutomationInput,
  nextRunAfter,
  validateAutomation,
  type Automation,
  type AutomationInput,
  type AutomationSchedule,
  type RoutineGroup,
} from '@shared/automations';
import {
  DEFAULT_EFFORTS,
  EFFORT_AGENTS,
  ORCHESTRATOR_AGENTS,
  agentNames,
  type OrchestratorAgent,
} from '@shared/orchestrator';
import { HarnessIcon } from '../components/HarnessIcon';
import { gitRepository, notifyWorkflowAction } from '../nativeBridge';
import { WorkflowPicker } from '../workflow/WorkflowPicker';

type Catalog = Partial<Record<OrchestratorAgent, string[]>> & {
  efforts?: Partial<Record<OrchestratorAgent, Record<string, string[]>>>;
};

type Props = {
  automation?: Automation;
  directories: string[];
  groups?: RoutineGroup[];
  save: (input: AutomationInput, groupId?: string) => Promise<void>;
  cancel: () => void;
};

const WEEKDAYS = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
] as const;

const INTERVAL_PRESETS = [15, 30, 60, 120, 360, 720] as const;
const effortLabel = (level: string) => (level === 'xhigh' ? 'Extra high' : level[0].toUpperCase() + level.slice(1));

function effortLevels(catalog: Catalog, agent: OrchestratorAgent, model: string) {
  const known = catalog.efforts?.[agent] ?? {};
  const levels = model ? known[model] : [...new Set(Object.values(known).flat())];
  return levels?.length ? levels : (DEFAULT_EFFORTS[agent] ?? []);
}

function toDatetimeLocal(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AutomationForm({ automation, directories, groups = [], save, cancel }: Props) {
  const [groupId, setGroupId] = useState('ungrouped');
  const [v, set] = useState<AutomationInput>(() =>
    structuredClone(
      automation
        ? {
            id: automation.id,
            title: automation.title,
            prompt: automation.prompt,
            directory: automation.directory,
            agent: automation.agent,
            model: automation.model,
            effort: automation.effort ?? '',
            mode: automation.mode,
            enabled: automation.enabled,
            schedule: automation.schedule,
            missedRunPolicy: automation.missedRunPolicy,
            notify: automation.notify,
            timeoutMinutes: automation.timeoutMinutes,
          }
        : defaultAutomationInput(),
    ),
  );
  const [models, setModels] = useState<Catalog>({});
  const [catalogStatus, setCatalogStatus] = useState<string | undefined>('Loading models…');
  const [repositoryRoots, setRoots] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const selectedRepository = typeof window === 'undefined' ? null : gitRepository();

  useEffect(() => {
    let live = true;
    void fetch('/api/orchestrator/models')
      .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : Promise.reject(new Error('Unavailable'))))
      .then((data) => {
        if (live) {
          setModels(data);
          setCatalogStatus(undefined);
        }
      })
      .catch(() => {
        if (live) setCatalogStatus('Catalog unavailable. You can enter a model ID.');
      });
    const params = new URLSearchParams(directories.slice(0, 100).map((d) => ['directory', d]));
    void fetch('/api/git/repositories?' + params)
      .then((r) => (r.ok ? (r.json() as Promise<{ repositories: string[] }>) : { repositories: [] }))
      .then((r) => {
        if (live && Array.isArray(r.repositories)) setRoots(r.repositories);
      })
      .catch(() => {});
    const chosen = (e: Event) => {
      const modal = document.querySelector('dialog[open]');
      if (!modal || modal.contains(formRef.current))
        set((prev) => ({ ...prev, directory: (e as CustomEvent<string>).detail }));
    };
    window.addEventListener('kliprun:workflow-directory', chosen);
    return () => {
      live = false;
      window.removeEventListener('kliprun:workflow-directory', chosen);
    };
  }, [directories]);

  const folders = [...new Set([...directories, ...repositoryRoots, ...(selectedRepository ? [selectedRepository] : [])])];
  const patch = (data: Partial<AutomationInput>) => set((prev) => ({ ...prev, ...data }));
  const setSchedule = (schedule: AutomationSchedule) => patch({ schedule });

  const scheduleKind = v.schedule.kind;
  const switchScheduleKind = (kind: AutomationSchedule['kind']) => {
    if (kind === 'interval') setSchedule({ kind: 'interval', everyMinutes: 60 });
    else if (kind === 'daily') setSchedule({ kind: 'daily', time: '09:00', weekdaysOnly: true });
    else if (kind === 'weekly') setSchedule({ kind: 'weekly', days: [1, 3, 5], time: '09:00' });
    else if (kind === 'once') setSchedule({ kind: 'once', runAt: Date.now() + 60 * 60_000 });
    else setSchedule({ kind: 'cron', expression: '0 9 * * 1-5' });
  };

  const applyTemplate = (templateId: string) => {
    const tpl = AUTOMATION_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) {
      patch({ title: '', prompt: '' });
      return;
    }
    patch({
      title: tpl.title,
      prompt: tpl.prompt,
      schedule: structuredClone(tpl.schedule),
      notify: tpl.notify,
      mode: tpl.mode,
    });
  };

  const nextPreview = nextRunAfter(v.schedule, Date.now());
  const choices = (models[v.agent] ?? []).map((id) => ({ value: id, label: id }));
  const hasEffort = EFFORT_AGENTS.includes(v.agent);
  const levels = effortLevels(models, v.agent, v.model);
  const needsModel = v.agent === 'opencode' && !v.model;

  const submit = async () => {
    if (busy) return;
    const issues = validateAutomation(v);
    if (issues.length) {
      setError(issues.join(' '));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await save(v, automation || groupId === 'ungrouped' ? undefined : groupId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      ref={formRef}
      className="auto-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="auto-form-scroll">
        {!automation && (
          <div className="auto-templates" role="group" aria-label="Quick templates">
            <span className="auto-templates-label">
              <Sparkles size={13} aria-hidden="true" /> Templates
            </span>
            {AUTOMATION_TEMPLATES.map((tpl) => (
              <button key={tpl.id} type="button" className="auto-chip" onClick={() => applyTemplate(tpl.id)}>
                {tpl.label}
              </button>
            ))}
          </div>
        )}

        <label className="auto-field">
          Title
          <input
            autoFocus={!automation}
            required
            maxLength={200}
            placeholder="e.g. Morning Jira & repo digest"
            value={v.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>

        {!automation && groups.length > 0 && <label className="auto-field">
          Group
          <select aria-label="Group" value={groupId} onChange={e => setGroupId(e.target.value)}>
            <option value="ungrouped">Ungrouped</option>
            {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>}

        <label className="auto-field">
          Prompt
          <textarea
            required
            rows={5}
            placeholder="Describe what the agent should check, summarize, or do on each run…"
            value={v.prompt}
            onChange={(e) => patch({ prompt: e.target.value })}
          />
        </label>

        <div className="auto-field">
          <span>Working folder</span>
          <div className="auto-folder-row">
            <WorkflowPicker
              label="Working folder"
              value={v.directory}
              allowCustom
              customValueName="folder path"
              customMaxLength={4096}
              options={[
                ...(!v.directory ? [{ value: '', label: 'Select a folder' }] : []),
                ...folders.map((d) => ({ value: d, label: d })),
              ]}
              onChange={(directory) => patch({ directory })}
            />
            <button
              type="button"
              title="Choose a folder…"
              aria-label="Choose a folder"
              onClick={() => notifyWorkflowAction({ action: 'choose-directory' })}
            >
              <FolderOpen size={16} />
            </button>
          </div>
        </div>

        <div className={'auto-agent-grid' + (hasEffort ? ' has-effort' : '')}>
          <label className="auto-field">
            Agent
            <span className="auto-select-wrap">
              <HarnessIcon source={v.agent} />
              <select
                aria-label="Automation agent"
                value={v.agent}
                onChange={(e) => patch({ agent: e.target.value as OrchestratorAgent, model: '', effort: '' })}
              >
                {ORCHESTRATOR_AGENTS.map((a) => (
                  <option key={a} value={a}>
                    {agentNames[a]}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden="true" size={14} />
            </span>
          </label>
          <div className="auto-field">
            <span>Model</span>
            <WorkflowPicker
              label="Automation model"
              value={v.model}
              allowCustom
              options={[{ value: '', label: agentNames[v.agent] + ' default' }, ...choices]}
              statusText={catalogStatus}
              onChange={(model) =>
                patch({
                  model,
                  ...(v.effort && ((v.agent === 'opencode' && !model) || !effortLevels(models, v.agent, model).includes(v.effort))
                    ? { effort: '' }
                    : {}),
                })
              }
            />
          </div>
          {hasEffort && (
            <label className="auto-field">
              Effort
              <span className="auto-select-wrap" title={needsModel ? 'Choose an OpenCode model first' : undefined}>
                <select
                  aria-label="Automation effort"
                  value={v.effort ?? ''}
                  disabled={needsModel}
                  onChange={(e) => patch({ effort: e.target.value })}
                >
                  <option value="">Default</option>
                  {[...new Set([...levels, ...(v.effort ? [v.effort] : [])])].map((level) => (
                    <option key={level} value={level}>
                      {effortLabel(level)}
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden="true" size={14} />
              </span>
            </label>
          )}
        </div>

        <div className="auto-schedule-box">
          <div className="auto-schedule-header">
            <span>Schedule</span>
            <span className="auto-next-preview">
              {nextPreview
                ? 'Next: ' +
                  new Date(nextPreview).toLocaleString(undefined, {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'No upcoming run'}
            </span>
          </div>
          <div className="auto-segmented" role="group" aria-label="Schedule type">
            {(
              [
                ['interval', 'Interval'],
                ['daily', 'Daily'],
                ['weekly', 'Weekly'],
                ['once', 'Once'],
                ['cron', 'Cron'],
              ] as const
            ).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                aria-pressed={scheduleKind === kind}
                className={scheduleKind === kind ? 'is-active' : undefined}
                onClick={() => switchScheduleKind(kind)}
              >
                {label}
              </button>
            ))}
          </div>

          {v.schedule.kind === 'interval' && (
            <div className="auto-schedule-row">
              <div className="auto-presets">
                {INTERVAL_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={'auto-chip' + (v.schedule.kind === 'interval' && v.schedule.everyMinutes === m ? ' is-active' : '')}
                    onClick={() => setSchedule({ kind: 'interval', everyMinutes: m })}
                  >
                    {m >= 60 ? `${m / 60}h` : `${m}m`}
                  </button>
                ))}
              </div>
              <label className="auto-inline-field">
                Minutes
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={v.schedule.everyMinutes}
                  onChange={(e) => setSchedule({ kind: 'interval', everyMinutes: Math.max(1, Number(e.target.value) || 1) })}
                />
              </label>
            </div>
          )}

          {v.schedule.kind === 'daily' && (
            <div className="auto-schedule-row">
              <label className="auto-inline-field">
                Time
                <input
                  type="time"
                  value={v.schedule.time}
                  onChange={(e) => setSchedule({ ...v.schedule, kind: 'daily', time: e.target.value })}
                />
              </label>
              <label className="auto-checkbox">
                <input
                  type="checkbox"
                  checked={!!v.schedule.weekdaysOnly}
                  onChange={(e) =>
                    setSchedule({ kind: 'daily', time: v.schedule.kind === 'daily' ? v.schedule.time : '09:00', weekdaysOnly: e.target.checked })
                  }
                />
                Weekdays only (Mon–Fri)
              </label>
            </div>
          )}

          {v.schedule.kind === 'weekly' && (
            <div className="auto-schedule-col">
              <div className="auto-days" role="group" aria-label="Days of week">
                {WEEKDAYS.map(({ day, label }) => {
                  const active = v.schedule.kind === 'weekly' && v.schedule.days.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      className={'auto-chip' + (active ? ' is-active' : '')}
                      onClick={() => {
                        if (v.schedule.kind !== 'weekly') return;
                        const nextDays = active
                          ? v.schedule.days.filter((d) => d !== day)
                          : [...v.schedule.days, day];
                        setSchedule({ ...v.schedule, days: nextDays });
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <label className="auto-inline-field">
                Time
                <input
                  type="time"
                  value={v.schedule.time}
                  onChange={(e) =>
                    setSchedule({
                      kind: 'weekly',
                      days: v.schedule.kind === 'weekly' ? v.schedule.days : [1, 3, 5],
                      time: e.target.value,
                    })
                  }
                />
              </label>
            </div>
          )}

          {v.schedule.kind === 'once' && (
            <div className="auto-schedule-row">
              <label className="auto-inline-field">
                Date & time
                <input
                  type="datetime-local"
                  value={toDatetimeLocal(v.schedule.runAt)}
                  onChange={(e) => {
                    const parsed = Date.parse(e.target.value);
                    if (Number.isFinite(parsed)) setSchedule({ kind: 'once', runAt: parsed });
                  }}
                />
              </label>
            </div>
          )}

          {v.schedule.kind === 'cron' && (
            <div className="auto-schedule-col">
              <label className="auto-field">
                Cron expression (local time: min hour dom month dow)
                <input
                  placeholder="0 9 * * 1-5"
                  value={v.schedule.expression}
                  onChange={(e) => setSchedule({ kind: 'cron', expression: e.target.value })}
                />
              </label>
            </div>
          )}
        </div>

        <div className="auto-options-grid">
          <div className="auto-field">
            <span>Execution mode</span>
            <div className="auto-segmented" role="group" aria-label="Execution mode">
              <button
                type="button"
                aria-pressed={v.mode === 'background'}
                className={v.mode === 'background' ? 'is-active' : undefined}
                onClick={() => patch({ mode: 'background' })}
              >
                <Zap size={13} aria-hidden="true" /> Background
              </button>
              <button
                type="button"
                aria-pressed={v.mode === 'terminal'}
                className={v.mode === 'terminal' ? 'is-active' : undefined}
                onClick={() => patch({ mode: 'terminal' })}
              >
                <Terminal size={13} aria-hidden="true" /> Terminal
              </button>
            </div>
          </div>

          <label className="auto-field">
            Notifications
            <select value={v.notify} onChange={(e) => patch({ notify: e.target.value as AutomationInput['notify'] })}>
              <option value="alert_or_error">Alerts & errors</option>
              <option value="always">Always</option>
              <option value="never">Off</option>
            </select>
          </label>

          <label className="auto-field">
            If Mac was asleep
            <select
              value={v.missedRunPolicy}
              onChange={(e) => patch({ missedRunPolicy: e.target.value as AutomationInput['missedRunPolicy'] })}
            >
              <option value="skip">Skip missed run</option>
              <option value="catch_up_once">Catch up once</option>
            </select>
          </label>

          <label className="auto-field">
            Timeout (min)
            <input
              type="number"
              min={1}
              max={120}
              value={v.timeoutMinutes}
              onChange={(e) => patch({ timeoutMinutes: Math.max(1, Math.min(120, Number(e.target.value) || 15)) })}
            />
          </label>
        </div>
      </div>

      {error && (
        <p className="auto-error" role="alert">
          {error}
        </p>
      )}
      <div className="auto-form-actions">
        <button type="button" onClick={cancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="auto-primary" disabled={busy}>
          {automation ? 'Save changes' : 'Create automation'}
        </button>
      </div>
    </form>
  );
}
