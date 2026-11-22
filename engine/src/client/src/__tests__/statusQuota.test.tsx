import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusQuota } from "../quota/StatusQuota";
import { QuotaProviderCard, quotaWindowsFor } from "../quota/QuotaCard";
import * as quotaFormat from "../quota/format";
import type { ProviderQuota } from "@shared/quota";

const now = Date.parse("2026-10-15T12:00:00Z");
const quota: ProviderQuota = { provider: "codex", status: "ready", plan: "Plus", updated_at: now, message: null,
  limits: [
    { kind: "weekly", label: "Weekly", remaining_percent: 0, reset_at: now + 86400_000, used: null, total: null },
    { kind: "fiveHour", label: "5-hour", remaining_percent: 72.4, reset_at: now + 3600_000, used: null, total: null },
  ] };

test("footer shows independent remaining percentages including an exhausted weekly limit", () => {
  const html = renderToStaticMarkup(<StatusQuota quotas={{ codex: quota }} errors={{}} pending={[]} now={now} onOpen={() => {}} />);
  expect(html).toContain('aria-label="OpenAI · Codex 5-hour: 72.4% remaining"');
  expect(html).toContain('aria-label="OpenAI · Codex Weekly: 0% remaining"');
  expect(html.indexOf("5h")).toBeLessThan(html.indexOf("7d"));
  expect(html).toContain("72.4%");
  expect(html).toContain("0%");
  expect(html).toContain("Resets in 1h");
});

test("footer labels old balances and never presents them as healthy live limits", () => {
  for (const state of [
    { quota: { ...quota, status: "stale" as const }, errors: {}, label: "Cached" },
    { quota, errors: { codex: "Network unavailable" }, label: "Cached" },
    { quota: { ...quota, limits: [{ ...quota.limits[1], reset_at: now - 1 }] }, errors: {}, label: "Reset pending" },
  ]) {
    const html = renderToStaticMarkup(<StatusQuota quotas={{ codex: state.quota }} errors={state.errors} pending={[]} now={now} onOpen={() => {}} />);
    expect(html).toContain(state.label);
    expect(html).toContain("72.4%");
    expect(html).toContain('data-tone="unknown"');
    expect(html).not.toContain('data-tone="healthy"');
  }
});

test("footer omits disconnected providers and missing windows without inventing capacity", () => {
  const html = renderToStaticMarkup(<StatusQuota quotas={{
    codex: { ...quota, limits: [quota.limits[1]] },
    openai: { ...quota, provider: "openai", status: "not_configured", limits: [] },
    kimi: { ...quota, provider: "kimi", status: "sign_in_required", limits: [] },
  }} errors={{}} pending={[]} now={now} onOpen={() => {}} />);
  expect(html).not.toContain("7d");
  expect(html).not.toContain("OpenAI OC");
  expect(html).toContain("Sign in required");
  expect(html).not.toContain("100%");
});

test("footer provides a Usage entry when no balances are connected", () => {
  const html = renderToStaticMarkup(<StatusQuota quotas={{}} errors={{}} pending={[]} now={now} onOpen={() => {}} />);
  expect(html).toContain(">Usage</button>");
  expect(html).not.toContain('role="meter"');
});

test("footer exposes the cooldown without marking cached limits as current", () => {
  const html = renderToStaticMarkup(<StatusQuota quotas={{ claude: { ...quota, provider: "claude", status: "stale", retry_at: now + 300_000 } }} errors={{}} pending={[]} now={now} onOpen={() => {}} />);
  expect(html).toContain("Retry in 5m");
  expect(html).toContain("Cached");
  expect(html).not.toContain('data-tone="healthy"');
});

test("footer shows Claude after Codex and opens Usage with its own limits", () => {
  const html = renderToStaticMarkup(<StatusQuota quotas={{ codex: quota, claude: { ...quota, provider: "claude" } }} errors={{}} pending={[]} now={now} onOpen={() => {}} />);
  expect(html).toContain('aria-label="Claude Code 5-hour: 72.4% remaining"');
  expect(html).toContain('aria-label="Claude Code Weekly: 0% remaining"');
  expect(html).toContain('aria-label="Claude Code. Open Usage"');
  expect(html.indexOf('Codex</span>')).toBeLessThan(html.indexOf('Claude</span>'));
});

function expanded(quotas: Partial<Record<ProviderQuota["provider"], ProviderQuota>>) {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "true" } });
  try { return renderToStaticMarkup(<StatusQuota quotas={quotas} errors={{}} pending={[]} now={now} onOpen={() => {}} />); }
  finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

test("expanded usage shows simultaneous remaining and reset rings for both windows", () => {
  const html = expanded({ codex: quota });
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('id="status-usage-details"');
  expect(html).toContain('class="status-quota-reset"');
  expect(html).toContain('Resets in 1h');
  expect(html.match(/status-quota-ring-reset/g)).toHaveLength(2);
  expect(html).toContain('next 5h');
  expect(html).toContain('next 7d');
  expect(html).not.toContain('Plan usage');
  expect(html).not.toContain('Remaining · time until reset');
  expect(html).toContain('aria-label="Hide usage details"');
});

test("Gemini shows only shared limits in Usage and both footer modes", () => {
  const gemini: ProviderQuota = { ...quota, provider: "gemini", limits: [
    { ...quota.limits[1], group: "Gemini Models", remaining_percent: 90 },
    { ...quota.limits[0], group: "Gemini Models", remaining_percent: 97 },
    { ...quota.limits[0], group: "Gemini 4 Argon", remaining_percent: 0, reset_at: now - 1 },
  ] };
  const compact = renderToStaticMarkup(<StatusQuota quotas={{ gemini }} errors={{}} pending={[]} now={now} onOpen={() => {}} />);
  const usage = renderToStaticMarkup(<QuotaProviderCard provider="gemini" quota={gemini} now={now} rows={quotaWindowsFor([gemini])} />);
  for (const html of [compact, expanded({ gemini }), usage]) {
    expect(html).not.toContain("Argon");
    expect(html).not.toContain("Reset pending");
    expect(html).toContain('aria-label="Gemini · Antigravity 5-hour: 90% remaining"');
    expect(html).toContain('aria-label="Gemini · Antigravity Weekly: 97% remaining"');
    expect(html.match(/role="meter"/g)).toHaveLength(2);
  }
});

test("weekly-only Codex reserves the missing five-hour row beside a two-window provider", () => {
  const html = expanded({ codex: { ...quota, limits: [quota.limits[0]] }, claude: { ...quota, provider: "claude" } });
  const codex = html.match(/<button[^>]*data-provider="codex"[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "";
  expect(codex).toMatch(/data-kind="fiveHour"[^>]*data-missing="true"/);
  expect(codex).toContain('5-hour limit not reported');
  expect(codex).toContain('data-kind="weekly"');
  expect(codex.match(/role="meter"/g)).toHaveLength(1);
  expect(codex).not.toContain('72.4%');
});

test("the footer hides monthly limits in expanded and compact layouts", () => {
  const quotas = { codex: { ...quota, limits: [...quota.limits, { ...quota.limits[0], kind: "monthly" as const, label: "Monthly", remaining_percent: 99 }] } };
  for (const html of [expanded(quotas), renderToStaticMarkup(<StatusQuota quotas={quotas} errors={{}} pending={[]} now={now} onOpen={() => {}} />)]) {
    expect(html).not.toContain('Monthly');
    expect(html).not.toContain('99%');
  }
});

test("reset rings measure waiting from now and expand their scale for later deadlines", () => {
  expect(quotaFormat.resetScale(quota.limits[1], now)).toEqual({ percent: 20, label: "5h" });
  expect(quotaFormat.resetScale({ ...quota.limits[0], reset_at: now + 84 * 3600_000 }, now)?.percent).toBe(50);
  expect(quotaFormat.resetScale({ ...quota.limits[1], reset_at: now + 6 * 3600_000 }, now)).toEqual({ percent: 100, label: "6h" });
  expect(quotaFormat.resetScale({ ...quota.limits[1], reset_at: null }, now)).toBeNull();
  expect(quotaFormat.resetScale({ ...quota.limits[1], reset_at: now }, now)).toBeNull();
});

test("expanded unavailable reset times and cached balances never invent a new allowance", () => {
  const html = expanded({ codex: { ...quota, status: "stale", limits: [{ ...quota.limits[1], reset_at: null }, { ...quota.limits[0], reset_at: now - 1 }] } });
  expect(html).toContain('Cached');
  expect(html).toContain('Unknown');
  expect(html).toContain('Pending');
  expect(html).toContain('data-tone="unknown"');
  expect(html).not.toContain('data-tone="healthy"');
  expect(html).not.toContain('NaN');
});
