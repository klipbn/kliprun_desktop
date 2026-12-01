import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { OpenCode } from "@opencode/client";
import type { RecentSessionsQuery, StatsFilters, UsageImportStatus, UsageInterval, UsageObservation } from "@shared/usage";
import { buildDashboard, buildSessionDetail, rankSessions } from "./aggregate";
import { UsageImporter } from "./importer";
import { UsageStore } from "./store";
import type { StatsOptions } from "./service";
import { OpenCode2UsageImporter } from "../opencode2/usageImporter";
import { connectOpenCode2 } from "../opencode2/client";

const scope = globalThis as unknown as { onmessage: (event: { data: { id?: number; op: string; data: unknown } }) => void; postMessage: (data: unknown) => void };
let store: UsageStore | null = null;
let importer: UsageImporter | null = null;
let openCode2Importer: OpenCode2UsageImporter | null = null;
let importRun: Promise<unknown> | null = null;
let openCode2ImportRun: Promise<unknown> | null = null;
let timer: Timer | null = null;
let openCode2Timer: Timer | null = null;
let closing = false;

let legacyOpenCodePath: string;

// Only the importers in this worker can report progress for its current refresh.
function currentSources(): UsageImportStatus[] {
  if (!importer) return [];
  const statuses = importer.status;
  if (openCode2Importer?.discovered) {
    const current = openCode2Importer.status;
    const index = statuses.findIndex(s => s.source === "opencode");
    const legacy = statuses[index];
    // The legacy database is optional on an installation that uses the OpenCode service.
    statuses[index] = existsSync(legacyOpenCodePath) ? {
      ...current,
      state: [current.state, legacy.state].includes("unavailable") ? "unavailable"
        : [current.state, legacy.state].includes("loading") ? "loading" : "ready",
      indexed: current.indexed + legacy.indexed, total: current.total + legacy.total,
      skipped: current.skipped + legacy.skipped,
      updated_at: Math.max(current.updated_at ?? 0, legacy.updated_at ?? 0) || null,
      message: [current.message, legacy.message].filter(Boolean).join(" · ") || null,
    } : current;
  }
  return statuses;
}
async function importHistory(path: string): Promise<void> {
  if (!existsSync(path)) return;
  const db = new Database(path, { readonly: true });
  try {
    const last = db.query<{ value: number }, []>("SELECT value FROM history_metadata WHERE key='last_observed_at' LIMIT 1").get()?.value ?? 0;
    let cursor = 0;
    while (!closing) {
      const rows = db.query<UsageInterval, [number]>("SELECT * FROM status_intervals WHERE id>? ORDER BY id LIMIT 500").all(cursor);
      store!.importIntervals(rows, last);
      if (rows.length < 500) break;
      cursor = rows[rows.length - 1].id;
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  } finally { db.close(); }
}
function refresh(): void {
  if (!importer || closing) return;
  importRun = importer.runOnce().catch(() => {
    // Source errors are normally reported individually by the importer.
  }).finally(() => { if (!closing) timer = setTimeout(refresh, 30000); });
}
function refreshOpenCode2(): void {
  if (!openCode2Importer || closing) return;
  openCode2ImportRun = openCode2Importer.runOnce().catch(() => {
    // OpenCode 2 failures remain isolated from the local history importers.
  }).finally(() => { if (!closing) openCode2Timer = setTimeout(refreshOpenCode2, 30000); });
}
scope.onmessage = event => {
  const { id, op, data } = event.data;
  const reply = (result: unknown) => { if (id !== undefined) scope.postMessage({ id, result }); };
  void (async () => {
    if (op === "init") {
      const options = data as StatsOptions;
      store = new UsageStore(options.path);
      await importHistory(options.historyPath);
      importer = new UsageImporter({ opencodePath: options.opencodePath, codexHome: options.codexHome, claudeHome: options.claudeHome,
        antigravityHome: options.antigravityHome }, store);
      legacyOpenCodePath = options.opencodePath;
      const connect = () => options.openCode2URL ? Promise.resolve(OpenCode.make({ baseUrl: options.openCode2URL })) : connectOpenCode2();
      openCode2Importer = new OpenCode2UsageImporter({ connect }, store);
      refresh();
      refreshOpenCode2();
      reply(true); return;
    }
    if (!store) throw new Error("Statistics index not initialized");
    if (op === "observe") { store.observe(data as UsageObservation); return; }
    if (op === "close") {
      closing = true;
      if (timer) clearTimeout(timer);
      if (openCode2Timer) clearTimeout(openCode2Timer);
      importer?.stop();
      openCode2Importer?.stop();
      await Promise.all([importRun, openCode2ImportRun]);
      store.close(); store = null; reply(true); return;
    }
    const request = data as { filters: StatsFilters; sessionId: string; sessionIds: string[]; sort: string; page: number; limit: number; recent: RecentSessionsQuery };
    if (op === "office") { reply(store.officeUsage(request.sessionIds, currentSources())); return; }
    if (op === "recent") { reply(store.recentSessions(request.recent)); return; }
    if (op === "catalog") { reply(store.sessionCatalog()); return; }
    const dataset = store.dataset(currentSources());
    if (op === "dashboard") reply(buildDashboard(dataset, request.filters));
    else if (op === "sessions") reply(rankSessions(dataset, request.filters, request.sort, request.page, request.limit));
    else if (op === "detail") reply(buildSessionDetail(dataset, request.filters, request.sessionId));
    else throw new Error("Unknown statistics request");
  })().catch(() => { if (id !== undefined) scope.postMessage({ id, error: "Statistics operation failed" }); });
};
