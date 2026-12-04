import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Code2, FileText, FolderOpen, ListChecks, Play, ShieldCheck } from 'lucide-react';
import {
  DEFAULT_EFFORTS,
  EFFORT_AGENTS,
  ORCHESTRATOR_AGENTS,
  STAGES,
  agentNames,
  defaultSettings,
  stageLabel,
  validateTask,
  type OrchestratorAgent,
  type OrchestratorTask,
  type TaskInput,
  type TaskSettings,
} from '@shared/orchestrator';
import { HarnessIcon } from '../components/HarnessIcon';
import { gitRepository, notifyWorkflowAction } from '../nativeBridge';
import { WorkflowPicker } from '../workflow/WorkflowPicker';
import { request } from './board';

type Props = {
  task?: OrchestratorTask;
  defaults?: TaskSettings;
  directories: string[];
  save: (input: TaskInput, start: boolean, revision?: number) => Promise<void>;
  cancel: () => void;
};
type AgentModel = { agent: OrchestratorAgent; model: string; effort?: string };
type Catalog = Partial<Record<OrchestratorAgent, string[]>> & {
  efforts?: Partial<Record<OrchestratorAgent, Record<string, string[]>>>;
};
const effortLabel = (level: string) => (level === 'xhigh' ? 'Extra high' : level[0].toUpperCase() + level.slice(1));
/** Levels for the chosen model; the agent default model may be any catalog entry. */
function effortLevels(catalog: Catalog, agent: OrchestratorAgent, model: string) {
  const known = catalog.efforts?.[agent] ?? {};
  const levels = model ? known[model] : [...new Set(Object.values(known).flat())];
  return levels?.length ? levels : (DEFAULT_EFFORTS[agent] ?? []);
}
const stageIcons = { plan: FileText, implementation: Code2, review: ListChecks };

function AgentFields({
  name,
  config,
  catalog,
  status,
  locked,
  change,
}: {
  name: string;
  config: AgentModel;
  catalog: Catalog;
  status?: string;
  locked?: boolean;
  change: (patch: Partial<AgentModel>) => void;
}) {
  const choices = (catalog[config.agent] ?? []).map((id) => ({ value: id, label: id }));
  const effort = config.effort ?? '',
    hasEffort = EFFORT_AGENTS.includes(config.agent),
    levels = effortLevels(catalog, config.agent, config.model),
    needsModel = config.agent === 'opencode' && !config.model;
  const chooseModel = (model: string) =>
    change({
      model,
      ...(effort && ((config.agent === 'opencode' && !model) || !effortLevels(catalog, config.agent, model).includes(effort))
        ? { effort: '' }
        : {}),
    });
  return (
    <div className={'orch-agent-fields' + (hasEffort ? ' has-effort' : '')}>
      <label className="orch-field">
        Agent
        <span className="orch-agent-select">
          <HarnessIcon source={config.agent} />
          <select
            aria-label={name + ' agent'}
            value={config.agent}
            disabled={locked}
            onChange={(e) => change({ agent: e.target.value as OrchestratorAgent, model: '', effort: '' })}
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
      <div className="orch-field">
        <span>Model</span>
        <WorkflowPicker
          label={name + ' model'}
          value={config.model}
          disabled={locked}
          allowCustom
          options={[{ value: '', label: agentNames[config.agent] + ' default' }, ...choices]}
          statusText={status}
          onChange={chooseModel}
        />
      </div>
      {hasEffort && (
        <label className="orch-field">
          Effort
          <span className="orch-effort-select" title={needsModel ? 'Choose an OpenCode model first' : undefined}>
            <select
              aria-label={name + ' effort'}
              value={effort}
              disabled={locked || needsModel}
              onChange={(e) => change({ effort: e.target.value })}
            >
              <option value="">Default</option>
              {[...new Set([...levels, ...(effort ? [effort] : [])])].map((level) => (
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
  );
}

function EnableSwitch({
  name,
  checked,
  disabled,
  change,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  change: (on: boolean) => void;
}) {
  return (
    <label className="orch-enable">
      <span aria-hidden="true">{checked ? 'On' : 'Off'}</span>
      <input
        type="checkbox"
        role="switch"
        aria-label={'Enable ' + name}
        checked={checked}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
}

export function TaskForm({ task, defaults, directories, save, cancel }: Props) {
  const [v, set] = useState<TaskInput>(() =>
    structuredClone(
      // No default folder: the first recent session folder may belong to another task.
      task ?? { ...(defaults ?? defaultSettings()), title: '', description: '', directory: '' },
    ),
  );
  const [models, setModels] = useState<Catalog>({});
  const [catalogStatus, setCatalogStatus] = useState<string | undefined>('Loading models…');
  const revision = useRef(task?.revision);
  const form = useRef<HTMLFormElement>(null);
  const selectedRepository = typeof window === 'undefined' ? null : gitRepository();
  const [repositoryRoots, setRoots] = useState<string[]>([]);
  useEffect(() => {
    const params = new URLSearchParams(directories.slice(0, 100).map((d) => ['directory', d]));
    let live = true;
    void fetch('/api/git/repositories?' + params)
      .then((r) => (r.ok ? (r.json() as Promise<{ repositories: string[] }>) : { repositories: [] }))
      .then((r) => {
        if (live && Array.isArray(r.repositories)) setRoots(r.repositories);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [directories]);
  const folders = [...new Set([...directories, ...repositoryRoots, ...(selectedRepository ? [selectedRepository] : [])])];
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void request<Catalog>('/models')
      .then((data) => {
        if (live) {
          setModels(data);
          setCatalogStatus(undefined);
        }
      })
      .catch(() => {
        if (live) setCatalogStatus('Catalog unavailable. You can enter a model ID.');
      });
    const chosen = (e: Event) => {
      const modal = document.querySelector('dialog[open]');
      if ((!modal || modal.contains(form.current)) && !task?.run)
        set((v) => ({ ...v, directory: (e as CustomEvent<string>).detail }));
    };
    window.addEventListener('kliprun:workflow-directory', chosen);
    return () => {
      live = false;
      window.removeEventListener('kliprun:workflow-directory', chosen);
    };
  }, [task?.id, !!task?.run]);
  const patch = (data: Partial<TaskInput>) => set((v) => ({ ...v, ...data }));
  const sup = (data: Partial<TaskInput['supervisor']>) => set((v) => ({ ...v, supervisor: { ...v.supervisor, ...data } }));
  const submit = async (start: boolean) => {
    if (busy) return;
    const issues = validateTask(v);
    if (issues.length) {
      setError(issues.join(' '));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await save(v, start, revision.current);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      ref={form}
      className="orch-task-form"
      onSubmit={(e) => {
        e.preventDefault();
        const button = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        void submit(button?.value === 'start');
      }}
    >
      <div className="orch-task-scroll">
        <div className="orch-task-layout">
          <section className="orch-brief" aria-label="Task details">
            <h3>Task details</h3>
            <label className="orch-field">
              Title
              <input
                autoFocus={!task}
                required
                maxLength={200}
                disabled={!!task?.run}
                value={v.title}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <label className="orch-field">
              Description
              <textarea
                required
                rows={5}
                disabled={!!task?.run}
                value={v.description}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </label>
            <div className="orch-field">
              <span>Working folder</span>
              <div className="orch-folder-control">
                <WorkflowPicker
                  label="Working folder"
                  value={v.directory}
                  disabled={!!task?.run}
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
                  disabled={!!task?.run}
                  onClick={() => notifyWorkflowAction({ action: 'choose-directory' })}
                >
                  <FolderOpen size={16} />
                </button>
              </div>
              <small className="orch-hint">Stage files are saved to .kliprun/tasks/ in this folder.</small>
            </div>
          </section>
          <section className="orch-pipeline" aria-label="Pipeline stages">
            <h3>Pipeline stages</h3>
            {STAGES.map((k) => {
              const config = v.stages[k],
                name = stageLabel(k),
                Icon = stageIcons[k];
              const change = (data: Partial<typeof config>) =>
                set((v) => ({ ...v, stages: { ...v.stages, [k]: { ...v.stages[k], ...data } } }));
              const locked = k !== 'implementation' && task?.run?.attempts.some((a) => a.stage === k);
              return (
                <section
                  role="group"
                  aria-label={name}
                  key={k}
                  data-stage={k}
                  className={'orch-stage-box' + (config.enabled ? '' : ' is-off')}
                >
                  <div className="orch-stage-heading">
                    <h4>
                      <Icon size={16} aria-hidden="true" />
                      {name}
                    </h4>
                    {k !== 'implementation' && (
                      <EnableSwitch
                        name={name}
                        checked={config.enabled}
                        disabled={!!task?.run}
                        change={(enabled) => change({ enabled })}
                      />
                    )}
                  </div>
                  {config.enabled && (
                    <>
                      <AgentFields
                        name={name}
                        config={config}
                        catalog={models}
                        status={catalogStatus}
                        locked={locked}
                        change={change}
                      />
                      <label className="orch-pause">
                        <input
                          type="checkbox"
                          aria-label={'Pause after ' + name}
                          checked={config.pauseAfter}
                          onChange={(e) => change({ pauseAfter: e.target.checked })}
                        />
                        Pause for approval
                      </label>
                    </>
                  )}
                </section>
              );
            })}
            <section
              role="group"
              aria-label="Supervisor"
              className={'orch-stage-box orch-supervisor-box' + (v.supervisor.enabled ? '' : ' is-off')}
            >
              <div className="orch-stage-heading">
                <h4>
                  <ShieldCheck size={16} aria-hidden="true" />
                  Supervisor
                </h4>
                <EnableSwitch name="Supervisor" checked={v.supervisor.enabled} change={(enabled) => sup({ enabled })} />
              </div>
              {v.supervisor.enabled && (
                <>
                  <AgentFields
                    name="Supervisor"
                    config={v.supervisor}
                    catalog={models}
                    status={catalogStatus}
                    change={sup}
                  />
                  <div className="orch-supervisor-options">
                    <label className="orch-field">
                      Check interval
                      <select
                        value={v.supervisor.intervalMin}
                        onChange={(e) => sup({ intervalMin: Number(e.target.value) as typeof v.supervisor.intervalMin })}
                      >
                        {[10, 20, 30, 60].map((n) => (
                          <option key={n} value={n}>
                            {n} minutes
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="orch-field">
                      On alert
                      <select
                        value={v.supervisor.onAlert}
                        onChange={(e) => sup({ onAlert: e.target.value as typeof v.supervisor.onAlert })}
                      >
                        <option value="notify">Notify</option>
                        <option value="hold">Hold after Implementation</option>
                      </select>
                    </label>
                    <label className="orch-field">
                      Consecutive alerts
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={Number.isFinite(v.supervisor.alertAfter) ? v.supervisor.alertAfter : ''}
                        onChange={(e) => sup({ alertAfter: e.target.valueAsNumber })}
                      />
                    </label>
                  </div>
                </>
              )}
            </section>
          </section>
          <section className="orch-run-options" aria-label="Run options">
            <h3>Run options</h3>
            {v.stages.review.enabled && (
              <label className="orch-count">
                Max automatic returns
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={Number.isFinite(v.maxReturns) ? v.maxReturns : ''}
                  onChange={(e) => patch({ maxReturns: e.target.valueAsNumber })}
                />
              </label>
            )}
            <label className="orch-check">
              <input
                type="checkbox"
                checked={v.closeTerminals === 'on_done'}
                onChange={(e) => patch({ closeTerminals: e.target.checked ? 'on_done' : 'never' })}
              />
              Close terminals when done
            </label>
          </section>
        </div>
      </div>
      <div className="orch-task-footer">
        {error && <p role="alert">{error}</p>}
        <div className="orch-task-actions">
          <button type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" value="save" className={task ? 'orch-primary' : undefined} disabled={busy}>
            {task ? 'Save settings' : 'Save to To Do'}
          </button>
          {!task && (
            <button type="submit" value="start" className="orch-primary" disabled={busy}>
              <Play size={13} aria-hidden="true" />
              Save &amp; Start
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
