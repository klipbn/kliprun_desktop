import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Circle,
  CircleCheck,
  Clock3,
  FileText,
  Folder,
  GitBranch,
  Hourglass,
  Play,
  Plus,
  ShieldCheck,
  SquareTerminal,
  TriangleAlert,
  X,
} from 'lucide-react';
import { STAGES, stageLabel, type StageKey, type TaskInput, type OrchestratorColumn } from '@shared/orchestrator';
import type { CardPayload } from '@shared/types';
import { formatRelativeTimeVerbose } from '@shared/format';
import { notifyWorkflowAction, notifyNativeResume } from '../nativeBridge';
import { HarnessIcon } from '../components/HarnessIcon';
import { resizedDetailsWidth } from '../components/detailsSizing';
import { columns, columnNames, dropAction, request, type BoardData, type BoardTask } from './board';
import { useTaskWindow } from './useTaskWindow';
import { TaskForm } from './TaskForm';
import { TaskFiles } from './TaskFiles';
import './orchestrator.css';

const tabs = ['Overview', 'Files', 'Sessions', 'Supervisor', 'Settings'] as const;
const terminal = (launchId: string) => notifyWorkflowAction({ action: 'orchestrator-terminal', launchId });
const waiting = (t: BoardTask) => ['waiting_human', 'needs_attention'].includes(t.run?.status ?? '');
function stateText(t: BoardTask) {
  const r = t.run;
  if (!r) return 'Ready to start';
  if (r.wait) return (r.status === 'needs_attention' ? 'Needs attention: ' : 'Waiting for you: ') + r.wait.message;
  if (r.status === 'queued')
    return 'Queued: folder busy' + (t.queuedBehind ? ' (' + t.queuedBehind + ')' : '') + ' · #' + t.queuePosition;
  if (r.status === 'completed') return 'Completed';
  const a = r.attempts.at(-1);
  return a
    ? stageLabel(a.stage) + ' #' + a.round + ' · ' + (a.model || a.agent) + ' · returns ' + r.returns + '/' + t.maxReturns
    : 'Starting';
}
type Command = { task: BoardTask; action: string; target?: StageKey };
const actions = (t: BoardTask) => {
  const r = t.run,
    reason = r?.wait?.reason,
    a = r?.attempts.at(-1);
  if (!r)
    return [
      ['start', 'Start'],
      ['delete', 'Delete'],
    ];
  if (r.status === 'completed')
    return [
      ['reopen', 'Reopen'],
      ['archive', 'Archive'],
      ['delete', 'Delete'],
    ];
  const out: string[][] = [];
  if (reason === 'gate' || reason === 'hold') out.push(['approve', 'Approve & continue']);
  if (reason === 'gate' || reason === 'hold' || r.status === 'needs_attention') out.push(['return', 'Return…']);
  if (reason === 'return_limit') out.push(['one-more-round', 'One more round'], ['accept-as-is', 'Accept as is']);
  if (reason === 'session_closed') out.push(['resume-session', 'Resume session']);
  if (reason === 'stage_changed_files' || reason === 'branch_changed') out.push(['continue', 'Continue anyway']);
  if (reason === 'agent_waiting') out.push(['remind', 'Remind agent']);
  if (a && ['running', 'waiting'].includes(a.status)) out.push(['finish-stage', 'Finish stage']);
  if (a && (a.status !== 'done' || reason === 'stage_changed_files' || reason === 'branch_changed'))
    out.push(['restart-stage', 'Restart stage']);
  if (r.status === 'running' || r.hold) out.push(['hold', r.hold ? "Don't hold" : 'Hold after this stage']);
  if (r.manualWork) out.push(['continue', 'Continue pipeline']);
  return [...out, ['stop', 'Stop']];
};
export default function Orchestrator({
  directories,
  cards,
  openSession,
}: {
  directories: string[];
  cards: Map<string, CardPayload>;
  openSession: (id: string) => void;
}) {
  const [board, setBoard] = useState<BoardData>(),
    [error, setError] = useState(''),
    [search, setSearch] = useState(''),
    [project, setProject] = useState('');
  const [selected, select] = useState<string | null>(() => new URLSearchParams(location.search).get('task')),
    [tab, setTab] = useState<(typeof tabs)[number]>('Overview');
  const [all, showAll] = useState(false),
    [creating, setCreating] = useState(false),
    [command, setCommand] = useState<Command | null>(null);
  const [comment, setComment] = useState(''),
    [choice, setChoice] = useState(''),
    [checked, setChecked] = useState(false),
    [busy, setBusy] = useState(false);
  const [width, setWidth] = useState(420),
    drag = useRef<{ x: number; width: number } | null>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const taskWindow = useTaskWindow(dialog, creating);
  const sequence = useRef(0),
    initialized = useRef(false);
  const load = useCallback(async () => {
    const n = ++sequence.current;
    const b = await request<BoardData>('');
    if (n !== sequence.current) return;
    setBoard(b);
    if (!initialized.current) {
      initialized.current = true;
      setWidth(b.selection.width ?? 420);
      select((value) => value ?? (b.selection.selected || null));
    }
  }, []);
  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      if (!document.hidden) void load().catch((e) => mounted && setError(e.message));
    };
    refresh();
    const timer = setInterval(refresh, 2000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('kliprun:board-refresh', refresh);
    const linked = () => {
      select(new URLSearchParams(location.search).get('task'));
      setTab('Overview');
    };
    window.addEventListener('popstate', linked);
    return () => {
      mounted = false;
      sequence.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('kliprun:board-refresh', refresh);
      window.removeEventListener('popstate', linked);
    };
  }, [load]);
  useEffect(() => {
    if (creating || command) dialog.current?.showModal();
  }, [creating, command]);
  const selection = (id: string | null, section: typeof tab = 'Overview') => {
    select(id);
    setTab(section);
    history.replaceState(null, '', id ? '/orchestrator?task=' + encodeURIComponent(id) : '/orchestrator');
    void request('/selection', { selected: id ?? '' }).catch((e) => setError(e.message));
  };
  const act = async (t: BoardTask, action: string, body: Record<string, unknown> = {}) => {
    setBusy(true);
    setError('');
    try {
      await request('/tasks/' + t.id + '/' + action, { runId: t.run?.id ?? null, ...body });
      if (action === 'delete' || action === 'archive') selection(null);
      await load();
      setCommand(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const invoke = (t: BoardTask, action: string, target?: StageKey) => {
    if (
      ['return', 'delete', 'stop', 'approve', 'continue'].includes(action) ||
      (action === 'finish-stage' && t.run?.stage === 'review')
    ) {
      setCommand({ task: t, action, target });
      setComment('');
      setChecked(action === 'stop');
      setChoice(target ?? (action === 'return' ? t.run!.stage! : action === 'finish-stage' ? 'approved' : 'next'));
      return;
    }
    void act(t, action, action === 'hold' ? { on: !t.run?.hold } : {});
  };
  const save = async (v: TaskInput, start: boolean, t?: BoardTask, revision?: number) => {
    const s = await request<BoardTask>('/tasks', { task: { ...v, ...(t ? { id: t.id } : {}) }, revision });
    if (start) await request('/tasks/' + s.id + '/start', { runId: null });
    setCreating(false);
    selection(s.id);
    await load();
  };
  const dropped = (id: string, col: OrchestratorColumn, before?: BoardTask) => {
    const t = board?.tasks.find((t) => t.id === id);
    if (!t) return;
    const a = dropAction(t, col);
    if (a === 'reorder') {
      const items = (board?.tasks ?? []).filter((x) => !x.run && x.id !== t.id).sort((a, b) => a.order - b.order);
      const index = before ? items.findIndex((x) => x.id === before.id) : items.length;
      if (index < 0) return;
      const prev = items[index - 1]?.order ?? (items[index]?.order ?? Date.now()) - 2;
      void act(t, a, { order: (prev + (items[index]?.order ?? prev + 2)) / 2 });
    } else if (a) invoke(t, a, col as StageKey);
    else setError('This move is unavailable in the current stage.');
  };
  const selectedTask = board?.tasks.find((t) => t.id === selected && !t.archived);
  const renderCard = (t: BoardTask) => {
    const r = t.run,
      a = r?.attempts.at(-1),
      card = a?.sessionId ? cards.get(a.sessionId) : undefined;
    const Icon =
      r?.status === 'completed'
        ? CircleCheck
        : r?.status === 'needs_attention'
          ? TriangleAlert
          : r?.status === 'queued'
            ? Hourglass
            : r?.status === 'waiting_human'
              ? Clock3
              : r
                ? Play
                : Circle;
    return (
      <article
        key={t.id}
        className={'orch-card ' + (r?.status ?? 'todo') + (t.id === selected ? ' selected' : '')}
        tabIndex={0}
        aria-label={t.title}
        draggable={!busy}
        onDragStart={(e) => e.dataTransfer.setData('text/kliprun-task', t.id)}
        onDrop={(e) => {
          if (t.column === 'todo') {
            e.stopPropagation();
            e.preventDefault();
            dropped(e.dataTransfer.getData('text/kliprun-task'), 'todo', t);
          }
        }}
        onClick={() => selection(t.id)}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && e.key === 'Enter') selection(t.id);
        }}
      >
        <header>
          <Icon size={15} />
          <strong>{t.title}</strong>
          <time>{formatRelativeTimeVerbose(t.updatedAt)}</time>
        </header>
        <small>
          <Folder size={12} />
          {t.directory.split('/').at(-1)}
          {r?.folder.branch && (
            <>
              <GitBranch size={12} />
              {r.folder.branch}
            </>
          )}
        </small>
        <div className="orch-stages">
          {STAGES.map((k) => {
            const s = t.stages[k],
              att = r?.attempts
                .slice()
                .reverse()
                .find((v) => v.stage === k);
            return (
              <span
                key={k}
                className={!s.enabled ? 'disabled' : (att?.status ?? '')}
                title={[
                  stageLabel(k),
                  s.agent,
                  s.model || 'default',
                  att?.status,
                  att?.finishedAt ? Math.max(1, Math.round((att.finishedAt - att.startedAt) / 60000)) + 'm' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                <HarnessIcon source={s.agent} />
                {k[0].toUpperCase()}
              </span>
            );
          })}
        </div>
        <p>{stateText(t)}</p>
        {r?.manualWork && <p>Manual work in the {stageLabel(r.manualWork.stage)} session</p>}
        {a?.staleFile && <p>Stage file ready for more than two minutes. Finish stage to continue.</p>}
        {card?.column === 'attention' && <p>Agent needs you</p>}
        <small>
          {t.supervisor.enabled && (
            <span
              className={'orch-supervisor ' + (r?.supervisor.lastStatus ?? '')}
              title={r?.supervisor.lastCheckAt ? new Date(r.supervisor.lastCheckAt).toLocaleString() : undefined}
            >
              <ShieldCheck size={13} /> {r?.supervisor.lastStatus ?? 'Supervisor'}{' '}
              {r?.supervisor.lastCheckAt ? formatRelativeTimeVerbose(r.supervisor.lastCheckAt) : ''}
            </span>
          )}
          {STAGES.filter((k) => t.stages[k].enabled && t.stages[k].pauseAfter).map((k) => (
            <span key={k} title={'Pause after ' + stageLabel(k)}>
              Ⅱ {k[0].toUpperCase()}
            </span>
          ))}
        </small>
        {card?.context && <progress aria-label="Context usage" value={card.context.percent} max={100} />}
        <footer onClick={(e) => e.stopPropagation()}>
          {a?.pid && !a.closedAt && (
            <button onClick={() => terminal(a.launchId)} title="Terminal">
              <SquareTerminal size={14} />
            </button>
          )}
          {r?.wait?.reason === 'gate' || r?.wait?.reason === 'hold' ? (
            <>
              <button onClick={() => invoke(t, 'approve')}>Approve &amp; continue</button>
              <button onClick={() => invoke(t, 'return')}>Return…</button>
              <button title="Files" onClick={() => selection(t.id, 'Files')}>
                <FileText size={14} />
              </button>
            </>
          ) : null}
        </footer>
      </article>
    );
  };
  return (
    <main className="orch" data-testid="orchestrator-page">
      <section className="orch-board">
        <div className="orch-toolbar">
          <button className="orch-primary" onClick={() => setCreating(true)}>
            <Plus size={15} />
            New task
          </button>
          <input
            type="search"
            aria-label="Search tasks"
            placeholder="Search tasks"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select aria-label="Filter project" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            {Array.from(new Set(board?.tasks.map((t) => t.directory)))
              .sort()
              .map((d) => (
                <option key={d} value={d}>
                  {d.split('/').at(-1)}
                </option>
              ))}
          </select>
        </div>
        {error && (
          <p className="orch-error" role="alert">
            {error} <button onClick={() => setError('')}>Dismiss</button>
          </p>
        )}
        <div className="orch-columns">
          {columns.map((k) => {
            const items = (board?.tasks ?? [])
              .filter(
                (t) =>
                  !t.archived &&
                  t.column === k &&
                  (!project || project === t.directory) &&
                  [t.title, t.description, t.directory, ...Object.values(t.stages).flatMap((s) => [s.agent, s.model])]
                    .join(' ')
                    .toLowerCase()
                    .includes(search.toLowerCase()),
              )
              .sort(
                (a, b) =>
                  Number(waiting(b)) - Number(waiting(a)) || (k === 'todo' ? a.order - b.order : b.updatedAt - a.updatedAt),
              );
            return (
              <section
                key={k}
                className={'orch-column col-' + k}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  dropped(e.dataTransfer.getData('text/kliprun-task'), k);
                }}
              >
                <h2>
                  {columnNames[k]}
                  <span>{items.length}</span>
                  {items.some(waiting) && <em title="Waiting for you">{items.filter(waiting).length}</em>}
                </h2>
                {(k === 'done' && !all ? items.slice(0, 20) : items).map(renderCard)}
                {k === 'done' && items.length > 20 && (
                  <button onClick={() => showAll(!all)}>{all ? 'Show latest 20' : 'Show all'}</button>
                )}
              </section>
            );
          })}
        </div>
      </section>
      {selectedTask && (
        <aside className="orch-details" style={{ width }}>
          <div
            className="orch-resize"
            role="separator"
            aria-label="Resize task details"
            tabIndex={0}
            onPointerDown={(e) => {
              drag.current = { x: e.clientX, width };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (drag.current) setWidth(resizedDetailsWidth(drag.current.width, drag.current.x, e.clientX, innerWidth));
            }}
            onPointerUp={() => {
              drag.current = null;
              void request('/selection', { width }).catch((e) => setError(e.message));
            }}
          />
          <header>
            <strong>{selectedTask.title}</strong>
            <button aria-label="Close details" onClick={() => selection(null)}>
              <X size={16} />
            </button>
          </header>
          <nav aria-label="Task details">
            {tabs.map((k) => (
              <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
                {k}
              </button>
            ))}
          </nav>
          <div className="orch-detail-body" key={selectedTask.id + tab}>
            {tab === 'Overview' && (
              <>
                <p>{selectedTask.description}</p>
                {[...(selectedTask.run ? [selectedTask.run] : []), ...selectedTask.previousRuns].map((r) => (
                  <div key={r.id}>
                    {r.attempts.map((a) => (
                      <section className="orch-attempt" key={a.id}>
                        <strong>
                          {stageLabel(a.stage)} #{a.round}
                        </strong>
                        <span>
                          {a.status} · {a.agent} · {a.model || 'default'}
                        </span>
                        <small>
                          {new Date(a.startedAt).toLocaleString()}{' '}
                          {a.finishedAt
                            ? ' → ' +
                              new Date(a.finishedAt).toLocaleTimeString() +
                              ' · ' +
                              Math.round((a.finishedAt - a.startedAt) / 1000) +
                              's'
                            : ''}
                        </small>
                        {a.verdict && <span>{a.verdict}</span>}
                        {a.completedBy && <small>Completed by {a.completedBy}</small>}
                        {a.warnings.map((w) => (
                          <small key={w}>{w}</small>
                        ))}
                        {a.error && <small>{a.error}</small>}
                      </section>
                    ))}
                  </div>
                ))}
                <div className="orch-actions">
                  {actions(selectedTask).map(([a, label]) => (
                    <button disabled={busy} key={label} onClick={() => invoke(selectedTask, a)}>
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
            {tab === 'Files' && <TaskFiles task={selectedTask} reload={load} />}
            {tab === 'Sessions' &&
              Array.from(
                new Map(
                  [...(selectedTask.run?.attempts ?? []), ...selectedTask.previousRuns.flatMap((r) => r.attempts)].map(
                    (a) => [a.launchId, a],
                  ),
                ).values(),
              ).map((a) => (
                <section key={a.launchId} className="orch-attempt">
                  <strong>
                    {stageLabel(a.stage)} · {a.model || a.agent}
                  </strong>
                  <div className="orch-actions">
                    {a.pid && !a.closedAt && <button onClick={() => terminal(a.launchId)}>Terminal</button>}
                    {a.sessionId && (
                      <>
                        <button onClick={() => openSession(a.sessionId!)}>Open in Sessions</button>
                        <button onClick={() => notifyNativeResume(a.sessionId!)}>Resume</button>
                      </>
                    )}
                  </div>
                </section>
              ))}
            {tab === 'Sessions' &&
              [
                ...(selectedTask.run?.supervisorSessions ?? []),
                ...selectedTask.previousRuns.flatMap((r) => r.supervisorSessions ?? []),
              ].map((s) => (
                <section key={s.sessionId} className="orch-attempt">
                  <strong>Supervisor · {s.model || s.agent}</strong>
                  <div className="orch-actions">
                    <button onClick={() => openSession(s.sessionId)}>Open in Sessions</button>
                    <button onClick={() => notifyNativeResume(s.sessionId)}>Resume</button>
                  </div>
                </section>
              ))}
            {tab === 'Supervisor' && <SupervisorPanel task={selectedTask} reload={load} onError={setError} />}
            {tab === 'Settings' && (
              <TaskForm
                task={selectedTask}
                directories={directories}
                save={(v, start, revision) => save(v, start, selectedTask, revision)}
                cancel={() => setTab('Overview')}
              />
            )}
          </div>
        </aside>
      )}
      {(creating || command) && (
        <dialog
          ref={dialog}
          className={creating ? 'orch-new-task' : undefined}
          data-positioned={creating && taskWindow.bounds ? true : undefined}
          style={creating && taskWindow.bounds ? taskWindow.bounds : undefined}
          aria-labelledby="orch-dialog-title"
          onCancel={() => {
            setCreating(false);
            setCommand(null);
          }}
        >
          <header {...(creating ? taskWindow.move : {})} tabIndex={creating ? 0 : undefined}
            title={creating ? 'Drag to move, or use the arrow keys' : undefined}>
            <strong id="orch-dialog-title">
              {creating && <Plus aria-hidden="true" size={18} />}
              {creating ? 'New task' : (actions(command!.task).find(([a]) => a === command!.action)?.[1] ?? 'Task action')}
            </strong>
            <button
              aria-label="Close dialog"
              onClick={() => {
                setCreating(false);
                setCommand(null);
              }}
            >
              <X size={16} />
            </button>
          </header>
          {creating ? (
            <TaskForm
              directories={directories}
              defaults={board?.selection.lastSettings}
              save={(v, start) => save(v, start)}
              cancel={() => setCreating(false)}
            />
          ) : (
            command && (
              <form
                className="orch-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(command.task, command.action, {
                    comment,
                    target: choice,
                    verdict: choice,
                    mode: choice,
                    closeTerminals: checked,
                    deleteFolder: checked,
                  });
                }}
              >
                <p>{command.task.title}</p>
                {command.action === 'return' && (
                  <label>
                    Return to
                    <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                      {STAGES.filter(
                        (k) =>
                          command.task.stages[k].enabled && STAGES.indexOf(k) <= STAGES.indexOf(command.task.run!.stage!),
                      ).map((k) => (
                        <option value={k} key={k}>
                          {stageLabel(k)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {['return', 'approve'].includes(command.action) && (
                  <label>
                    Comment{command.action === 'approve' ? ' (optional)' : ''}
                    <textarea
                      required={command.action === 'return'}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                  </label>
                )}
                {command.action === 'finish-stage' && (
                  <label>
                    Verdict
                    <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                      {['approved', 'changes_requested', 'needs_input'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                )}
                {command.action === 'continue' && (
                  <label>
                    Continue pipeline
                    <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                      <option value="next">Continue to next stage</option>
                      {command.task.run?.manualWork && (
                        <option value="restart">Restart current stage with updated files</option>
                      )}
                    </select>
                  </label>
                )}
                {['delete', 'stop'].includes(command.action) && (
                  <label>
                    <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                    {command.action === 'delete' ? 'Also delete stage files' : 'Close terminals'}
                  </label>
                )}
                {error && <p role="alert">{error}</p>}
                <button className="orch-primary" disabled={busy}>
                  Confirm
                </button>
              </form>
            )
          )}
          {creating && <button type="button" className="orch-window-resize" aria-label="Resize New task window"
            title="Drag to resize, or use the arrow keys" {...taskWindow.resize} />}
        </dialog>
      )}
    </main>
  );
}
function SupervisorPanel({
  task,
  reload,
  onError,
}: {
  task: BoardTask;
  reload: () => Promise<void>;
  onError: (s: string) => void;
}) {
  const [log, setLog] = useState('');
  useEffect(() => {
    let live = true;
    void request<{ text: string }>('/tasks/' + task.id + '/files/SUPERVISOR.md')
      .then((r) => live && setLog(r.text))
      .catch(() => live && setLog(''));
    return () => {
      live = false;
    };
  }, [task.id, task.revision]);
  const act = (action: string, interrupt = false) =>
    void request('/tasks/' + task.id + '/supervisor/' + action, { runId: task.run?.id, interrupt })
      .then(reload)
      .catch((e) => onError(e.message));
  return (
    <>
      <p>{task.supervisor.enabled ? 'Checks every ' + task.supervisor.intervalMin + ' minutes' : 'Supervisor disabled'}</p>
      {task.supervisor.enabled && task.run?.stage === 'implementation' && (
        <div className="orch-actions">
          <button onClick={() => act('check')}>Check now</button>
          {log && (
            <>
              <button onClick={() => act('send')}>Send to agent</button>
              <button onClick={() => act('send', true)}>Interrupt and send</button>
              <button onClick={() => act('dismiss')}>Dismiss</button>
            </>
          )}
        </div>
      )}
      <pre>{log}</pre>
    </>
  );
}
