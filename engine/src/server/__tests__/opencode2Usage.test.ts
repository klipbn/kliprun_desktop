import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionInfo, SessionMessageInfo } from "@opencode/client";
import { OPENCODE2_SEEN_CHECKPOINT, OpenCode2UsageImporter } from "../opencode2/usageImporter";
import type { OpenCode2Client } from "../opencode2/adapter";
import { UsageStore } from "../usage/store";
import type { StatsFilters, UsageEvent } from "@shared/usage";
import { buildDashboard, buildSessionDetail } from "../usage/aggregate";

const at = Date.parse("2026-10-31T09:00:00Z");

function session(id: string, parentID?: string): SessionInfo {
  return {
    id, parentID, projectID: "project-demo", agent: "build", model: { providerID: "kimi", id: "k3" },
    cost: 0.25, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 10, write: 3 } },
    time: { created: at - 1_000, updated: at }, title: id, location: { directory: "/demo" },
  };
}

function timeline(): SessionMessageInfo[] {
  return [
    { id: "msg_user", type: "user", time: { created: at - 900 }, text: "Task" },
    { id: "msg_assistant", type: "assistant", agent: "build", model: { providerID: "kimi", id: "k3" },
      time: { created: at - 800, completed: at }, content: [{ type: "text", text: "Done" }], cost: 0.25,
      tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 10, write: 3 } }, finish: "stop" },
  ];
}

test("OpenCode 2 history imports cursor pages once with namespaced sessions and usage", async () => {
  const store = new UsageStore(":memory:");
  const root = session("ses_root"), child = session("ses_child", root.id);
  const [user, assistant] = timeline();
  let sessionCalls = 0, messageCalls = 0;
  const api = {
    server: { info: async () => ({ version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } }) },
    session: {
      list: async (input: { cursor?: string; limit?: number; order?: string }) => {
        sessionCalls++;
        expect(input.limit).toBe(200);
        if (input.cursor) expect(input.order).toBeUndefined();
        if (input.cursor === "sessions-next") return { data: [child], cursor: {} };
        return { data: [root], cursor: { next: "sessions-next" } };
      },
    },
    message: {
      list: async (input: { sessionID: string; cursor?: string; limit?: number; order?: string }) => {
        messageCalls++;
        expect(input.limit).toBe(200);
        if (input.cursor) expect(input.order).toBeUndefined();
        if (input.sessionID === child.id) return { data: [], cursor: {} };
        if (input.cursor === "messages-next") return { data: [assistant], cursor: {} };
        return { data: [user], cursor: { next: "messages-next" } };
      },
    },
  } as unknown as OpenCode2Client;
  const importer = new OpenCode2UsageImporter({ connect: async () => api, now: () => at + 100 }, store);

  try {
    expect(await importer.runOnce()).toMatchObject({ source: "opencode", state: "ready", indexed: 2, total: 2, skipped: 0, updated_at: at + 100 });
    const data = store.dataset();
    expect(data.sessions.map(row => row.id).sort()).toEqual(["opencode2:ses_child", "opencode2:ses_root"]);
    expect(data.sessions.find(row => row.id === "opencode2:ses_child")).toMatchObject({ source: "opencode", parent_id: "opencode2:ses_root" });
    expect(data.events.map(row => row.id).sort()).toEqual(["opencode2:message:msg_assistant", "opencode2:message:msg_user"]);
    expect(data.events.find(row => row.id === "opencode2:message:msg_user")).toMatchObject({ session_id: "opencode2:ses_root", kind: "turn", at: at - 900 });
    expect(data.events.find(row => row.id === "opencode2:message:msg_assistant")).toMatchObject({
      session_id: "opencode2:ses_root", kind: "usage", at, agent: "build", model: "kimi/k3", cost: 0.25,
      tokens: { total: 138, input: 100, output: 20, reasoning: 5, cache_read: 10, cache_write: 3, other: 0 }, incomplete: false,
    });
    expect(sessionCalls).toBe(2);
    expect(messageCalls).toBe(3);

    await importer.runOnce();
    expect(messageCalls).toBe(3);
  } finally {
    importer.stop();
    store.close();
  }
});

test("Statistics counts migrated V1 messages only once but retains new V2 turns", () => {
  const store = new UsageStore(":memory:");
  const tokens = { total: 10, input: 10, output: 0, reasoning: 0, cache_read: 0, cache_write: 0, other: 0 };
  const event = (id: string, sessionId: string, at: number): UsageEvent => ({ id, session_id: sessionId, at, kind: "usage",
    agent: "build", model: "kimi/k3", tokens, cost: null, incomplete: false });
  try {
    store.upsertSession({ id: "ses_shared", source: "opencode", parent_id: null, title: "V1", directory: "/demo", created_at: 1, updated_at: 2 });
    store.upsertSession({ id: "opencode2:ses_shared", source: "opencode", parent_id: null, title: "V2", directory: "/demo", created_at: 1, updated_at: 3 });
    store.upsertEvents("ses_shared", [event("opencode:message:msg_migrated", "ses_shared", 100)]);
    store.upsertEvents("opencode2:ses_shared", [
      event("opencode2:message:msg_migrated", "opencode2:ses_shared", 100),
      event("opencode2:message:msg_new", "opencode2:ses_shared", 200),
    ]);

    expect(store.dataset().events.map(row => row.id).sort()).toEqual(["opencode2:message:msg_new", "opencode:message:msg_migrated"]);
    const filters: StatsFilters = { from: 0, to: 1000, timezone: "UTC", sources: ["opencode"], agents: [], models: [], projects: [], role: "all", granularity: "day" };
    const data = store.dataset(), dashboard = buildDashboard(data, filters, 1000);
    expect(dashboard.facets.sources).toEqual(["opencode"]);
    expect(dashboard.breakdowns.source).toMatchObject([{ key: "opencode", tasks: 1, calls: 2, tokens: { total: 20 } }]);
    for (const id of ["ses_shared", "opencode2:ses_shared"]) {
      expect(buildSessionDetail(data, filters, id).session).toMatchObject({ id: "opencode2:ses_shared", calls: 2, subagents: 0 });
    }
  } finally {
    store.close();
  }
});

test("an existing usage index keeps both sources' session links under the OpenCode filter", () => {
  const directory = mkdtempSync(join(tmpdir(), "kliprun-old-opencode-index-"));
  const path = join(directory, "usage.sqlite");
  try {
    const old = new Database(path);
    old.exec("CREATE TABLE usage_sessions(id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    for (const [id, source] of [["ses_one", "opencode"], ["opencode2:ses_two", "opencode2"]]) {
      old.query("INSERT INTO usage_sessions VALUES(?,?)").run(id, JSON.stringify({ id, source, parent_id: null, title: id,
        directory: "/demo", created_at: 1, updated_at: 2 }));
    }
    const store = new UsageStore(path);
    try {
      // A second KlipRun process reimports the same row after this store has opened.
      old.query("UPDATE usage_sessions SET data=json_set(data,'$.source','opencode2') WHERE id=?").run("opencode2:ses_two");
      for (const [id, total] of [["ses_one", 10], ["opencode2:ses_two", 15]] as const) {
        store.upsertEvents(id, [{ id: id + ":message", session_id: id, at: 5, kind: "usage", agent: null, model: null,
          tokens: { total, input: total, output: 0, reasoning: 0, cache_read: 0, cache_write: 0, other: 0 }, cost: null, incomplete: false }]);
      }
      const data = store.dataset();
      for (const sources of [[], ["opencode"]]) {
        const filters: StatsFilters = { from: 0, to: 1000, timezone: "UTC", sources, agents: [], models: [], projects: [], role: "all", granularity: "day" };
        const dashboard = buildDashboard(data, filters, 1000);
        expect(dashboard.facets.sources).toEqual(["opencode"]);
        expect(dashboard.breakdowns.source).toMatchObject([{ key: "opencode", label: "OpenCode", calls: 2, tasks: 2, tokens: { total: 25 } }]);
        expect(dashboard.token_activity.daily[0].tokens.total).toBe(25);
      }
      const recent = store.recentSessions({ source: "opencode" });
      expect(recent.sessions.map(s => s.id).sort()).toEqual(["opencode2:ses_two", "ses_one"]);
      expect(store.sessionCatalog().sessions.map(s => s.source)).toEqual(["opencode", "opencode"]);
    } finally { old.close(); store.close(); }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("Session lists show one copy of each V1 session migrated into OpenCode 2", () => {
  const store = new UsageStore(":memory:");
  const row = (id: string, updated_at: number, extra: Partial<{ parent_id: string; directory: string }> = {}) =>
    store.upsertSession({ id, source: "opencode", parent_id: extra.parent_id ?? null, title: id, directory: extra.directory ?? "/demo", created_at: 1, updated_at });
  try {
    row("ses_untouched", 10); row("opencode2:ses_untouched", 10);
    row("ses_continued", 20); row("opencode2:ses_continued", 50);
    row("ses_v1_newer", 60); row("opencode2:ses_v1_newer", 30);
    row("ses_v1_only", 5); row("opencode2:ses_v2_only", 40);
    // A twin that is not itself listable must not hide the listable copy.
    row("ses_hidden_twin", 70, { directory: "" }); row("opencode2:ses_hidden_twin", 1);

    const listed = store.recentSessions({ limit: 100 });
    const expected = ["ses_v1_newer", "opencode2:ses_continued", "opencode2:ses_v2_only", "ses_untouched", "ses_v1_only", "opencode2:ses_hidden_twin"];
    expect(listed.sessions.map(row => row.id)).toEqual(expected);
    expect(listed.total).toBe(expected.length);
    expect(store.recentSessions({ limit: 2, page: 1 }).sessions.map(row => row.id)).toEqual(expected.slice(2, 4));
    expect(store.recentSessions({ search: "continued" }).sessions.map(row => row.id)).toEqual(["opencode2:ses_continued"]);
    expect(store.recentSessions({ source: "opencode" }).sessions.map(row => row.id))
      .toEqual(expected);
    expect(store.sessionCatalog().sessions.map(row => row.id).sort())
      .toEqual([...expected, "ses_hidden_twin"].sort());
  } finally {
    store.close();
  }
});

test("OpenCode 2 reports no status until a service has ever answered, then keeps reporting outages", async () => {
  const store = new UsageStore(":memory:");
  const reported: string[] = [];
  let api: OpenCode2Client | undefined;
  const importer = new OpenCode2UsageImporter({ connect: async () => api, onProgress: status => reported.push(status.state) }, store);
  try {
    await importer.runOnce();
    expect(importer.discovered).toBe(false);
    expect(reported).toEqual([]);
    expect(importer.status.state).toBe("unavailable");

    api = {
      server: { info: async () => ({ version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } }) },
      session: { list: async () => ({ data: [], cursor: {} }) },
    } as unknown as OpenCode2Client;
    await importer.runOnce();
    expect(importer.discovered).toBe(true);
    expect(store.getCheckpoint(OPENCODE2_SEEN_CHECKPOINT)).toBe(true);
    expect(reported.at(-1)).toBe("ready");

    // A later restart remembers the installation, so a stopped service is still visible.
    api = undefined;
    const restarted = new OpenCode2UsageImporter({ connect: async () => api, onProgress: status => reported.push(status.state) }, store);
    expect(restarted.discovered).toBe(true);
    await restarted.runOnce();
    expect(reported.at(-1)).toBe("unavailable");
  } finally {
    store.close();
  }
});

test("OpenCode 2 history rediscovers a restarted service", async () => {
  const store = new UsageStore(":memory:");
  const root = session("ses_root");
  const api = {
    server: { info: async () => { throw new Error("service restarting"); } },
    session: { list: async () => ({ data: [root], cursor: {} }) },
    message: { list: async () => ({ data: [], cursor: {} }) },
  } as unknown as OpenCode2Client;
  let connections = 0;
  const importer = new OpenCode2UsageImporter({ connect: async () => { connections++; return api; } }, store);
  try {
    await importer.runOnce();
    api.server.info = (async () => ({ version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } })) as unknown as OpenCode2Client["server"]["info"];
    await importer.runOnce();
    expect(connections).toBe(2);
  } finally {
    importer.stop();
    store.close();
  }
});

test("OpenCode 2 imports compaction usage and refreshes checkpoints from the earlier importer", async () => {
  const store = new UsageStore(":memory:");
  const root = session("ses_root");
  const api = {
    server: { info: async () => ({ version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } }) },
    session: { list: async () => ({ data: [root], cursor: {} }) },
    message: { list: async () => ({ data: [
      { type: "compaction", status: "running", id: "msg_pending", reason: "auto", time: { created: at }, summary: "" },
      { type: "compaction", status: "completed", id: "msg_compaction", reason: "auto", time: { created: at },
        model: { providerID: "kimi", id: "k3" }, summary: "Summary", cost: 0.05,
        tokens: { input: 30, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
    ], cursor: {} }) },
  } as unknown as OpenCode2Client;
  const importer = new OpenCode2UsageImporter({ connect: async () => api }, store);
  try {
    store.setCheckpoint(`opencode2:${root.id}`, { stamp: `42:2.2.5:${root.time.updated}` });
    expect(await importer.runOnce()).toMatchObject({ state: "ready" });
    expect(store.dataset().events).toMatchObject([{ id: "opencode2:message:msg_compaction", kind: "usage", at,
      model: "kimi/k3", agent: "compaction", tokens: { total: 35 }, cost: 0.05, incomplete: false }]);
  } finally { importer.stop(); store.close(); }
});

test("OpenCode 2 history requests time out independently of local importers", async () => {
  const store = new UsageStore(":memory:");
  const api = {
    server: { info: async () => ({ version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } }) },
    session: { list: ((_input: unknown, options?: { signal?: AbortSignal }) => new Promise<never>((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("request had no timeout")), 200);
      options?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("request aborted")); }, { once: true });
    })) as unknown as OpenCode2Client["session"]["list"] },
  } as unknown as OpenCode2Client;
  const importer = new OpenCode2UsageImporter({ connect: async () => api, requestTimeoutMs: 5 }, store);
  try {
    const started = Date.now();
    expect(await importer.runOnce()).toMatchObject({ source: "opencode", state: "unavailable", message: "request aborted" });
    expect(Date.now() - started).toBeLessThan(100);
  } finally {
    importer.stop();
    store.close();
  }
}, 500);

test("Observed V2 intervals use the unified OpenCode source", () => {
  const store = new UsageStore(":memory:");
  try {
    store.importIntervals([{ id: 1, session_id: "opencode2:ses_live", directory: "/demo", column_name: "running", entered_at: 100, exited_at: null, duration_ms: null }], 100);
    expect(store.dataset().sessions[0]).toMatchObject({ id: "opencode2:ses_live", source: "opencode" });
  } finally {
    store.close();
  }
});
