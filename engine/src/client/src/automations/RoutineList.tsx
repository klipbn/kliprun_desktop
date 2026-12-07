import { useState, type ReactNode } from 'react';
import { Check, ChevronRight, Folder, FolderInput, FolderPlus, Star, X } from 'lucide-react';
import type { Automation, AutomationBoard, RoutinePlacement } from '@shared/automations';
import { automationRequest } from './api';

const dragType = 'application/x-kliprun-routine';

interface Props {
  board: AutomationBoard;
  loading: boolean;
  selectedId: string;
  reload: () => Promise<void>;
  toggle: (a: Automation) => Promise<void>;
  children: (a: Automation) => ReactNode;
}

export function RoutineList({ board, loading, selectedId, reload, toggle, children }: Props) {
  const [newName, setNewName] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const destinations = board.groups.filter(g => g.id !== 'favorites');

  async function change(path: string, body: unknown) {
    setError('');
    try {
      await automationRequest(path, body);
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  async function createGroup() {
    if (!newName?.trim() || creating) return;
    setCreating(true);
    if (await change('/groups', { name: newName })) setNewName(null);
    setCreating(false);
  }

  const organize = (id: string, placement: Partial<RoutinePlacement>) => change(`/${id}/organize`, placement);

  return (
    <div className="auto-list-section">
      <div className="auto-list-heading">
        <span className="auto-list-label">Routines ({board.automations.length})</span>
        <button type="button" className="auto-new-group" onClick={() => setNewName('')}>
          <FolderPlus size={14} aria-hidden="true" /> New group
        </button>
      </div>
      {newName !== null && (
        <form className="auto-group-form" onSubmit={e => { e.preventDefault(); void createGroup(); }}>
          <input autoFocus aria-label="Group name" placeholder="Group name" maxLength={60}
            value={newName} onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') setNewName(null); }} />
          <button type="submit" aria-label="Create group" title="Create group" disabled={creating || !newName.trim()}><Check size={15} /></button>
          <button type="button" aria-label="Cancel new group" title="Cancel" onClick={() => setNewName(null)}><X size={15} /></button>
        </form>
      )}
      {error && <p className="auto-banner-error" role="alert">{error}</p>}
      {loading ? <p className="auto-muted">Loading…</p> : (
        <div className="auto-groups">
          {board.groups.map(group => {
            const favorites = group.id === 'favorites';
            const members = board.automations.filter(a => favorites
              ? board.placements[a.id]?.favorite
              : (board.placements[a.id]?.groupId ?? 'ungrouped') === group.id);
            return (
              <section key={group.id} aria-label={group.name} className={'auto-group' + (dropGroup === group.id ? ' is-drop-target' : '')}
                onDragOver={e => {
                  if (!e.dataTransfer.types.includes(dragType)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = favorites ? 'copy' : 'move';
                  setDropGroup(group.id);
                }}
                onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropGroup(null); }}
                onDrop={e => {
                  const id = e.dataTransfer.getData(dragType);
                  if (!board.automations.some(a => a.id === id)) return;
                  e.preventDefault();
                  setDropGroup(null);
                  void organize(id, favorites ? { favorite: true } : { groupId: group.id });
                }}>
                <button className="auto-group-toggle" type="button" aria-expanded={!group.collapsed}
                  aria-label={group.name} onClick={() => void change(`/groups/${group.id}/collapse`, { collapsed: !group.collapsed })}>
                  <ChevronRight size={13} className="auto-chevron" aria-hidden="true" />
                  {favorites ? <Star size={14} className="auto-starred" aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}
                  <span>{group.name}</span><small>{members.length}</small>
                </button>
                {!group.collapsed && (members.length ? (
                  <ul className="auto-list">
                    {members.map(a => {
                      const placement = board.placements[a.id];
                      const favoriteLabel = placement?.favorite ? 'Remove from Favorites' : 'Add to Favorites';
                      return (
                        <li key={a.id} draggable onDragStart={e => {
                          e.dataTransfer.setData(dragType, a.id);
                          e.dataTransfer.effectAllowed = 'copyMove';
                        }} onDragEnd={() => setDropGroup(null)}
                          className={'auto-item' + (a.id === selectedId ? ' is-selected' : '') + (!a.enabled ? ' is-off' : '')}>
                          {children(a)}
                          <button type="button" className="auto-row-tool" title={favoriteLabel}
                            aria-label={`${favoriteLabel}: ${a.title}`} aria-pressed={Boolean(placement?.favorite)}
                            onClick={() => void organize(a.id, { favorite: !placement?.favorite })}>
                            <Star size={14} className={placement?.favorite ? 'auto-starred' : undefined} />
                          </button>
                          {destinations.length > 1 && <label className="auto-row-tool auto-move" title="Move to group">
                            <FolderInput size={14} aria-hidden="true" />
                            <select aria-label={`Move ${a.title} to group`} value={placement?.groupId ?? 'ungrouped'}
                              onChange={e => void organize(a.id, { groupId: e.target.value })}>
                              {destinations.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                            </select>
                          </label>}
                          <label className="auto-switch" title={a.enabled ? 'Disable automation' : 'Enable automation'}>
                            <input type="checkbox" role="switch" aria-label={`Toggle ${a.title}`} checked={a.enabled}
                              onChange={() => void toggle(a)} />
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="auto-group-empty">{favorites ? 'Star a routine to add it here.' : 'No routines in this group.'}</p>)}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
