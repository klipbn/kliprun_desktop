import type { Hono } from "hono";
import { homedir } from "node:os";
import { join } from "node:path";
import type { StatsFilters, UsageObservation } from "@shared/usage";
import { getDbPath } from "../storage/db";
import { codexHome } from "../codex/storage";
import { claudeHome } from "../claude/journal";
import { defaultHistoryPath } from "../history";
import { parseStatsFilters } from "./time";
import { parseRecentSessionsQuery } from "./recent";

export interface StatsOptions { path: string; historyPath: string; opencodePath: string; codexHome: string; claudeHome: string; openCode2URL?: string }
/** All history parsing and aggregation stays off the board's server thread. */
export class StatsService {
  private worker!: Worker;
  private readonly options: StatsOptions;
  private sequence = 0;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: Timer }>();
  private ready!: Promise<unknown>;
  private initializationFailed = false;
  private closed = false;
  private failure: Error | null = null;
  constructor(options: Partial<StatsOptions> = {}) {
    this.options = { path: join(process.env.KLIPRUN_BUN_HOME ?? join(homedir(), ".kliprun_bun"), "usage.sqlite3"), historyPath: defaultHistoryPath(), opencodePath: getDbPath(), codexHome: codexHome(), claudeHome: claudeHome(), ...options };
    this.start();
  }
  private start(): void {
    this.failure = null;
    this.initializationFailed = false;
    const worker = this.worker = new Worker(new URL("./worker.ts", import.meta.url).href);
    worker.onmessage = event => {
      if (this.worker !== worker) return;
      const { id, result, error } = event.data as { id: number; result?: unknown; error?: string };
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id); clearTimeout(pending.timer);
      if (error) pending.reject(new Error(error)); else pending.resolve(result);
    };
    const failed = () => {
      if (this.worker !== worker) return;
      this.failure = new Error("Statistics worker unavailable");
      this.failPending(this.failure);
    };
    worker.onerror = failed;
    worker.addEventListener("close", failed);
    this.ready = this.send("init", this.options).catch(error => { this.initializationFailed = true; throw error; });
    // A worker startup failure must not crash the read-only board.
    void this.ready.catch(() => {});
  }
  private failPending(error: Error): void {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
  }
  private send(op: string, data: unknown): Promise<unknown> {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("Statistics request timed out")); }, 60000);
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage({ id, op, data });
    });
  }
  observe(observation: UsageObservation): void {
    if (this.closed || this.failure) return;
    void this.ready.then(() => { if (!this.closed && !this.failure) this.worker.postMessage({ op: "observe", data: observation }); }).catch(() => {});
  }
  async query(op: "dashboard" | "sessions" | "detail" | "office" | "recent" | "catalog", filters: StatsFilters | null, extra: Record<string, unknown> = {}): Promise<unknown> {
    if (this.closed) throw new Error("Statistics service stopped");
    if (this.initializationFailed) { this.worker.terminate(); this.start(); }
    await this.ready;
    if (this.closed) throw new Error("Statistics service stopped");
    return this.send(op, { filters, ...extra });
  }
  async close(): Promise<void> {
    if (this.closed) return;
    // Observe messages queued before shutdown must be flushed first.
    await this.ready.catch(() => {});
    this.closed = true;
    try { await this.send("close", {}); } catch { /* worker already unavailable */ }
    this.worker.terminate(); this.failPending(new Error("Statistics service stopped"));
  }
}

export function registerStatsRoutes(app: Hono, service: StatsService): void {
  app.get("/api/session-catalog", async c => {
    try { c.header("Cache-Control", "no-store"); return c.json(await service.query("catalog", null)); }
    catch { return c.json({ error: "Sessions temporarily unavailable" }, 503); }
  });
  app.get("/api/recent-sessions", async c => {
    let recent;
    try { recent = parseRecentSessionsQuery(new URL(c.req.url)); }
    catch { return c.json({ error: "Invalid session history filters" }, 400); }
    try {
      c.header("Cache-Control", "no-store");
      return c.json(await service.query("recent", null, { recent }));
    } catch { return c.json({ error: "Recent sessions temporarily unavailable" }, 503); }
  });
  app.get("/api/stats/office-usage", async c => {
    const requested = new URL(c.req.url).searchParams.getAll("session");
    if (!requested.length || requested.length > 50 || requested.some(id =>
      !/^ses_[a-zA-Z0-9_-]+$/.test(id) && !/^opencode2:ses_[a-zA-Z0-9_-]+$/.test(id) && !/^(?:codex|claude):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))) {
      return c.json({ error: "invalid office sessions" }, 400);
    }
    try {
      c.header("Cache-Control", "no-store");
      return c.json(await service.query("office", null, { sessionIds: [...new Set(requested)] }));
    } catch { return c.json({ error: "Statistics temporarily unavailable" }, 503); }
  });
  app.get("/api/stats", async c => {
    let filters: StatsFilters;
    try { filters = parseStatsFilters(new URL(c.req.url)); } catch { return c.json({ error: "invalid statistics filters" }, 400); }
    try { c.header("Cache-Control", "no-store"); return c.json(await service.query("dashboard", filters)); }
    catch { return c.json({ error: "Statistics temporarily unavailable" }, 503); }
  });
  app.get("/api/stats/sessions", async c => {
    let filters: StatsFilters, page: number, limit: number, sort: string;
    try {
      const url = new URL(c.req.url); filters = parseStatsFilters(url);
      page = Number(url.searchParams.get("page") ?? 1); limit = Number(url.searchParams.get("limit") ?? 50); sort = url.searchParams.get("sort") ?? "running";
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !["running", "tokens", "turns", "recent"].includes(sort)) throw new Error("invalid pagination");
    } catch { return c.json({ error: "invalid statistics filters" }, 400); }
    try { c.header("Cache-Control", "no-store"); return c.json(await service.query("sessions", filters, { page, limit, sort })); }
    catch { return c.json({ error: "Statistics temporarily unavailable" }, 503); }
  });
  app.get("/api/stats/session/:id", async c => {
    const id = c.req.param("id");
    if (!/^ses_[a-zA-Z0-9_-]+$/.test(id) && !/^opencode2:ses_[a-zA-Z0-9_-]+$/.test(id) && !/^(?:codex|claude):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return c.json({ error: "invalid session id" }, 400);
    let filters: StatsFilters;
    try { filters = parseStatsFilters(new URL(c.req.url)); } catch { return c.json({ error: "invalid statistics filters" }, 400); }
    try { c.header("Cache-Control", "no-store"); return c.json(await service.query("detail", filters, { sessionId: id })); }
    catch { return c.json({ error: "Statistics temporarily unavailable" }, 503); }
  });
}
