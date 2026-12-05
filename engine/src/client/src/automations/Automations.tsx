import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  FolderOpen,
  Inbox,
  Loader2,
  Pencil,
  Play,
  Plus,
  Square,
  Terminal,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  describeSchedule,
  type Automation,
  type AutomationBoard,
  type AutomationInput,
  type AutomationRun,
  type AutomationRunStatus,
} from '@shared/automations';
import { agentNames } from '@shared/orchestrator';
import { HarnessIcon } from '../components/HarnessIcon';
import { DiffView } from '../git/DiffView';
import { automationRequest } from './api';
import { AutomationForm } from './AutomationForm';
import './automations.css';

const MARKDOWN_PLUGINS = [remarkGfm];
const MARKDOWN_COMPONENTS: Components = { img: () => null };

const RunMarkdown = memo(function RunMarkdown({ text }: { text: string }) {
  return (
    <Markdown remarkPlugins={MARKDOWN_PLUGINS} skipHtml components={MARKDOWN_COMPONENTS}>
      {text}
    </Markdown>
  );
});

function formatRelative(ms: number | null, now: number): string {
  if (!ms) return '—';
  const diff = ms - now;
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60_000);
  if (mins < 1) return diff >= 0 ? 'in <1m' : 'just now';
  if (mins < 60) return diff >= 0 ? `in ${mins}m` : `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return diff >= 0 ? `in ${hours}h` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  return diff >= 0 ? `in ${days}d` : `${days}d ago`;
}

function formatDuration(run: AutomationRun, now: number): string {
  const end = run.finishedAt ?? now;
  const secs = Math.max(0, Math.round((end - run.startedAt) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

function StatusIcon({ status }: { status: AutomationRunStatus | null }) {
  switch (status) {
    case 'running':
      return <Loader2 size={14} className="auto-spin is-running" aria-hidden="true" />;
    case 'ok':
      return <CheckCircle2 size={14} className="is-ok" aria-hidden="true" />;
    case 'alert':
      return <AlertTriangle size={14} className="is-alert" aria-hidden="true" />;
    case 'error':
      return <XCircle size={14} className="is-error" aria-hidden="true" />;
    case 'stopped':
      return <Square size={13} className="is-stopped" aria-hidden="true" />;
    default:
      return <Clock size={14} className="is-idle" aria-hidden="true" />;
  }
}

export default function Automations({ directories }: { directories: string[] }) {
  const [board, setBoard] = useState<AutomationBoard>({
    automations: [],
    inbox: [],
    unreadCount: 0,
    alertCount: 0,
    runningCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<'inbox' | string>('inbox');
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread' | 'alerts'>('all');
  const [detailTab, setDetailTab] = useState<'runs' | 'config'>('runs');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runViewTab, setRunViewTab] = useState<'output' | 'diff'>('output');
  const [editing, setEditing] = useState<Automation | 'new' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const dialogRef = useRef<HTMLDialogElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await automationRequest<AutomationBoard>('');
      setBoard(data);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const poll = setInterval(() => {
      setNow(Date.now());
      void load();
    }, 3000);
    const refresh = () => void load();
    window.addEventListener('kliprun:data-refresh', refresh);
    return () => {
      clearInterval(poll);
      window.removeEventListener('kliprun:data-refresh', refresh);
    };
  }, [load]);

  // Support deep link /automations?run=<runId> from macOS notification click.
  useEffect(() => {
    const syncQuery = () => {
      const runParam = new URLSearchParams(window.location.search).get('run');
      if (runParam) {
        setView('inbox');
        setSelectedRunId(runParam);
      }
    };
    syncQuery();
    window.addEventListener('popstate', syncQuery);
    return () => window.removeEventListener('popstate', syncQuery);
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (editing && !el.open) el.showModal();
    if (!editing && el.open) el.close();
  }, [editing]);

  const selectedAutomation = useMemo(
    () => (view === 'inbox' ? null : board.automations.find((a) => a.id === view) ?? null),
    [board.automations, view],
  );

  const visibleRuns = useMemo(() => {
    if (selectedAutomation) {
      return board.inbox.filter((r) => r.automationId === selectedAutomation.id);
    }
    return board.inbox.filter((r) => {
      if (inboxFilter === 'unread') return r.unread;
      if (inboxFilter === 'alerts') return r.status === 'alert' || r.status === 'error';
      return true;
    });
  }, [board.inbox, selectedAutomation, inboxFilter]);

  const activeRun = useMemo(() => {
    const exact = visibleRuns.find((r) => r.id === selectedRunId);
    if (exact) return exact;
    const any = board.inbox.find((r) => r.id === selectedRunId);
    if (view === 'inbox' && any) return any;
    return visibleRuns[0] ?? null;
  }, [visibleRuns, board.inbox, selectedRunId, view]);

  useEffect(() => {
    setRunViewTab('output');
    if (activeRun?.unread) {
      void automationRequest(`/runs/${activeRun.id}/read`, {}).then(() => load()).catch(() => {});
    }
  }, [activeRun?.id]);

  const saveAutomation = async (input: AutomationInput) => {
    const saved = await automationRequest<Automation>('', { automation: input });
    setEditing(null);
    setView(saved.id);
    await load();
  };

  const toggleAutomation = async (a: Automation) => {
    try {
      await automationRequest(`/${a.id}/toggle`, { enabled: !a.enabled });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const runNow = async (a: Automation) => {
    try {
      const run = await automationRequest<AutomationRun>(`/${a.id}/run`, {});
      setSelectedRunId(run.id);
      setDetailTab('runs');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const stopRun = async (runId: string) => {
    try {
      await automationRequest(`/runs/${runId}/stop`, {});
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const deleteAutomation = async (id: string) => {
    try {
      await automationRequest(`/${id}`, undefined, 'DELETE');
      setConfirmDelete(null);
      if (view === id) setView('inbox');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const continueRun = async (runId: string) => {
    try {
      await automationRequest(`/runs/${runId}/continue`, {});
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const markAllRead = async () => {
    try {
      await automationRequest('/runs/read-all', {});
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const runningForSelected = selectedAutomation
    ? board.inbox.find((r) => r.automationId === selectedAutomation.id && r.status === 'running')
    : null;

  return (
    <main className="auto-page" aria-label="Automations">
      <aside className="auto-sidebar" aria-label="Automation list">
        <div className="auto-sidebar-head">
          <button type="button" className="auto-primary auto-new-btn" onClick={() => setEditing('new')}>
            <Plus size={15} aria-hidden="true" /> New automation
          </button>
        </div>

        <button
          type="button"
          className={'auto-nav-item' + (view === 'inbox' ? ' is-selected' : '')}
          onClick={() => setView('inbox')}
        >
          <Inbox size={15} aria-hidden="true" />
          <span className="auto-nav-title">Inbox</span>
          {board.unreadCount > 0 && (
            <span className={'auto-badge' + (board.alertCount > 0 ? ' is-alert' : '')}>{board.unreadCount}</span>
          )}
        </button>

        <div className="auto-list-section">
          <div className="auto-list-label">Routines ({board.automations.length})</div>
          {loading ? (
            <p className="auto-muted">Loading…</p>
          ) : board.automations.length === 0 ? (
            <p className="auto-muted">No automations yet. Create one to run prompts on a schedule.</p>
          ) : (
            <ul className="auto-list">
              {board.automations.map((a) => (
                <li key={a.id} className={'auto-item' + (view === a.id ? ' is-selected' : '') + (!a.enabled ? ' is-off' : '')}>
                  <button
                    type="button"
                    className="auto-item-btn"
                    onClick={() => {
                      setView(a.id);
                      setDetailTab('runs');
                    }}
                  >
                    <div className="auto-item-top">
                      <StatusIcon status={a.lastStatus} />
                      <span className="auto-item-title">{a.title}</span>
                    </div>
                    <div className="auto-item-meta">
                      <span>{describeSchedule(a.schedule)}</span>
                      <span>{a.enabled ? formatRelative(a.nextRunAt, now) : 'Paused'}</span>
                    </div>
                  </button>
                  <label className="auto-switch" title={a.enabled ? 'Disable automation' : 'Enable automation'}>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={`Toggle ${a.title}`}
                      checked={a.enabled}
                      onChange={() => void toggleAutomation(a)}
                    />
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      <section className="auto-main">
        {error && (
          <div className="auto-banner-error" role="alert">
            {error}
          </div>
        )}

        {view === 'inbox' ? (
          <div className="auto-header">
            <div>
              <h2>Inbox</h2>
              <p className="auto-subtitle">Recent automation results across all routines.</p>
            </div>
            <div className="auto-header-actions">
              <div className="auto-segmented" role="group" aria-label="Filter runs">
                {(
                  [
                    ['all', 'All'],
                    ['unread', 'Unread'],
                    ['alerts', 'Alerts & errors'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={inboxFilter === k}
                    className={inboxFilter === k ? 'is-active' : undefined}
                    onClick={() => setInboxFilter(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {board.unreadCount > 0 && (
                <button type="button" onClick={() => void markAllRead()}>
                  <CheckCheck size={14} aria-hidden="true" /> Mark all read
                </button>
              )}
            </div>
          </div>
        ) : selectedAutomation ? (
          <div className="auto-header">
            <div className="auto-header-info">
              <div className="auto-header-title-row">
                <h2>{selectedAutomation.title}</h2>
                <span className="auto-pill">
                  {selectedAutomation.mode === 'terminal' ? <Terminal size={12} /> : <Zap size={12} />}
                  {selectedAutomation.mode === 'terminal' ? 'Terminal' : 'Background'}
                </span>
              </div>
              <p className="auto-subtitle">
                {describeSchedule(selectedAutomation.schedule)} ·{' '}
                {selectedAutomation.enabled
                  ? `Next ${formatRelative(selectedAutomation.nextRunAt, now)}`
                  : 'Paused'}
              </p>
            </div>
            <div className="auto-header-actions">
              {runningForSelected ? (
                <button type="button" className="auto-danger" onClick={() => void stopRun(runningForSelected.id)}>
                  <Square size={14} aria-hidden="true" /> Stop
                </button>
              ) : (
                <button type="button" className="auto-primary" onClick={() => void runNow(selectedAutomation)}>
                  <Play size={14} aria-hidden="true" /> Run now
                </button>
              )}
              <button type="button" onClick={() => setEditing(selectedAutomation)}>
                <Pencil size={14} aria-hidden="true" /> Edit
              </button>
              {confirmDelete === selectedAutomation.id ? (
                <button type="button" className="auto-danger" onClick={() => void deleteAutomation(selectedAutomation.id)}>
                  Confirm delete
                </button>
              ) : (
                <button type="button" onClick={() => setConfirmDelete(selectedAutomation.id)} aria-label="Delete automation">
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        ) : null}

        {selectedAutomation && (
          <div className="auto-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === 'runs'}
              className={detailTab === 'runs' ? 'is-active' : undefined}
              onClick={() => setDetailTab('runs')}
            >
              Runs ({visibleRuns.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detailTab === 'config'}
              className={detailTab === 'config' ? 'is-active' : undefined}
              onClick={() => setDetailTab('config')}
            >
              Configuration
            </button>
          </div>
        )}

        {selectedAutomation && detailTab === 'config' ? (
          <div className="auto-config-view">
            <div className="auto-config-grid">
              <div>
                <span className="auto-meta-label">Agent</span>
                <div className="auto-meta-val">
                  <HarnessIcon source={selectedAutomation.agent} />
                  {agentNames[selectedAutomation.agent]}
                  {selectedAutomation.model ? ` · ${selectedAutomation.model}` : ' · Default model'}
                  {selectedAutomation.effort ? ` · ${selectedAutomation.effort}` : ''}
                </div>
              </div>
              <div>
                <span className="auto-meta-label">Working folder</span>
                <div className="auto-meta-val auto-mono">
                  <FolderOpen size={14} aria-hidden="true" /> {selectedAutomation.directory}
                </div>
              </div>
              <div>
                <span className="auto-meta-label">Notifications</span>
                <div className="auto-meta-val">
                  <Bell size={14} aria-hidden="true" />{' '}
                  {selectedAutomation.notify === 'alert_or_error'
                    ? 'Alerts & errors only'
                    : selectedAutomation.notify === 'always'
                      ? 'Always notify'
                      : 'Off'}
                </div>
              </div>
              <div>
                <span className="auto-meta-label">Missed runs / Timeout</span>
                <div className="auto-meta-val">
                  {selectedAutomation.missedRunPolicy === 'catch_up_once' ? 'Catch up once' : 'Skip'} ·{' '}
                  {selectedAutomation.timeoutMinutes}m timeout
                </div>
              </div>
            </div>
            <div className="auto-prompt-card">
              <span className="auto-meta-label">Prompt</span>
              <pre>{selectedAutomation.prompt}</pre>
            </div>
          </div>
        ) : (
          <div className="auto-runs-split">
            <div className="auto-run-list" aria-label="Run history">
              {visibleRuns.length === 0 ? (
                <div className="auto-empty">
                  <Clock size={22} aria-hidden="true" />
                  <p>{selectedAutomation ? 'No runs yet. Click Run now to test it.' : 'No automation runs yet.'}</p>
                </div>
              ) : (
                visibleRuns.map((run) => (
                  <button
                    key={run.id}
                    type="button"
                    className={
                      'auto-run-card' +
                      (activeRun?.id === run.id ? ' is-selected' : '') +
                      (run.unread ? ' is-unread' : '')
                    }
                    onClick={() => setSelectedRunId(run.id)}
                  >
                    <div className="auto-run-card-top">
                      <StatusIcon status={run.status} />
                      <span className="auto-run-card-title">{run.automationTitle}</span>
                      <span className="auto-run-card-time">{formatRelative(run.startedAt, now)}</span>
                    </div>
                    <p className="auto-run-card-summary">{run.summary || run.error || run.status}</p>
                    <div className="auto-run-card-meta">
                      <span>{agentNames[run.agent]}</span>
                      <span>{formatDuration(run, now)}</span>
                      {run.trigger !== 'schedule' && <span>{run.trigger === 'manual' ? 'Manual' : 'Catch-up'}</span>}
                      {run.gitDiff && <span className="auto-diff-pill">Diff</span>}
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="auto-run-detail">
              {activeRun ? (
                <>
                  <div className="auto-run-detail-head">
                    <div>
                      <div className="auto-run-detail-title">
                        <StatusIcon status={activeRun.status} />
                        <h3>{activeRun.automationTitle}</h3>
                        <span className={'auto-status-tag is-' + activeRun.status}>{activeRun.status}</span>
                      </div>
                      <p className="auto-subtitle">
                        {new Date(activeRun.startedAt).toLocaleString()} · {formatDuration(activeRun, now)} ·{' '}
                        {agentNames[activeRun.agent]}
                        {activeRun.model ? ` (${activeRun.model})` : ''}
                      </p>
                    </div>
                    <div className="auto-header-actions">
                      {activeRun.status === 'running' ? (
                        <button type="button" className="auto-danger" onClick={() => void stopRun(activeRun.id)}>
                          <Square size={14} aria-hidden="true" /> Stop
                        </button>
                      ) : (
                        <button type="button" onClick={() => void continueRun(activeRun.id)}>
                          <Terminal size={14} aria-hidden="true" /> Continue in terminal
                        </button>
                      )}
                    </div>
                  </div>

                  {activeRun.gitDiff && (
                    <div className="auto-tabs" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={runViewTab === 'output'}
                        className={runViewTab === 'output' ? 'is-active' : undefined}
                        onClick={() => setRunViewTab('output')}
                      >
                        Report
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={runViewTab === 'diff'}
                        className={runViewTab === 'diff' ? 'is-active' : undefined}
                        onClick={() => setRunViewTab('diff')}
                      >
                        Git diff
                      </button>
                    </div>
                  )}

                  <div className="auto-run-body">
                    {runViewTab === 'diff' && activeRun.gitDiff ? (
                      <DiffView diff={{ patch: activeRun.gitDiff, binary: false, truncated: false }} />
                    ) : activeRun.error ? (
                      <div className="auto-run-error" role="alert">
                        <strong>Error:</strong> {activeRun.error}
                      </div>
                    ) : activeRun.output ? (
                      <div className="repository-markdown-preview">
                        <RunMarkdown text={activeRun.output} />
                      </div>
                    ) : (
                      <p className="auto-muted">{activeRun.summary}</p>
                    )}
                  </div>
                </>
              ) : (
                <div className="auto-empty">
                  <Inbox size={26} aria-hidden="true" />
                  <p>Select a run to view its report, diff, or continue in terminal.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      <dialog
        ref={dialogRef}
        className="auto-dialog"
        aria-label={editing === 'new' ? 'New automation' : 'Edit automation'}
        onCancel={(e) => {
          e.preventDefault();
          setEditing(null);
        }}
      >
        {editing && (
          <>
            <div className="auto-dialog-head">
              <h3>{editing === 'new' ? 'New automation' : `Edit ${editing.title}`}</h3>
              <button type="button" onClick={() => setEditing(null)} aria-label="Close">
                ×
              </button>
            </div>
            <AutomationForm
              automation={editing === 'new' ? undefined : editing}
              directories={directories}
              save={saveAutomation}
              cancel={() => setEditing(null)}
            />
          </>
        )}
      </dialog>
    </main>
  );
}
