import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { GEMINI_SHARED_GROUP, type QuotaWindow } from "@shared/quota";
import { record } from "../usage/normalize";

type QuotaResult = { status: "ready"; limits: QuotaWindow[] } |
  { status: "not_configured" | "sign_in_required" | "unavailable"; message: string; retryAfterMs?: number };

export function findAntigravityCli(): string | null {
  const paths = [join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean);
  return Bun.which("agy", { PATH: paths.join(delimiter) });
}

function supportedVersion(text: string): boolean {
  const version = text.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!version) return false;
  const [major, minor, patch] = version.slice(1).map(Number);
  return major > 1 || (major === 1 && (minor > 1 || (minor === 1 && patch >= 11)));
}

async function run(cli: string, args: string[], cwd: string, timeout: number) {
  const { KLIPRUN_DESKTOP_TOKEN: _token, ...env } = process.env;
  const processHandle = Bun.spawn([cli, ...args], {
    cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout, killSignal: "SIGKILL", maxBuffer: 256 * 1024,
  });
  const [code, stdout, stderr] = await Promise.all([
    processHandle.exited, new Response(processHandle.stdout).text(), new Response(processHandle.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

function readLimits(value: unknown): QuotaWindow[] {
  const output = record(value), command = record(output.command);
  const groups = record(command.data).groups;
  if (output.status !== "SUCCESS" || command.name !== "usage" || !Array.isArray(groups)) return [];
  const limits = new Map<string, QuotaWindow>();
  for (const entry of groups) {
    const { name, buckets } = record(entry);
    if (typeof name !== "string" || !/^Gemini\b[\w .()+/-]{0,65}$/i.test(name) || !Array.isArray(buckets)) continue;
    for (const value of buckets) {
      const bucket = record(value), fraction = bucket.remaining_fraction;
      const kind = bucket.window === "5h" ? "fiveHour" : bucket.window === "weekly" ? "weekly" : null;
      if (!kind || typeof fraction !== "number" || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
      const reset = typeof bucket.reset_time === "string" ? Date.parse(bucket.reset_time) : NaN;
      const key = `${name}:${kind}`;
      if (!limits.has(key)) limits.set(key, {
        group: name, kind, label: kind === "fiveHour" ? "5-hour" : "Weekly", remaining_percent: fraction * 100,
        reset_at: Number.isFinite(reset) ? reset : null, used: null, total: null,
      });
    }
  }
  return [...limits.values()].sort((a, b) => Number(b.group === GEMINI_SHARED_GROUP) - Number(a.group === GEMINI_SHARED_GROUP)
    || (a.group ?? "").localeCompare(b.group ?? "") || Number(a.kind === "weekly") - Number(b.kind === "weekly"));
}

export async function antigravityQuota(cli: string): Promise<QuotaResult> {
  const cwd = await mkdtemp(join(tmpdir(), "kliprun-agy-usage-"));
  try {
    const version = await run(cli, ["--version"], cwd, 4000);
    // 1.1.11 introduced read-only slash commands in print mode.
    if (version.code !== 0 || !supportedVersion(version.stdout)) {
      return { status: "unavailable", message: "Update Antigravity CLI to 1.1.11 or later to check Gemini limits." };
    }
    const { code, stdout, stderr } = await run(cli, ["--print", "/usage", "--output-format", "json", "--print-timeout", "15s"], cwd, 25_000);
    const outcome = stdout + stderr;
    if (code !== 0) {
      if (/GEMINI_API_KEY|API.key mode|no account quota/i.test(outcome)) {
        return { status: "not_configured", message: "Use Google sign-in in Antigravity to see subscription limits. API key usage is available in Google AI Studio." };
      }
      if (/\b429\b|RESOURCE_EXHAUSTED|rate.limit/i.test(outcome)) {
        return { status: "unavailable", message: "Google is rate limiting usage checks. Automatic retries are paused.", retryAfterMs: 0 };
      }
      if (/sign[ -]in|authentication required|not authenticated|no credentials|unauthenticated|log[ -]?in required/i.test(outcome)) {
        return { status: "sign_in_required", message: "Open Antigravity to sign in with Google, then refresh." };
      }
      return { status: "unavailable", message: "Antigravity could not check Gemini limits. Try again shortly." };
    }
    const limits = readLimits(JSON.parse(stdout));
    return limits.length ? { status: "ready", limits } : { status: "unavailable", message: "Antigravity did not report Gemini subscription limits." };
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}
