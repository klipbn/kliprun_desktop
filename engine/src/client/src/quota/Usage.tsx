import { useState } from "react";
import { AlertTriangle, Info, RefreshCw, X } from "lucide-react";
import { QUOTA_PROVIDERS, type ProviderQuota, type QuotaProvider } from "@shared/quota";
import { sourceName, dateLabel, projectName } from "../statistics/format";
import type { TokenMetric } from "../statistics/activity";
import { navigateStatistics, statisticsHref } from "./overview";
import { hasDesktopBridge, notifyNativeAction } from "../nativeBridge";
import { QuotaProviderCard, quotaWindowsFor } from "./QuotaCard";
import { HistoryCoverage, TokenBreakdowns, TokenComposition, TokenSummary, TokenTrend } from "./TokenPanels";
import { TokenCalendar } from "./TokenCalendar";
import { UsageDialog, UsagePeriodPicker } from "./UsageFilters";
import { useUsageHistory } from "./useUsageHistory";
import "./usage.css";

type Props = { quotas: Partial<Record<QuotaProvider, ProviderQuota>>; pending: QuotaProvider[]; errors: Partial<Record<QuotaProvider, string>>; now: number; onRefresh: () => void; providers?: readonly QuotaProvider[] };
export function UsageDashboard({ quotas, pending, errors, now, onRefresh, providers = QUOTA_PROVIDERS }: Props) {
  const [refresh, setRefresh] = useState(0), [metric, setMetric] = useState<TokenMetric>("total"), [dialog, setDialog] = useState<"tokens" | "notes" | null>(null);
  const history = useUsageHistory(now, refresh), data = history.dashboard.data;
  const checking = pending.some(id => providers.includes(id)), rows = quotaWindowsFor(providers.map(id => quotas[id]));
  const retryHistory = () => setRefresh(value => value + 1);
  const refreshAll = () => { onRefresh(); retryHistory(); };
  const selection = history.selection;
  const chips: Array<{ key: "source" | "model" | "project" | "range"; label: string }> = [];
  if (selection.source) chips.push({ key: "source", label: sourceName(selection.source) });
  if (selection.model) chips.push({ key: "model", label: selection.model });
  if (selection.project) chips.push({ key: "project", label: projectName(selection.project) });
  if (selection.drilldown) chips.push({ key: "range", label: `${dateLabel(selection.drilldown.from, history.filters.timezone)} – ${dateLabel(selection.drilldown.to - 1, history.filters.timezone)}` });
  const statsHref = statisticsHref(history.filters);
  return <main className="usage-screen" data-testid="usage-screen"><div className="usage-container">
    <header className="usage-heading"><h1>Usage</h1><div className="usage-heading-actions"><button className="usage-icon-button" type="button" onClick={refreshAll} disabled={checking} aria-label="Refresh usage" title="Refresh usage"><RefreshCw size={15} className={checking ? "animate-spin" : ""} /></button><button className="usage-icon-button" type="button" onClick={() => setDialog("notes")} aria-label="Data notes" title="Data notes"><Info size={15} /></button></div></header>
    <section className="usage-limits" aria-label="Current subscription limits"><div className="usage-section-heading"><h2>Current plan limits</h2>{providers.length > 0 && <span className="usage-provider-state">{checking ? "Checking providers…" : "Now"}</span>}</div>
      {providers.length ? <div className="usage-provider-grid status-quotas status-quotas-expanded" aria-label="Provider balances" aria-busy={checking} data-pending={checking}>{providers.map(provider => <QuotaProviderCard key={provider} provider={provider} quota={quotas[provider]} pending={pending.includes(provider)} error={errors[provider]} now={now} rows={rows} showNotice />)}</div>
        : <div className="usage-no-providers"><strong>No providers selected</strong><p>Choose subscription providers in Settings → Usage. Token history is still available below.</p>{typeof window !== "undefined" && hasDesktopBridge() && <button className="usage-button" onClick={() => notifyNativeAction("settings")}>Open Settings</button>}</div>}
    </section>
    <div className="usage-history-toolbar"><TokenSummary data={data} period={selection.drilldown ? "custom" : history.period} onDetails={() => setDialog("tokens")} onNotes={() => setDialog("notes")} /><UsagePeriodPicker period={history.period} filters={history.filters} onPeriod={history.setPeriod} onCustom={history.setCustom} /></div>
    {history.dashboard.error && <div className="usage-warning" role="alert"><AlertTriangle size={15} /><span>{history.dashboard.error}</span><button type="button" className="usage-button" onClick={retryHistory} aria-label="Retry token history">Retry</button></div>}
    {!!chips.length && <div className="usage-filter-chips" aria-label="Active token filters">{chips.map(chip => <button type="button" key={chip.key} onClick={() => history.clear(chip.key)} aria-label={`Clear ${chip.label} filter`}>{chip.label}<X size={12} /></button>)}<button type="button" className="usage-clear-filters" onClick={history.clearAll}>Clear filters</button></div>}
    <TokenTrend data={data} pending={history.dashboard.pending} error={history.dashboard.error} filters={history.filters} metric={metric} onMetric={setMetric} source={history.source} onSource={history.setSource} onRange={history.selectRange} now={now} />
    <TokenCalendar data={history.calendar.data} filters={history.calendar.data?.filters ?? history.filters} pending={history.calendar.pending} error={history.calendar.error} source={history.source} onSource={history.setSource} onRange={history.selectRange} onRetry={retryHistory} />
    {data && <TokenBreakdowns data={data} onFilter={history.selectBreakdown} />}
    <footer className="usage-footer"><span>{history.dashboard.pending ? "Updating token history…" : `Recorded local history · ${history.filters.timezone}`}</span><button type="button" onClick={() => setDialog("notes")}><Info size={13} />Data notes</button></footer>
  </div>
    {dialog && <UsageDialog title={dialog === "tokens" ? "Token details" : "Data notes"} onClose={() => setDialog(null)}>{data ? dialog === "tokens" ? <TokenComposition data={data} metric={metric} onMetric={value => { setMetric(value); setDialog(null); }} /> : <><HistoryCoverage data={data} /><a className="usage-button" href={statsHref} onClick={event => { event.preventDefault(); navigateStatistics(statsHref); }}>Explore Statistics</a></> : <p className="usage-note">{history.dashboard.error ?? "Token history is loading. Provider limits are independent of token history."}</p>}</UsageDialog>}
  </main>;
}
export default UsageDashboard;
