import { expect, setSystemTime, test } from "bun:test";
import type { SessionInfo, SessionMessageInfo } from "@opencode/client";
import { STALE_STREAM_MS } from "@shared/constants";
import { OpenCode2Adapter, type OpenCode2Client } from "../opencode2/adapter";

const at = Date.parse("2026-10-31T09:00:00Z");

function session(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id: "ses_v2_root",
    projectID: "project-demo",
    agent: "build",
    model: { providerID: "kimi", id: "k3" },
    cost: 0.25,
    tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 10, write: 3 } },
    time: { created: at - 1_000, updated: at, busy: at - 1_000 },
    title: "V2 fixture",
    location: { directory: "/demo" },
    ...overrides,
  };
}

function messages(): SessionMessageInfo[] {
  return [
    { id: "msg_user", type: "user", time: { created: at - 900 }, text: "Review the repository" },
    {
      id: "msg_assistant", type: "assistant", agent: "build", model: { providerID: "kimi", id: "k3" },
      time: { created: at - 800, completed: at },
      content: [
        { type: "text", text: "I will inspect it." },
        { type: "tool", id: "call_1", name: "bash", time: { created: at - 700, ran: at - 650, completed: at - 100 },
          state: { status: "completed", input: { command: "git status" }, content: [{ type: "text", text: "clean" }] } },
      ],
      cost: 0.25,
      tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 10, write: 3 } },
      finish: "stop",
    },
  ];
}

function client(info: SessionInfo, active: Record<string, { type: "running" }>): OpenCode2Client {
  return {
    server: { info: async () => ({ version: "2.2.5", pid: 42, urls: ["http://127.0.0.1:4096"], paths: { tmp: "/tmp" } }) },
    session: {
      list: async () => ({ data: [info], cursor: {} }),
      active: async () => active,
      get: async () => info,
      form: { list: async () => [] },
    },
    message: { list: async () => ({ data: messages(), cursor: {} }) },
    permission: {
      request: { list: async () => ({ location: { directory: "/demo" }, data: [] }) },
      list: async () => [],
    },
    form: { list: async () => ({ location: { directory: "/demo" }, data: [] }) },
    event: { subscribe: () => ({ async *[Symbol.asyncIterator]() {} }) },
  } as unknown as OpenCode2Client;
}

test("OpenCode 2 adapter creates namespaced live cards and completes them from API state", async () => {
  const info = session();
  const active: Record<string, { type: "running" }> = { [info.id]: { type: "running" } };
  const adapter = new OpenCode2Adapter({ connect: async () => client(info, active) });

  await adapter.refresh();
  expect(adapter.cards(at)).toHaveLength(1);
  expect(adapter.cards(at)[0]).toMatchObject({
    source: "opencode",
    session_id: "opencode2:ses_v2_root",
    parent_id: null,
    directory: "/demo",
    title: "V2 fixture",
    column: "running",
    stage: "Working",
    agent: { name: "build" },
    model_ref: "kimi/k3",
    prompt_snippet: "Review the repository",
    last_tool: "bash",
    message_count: 2,
    tokens_total: 138,
  });

  delete active[info.id];
  info.outcome = "succeeded";
  info.time = { ...info.time, idle: at + 1_000, updated: at + 1_000 };
  await adapter.refresh();
  expect(adapter.cards(at + 1_000)[0]).toMatchObject({ column: "idle", stage: "Finished", finished_at: at + 1_000 });
  adapter.close();
});

test("OpenCode 2 details convert typed messages, tools and model usage", async () => {
  const info = session();
  const adapter = new OpenCode2Adapter({ connect: async () => client(info, {}) });

  const detail = await adapter.detail("opencode2:ses_v2_root");
  expect(detail).toMatchObject({
    source: "opencode",
    session_id: "opencode2:ses_v2_root",
    title: "V2 fixture",
    directory: "/demo",
    exists: true,
    models: [{ model: "kimi/k3", turns: 1, cost: 0.25, tokens: { input: 100, output: 20, reasoning: 5, cache_read: 10, cache_write: 3, total: 138 } }],
  });
  expect(detail.messages.map(message => message.role)).toEqual(["assistant", "user"]);
  expect(detail.messages[0]).toMatchObject({
    agent: "build",
    text: "I will inspect it.",
    completed: at,
    usage: { total: 138 },
    tools: [{ tool: "bash", status: "completed", started: at - 650, ended: at - 100, duration_ms: 550 }],
  });
  expect(detail.messages[1]).toMatchObject({ role: "user", text: "Review the repository" });
  adapter.close();
});

test("OpenCode 2 details follow message cursors instead of truncating history", async () => {
  const info = session();
  const api = client(info, {});
  const [user, assistant] = messages();
  api.message.list = (async (input: { cursor?: string; limit?: number; order?: string }) => {
    expect(input.limit).toBeLessThanOrEqual(200);
    if (input.cursor) expect(input.order).toBeUndefined();
    return input.cursor === "next-message" ? { data: [assistant], cursor: {} } : { data: [user], cursor: { next: "next-message" } };
  }) as unknown as OpenCode2Client["message"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });

  const detail = await adapter.detail("opencode2:ses_v2_root");
  expect(detail.messages.map(message => message.role)).toEqual(["assistant", "user"]);
  expect(detail.models[0]).toMatchObject({ turns: 1, tokens: { total: 138 } });
  adapter.close();
});

test("OpenCode 2 details include recorded compaction usage and summaries", async () => {
  const info = session(), api = client(info, {});
  api.message.list = (async () => ({ data: [{ id: "msg_compaction", type: "compaction", status: "completed", reason: "auto",
    time: { created: at }, model: { providerID: "kimi", id: "k3" }, summary: "Context summary", cost: 0.05,
    tokens: { input: 30, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
  }], cursor: {} })) as unknown as OpenCode2Client["message"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  try {
    expect(await adapter.detail(`opencode2:${info.id}`)).toMatchObject({
      messages: [{ role: "assistant", agent: "compaction", text: "Context summary", usage: { total: 35 }, cost: 0.05 }],
      models: [{ model: "kimi/k3", turns: 1, cost: 0.05, tokens: { total: 35 } }],
    });
  } finally { adapter.close(); }
});

test("OpenCode 2 removes an idle session after its last terminal closes", async () => {
  const info = session();
  const active: Record<string, { type: "running" }> = { [info.id]: { type: "running" } };
  const directories = new Set(["/demo"]);
  const adapter = new OpenCode2Adapter({ connect: async () => client(info, active), liveTerminals: async () => ({ fallbackDirectories: new Set(directories), sessionPids: new Map() }) });
  await adapter.refresh();
  delete active[info.id];
  info.outcome = "succeeded";
  info.time = { ...info.time, idle: at + 1_000, updated: at + 1_000 };
  await adapter.refresh();
  expect(adapter.cards(at + 1_000)[0]).toMatchObject({ column: "idle" });

  directories.clear();
  await adapter.refresh();
  expect(adapter.cards(at + 2_000)).toEqual([]);
  adapter.close();
});

test("OpenCode 2 keeps an active background session without a terminal", async () => {
  const info = session();
  const active = { [info.id]: { type: "running" as const } };
  const adapter = new OpenCode2Adapter({ connect: async () => client(info, active), liveTerminals: async () => ({ fallbackDirectories: new Set(), sessionPids: new Map() }) });
  await adapter.refresh();
  expect(adapter.cards(at)[0]).toMatchObject({ column: "running", stage: "Working" });
  adapter.close();
});

test("OpenCode 2 recovers the latest idle root in an open terminal directory after monitor restart", async () => {
  const info = session({ outcome: "succeeded", time: { created: at - 1_000, updated: at, idle: at } });
  const api = client(info, {});
  api.session.list = (async () => ({ data: [
    session({ id: "ses_archived", time: { created: at, updated: at + 3, archived: at + 3 } }),
    session({ id: "ses_helper", parentID: info.id, time: { created: at, updated: at + 2 } }),
    info, session({ id: "ses_old", time: { created: at - 2_000, updated: at - 1_000 } }),
  ], cursor: {} })) as unknown as OpenCode2Client["session"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api, liveTerminals: async () => ({ fallbackDirectories: new Set(["/demo"]), sessionPids: new Map() }) });
  try {
    await adapter.refresh();
    expect(adapter.cards(at).map(card => card.session_id)).toEqual([`opencode2:${info.id}`]);
    expect(adapter.cards(at)[0]).toMatchObject({ column: "idle", stage: "Finished" });
  } finally { adapter.close(); }
});

test("two idle OpenCode terminals in one folder recover their exact sessions and drop a closed tab", async () => {
  const rows = ["ses_unrelated", "ses_first", "ses_second"].map(id => session({ id, outcome: "succeeded" }));
  const api = client(rows[0], {});
  api.session.list = async () => ({ data: rows, cursor: {} });
  let sessionPids = new Map<string, number | null>([["ses_first", 12], ["ses_second", 23]]);
  const adapter = new OpenCode2Adapter({ connect: async () => api,
    liveTerminals: async () => ({ fallbackDirectories: new Set(), sessionPids }) });
  try {
    await adapter.refresh();
    expect(adapter.cards(at).map(card => card.session_id).sort()).toEqual(["opencode2:ses_first", "opencode2:ses_second"]);
    expect(adapter.terminalLinks()).toEqual([{ session_id: "opencode2:ses_first", pid: 12 }, { session_id: "opencode2:ses_second", pid: 23 }]);
    sessionPids = new Map([["ses_first", null]]);
    await adapter.refresh();
    expect(adapter.cards(at).map(card => card.session_id)).toEqual(["opencode2:ses_first"]);
    expect(adapter.terminalLinks()).toEqual([]);
  } finally { adapter.close(); }
});

test("OpenCode 2 nests active helpers, tracks their history and separates attention cards", async () => {
  const info = session(), helper = session({ id: "ses_helper", parentID: info.id });
  const active = { [info.id]: { type: "running" as const }, [helper.id]: { type: "running" as const } };
  const api = client(info, active);
  api.session.list = (async () => ({ data: [helper], cursor: {} })) as unknown as OpenCode2Client["session"]["list"];
  api.session.get = (async ({ sessionID }: { sessionID: string }) => sessionID === helper.id ? helper : info) as unknown as OpenCode2Client["session"]["get"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  try {
    await adapter.refresh();
    expect(adapter.cards(at)).toHaveLength(1);
    expect(adapter.cards(at)[0]).toMatchObject({ session_id: `opencode2:${info.id}`, subagent_count: 1, subagent_active: 1,
      children: [{ session_id: `opencode2:${helper.id}` }] });
    expect(adapter.historyCards().map(card => card.session_id).sort()).toEqual([`opencode2:${info.id}`, `opencode2:${helper.id}`].sort());
    api.permission.list = (async ({ sessionID }: { sessionID: string }) => sessionID === helper.id ? [{ sessionID }] : []) as unknown as OpenCode2Client["permission"]["list"];
    await adapter.refresh();
    expect(adapter.cards(at)).toHaveLength(2);
    expect(adapter.cards(at).find(card => card.session_id === `opencode2:${helper.id}`)).toMatchObject({ column: "attention" });
    expect(adapter.cards(at).find(card => card.session_id === `opencode2:${info.id}`)?.children).toEqual([]);
  } finally { adapter.close(); }
});

test("OpenCode 2 recovers idle terminals beyond the first session page", async () => {
  const info = session(), api = client(info, {});
  let calls = 0;
  api.session.list = (async (input: { cursor?: string; order?: string }) => {
    calls++;
    if (!input.cursor) return { data: [session({ id: "ses_other", location: { directory: "/elsewhere" } })], cursor: { next: "older" } };
    expect(input.order).toBeUndefined();
    return { data: [info], cursor: {} };
  }) as unknown as OpenCode2Client["session"]["list"];
  const directories = new Set(["/demo"]);
  const adapter = new OpenCode2Adapter({ connect: async () => api, liveTerminals: async () => ({ fallbackDirectories: new Set(directories), sessionPids: new Map() }) });
  try {
    await adapter.refresh();
    expect(calls).toBe(2);
    expect(adapter.cards(at).map(card => card.session_id)).toEqual([`opencode2:${info.id}`]);
    // Polling with the same terminals reads only the first page and keeps the recovered card.
    await adapter.refresh();
    expect(calls).toBe(3);
    expect(adapter.cards(at).map(card => card.session_id)).toEqual([`opencode2:${info.id}`]);
    // A newly opened terminal directory searches older pages again.
    directories.add("/fresh");
    await adapter.refresh();
    expect(calls).toBe(5);
    await adapter.refresh();
    expect(calls).toBe(6);
  } finally { adapter.close(); }
});

test("OpenCode 2 retains completed helper summaries without adding idle root cards", async () => {
  const info = session(), helper = session({ id: "ses_helper", parentID: info.id, outcome: "failed" });
  const api = client(info, { [info.id]: { type: "running" } });
  api.session.list = (async () => ({ data: [helper, info], cursor: {} })) as unknown as OpenCode2Client["session"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  try {
    await adapter.refresh();
    expect(adapter.cards(at)).toHaveLength(1);
    expect(adapter.cards(at)[0]).toMatchObject({ subagent_count: 1, subagent_active: 0, subagent_errors: 1, children: [] });
    expect(adapter.historyCards()).toHaveLength(2);
  } finally { adapter.close(); }
});

test("OpenCode 2 restores an idle ancestor for a background helper outside the latest page", async () => {
  const info = session(), helper = session({ id: "ses_helper", parentID: info.id });
  const api = client(info, { [helper.id]: { type: "running" } });
  api.session.list = (async () => ({ data: [helper], cursor: {} })) as unknown as OpenCode2Client["session"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  try {
    await adapter.refresh();
    expect(adapter.cards(at).find(card => card.session_id === `opencode2:${info.id}`)).toMatchObject({ column: "idle", subagent_active: 1 });
    expect(adapter.cards(at).find(card => card.session_id === `opencode2:${helper.id}`)).toMatchObject({ column: "running" });
  } finally { adapter.close(); }
});

test("Closing OpenCode 2 aborts in-flight requests without restoring cleared cards", async () => {
  const info = session();
  const api = client(info, { [info.id]: { type: "running" } });
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  await adapter.refresh();
  let ready: (() => void) | undefined, aborted = false;
  const waiting = new Promise<void>(resolve => { ready = resolve; });
  api.session.list = ((_input: unknown, options: { signal: AbortSignal }) => new Promise<never>((_resolve, reject) => {
    options.signal.addEventListener("abort", () => { aborted = true; reject(new Error("closed")); }, { once: true });
    ready?.();
  })) as unknown as OpenCode2Client["session"]["list"];
  const refresh = adapter.refresh();
  await waiting;
  adapter.close();
  await refresh;
  expect(aborted).toBe(true);
  expect(adapter.cards(at)).toEqual([]);
  expect(adapter.historyCards()).toEqual([]);
  expect(adapter.diagnostics).toEqual([]);
});

test("OpenCode 2 uses session-scoped pending input outside the server location", async () => {
  const info = session({ location: { directory: "/other-project" } });
  const active = { [info.id]: { type: "running" as const } };
  const api = client(info, active);
  api.permission.list = (async (input: { sessionID: string }) => [{ id: "permission_1", sessionID: input.sessionID,
    action: "edit", resources: ["/other-project/file.ts"] }]) as unknown as OpenCode2Client["permission"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  await adapter.refresh();

  expect(adapter.cards(at)[0]).toMatchObject({ column: "attention", stage: "Waiting for input" });
  adapter.close();
});

test("OpenCode 2 cards use the latest message page and retain the original prompt", async () => {
  const info = session();
  const active = { [info.id]: { type: "running" as const } };
  const api = client(info, active);
  const [user] = messages();
  const history: SessionMessageInfo[] = [user];
  for (let index = 0; index < 100; index++) history.push({
    id: `assistant_${index}`, type: "assistant", agent: "build", model: { providerID: "kimi", id: "k3" },
    time: { created: at + index, completed: at + index },
    content: [{ type: "tool", id: `call_${index}`, name: `tool-${index}`, time: { created: at + index },
      state: { status: "completed", input: {}, content: [{ type: "text", text: "ok" }] } }],
  });
  api.message.list = (async (input: { type?: string; order?: string }) => {
    if (input.type === "user") return { data: [user], cursor: {} };
    if (input.order === "desc") return { data: [...history].reverse().slice(0, 100), cursor: { next: "older" } };
    return { data: history.slice(0, 100), cursor: { next: "newer" } };
  }) as unknown as OpenCode2Client["message"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  await adapter.refresh();

  expect(adapter.cards(at + 100)[0]).toMatchObject({ prompt_snippet: "Review the repository", last_tool: "tool-99", message_count: 100 });
  adapter.close();
});

test("OpenCode 2 removes deleted sessions without poisoning later refreshes", async () => {
  const info = session();
  const active: Record<string, { type: "running" }> = { [info.id]: { type: "running" } };
  const api = client(info, active);
  let deleted = false, lookups = 0;
  api.session.list = (async () => ({ data: deleted ? [] : [info], cursor: {} })) as unknown as OpenCode2Client["session"]["list"];
  api.session.get = (async () => {
    lookups++;
    if (deleted) throw Object.assign(new Error("Session not found"), { name: "SessionNotFoundError" });
    return info;
  }) as unknown as OpenCode2Client["session"]["get"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  await adapter.refresh();
  expect(adapter.cards(at)).toHaveLength(1);

  deleted = true;
  delete active[info.id];
  await adapter.refresh();
  expect(adapter.cards(at + 1)).toEqual([]);
  expect(adapter.diagnostics).toEqual([]);
  await adapter.refresh();
  expect(lookups).toBe(1);
  adapter.close();
});

test("OpenCode 2 shares concurrent refreshes between polling and events", async () => {
  const info = session();
  const api = client(info, {});
  let calls = 0;
  let finish: (() => void) | undefined;
  api.session.list = (async () => {
    calls++;
    await new Promise<void>(resolve => { finish = resolve; });
    return { data: [info], cursor: {} };
  }) as unknown as OpenCode2Client["session"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });

  const first = adapter.refresh(), second = adapter.refresh();
  await Bun.sleep(0);
  expect(calls).toBe(1);
  finish?.();
  await Promise.all([first, second]);
  adapter.close();
});

test("OpenCode 2 rediscovers the service after a failed connection", async () => {
  const info = session();
  const api = client(info, {});
  let connections = 0, fail = true;
  api.server.info = (async () => {
    if (fail) throw new Error("service restarted");
    return { version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } };
  }) as unknown as OpenCode2Client["server"]["info"];
  const adapter = new OpenCode2Adapter({ connect: async () => { connections++; return api; } });

  await adapter.refresh();
  fail = false;
  await adapter.refresh();
  expect(connections).toBe(2);
  expect(adapter.cards(at)).toHaveLength(0);
  expect(adapter.diagnostics).toEqual([]);
  adapter.close();
});

test("OpenCode 2 API requests time out without blocking the board", async () => {
  const info = session();
  const api = client(info, {});
  api.session.list = ((_input: unknown, options: { signal?: AbortSignal }) => new Promise<never>((_resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("request had no timeout")), 200);
    options?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("request aborted")); }, { once: true });
  })) as unknown as OpenCode2Client["session"]["list"];
  const adapter = new OpenCode2Adapter({ connect: async () => api, requestTimeoutMs: 5 });
  const started = Date.now();
  await adapter.refresh();
  expect(Date.now() - started).toBeLessThan(100);
  expect(adapter.diagnostics).toEqual(["request aborted"]);
  adapter.close();
}, 500);

test("OpenCode 2 history closes Running when the service snapshot becomes stale", async () => {
  const info = session();
  const active = { [info.id]: { type: "running" as const } };
  const adapter = new OpenCode2Adapter({ connect: async () => client(info, active) });
  try {
    setSystemTime(at);
    await adapter.refresh();
    setSystemTime(at + STALE_STREAM_MS + 1);
    expect(adapter.historyCards()[0]).toMatchObject({ column: "idle", stage: "Status unknown", running_since: null });
  } finally {
    setSystemTime();
    adapter.close();
  }
});

test("OpenCode 2 coalesces bursts of events into one follow-up refresh", async () => {
  const info = session();
  const active = { [info.id]: { type: "running" as const } };
  const api = client(info, active);
  let refreshes = 0, changes = 0;
  api.session.list = (async () => { refreshes++; return { data: [info], cursor: {} }; }) as unknown as OpenCode2Client["session"]["list"];
  api.event.subscribe = ((options: { signal?: AbortSignal }) => ({
    async *[Symbol.asyncIterator]() {
      yield { type: "session.text.delta" };
      yield { type: "session.text.delta" };
      yield { type: "session.text.delta" };
      await new Promise<void>(resolve => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
    },
  })) as unknown as OpenCode2Client["event"]["subscribe"];
  const adapter = new OpenCode2Adapter({ connect: async () => api, eventRefreshIntervalMs: 150 });
  await adapter.refresh();
  expect(refreshes).toBe(1);
  adapter.start(() => { changes++; });
  await Bun.sleep(50);
  // The first event refreshes at once; the rest of the burst waits for the interval.
  expect(refreshes).toBe(2);
  expect(changes).toBe(1);
  await Bun.sleep(200);

  expect(refreshes).toBe(3);
  expect(changes).toBe(2);
  adapter.close();
});

test("OpenCode 2 event refreshes reuse the last terminal scan instead of spawning ps and lsof", async () => {
  const info = session();
  const api = client(info, { [info.id]: { type: "running" as const } });
  let scans = 0, refreshes = 0;
  api.session.list = (async () => { refreshes++; return { data: [info], cursor: {} }; }) as unknown as OpenCode2Client["session"]["list"];
  api.event.subscribe = ((options: { signal?: AbortSignal }) => ({
    async *[Symbol.asyncIterator]() {
      for (let index = 0; index < 5; index++) { yield { type: "session.text.delta" }; await Bun.sleep(5); }
      await new Promise<void>(resolve => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
    },
  })) as unknown as OpenCode2Client["event"]["subscribe"];
  const adapter = new OpenCode2Adapter({ connect: async () => api, eventRefreshIntervalMs: 1,
    liveTerminals: async () => { scans++; return { fallbackDirectories: new Set(["/demo"]), sessionPids: new Map() }; } });
  try {
    await adapter.refresh();
    expect(scans).toBe(1);
    adapter.start(() => {});
    for (let attempt = 0; attempt < 50 && refreshes < 3; attempt++) await Bun.sleep(10);
    expect(refreshes).toBeGreaterThanOrEqual(3);
    expect(scans).toBe(1);
    await adapter.refresh();
    expect(scans).toBe(2);
  } finally { adapter.close(); }
});

test("OpenCode 2 revision changes only when cards or diagnostics change", async () => {
  const info = session();
  const active: Record<string, { type: "running" }> = { [info.id]: { type: "running" } };
  let online = true;
  const api = client(info, active);
  api.server.info = (async () => {
    if (!online) throw new Error("OpenCode 2 service is not running");
    return { version: "2.2.5", pid: 42, urls: [], paths: { tmp: "/tmp" } };
  }) as unknown as OpenCode2Client["server"]["info"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  try {
    await adapter.refresh();
    const first = adapter.revision;
    expect(first).toBeGreaterThan(0);
    await adapter.refresh();
    expect(adapter.revision).toBe(first);
    delete active[info.id];
    await adapter.refresh();
    expect(adapter.revision).toBe(first + 1);
    online = false;
    await adapter.refresh();
    const offline = adapter.revision;
    expect(offline).toBe(first + 2);
    await adapter.refresh();
    expect(adapter.revision).toBe(offline);
  } finally { adapter.close(); }
});

test("OpenCode 2 events refresh cached state and notify the board", async () => {
  const info = session();
  const active: Record<string, { type: "running" }> = { [info.id]: { type: "running" } };
  const api = client(info, active);
  let changes = 0;
  api.event.subscribe = ((options: { signal?: AbortSignal }) => ({
    async *[Symbol.asyncIterator]() {
      delete active[info.id];
      info.outcome = "succeeded";
      info.time = { ...info.time, idle: at + 2_000, updated: at + 2_000 };
      yield { type: "session.execution.succeeded", data: { sessionID: info.id } };
      await new Promise<void>(resolve => options.signal?.addEventListener("abort", () => resolve(), { once: true }));
    },
  })) as unknown as OpenCode2Client["event"]["subscribe"];
  const adapter = new OpenCode2Adapter({ connect: async () => api });
  await adapter.refresh();
  adapter.start(() => { changes++; });

  for (let attempt = 0; attempt < 50 && changes === 0; attempt++) await Bun.sleep(10);
  expect(changes).toBe(1);
  expect(adapter.cards(at + 2_000)[0]).toMatchObject({ column: "idle", stage: "Finished" });
  adapter.close();
});
