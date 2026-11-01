import { expect, test } from "bun:test";
import { parseRecentSessionsQuery } from "../usage/recent";
import { parseStatsFilters } from "../usage/time";
import { Hono } from "hono";
import { registerStatsRoutes, type StatsService } from "../usage/service";

test("Server history filters accept OpenCode 2 without widening other sources", () => {
  expect(parseRecentSessionsQuery(new URL("http://localhost/api/recent-sessions?source=opencode2"))).toMatchObject({ source: "opencode2" });
  expect(parseStatsFilters(new URL("http://localhost/api/stats?from=0&to=100&source=opencode2"), 100).sources).toEqual(["opencode2"]);
  expect(() => parseRecentSessionsQuery(new URL("http://localhost/api/recent-sessions?source=opencode3"))).toThrow();
  expect(() => parseStatsFilters(new URL("http://localhost/api/stats?from=0&to=100&source=opencode3"), 100)).toThrow();
});

test("Statistics detail and Office routes accept namespaced OpenCode 2 IDs", async () => {
  const requested: Array<{ op: string; extra: Record<string, unknown> }> = [];
  const service = { query: async (op: string, _filters: unknown, extra: Record<string, unknown>) => {
    requested.push({ op, extra });
    return op === "office" ? { rows: [] } : { session: null };
  } } as unknown as StatsService;
  const app = new Hono();
  registerStatsRoutes(app, service);

  expect((await app.request(`/api/stats/session/${encodeURIComponent("opencode2:ses_root")}?from=0&to=100`)).status).toBe(200);
  expect((await app.request(`/api/stats/office-usage?session=${encodeURIComponent("opencode2:ses_root")}`)).status).toBe(200);
  expect(requested).toEqual([
    { op: "detail", extra: { sessionId: "opencode2:ses_root" } },
    { op: "office", extra: { sessionIds: ["opencode2:ses_root"] } },
  ]);
});
