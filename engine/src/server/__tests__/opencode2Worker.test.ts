import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecentSessionsPayload, StatsDashboardPayload } from "@shared/usage";
import { StatsService } from "../usage/service";
import { UsageStore } from "../usage/store";

const at = Date.parse("2026-10-31T09:00:00Z");

test("Statistics worker imports OpenCode 2 through the real HTTP client independently", async () => {
  const home = mkdtempSync(join(tmpdir(), "kliprun-opencode2-worker-"));
  const api = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/api/info") return Response.json({ version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } });
    if (url.pathname === "/api/session") return Response.json({ data: [{
      id: "ses_root", projectID: "project-demo", agent: "build", model: { providerID: "kimi", id: "k3" },
      cost: 0.25, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 10, write: 3 } },
      time: { created: at - 1_000, updated: at }, title: "V2 HTTP session", location: { directory: "/demo" },
    }], cursor: {} });
    if (url.pathname === "/api/session/ses_root/message") return Response.json({ data: [
      { id: "msg_user", type: "user", time: { created: at - 900 }, text: "Task" },
      { id: "msg_assistant", type: "assistant", agent: "build", model: { providerID: "kimi", id: "k3" },
        time: { created: at - 800, completed: at }, content: [{ type: "text", text: "Done" }], cost: 0.25,
        tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 10, write: 3 } }, finish: "stop" },
    ], cursor: {} });
    return Response.json({ _tag: "InvalidRequestError", message: "Not found" }, { status: 404 });
  } });
  const service = new StatsService({ path: join(home, "usage.sqlite3"), historyPath: join(home, "missing-history"),
    opencodePath: join(home, "missing-opencode"), codexHome: home, claudeHome: join(home, "missing-claude"), antigravityHome: home,
    openCode2URL: `http://127.0.0.1:${api.port}` });

  try {
    let recent: RecentSessionsPayload | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      recent = await service.query("recent", null, { recent: { source: "opencode" } }) as RecentSessionsPayload;
      if (recent.sessions.length) break;
      await Bun.sleep(20);
    }
    expect(recent?.sessions).toMatchObject([{ id: "opencode2:ses_root", source: "opencode", title: "V2 HTTP session" }]);

    let dashboard: StatsDashboardPayload | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      dashboard = await service.query("dashboard", { from: 0, to: at + 1_000, timezone: "UTC", sources: ["opencode"],
        agents: [], models: [], projects: [], role: "all", granularity: "day" }) as StatsDashboardPayload;
      if (dashboard.sources.some(source => source.source === "opencode" && source.state === "ready")) break;
      await Bun.sleep(20);
    }
    expect(dashboard?.summary.tokens.total).toBe(138);
    expect(dashboard?.summary.calls).toBe(1);
    expect(dashboard?.facets.sources).toEqual(["opencode"]);
    expect(dashboard?.breakdowns.source.map(row => row.key)).toEqual(["opencode"]);
    expect(dashboard?.sources.filter(row => row.source.startsWith("opencode"))).toHaveLength(1);
    expect(dashboard?.sources).toContainEqual(expect.objectContaining({ source: "opencode", state: "ready" }));

    // An older running worker keeps publishing its independently named import statuses.
    const legacy = new UsageStore(join(home, "usage.sqlite3"));
    try {
      legacy.setCheckpoint("sources", [{ ...dashboard!.sources.find(s => s.source === "opencode"), source: "opencode2" }]);
      const refreshed = await service.query("dashboard", dashboard!.filters) as StatsDashboardPayload;
      expect(refreshed.sources.filter(s => s.source.startsWith("opencode")))
        .toEqual([expect.objectContaining({ source: "opencode", state: "ready", indexed: 1 })]);
    } finally { legacy.close(); }
  } finally {
    await service.close();
    api.stop(true);
    rmSync(home, { recursive: true, force: true });
  }
});

test("Statistics lists no OpenCode 2 source on a machine that has never run its service", async () => {
  const home = mkdtempSync(join(tmpdir(), "kliprun-opencode2-absent-"));
  const path = join(home, "usage.sqlite3");
  // An older index may still carry an OpenCode 2 warning; it must be dropped.
  const seed = new UsageStore(path);
  seed.setCheckpoint("sources", [{ source: "opencode2", state: "unavailable", indexed: 0, total: 0, updated_at: null, skipped: 0, message: "OpenCode 2 service is not running" }]);
  seed.close();
  const closed = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const deadURL = `http://127.0.0.1:${closed.port}`;
  closed.stop(true);
  const service = new StatsService({ path, historyPath: join(home, "missing-history"), opencodePath: join(home, "missing-opencode"),
    codexHome: home, claudeHome: join(home, "missing-claude"), antigravityHome: home, openCode2URL: deadURL });
  try {
    let dashboard: StatsDashboardPayload | undefined;
    for (let attempt = 0; attempt < 50; attempt++) {
      dashboard = await service.query("dashboard", { from: 0, to: at, timezone: "UTC", sources: [], agents: [], models: [], projects: [],
        role: "all", granularity: "day" }) as StatsDashboardPayload;
      if (dashboard.sources.some(source => source.source === "codex" && source.state !== "loading")) break;
      await Bun.sleep(20);
    }
    await Bun.sleep(100);
    dashboard = await service.query("dashboard", { from: 0, to: at, timezone: "UTC", sources: [], agents: [], models: [], projects: [],
      role: "all", granularity: "day" }) as StatsDashboardPayload;
    expect(dashboard.sources.map(source => source.source)).not.toContain("opencode2");
    expect(dashboard.sources.map(source => source.source)).toContain("opencode");
  } finally {
    await service.close();
    rmSync(home, { recursive: true, force: true });
  }
});
