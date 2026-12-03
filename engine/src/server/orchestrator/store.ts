import { Database } from 'bun:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import type { OrchestratorTask, TaskSettings } from '@shared/orchestrator';

export interface OrchestratorUI {
  selected?: string;
  width?: number;
  lastSettings?: TaskSettings;
}
export class OrchestratorStore {
  private db: Database;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS ui(key TEXT PRIMARY KEY,data TEXT NOT NULL);',
    );
  }
  get(id: string): OrchestratorTask {
    const row = this.db.query<{ data: string }, [string]>('SELECT data FROM tasks WHERE id=?').get(id);
    if (!row) throw Error('Task not found.');
    return JSON.parse(row.data);
  }
  list(): OrchestratorTask[] {
    return this.db
      .query<{ data: string }, []>('SELECT data FROM tasks ORDER BY rowid')
      .all()
      .map((row) => JSON.parse(row.data));
  }
  save(t: OrchestratorTask) {
    const previous = t.revision;
    const next = { ...t, revision: previous + 1, updatedAt: Date.now() };
    const data = JSON.stringify(next);
    const updated =
      previous === 0
        ? this.db.query('INSERT OR IGNORE INTO tasks(id,data) VALUES(?,?)').run(t.id, data)
        : this.db
            .query("UPDATE tasks SET data=? WHERE id=? AND json_extract(data,'$.revision')=?")
            .run(data, t.id, previous);
    if (!updated.changes) throw Error('Task changed. Reload before saving.');
    Object.assign(t, next);
  }
  delete(id: string) {
    this.db.query('DELETE FROM tasks WHERE id=?').run(id);
  }
  value<T>(key: string, fallback: T): T {
    const row = this.db.query<{ data: string }, [string]>('SELECT data FROM ui WHERE key=?').get(key);
    return row ? JSON.parse(row.data) : fallback;
  }
  put(key: string, value: unknown) {
    this.db
      .query('INSERT INTO ui(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data')
      .run(key, JSON.stringify(value));
  }
  ui(): OrchestratorUI {
    return this.value('selection', {});
  }
  updateUI(change: OrchestratorUI) {
    this.put('selection', { ...this.ui(), ...change });
  }
  close() {
    this.db.close();
  }
}
