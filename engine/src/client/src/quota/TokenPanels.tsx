import { useMemo, useState } from "react";
import { Info, Cpu, Folder, Layers3 } from "lucide-react";
import type { StatsBreakdown, StatsDashboardPayload, StatsFilters } from "@shared/usage";
import type { TokenMetric } from "../statistics/activity";
import { compare, count, dateLabel, percent, projectName, readable, sourceColor, sourceName, tokens, TOKEN_PARTS } from "../statistics/format";
import { hasTokenCoverage, navigateStatistics, statisticsHref, usageActivityRows, type UsageActivityMode, type UsagePeriod } from "./overview";
import { UsageModeTabs, UsageSourceSelect } from "./UsageFilters";

export function TokenSummary({ data, period, onDetails, onNotes }: { data: StatsDashboardPayload | null; period: UsagePeriod; onDetails?: () => void; onNotes?: () => void }) {
  const available = !!data && hasTokenCoverage(data);
  return <div className="usage-token-summary" aria-label="Recorded token summary"><span>Recorded tokens</span><button type="button" data-testid="usage-total-tokens" title={available ? count(data.summary.tokens.total) : undefined} disabled={!available} onClick={onDetails}>{available ? tokens(data.summary.tokens.total) : "—"}</button>
    <small>{available ? period === "all" ? "Across indexed history" : compare(data.summary.tokens.total, data.previous.tokens.total) : "Waiting for indexed usage"}</small>
    <button type="button" className="usage-info-button" disabled={!available} onClick={onDetails} aria-label="Token details" title="Token details"><Info size={13} /></button>
    {data?.summary.incomplete && <button type="button" className="usage-partial" onClick={onNotes}>Partial data</button>}
  </div>;
}

type TrendProps = { data: StatsDashboardPayload | null; pending: boolean; error: string | null; filters: StatsFilters; metric: TokenMetric; onMetric: (value: TokenMetric) => void; source: string; onSource: (value: string) => void; onRange: (from: number, to: number) => void; now: number };
export function TokenTrend({ data, pending, error, filters, metric, onMetric, source, onSource, onRange, now }: TrendProps) {
  const [mode, setMode] = useState<UsageActivityMode>("daily"), [focused, setFocused] = useState<string | null>(null);
  const snapshot = data?.generated_at ?? now;
  const rows = useMemo(() => data ? usageActivityRows(data.token_activity, mode, metric, data.generated_at) : [], [data, mode, metric]), max = Math.max(1, ...rows.map(row => row.value));
  const cumulative = mode === "cumulative", active = rows.find(row => row.key === focused);
  const label = metric === "total" ? "Total tokens" : TOKEN_PARTS.find(part => part.key === metric)!.label;
  const modeLabel = mode === "daily" ? "Daily" : mode === "weekly" ? "Weekly" : "Cumulative";
  const points = rows.map((row, index) => `${(index + .5) / rows.length * 1000},${100 - row.value / max * 100}`), line = points.length ? `M${points.join(" L")}` : "";
  const hint = (row: typeof rows[number]) => `${cumulative ? "Through " : ""}${dateLabel(row.from, filters.timezone)}${mode === "weekly" ? ` – ${dateLabel(row.to - 1, filters.timezone)}` : ""} · ${count(row.value)} ${cumulative ? "cumulative " : ""}${label.toLowerCase()} · ${count(row.countedCalls)} calls${row.to > snapshot ? " · in progress" : ""}`;
  return <section className="usage-panel usage-trend" aria-label="Token usage" aria-busy={pending}>
    <header className="usage-panel-heading"><div><h2>Token usage</h2><p>Selected period · {filters.timezone}</p></div><div className="usage-chart-filters"><UsageSourceSelect source={source} onChange={onSource} label="Token usage agent" /><select aria-label="Token chart metric" value={metric} onChange={event => onMetric(event.target.value as TokenMetric)}><option value="total">Total tokens</option>{TOKEN_PARTS.map(part => <option key={part.key} value={part.key}>{part.label}</option>)}</select></div></header>
    <UsageModeTabs mode={mode} onChange={setMode} label="Token usage display" />
    {rows.some(row => row.value > 0) ? <>
      <div className="usage-chart"><div className="usage-chart-axis" aria-hidden="true"><span>{tokens(max)}</span><span>{tokens(max / 2)}</span><span>0</span></div><div className="usage-chart-scroll"><div className={`usage-chart-bars${cumulative ? " is-cumulative" : ""}`} style={{ minWidth: rows.length * 9 }} role="group" aria-label={`${modeLabel} ${label} over time`}>
        {cumulative && <div className="usage-cumulative-layer" aria-hidden="true"><svg viewBox="0 0 1000 100" preserveAspectRatio="none"><path className="usage-cumulative-area" d={`${line} L${(rows.length - .5) / rows.length * 1000},100 L${.5 / rows.length * 1000},100 Z`} /><path className="usage-cumulative-line" d={line} vectorEffect="non-scaling-stroke" /></svg></div>}
        {rows.map((row, index) => <button type="button" key={row.key} data-value={row.value} title={hint(row)} aria-label={`${hint(row)}. Inspect this period.`} onMouseEnter={() => setFocused(row.key)} onMouseLeave={() => setFocused(null)} onFocus={() => setFocused(row.key)} onBlur={() => setFocused(null)} onClick={() => onRange(row.rangeFrom, row.to)}>
          <span className="usage-chart-column">{cumulative ? <i className="usage-cumulative-dot" style={{ bottom: `${row.value / max * 100}%` }} /> : <i data-empty={row.value === 0} data-partial={row.to > snapshot} style={{ height: `${row.value / max * 100}%` }} />}</span><small>{rows.length <= 8 || index % Math.ceil(rows.length / 6) === 0 || index === rows.length - 1 ? dateLabel(row.from, filters.timezone) : ""}</small>
        </button>)}
      </div></div></div><p className="usage-chart-readout" aria-live="polite">{active ? hint(active) : `${modeLabel} · ${dateLabel(filters.from, filters.timezone)} – ${dateLabel(filters.to - 1, filters.timezone)}${cumulative ? " · running total for this period" : ""}`}</p>
    </> : <div className="usage-history-empty">{error ? "Token history is unavailable." : pending || !data ? "Loading token history…" : !hasTokenCoverage(data) ? "No indexed token history for this agent." : "No recorded tokens for this selection."}</div>}
  </section>;
}

export function TokenComposition({ data, metric, onMetric }: { data: StatsDashboardPayload; metric: TokenMetric; onMetric: (value: TokenMetric) => void }) {
  const summary = data.summary, total = summary.tokens.total;
  return <section className="usage-panel usage-composition" aria-label="Token composition">
    <header className="usage-panel-heading"><div><h2><Layers3 size={16} />Token composition</h2><p>Each recorded token is counted once</p></div><span>{tokens(total)} total</span></header>
    <div className="usage-token-stack" role="img" aria-label={TOKEN_PARTS.map(part => `${part.label}: ${count(summary.tokens[part.key])}`).join("; ")}>{TOKEN_PARTS.map(part => <i key={part.key} style={{ width: `${total ? summary.tokens[part.key] / total * 100 : 0}%`, background: part.color }} />)}</div>
    <div className="usage-token-parts">{TOKEN_PARTS.map(part => <button type="button" key={part.key} title={part.description} aria-pressed={metric === part.key} onClick={() => onMetric(part.key)}>
      <i style={{ background: part.color }} /><span>{part.label}</span><strong title={count(summary.tokens[part.key])}>{tokens(summary.tokens[part.key])}</strong><small>{percent(summary.tokens[part.key], total)}</small>
    </button>)}</div>
    <p className="usage-note">Input excludes cache reads and writes. Output excludes separately recorded reasoning. Select a category to inspect its trend.</p>
  </section>;
}

function BreakdownPanel({ title, dimension, rows, filters, total, onFilter }: { title: string; dimension: "source" | "model" | "project"; rows: StatsBreakdown[]; filters: StatsFilters; total: number; onFilter?: (dimension: "source" | "model" | "project", value: string) => void }) {
  const sorted = [...rows].filter(row => row.tokens.total > 0).sort((a, b) => b.tokens.total - a.tokens.total).slice(0, 5);
  const name = (row: StatsBreakdown) => dimension === "source" ? sourceName(row.key) : dimension === "project" ? projectName(row.label) : readable(row.label);
  return <section className="usage-panel usage-breakdown" aria-label={title}>
    <header className="usage-panel-heading"><h2>{dimension === "project" ? <Folder size={16} /> : <Cpu size={16} />}{title}</h2><span>By tokens</span></header>
    {sorted.length ? <ol>{sorted.map(row => {
      const patch = dimension === "source" ? { sources: [row.key] } : dimension === "model" ? { models: [row.key] } : { projects: [row.key] };
      const href = statisticsHref(filters, patch);
      return <li key={row.key}><a href={href} title={`${row.label} · ${count(row.tokens.total)} tokens · ${count(row.calls)} calls`} onClick={event => { event.preventDefault(); if (onFilter) onFilter(dimension, row.key); else navigateStatistics(href); }}>
        <div><span>{dimension === "source" && <i style={{ background: sourceColor(row.key) }} />}{name(row)}</span><strong>{tokens(row.tokens.total)}</strong></div>
        <div className="usage-breakdown-bar"><i style={{ width: `${total ? row.tokens.total / total * 100 : 0}%` }} /></div>
        <small>{percent(row.tokens.total, total)} <span>{count(row.calls)} calls</span></small>
      </a></li>;
    })}</ol> : <div className="usage-history-empty">No recorded usage for this breakdown.</div>}
  </section>;
}
export function TokenBreakdowns({ data, onFilter }: { data: StatsDashboardPayload; onFilter?: (dimension: "source" | "model" | "project", value: string) => void }) {
  return <section id="usage-breakdowns" className="usage-breakdowns" aria-label="Where tokens go">{([ ["Sources", "source"], ["Top models", "model"], ["Top projects", "project"] ] as const).map(([title, dimension]) => <BreakdownPanel key={dimension} title={title} dimension={dimension} rows={data.breakdowns[dimension]} filters={data.filters} onFilter={onFilter} total={data.summary.tokens.total} />)}</section>;
}

export function HistoryCoverage({ data }: { data: StatsDashboardPayload }) {
  return <div className="usage-coverage">{data.summary.incomplete && <p className="usage-partial">Partial coverage</p>}
    <p>Token totals come from local agent history. Subscription percentages are separate provider limits, not a conversion of token counts. Context size is not cumulative token usage.</p>
    <ul>{data.sources.map(source => <li key={source.source}><strong>{sourceName(source.source)}</strong><span>{source.state === "ready" ? `${count(source.indexed)} indexed sessions` : source.state === "loading" ? `Indexing ${count(source.indexed)} / ${count(source.total)} sessions` : "History unavailable"}{source.skipped > 0 && ` · ${count(source.skipped)} skipped`}{source.message && ` · ${source.message}`}</span></li>)}</ul>
    {data.undated_calls > 0 && <p>{count(data.undated_calls)} calls have no confirmed timestamp. They appear in all-time totals, not in dated charts.</p>}
    <p>Comparisons use recorded data for the previous equivalent period. The current day is still in progress. Missing measurements remain unknown.</p>
  </div>;
}
