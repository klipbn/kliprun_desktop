import { expect, test } from "bun:test";
import { Hono } from "hono";
import type { BoardPayload, CardPayload, SessionDetailPayload } from "@shared/types";
import { BoardService } from "../boardService";
import { StatusHistoryStore } from "../history";
import type { OpenCode2Adapter } from "../opencode2/adapter";
import { registerBoardRoute, registerHealthRoute, registerSessionRoute } from "../routes/api";

const at = Date.parse("2026-10-31T09:00:00Z");

function card(id: string): CardPayload {
  return {
    source: "opencode", session_id: id, directory: "/demo", directory_name: "demo", title: id,
    prompt_snippet: null, parent_id: null, agent: { name: "build" }, column: "running", stage: "Working",
    stage_since: at, running_since: at, last_event_at: at, reason: null, error: null, last_tool: null,
    message_count: 0, finished_at: null, tokens_total: null, model_ref: null, context: null, branch: null,
    mrs: [], subagent_count: 0, subagent_active: 0, subagent_errors: 0, subagent_error_notes: [], children: [],
  };
}

function detail(id: string): SessionDetailPayload {
  return { source: "opencode", session_id: id, title: "V2", directory: "/demo", branch: null,
    repository_url: null, mrs: [], messages: [], models: [], kanban_history: [], exists: true };
}

test("V1 liveness is applied without waiting for a slow OpenCode 2 refresh", async () => {
  const v1 = card("ses_v1");
  let live = false;
  let finish: (() => void) | undefined;
  const openCode2 = {
    cards: () => [], historyCards: () => [], refresh: () => new Promise<void>(resolve => { finish = resolve; }),
    detail: async (id: string) => detail(id), close: () => {}, diagnostics: [],
  } as unknown as OpenCode2Adapter;
  const engine = {
    rebuild: () => {}, board: () => ({ columns: {
      attention: { title: "Needs attention", count: 0, cards: [] },
      running: { title: "Running", count: live ? 1 : 0, cards: live ? [v1] : [] },
      idle: { title: "IDLE", count: 0, cards: [] },
    }, agents: [], agent_stats: { working: 0, resting: 0 }, project_count: live ? 1 : 0, generated_at: at }),
    historyCards: () => [], setTuiLiveness: () => { live = true; return true; },
    sessionDirectory: () => "/demo", detail: () => ({ messages: [], models: [] }),
  };
  const service = new BoardService({
    engine, openCode2, history: new StatusHistoryStore(":memory:"),
    scanLiveness: async () => ({ sessionIds: new Set(), directories: new Set(), waitingIds: new Set(), busyIds: new Set(), fallbackDirectories: new Set(), sessionDirectories: new Map() }),
    scanCodex: async () => [], scanClaude: async () => [], scanAntigravity: async () => [],
  });
  try {
    const pending = service.refreshLivenessNow();
    await Bun.sleep(20);
    expect(service.getBoard().data.columns.running.cards.map(row => row.session_id)).toEqual(["ses_v1"]);
    finish?.();
    await pending;
  } finally {
    finish?.();
    service.stop();
  }
});

test("An unchanged OpenCode 2 snapshot does not rebuild the board a second time per tick", async () => {
  let rebuilds = 0, revision = 1;
  const openCode2 = {
    cards: () => [], historyCards: () => [], refresh: async () => {}, detail: async (id: string) => detail(id), close: () => {},
    diagnostics: [], get revision() { return revision; },
  } as unknown as OpenCode2Adapter;
  const engine = {
    rebuild: () => { rebuilds++; }, board: () => ({ columns: {
      attention: { title: "Needs attention", count: 0, cards: [] }, running: { title: "Running", count: 0, cards: [] },
      idle: { title: "IDLE", count: 0, cards: [] },
    }, agents: [], agent_stats: { working: 0, resting: 0 }, project_count: 0, generated_at: at }),
    historyCards: () => [], setTuiLiveness: () => false, sessionDirectory: () => "/demo", detail: () => ({ messages: [], models: [] }),
  };
  const service = new BoardService({
    engine, openCode2, history: new StatusHistoryStore(":memory:"),
    scanLiveness: async () => ({ sessionIds: new Set(), directories: new Set(), waitingIds: new Set(), busyIds: new Set(), fallbackDirectories: new Set(), sessionDirectories: new Map() }),
    scanCodex: async () => [], scanClaude: async () => [], scanAntigravity: async () => [],
  });
  try {
    await service.refreshLivenessNow(); await Bun.sleep(10);
    expect(rebuilds).toBe(1);
    await service.refreshLivenessNow(); await Bun.sleep(10);
    expect(rebuilds).toBe(2);
    // A V2 snapshot that lands after the periodic build triggers exactly one extra build.
    openCode2.refresh = () => new Promise<void>(resolve => setTimeout(() => { revision++; resolve(); }, 20));
    await service.refreshLivenessNow(); await Bun.sleep(40);
    expect(rebuilds).toBe(4);
  } finally {
    service.stop();
  }
});

test("BoardService keeps V1 and V2 identities separate and serves async V2 details", async () => {
  const v1 = card("ses_shared");
  const v2 = card("opencode2:ses_shared");
  const openCode2 = {
    terminalLinks: () => [{ session_id: v2.session_id, pid: 123 }],
    cards: () => [v2], historyCards: () => [v2], refresh: async () => {}, detail: async (id: string) => detail(id),
    close: () => {}, diagnostics: [],
  } as unknown as OpenCode2Adapter;
  const engine = {
    rebuild: () => {}, board: () => ({ columns: {
      attention: { title: "Needs attention", count: 0, cards: [] },
      running: { title: "Running", count: 1, cards: [v1] },
      idle: { title: "IDLE", count: 0, cards: [] },
    }, agents: [], agent_stats: { working: 0, resting: 0 }, project_count: 1, generated_at: at }),
    historyCards: () => [{ sessionId: v1.session_id, directory: v1.directory, column: "running" as const }],
    setTuiLiveness: () => false, sessionDirectory: () => "/demo", detail: () => ({ messages: [], models: [] }),
  };
  const service = new BoardService({
    engine, openCode2, history: new StatusHistoryStore(":memory:"),
    scanLiveness: async () => ({ sessionIds: new Set(), directories: new Set(), waitingIds: new Set(), busyIds: new Set(), fallbackDirectories: new Set(), sessionDirectories: new Map() }),
    scanCodex: async () => [], scanClaude: async () => [], scanAntigravity: async () => [],
  });
  const app = new Hono();
  registerBoardRoute(app, service);
  registerSessionRoute(app, service);
  registerHealthRoute(app, service);

  try {
    const board = await (await app.request("/api/board")).json() as BoardPayload;
    expect(board.columns.running.cards.map((row: CardPayload) => row.session_id).sort()).toEqual(["opencode2:ses_shared", "ses_shared"]);
    expect(service.terminalLinks()).toContainEqual({ session_id: v2.session_id, pid: 123 });
    const response = await app.request(`/api/session/${encodeURIComponent(v2.session_id)}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ source: "opencode", session_id: v2.session_id, exists: true,
      kanban_history: [{ column: "running", current: true }] });
    expect((await app.request(`/api/session/${encodeURIComponent("opencode2:../private")}`)).status).toBe(400);

    openCode2.refresh = async () => { throw new Error("V2 offline"); };
    await service.refreshLivenessNow();
    expect(service.getBoard().data.columns.running.cards.some(row => row.session_id === v1.session_id)).toBe(true);
    let health: { opencode2_diagnostics: string[] } | undefined;
    for (let attempt = 0; attempt < 20; attempt++) {
      health = await (await app.request("/api/health")).json() as { opencode2_diagnostics: string[] };
      if (health.opencode2_diagnostics.length) break;
      await Bun.sleep(0);
    }
    expect(health?.opencode2_diagnostics).toEqual(["V2 offline"]);
  } finally {
    service.stop();
  }
});
