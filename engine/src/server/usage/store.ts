import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { OfficeUsagePayload, RecentSessionsPayload, RecentSessionsQuery, UsageAttribution, UsageEvent, UsageImportStatus, UsageInterval, UsageObservation, UsageSession } from "@shared/usage";
import type { UsageDataset } from "./aggregate";
import { scrub } from "../security";
import { buildSessionCatalog } from "./catalog";

function sessionSource(sessionId: string): UsageSession["source"] {
  if (sessionId.startsWith("codex:")) return "codex";
  if (sessionId.startsWith("claude:")) return "claude";
  if (sessionId.startsWith("antigravity:")) return "antigravity";
  return "opencode";
}

/**
 * OpenCode 2 migrates V1 sessions with their original IDs, so `ses_X` and
 * `opencode2:ses_X` can describe one task. Session lists show one copy: the
 * more recently updated one, or the original V1 row when neither has changed.
 */
const NOT_SHADOWED_TWIN = `NOT EXISTS (SELECT 1 FROM usage_sessions AS twin
  WHERE json_extract(twin.data,'$.parent_id') IS NULL AND json_extract(twin.data,'$.directory') != ''
  AND ((usage_sessions.id LIKE 'opencode2:%' AND twin.id = substr(usage_sessions.id, 11)
      AND json_extract(twin.data,'$.updated_at') >= json_extract(usage_sessions.data,'$.updated_at'))
    OR (twin.id = 'opencode2:' || usage_sessions.id
      AND json_extract(twin.data,'$.updated_at') > json_extract(usage_sessions.data,'$.updated_at'))))`;

/** KlipRun-owned derived metadata only. No prompts, response text or tool output. */
export class UsageStore {
  private db: Database;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=1000;
      CREATE TABLE IF NOT EXISTS usage_sessions(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS usage_events(row_id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, event_id TEXT NOT NULL, at INTEGER, data TEXT NOT NULL, UNIQUE(session_id,event_id));
      CREATE INDEX IF NOT EXISTS usage_events_time ON usage_events(at);
      CREATE INDEX IF NOT EXISTS usage_events_session ON usage_events(session_id);
      CREATE TABLE IF NOT EXISTS usage_intervals(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS usage_attributions(id INTEGER PRIMARY KEY, interval_id INTEGER NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, agent TEXT, model TEXT);
      CREATE INDEX IF NOT EXISTS usage_attributions_interval ON usage_attributions(interval_id,start_at);
      CREATE TABLE IF NOT EXISTS usage_checkpoints(key TEXT PRIMARY KEY,data TEXT NOT NULL);
      PRAGMA user_version=1;`);
    // Older running copies can write the versioned source into the shared history at any time.
    this.db.exec(`CREATE TEMP VIEW session_history AS SELECT id, CASE json_extract(data,'$.source')
      WHEN 'opencode2' THEN json_set(data,'$.source','opencode') ELSE data END AS data FROM usage_sessions`);
    if (!this.getCheckpoint("english_ui_placeholders_v1")) {
      // v0.8.0 cached a localized placeholder for missing metadata. Its
      // creation time is the observed interval start and it has no source
      // message facts. Preserve titles imported from real sessions.
      const legacy = "\u0421\u0435\u0441\u0441\u0438\u044f \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0430";
      this.db.query(`UPDATE usage_sessions SET data=json_set(data,'$.title',?)
        WHERE json_extract(data,'$.title')=?
        AND NOT EXISTS(SELECT 1 FROM usage_events WHERE session_id=usage_sessions.id)
        AND EXISTS(SELECT 1 FROM usage_intervals
          WHERE json_extract(usage_intervals.data,'$.session_id')=usage_sessions.id
          AND json_extract(usage_intervals.data,'$.entered_at')=json_extract(usage_sessions.data,'$.created_at'))`)
        .run("Session unavailable", legacy);
      this.setCheckpoint("english_ui_placeholders_v1", true);
    }
  }
  upsertSession(session: UsageSession): void {
    const safe = { ...session, title: scrub(session.title), directory: scrub(session.directory) };
    this.db.query("INSERT INTO usage_sessions(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(session.id, JSON.stringify(safe));
  }
  recentSessions(query: RecentSessionsQuery = {}): RecentSessionsPayload {
    const roots = "json_extract(data,'$.parent_id') IS NULL AND json_extract(data,'$.directory') != ''";
    const conditions = [roots, NOT_SHADOWED_TWIN], values: Array<string | number> = [];
    if (query.source) { conditions.push("json_extract(data,'$.source') = ?"); values.push(query.source); }
    if (query.project) { conditions.push("json_extract(data,'$.directory') = ?"); values.push(query.project); }
    if (query.after) { conditions.push("json_extract(data,'$.updated_at') >= ?"); values.push(query.after); }
    const where = conditions.join(" AND "), page = query.page ?? 0, limit = query.limit ?? 50;
    const ordered = `SELECT data FROM session_history AS usage_sessions WHERE ${where} ORDER BY json_extract(data,'$.updated_at') DESC, id ASC`;
    const terms = (query.search ?? "").normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
    let sessions: UsageSession[], total: number;
    if (terms.length) {
      // SQLite's lower() only folds ASCII; match Unicode titles in the statistics worker.
      const matches = this.db.query<{ data: string }, Array<string | number>>(ordered).all(...values)
        .map(row => JSON.parse(row.data) as UsageSession).filter(session => {
          const text = `${session.title} ${session.directory}`.normalize("NFKC").toLowerCase();
          return terms.every(term => text.includes(term));
        });
      total = matches.length; sessions = matches.slice(page * limit, (page + 1) * limit);
    } else {
      total = this.db.query<{ total: number }, Array<string | number>>(`SELECT count(*) AS total FROM session_history AS usage_sessions WHERE ${where}`).get(...values)!.total;
      sessions = this.db.query<{ data: string }, Array<string | number>>(`${ordered} LIMIT ? OFFSET ?`).all(...values, limit, page * limit).map(row => JSON.parse(row.data) as UsageSession);
    }
    const projects = this.db.query<{ directory: string }, []>(`SELECT DISTINCT json_extract(data,'$.directory') AS directory FROM usage_sessions WHERE ${roots} ORDER BY directory`).all().map(row => row.directory);
    return { sessions, total, projects, page, limit };
  }
  upsertEvents(sessionId: string, events: UsageEvent[]): void {
    const insert = this.db.query("INSERT INTO usage_events(session_id,event_id,at,data) VALUES(?,?,?,?) ON CONFLICT(session_id,event_id) DO UPDATE SET at=excluded.at,data=excluded.data");
    this.db.transaction(() => {
      for (const event of events) {
        const safe = { ...event, session_id: sessionId, agent: scrub(event.agent), model: scrub(event.model) };
        insert.run(sessionId, event.id, event.at, JSON.stringify(safe));
      }
    })();
  }
  sessionCatalog() {
    const sessions = this.db.query<{ data: string }, []>(`SELECT data FROM session_history AS usage_sessions WHERE json_extract(data,'$.parent_id') IS NULL AND ${NOT_SHADOWED_TWIN}`).all().map(r => JSON.parse(r.data) as UsageSession);
    const intervals = this.db.query<{ data: string }, []>("SELECT data FROM usage_intervals").all().map(r => JSON.parse(r.data) as UsageInterval);
    const attributions = this.db.query<{ interval_id: number; start: number; end: number; agent: string | null; model: string | null }, []>(
      "SELECT interval_id,start_at AS start,end_at AS end,agent,model FROM usage_attributions").all();
    return buildSessionCatalog({ sessions, intervals, attributions, observed_at: Number(this.getCheckpoint("observed_at") ?? 0) });
  }
  replaceEvents(sessionId: string, events: UsageEvent[]): void {
    this.db.transaction(() => {
      this.db.query("DELETE FROM usage_events WHERE session_id=?").run(sessionId);
      this.upsertEvents(sessionId, events);
    })();
  }
  getCheckpoint(key: string): unknown {
    const row = this.db.query<{ data: string }, [string]>("SELECT data FROM usage_checkpoints WHERE key=? LIMIT 1").get(key);
    return row ? JSON.parse(row.data) : null;
  }
  setCheckpoint(key: string, value: unknown): void {
    this.db.query("INSERT INTO usage_checkpoints(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data").run(key, JSON.stringify(value));
  }
  importIntervals(intervals: UsageInterval[], observedAt: number): void {
    const insert = this.db.query("INSERT INTO usage_intervals(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data");
    this.db.transaction(() => {
      for (const interval of intervals) {
        insert.run(interval.id, JSON.stringify({ ...interval, directory: scrub(interval.directory) }));
        const session = this.db.query<{ data: string }, [string]>("SELECT data FROM usage_sessions WHERE id=? LIMIT 1").get(interval.session_id);
        if (!session) this.upsertSession({ id: interval.session_id, source: sessionSource(interval.session_id), parent_id: null, title: "Session unavailable", directory: interval.directory, created_at: interval.entered_at, updated_at: interval.exited_at ?? observedAt });
      }
      const old = Number(this.getCheckpoint("observed_at") ?? 0);
      this.setCheckpoint("observed_at", Math.max(old, observedAt));
    })();
  }
  observe(observation: UsageObservation): void {
    this.db.transaction(() => {
      this.importIntervals(observation.intervals, observation.at);
      const cards = new Map(observation.cards.map(card => [card.session_id, card]));
      for (const card of observation.cards) {
        const old = this.db.query<{ data: string }, [string]>("SELECT data FROM usage_sessions WHERE id=? LIMIT 1").get(card.session_id);
        const session = old ? JSON.parse(old.data) as UsageSession : null;
        this.upsertSession({ id: card.session_id, source: card.source, parent_id: card.parent_id, title: card.title, directory: card.directory, created_at: session?.created_at ?? observation.at, updated_at: session?.updated_at ?? observation.at });
      }
      for (const interval of observation.intervals) {
        if (interval.column_name !== "running") continue;
        const latest = this.db.query<{ id: number; start_at: number; end_at: number; agent: string | null; model: string | null }, [number]>("SELECT * FROM usage_attributions WHERE interval_id=? ORDER BY start_at DESC,id DESC LIMIT 1").get(interval.id);
        const end = interval.exited_at ?? observation.at;
        if (latest && end >= latest.end_at) this.db.query("UPDATE usage_attributions SET end_at=? WHERE id=?").run(end, latest.id);
        if (interval.exited_at !== null) continue;
        const card = cards.get(interval.session_id);
        const agent = scrub(card?.agent ?? null), model = scrub(card?.model ?? null);
        if (!latest || latest.agent !== agent || latest.model !== model) {
          this.db.query("INSERT INTO usage_attributions(interval_id,start_at,end_at,agent,model) VALUES(?,?,?,?,?)").run(interval.id, observation.at, observation.at, agent, model);
        }
      }
    })();
  }
  officeUsage(sessionIds: string[], sources: UsageImportStatus[] = []): OfficeUsagePayload {
    const query = this.db.query<{ tokens: number | null; incomplete: number }, [string]>(`
      SELECT SUM(json_extract(data,'$.tokens.total')) AS tokens,
        COALESCE(MAX(json_extract(data,'$.incomplete')),0)
          OR COUNT(*) > COUNT(json_extract(data,'$.tokens.total')) AS incomplete
      FROM usage_events WHERE session_id=? AND json_extract(data,'$.kind')='usage'`);
    return { rows: sessionIds.map(session_id => {
      const row = query.get(session_id)!;
      const source = sessionSource(session_id);
      const status = sources.find(s => s.source === source);
      return { session_id, tokens: row.tokens, incomplete: row.tokens === null || !!row.incomplete || !status || status.state !== "ready" || status.skipped > 0 || status.message !== null };
    }) };
  }
  dataset(sources: UsageImportStatus[] = []): UsageDataset {
    const rows = <T>(table: string, key: string): T[] => {
      const result: T[] = [];
      let cursor: string | number = table === "session_history" ? "" : 0;
      while (true) {
        const batch = this.db.query<{ cursor: string | number; data: string }, [string | number]>(`SELECT ${key} AS cursor,data FROM ${table} WHERE ${key}>? ORDER BY ${key} LIMIT 500`).all(cursor);
        for (const row of batch) result.push(JSON.parse(row.data) as T);
        if (batch.length < 500) break;
        cursor = batch[batch.length - 1].cursor;
      }
      return result;
    };
    const attributions: UsageAttribution[] = [];
    let cursor = 0;
    while (true) {
      const batch = this.db.query<{ id: number; interval_id: number; start_at: number; end_at: number; agent: string | null; model: string | null }, [number]>("SELECT * FROM usage_attributions WHERE id>? ORDER BY id LIMIT 500").all(cursor);
      attributions.push(...batch.map(a => ({ interval_id: a.interval_id, start: a.start_at, end: a.end_at, agent: a.agent, model: a.model })));
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1].id;
    }
    const events = rows<UsageEvent>("usage_events", "row_id");
    const legacyMessages = new Set(events.filter(event => event.id.startsWith("opencode:message:")).map(event => event.id));
    const deduplicated = events.filter(event => !event.id.startsWith("opencode2:message:")
      || !legacyMessages.has(event.id.replace(/^opencode2:message:/, "opencode:message:")));
    return { sessions: rows<UsageSession>("session_history", "id"), events: deduplicated, intervals: rows<UsageInterval>("usage_intervals", "id"), attributions,
      observed_at: Number(this.getCheckpoint("observed_at") ?? 0), sources };
  }
  close(): void { this.db.close(); }
}
