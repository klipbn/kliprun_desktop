import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Automation, AutomationRun, RoutineGroup, RoutinePlacement } from '@shared/automations';

const MAX_RUNS_PER_AUTOMATION = 50;

export class AutomationStore {
  private db: Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=1000;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS automations (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        automation_id TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_runs_automation ON runs(automation_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_runs_started ON runs(started_at DESC);
      CREATE TABLE IF NOT EXISTS routine_groups (
        id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, collapsed INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO routine_groups (id, name) VALUES ('favorites', 'Favorites'), ('ungrouped', 'Ungrouped');
      CREATE TABLE IF NOT EXISTS routine_placements (
        automation_id TEXT PRIMARY KEY REFERENCES automations(id) ON DELETE CASCADE,
        group_id TEXT NOT NULL REFERENCES routine_groups(id),
        favorite INTEGER NOT NULL
      );
    `);
  }

  listAutomations(): Automation[] {
    return this.db
      .query<{ data: string }, []>('SELECT data FROM automations ORDER BY rowid DESC')
      .all()
      .map((row) => JSON.parse(row.data) as Automation);
  }

  getAutomation(id: string): Automation {
    const row = this.db.query<{ data: string }, [string]>('SELECT data FROM automations WHERE id=?').get(id);
    if (!row) throw Error('Automation not found.');
    return JSON.parse(row.data) as Automation;
  }

  saveAutomation(automation: Automation, groupId?: string): Automation {
    this.db.transaction(() => {
      this.db.query('INSERT INTO automations(id, data) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
        .run(automation.id, JSON.stringify(automation));
      if (groupId !== undefined) this.organize(automation.id, { groupId });
    })();
    return automation;
  }

  groups(): RoutineGroup[] {
    return this.db.query<{ id: string; name: string; collapsed: number }, []>(
      `SELECT id, name, collapsed FROM routine_groups
       ORDER BY CASE id WHEN 'favorites' THEN 0 WHEN 'ungrouped' THEN 2 ELSE 1 END, rowid`,
    ).all().map(g => ({ ...g, collapsed: Boolean(g.collapsed) }));
  }

  createGroup(raw: unknown): RoutineGroup {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name || name.length > 60) throw Error('Enter a group name between 1 and 60 characters.');
    if (this.groups().some(g => g.name.toLowerCase() === name.toLowerCase())) throw Error('This group name is already in use.');
    const id = crypto.randomUUID();
    this.db.query('INSERT INTO routine_groups (id, name) VALUES (?, ?)').run(id, name);
    return { id, name, collapsed: false };
  }

  collapseGroup(id: string, collapsed: unknown) {
    if (typeof collapsed !== 'boolean') throw Error('Choose whether the group is collapsed.');
    if (!this.db.query('UPDATE routine_groups SET collapsed=? WHERE id=?').run(Number(collapsed), id).changes)
      throw Error('Group not found.');
  }

  placements(): Record<string, RoutinePlacement> {
    const rows = this.db.query<{ automation_id: string; group_id: string; favorite: number }, []>(
      'SELECT automation_id, group_id, favorite FROM routine_placements',
    ).all();
    return Object.fromEntries(rows.map(r => [r.automation_id, { groupId: r.group_id, favorite: Boolean(r.favorite) }]));
  }

  organize(id: string, { groupId, favorite }: Partial<RoutinePlacement>) {
    if (groupId === undefined && favorite === undefined) throw Error('Choose a group or favorite setting.');
    if (favorite !== undefined && typeof favorite !== 'boolean') throw Error('Invalid favorite setting.');
    if (groupId !== undefined && (typeof groupId !== 'string' || groupId === 'favorites' ||
        !this.db.query('SELECT 1 FROM routine_groups WHERE id=?').get(groupId))) throw Error('Choose an existing group.');
    this.getAutomation(id);
    this.db.query(`INSERT INTO routine_placements (automation_id, group_id, favorite)
      VALUES ($id, COALESCE($group, 'ungrouped'), COALESCE($favorite, 0))
      ON CONFLICT(automation_id) DO UPDATE SET group_id=COALESCE($group, group_id), favorite=COALESCE($favorite, favorite)`)
      .run({ $id: id, $group: groupId ?? null, $favorite: favorite === undefined ? null : Number(favorite) });
  }

  deleteAutomation(id: string) {
    this.db.query('DELETE FROM runs WHERE automation_id=?').run(id);
    this.db.query('DELETE FROM automations WHERE id=?').run(id);
  }

  saveRun(run: AutomationRun): AutomationRun {
    this.db
      .query(
        'INSERT INTO runs(id, automation_id, started_at, data) VALUES(?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
      )
      .run(run.id, run.automationId, run.startedAt, JSON.stringify(run));
    this.db
      .query(
        `DELETE FROM runs WHERE automation_id=? AND id NOT IN (
          SELECT id FROM runs WHERE automation_id=? ORDER BY started_at DESC LIMIT ?
        )`,
      )
      .run(run.automationId, run.automationId, MAX_RUNS_PER_AUTOMATION);
    return run;
  }

  getRun(runId: string): AutomationRun {
    const row = this.db.query<{ data: string }, [string]>('SELECT data FROM runs WHERE id=?').get(runId);
    if (!row) throw Error('Automation run not found.');
    return JSON.parse(row.data) as AutomationRun;
  }

  listRuns(automationId?: string, limit = 100): AutomationRun[] {
    const rows = automationId
      ? this.db
          .query<{ data: string }, [string, number]>(
            'SELECT data FROM runs WHERE automation_id=? ORDER BY started_at DESC LIMIT ?',
          )
          .all(automationId, limit)
      : this.db
          .query<{ data: string }, [number]>('SELECT data FROM runs ORDER BY started_at DESC LIMIT ?')
          .all(limit);
    return rows.map((row) => JSON.parse(row.data) as AutomationRun);
  }

  markRunRead(runId: string): AutomationRun {
    const run = this.getRun(runId);
    if (run.unread) {
      run.unread = false;
      this.saveRun(run);
    }
    return run;
  }

  markAllRead() {
    for (const run of this.listRuns(undefined, 200)) {
      if (run.unread) {
        run.unread = false;
        this.saveRun(run);
      }
    }
  }

  close() {
    this.db.close();
  }
}
