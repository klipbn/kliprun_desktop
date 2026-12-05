import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Automation, AutomationRun } from '@shared/automations';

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

  saveAutomation(automation: Automation): Automation {
    this.db
      .query('INSERT INTO automations(id, data) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .run(automation.id, JSON.stringify(automation));
    return automation;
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
