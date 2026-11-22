import { GEMINI_SHARED_GROUP, QUOTA_LABELS, type ProviderQuota, type QuotaProvider } from "@shared/quota";
import { countdown, date, percent, resetScale, retryHint, tone } from "./format";
import "./status-quota.css";

const labels: Record<QuotaProvider, string> = { openai: "OpenAI OC", codex: "Codex", claude: "Claude", zai: "Z.ai", kimi: "Kimi", gemini: "Gemini" };
const windows = [{ kind: "fiveHour", short: "5h", label: "5-hour" }, { kind: "weekly", short: "7d", label: "Weekly" }] as const;
type Window = typeof windows[number];
function displayedLimits(quota?: ProviderQuota) {
  return windows.flatMap(window => quota?.limits.filter(limit => limit.kind === window.kind
    && (quota.provider !== "gemini" || !limit.group || limit.group === GEMINI_SHARED_GROUP)) ?? []);
}
export function quotaWindowsFor(quotas: readonly (ProviderQuota | undefined)[]): readonly Window[] {
  const limits = quotas.flatMap(displayedLimits);
  const reported = windows.filter(window => limits.some(limit => limit.kind === window.kind));
  return reported.length ? reported : windows;
}
function QuotaRing({ value, label, reset = false }: { value: number | null; label: string; reset?: boolean }) {
  const amount = value === null ? 0 : Math.max(0, Math.min(100, value));
  return <span className={`status-quota-ring${reset ? " status-quota-ring-reset" : ""}`} data-unknown={value === null || undefined} role={reset ? "img" : "meter"} aria-label={label}
    aria-valuemin={reset ? undefined : 0} aria-valuemax={reset ? undefined : 100} aria-valuenow={reset ? undefined : value ?? undefined}>
    <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false"><circle className="status-quota-ring-track" cx="20" cy="20" r="16" />
      {amount > 0 && <circle className="status-quota-ring-fill" cx="20" cy="20" r="16" pathLength="100" strokeDasharray={`${amount} 100`} transform="rotate(-90 20 20)" />}
    </svg>
  </span>;
}
type Props = { provider: QuotaProvider; quota?: ProviderQuota; error?: string; pending?: boolean; now: number; rows: readonly Window[]; expanded?: boolean; onOpen?: () => void; showNotice?: boolean };
export function QuotaProviderCard({ provider, quota, error, pending = false, now, rows, expanded = true, onOpen, showNotice = false }: Props) {
  const limits = displayedLimits(quota);
  const cached = quota?.status === "stale" || Boolean(error);
  const due = limits.some(limit => limit.reset_at !== null && limit.reset_at <= now);
  const live = quota?.status === "ready" && !cached && !due && limits.length > 0;
  const status = cached ? "Cached" : due ? "Reset pending" : quota?.status === "sign_in_required" ? "Sign in required" : quota?.status === "not_configured" ? "Not connected" : pending && !quota ? "Checking limits…" : !live ? "Unavailable" : "";
  const details = [QUOTA_LABELS[provider], quota?.plan, status, ...limits.map(limit => `${limit.label}: ${percent(limit.remaining_percent)}% remaining · ${limit.reset_at === null ? "Reset time unavailable" : limit.reset_at <= now ? "Reset pending" : `Resets in ${countdown(limit.reset_at, now)} (${date(limit.reset_at)})`}`), retryHint(quota?.retry_at, now), error ?? quota?.message].filter(Boolean).join("\n");
  const notice = error || quota?.message || (!pending && !limits.length ? quota?.status === "ready" ? "No limit windows returned" : "Sign in with the provider to see limits." : null);
  const content = <>
    {expanded ? <span className="status-quota-card-header"><span className="status-quota-name">{labels[provider]}</span><span className="status-quota-meta">{status || quota?.plan}</span></span>
      : <span className="status-quota-name">{labels[provider]}{status && <small>{status}</small>}</span>}
    {expanded && <span className="status-quota-columns" aria-hidden="true"><span>Limit</span><span>Remaining</span><span>Reset in</span></span>}
    <span className="status-quota-limits">
      {(expanded ? rows : windows.filter(window => limits.some(limit => limit.kind === window.kind))).map(window => {
        const limit = limits.find(limit => limit.kind === window.kind);
        if (!limit) return <span key={window.kind} className="status-quota-window" data-kind={window.kind} data-missing="true" data-tone="unknown" aria-label={`${QUOTA_LABELS[provider]} ${window.label} limit not reported`}>
          <span className="status-quota-period">{window.short}</span><span className="status-quota-missing" aria-hidden="true">—</span><span className="status-quota-missing" aria-hidden="true">—</span>
        </span>;
        const windowLabel = `${QUOTA_LABELS[provider]} ${limit.label}`;
        const remainingLabel = `${windowLabel}: ${percent(limit.remaining_percent)}% remaining`, scale = resetScale(limit, now);
        const resetText = limit.reset_at === null ? "Unknown" : limit.reset_at <= now ? "Pending" : countdown(limit.reset_at, now);
        const resetLabel = limit.reset_at === null ? "Reset time unavailable" : limit.reset_at <= now ? "Reset pending" : `Resets in ${resetText} (${date(limit.reset_at)}). Scale: next ${scale?.label} from now.`;
        return <span className="status-quota-window" key={window.kind} data-kind={window.kind} data-tone={live ? tone(limit.remaining_percent) : "unknown"}>
          <span className="status-quota-period" title={limit.label}>{window.short}</span>
          {expanded ? <>
            <span className="status-quota-capacity"><QuotaRing value={limit.remaining_percent} label={remainingLabel} /><span className="status-quota-percent">{percent(limit.remaining_percent)}%</span></span>
            <span className="status-quota-reset" title={resetLabel}><QuotaRing value={scale?.percent ?? null} label={`${windowLabel}: ${resetLabel}`} reset /><span><strong>{resetText}</strong><small>{scale ? `next ${scale.label}` : limit.reset_at === null ? "Not reported" : "Refresh due"}</small></span></span>
          </> : <><span className="status-quota-track" role="meter" aria-label={remainingLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={limit.remaining_percent}><span style={{ width: `${limit.remaining_percent}%` }} /></span><span className="status-quota-percent">{percent(limit.remaining_percent)}%</span></>}
        </span>;
      })}
      {!expanded && !limits.length && <span className="status-quota-unknown">—</span>}
    </span>
    {showNotice && notice && <span className="status-quota-notice" role="status">{notice}{quota?.retry_at != null && <small>{retryHint(quota.retry_at, now)}</small>}</span>}
  </>;
  return onOpen ? <button type="button" className="status-quota" data-provider={provider} title={details} aria-label={`${QUOTA_LABELS[provider]}${status ? ` · ${status}` : ""}. Open Usage`} onClick={onOpen}>{content}</button>
    : <article className="status-quota" data-provider={provider} title={details} aria-label={QUOTA_LABELS[provider]}>{content}</article>;
}
