import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { QuotaService, registerQuotaRoutes } from "../quota";

const now = Date.parse("2026-10-15T12:00:00Z");
const reset = "2026-10-15T16:00:00Z";
const homes: string[] = [];
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }); });

const usage = {
  status: "SUCCESS",
  response: "ignored private response",
  command: { name: "usage", data: { groups: [
    { name: "Gemini 4 Argon", buckets: [{ id: "gemini-argon-wtu-weekly", window: "weekly", remaining_fraction: 0, reset_time: null }] },
    { name: "Claude and GPT models", buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 0.3, reset_time: reset }] },
    { name: "Gemini Models", buckets: [
      { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.97, reset_time: reset },
      { id: "gemini-5h", window: "5h", remaining_fraction: 0.9, reset_time: reset },
      { id: "gemini-monthly", window: "monthly", remaining_fraction: 0.9 },
      { id: "gemini-malformed", window: "5h", remaining_fraction: 2 },
    ] },
  ] } },
};

function fixture(version = "1.5.14") {
  const home = mkdtempSync(join(tmpdir(), "kliprun-antigravity-quota-")); homes.push(home);
  const cli = join(home, "agy");
  const resultPath = join(home, "result.json"), calls = join(home, "calls");
  writeFileSync(resultPath, JSON.stringify(usage));
  writeFileSync(calls, "");
  writeFileSync(cli, `#!/bin/sh
if [ "$1" = "--version" ]; then printf '%s\\n' '${version}'; exit 0; fi
[ -z "$KLIPRUN_DESKTOP_TOKEN" ] || exit 1
[ "$1" = "--print" ] && [ "$2" = "/usage" ] && [ "$3" = "--output-format" ] && [ "$4" = "json" ] || exit 1
/bin/pwd >> '${calls}'
if [ -f '${join(home, "error")}' ]; then /bin/cat '${join(home, "error")}' >&2; exit 2; fi
/bin/cat '${resultPath}'
`, { mode: 0o700 });
  let at = now;
  const service = new QuotaService({ antigravityCli: cli, now: () => at, fetch: async () => { throw new Error("Expected the CLI"); } });
  const app = new Hono(); registerQuotaRoutes(app, service);
  return { app, service, resultPath, calls: () => readFileSync(calls, "utf8").trim().split("\n").filter(Boolean),
    error: (message: string) => writeFileSync(join(home, "error"), message), advance: (ms: number) => { at += ms; } };
}

test("Gemini quota uses agy's own read-only JSON command and keeps Argon and shared buckets distinct", async () => {
  const { app, service, calls, advance } = fixture();
  const [response, concurrent] = await Promise.all([app.request("/api/quota/gemini"), service.get("gemini", true)]);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const quota = await response.json();
  expect(quota).toEqual(concurrent);
  expect(quota).toMatchObject({ provider: "gemini", status: "ready", limits: [
    { group: "Gemini Models", kind: "fiveHour", remaining_percent: 90, reset_at: Date.parse(reset) },
    { group: "Gemini Models", kind: "weekly", remaining_percent: 97, reset_at: Date.parse(reset) },
    { group: "Gemini 4 Argon", kind: "weekly", remaining_percent: 0, reset_at: null },
  ] });
  expect(JSON.stringify(quota)).not.toContain("private response");
  expect(calls()).toHaveLength(1);
  expect(calls()[0]).toContain("kliprun-agy-usage-");
  advance(60_000);
  await service.get("gemini");
  expect(calls()).toHaveLength(1);
  await service.get("gemini", true);
  expect(calls()).toHaveLength(2);
});

test("Gemini refuses unsupported CLI versions and clears balances when the CLI reports API key mode", async () => {
  const old = fixture("1.1.10");
  expect(await old.service.get("gemini")).toMatchObject({ status: "unavailable", limits: [] });
  expect(old.calls()).toEqual([]);
  const { service, error } = fixture();
  expect((await service.get("gemini")).status).toBe("ready");
  error("GEMINI_API_KEY is set. Private account data here.");
  const quota = await service.get("gemini", true);
  expect(quota).toMatchObject({ status: "not_configured", limits: [] });
  expect(JSON.stringify(quota)).not.toContain("Private account data");
});

test("Gemini keeps stale values on transient errors and pauses retries", async () => {
  const { service, calls, error } = fixture();
  const first = await service.get("gemini");
  error("HTTP 429 private upstream error");
  const failed = await service.get("gemini", true);
  expect(failed).toMatchObject({ status: "stale", limits: first.limits, retry_at: now + 300_000 });
  expect(JSON.stringify(failed)).not.toContain("private upstream error");
  expect(await service.get("gemini", true)).toEqual(failed);
  expect(calls()).toHaveLength(2);
});
