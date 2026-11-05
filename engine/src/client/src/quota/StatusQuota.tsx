import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { QUOTA_PROVIDERS, type ProviderQuota, type QuotaProvider } from "@shared/quota";
import { QuotaProviderCard, quotaWindowsFor } from "./QuotaCard";
import "./status-quota.css";

type Props = {
  providers?: readonly QuotaProvider[];
  quotas: Partial<Record<QuotaProvider, ProviderQuota>>;
  errors: Partial<Record<QuotaProvider, string>>;
  pending: QuotaProvider[];
  now: number;
  onOpen: () => void;
};

type UsageHost = { kliprunUsageExpanded?: boolean; webkit?: { messageHandlers?: { usageExpanded?: { postMessage: (expanded: boolean) => void } } } };
const usageHost = (): UsageHost => typeof window === "undefined" ? {} : window as UsageHost;
export function StatusQuota({ quotas, errors, pending, now, onOpen, providers: selected = QUOTA_PROVIDERS }: Props) {
  const [expanded, setExpanded] = useState(() => {
    if (typeof usageHost().kliprunUsageExpanded === "boolean") return usageHost().kliprunUsageExpanded!;
    try { return localStorage.getItem("kliprun.usage.expanded") === "true"; } catch { return false; }
  });
  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    const host = usageHost();
    host.kliprunUsageExpanded = next;
    host.webkit?.messageHandlers?.usageExpanded?.postMessage(next);
    try { localStorage.setItem("kliprun.usage.expanded", String(next)); } catch { /* Storage unavailable. */ }
  };
  if (!selected.length) return null;
  const providers = selected.filter(id => quotas[id] && quotas[id]!.status !== "not_configured");
  if (!providers.length) return <button type="button" className="status-quota-empty" onClick={onOpen}>
    {pending.length ? "Checking limits…" : "Usage"}
  </button>;
  const rows = quotaWindowsFor(providers.map(provider => quotas[provider]));
  return <>
    <div className={`status-quotas${expanded ? " status-quotas-expanded" : ""}`} id={expanded ? "status-usage-details" : undefined} aria-label="Subscription limits remaining">
      {providers.map(provider => <QuotaProviderCard key={provider} provider={provider} quota={quotas[provider]} error={errors[provider]} pending={pending.includes(provider)} now={now} rows={rows} expanded={expanded} onOpen={onOpen} />)}
    </div>
    <button type="button" className="status-usage-toggle" aria-expanded={expanded} aria-controls={expanded ? "status-usage-details" : undefined}
      aria-label={expanded ? "Hide usage details" : "Show usage details"} title={expanded ? "Hide usage details" : "Show usage details"} onClick={toggle}>
      {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
    </button>
  </>;
}
