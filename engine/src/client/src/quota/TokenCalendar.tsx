import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { StatsDashboardPayload, StatsFilters } from "@shared/usage";
import { count } from "../statistics/format";
import { activityCalendar, hasTokenCoverage, usageActivityRows, type UsageActivityMode, type UsageActivityRow } from "./overview";
import { UsageModeTabs, UsageSourceSelect } from "./UsageFilters";

type Props = { data: StatsDashboardPayload | null; filters: StatsFilters; pending: boolean; error: string | null; source: string; onSource: (source: string) => void; onRange: (from: number, to: number) => void; onRetry: () => void };
export function TokenCalendar({ data, filters, pending, error, source, onSource, onRange, onRetry }: Props) {
  const [mode, setMode] = useState<UsageActivityMode>("daily"), [focused, setFocused] = useState<string | null>(null);
  const rows = useMemo(() => data ? usageActivityRows(data.token_activity, mode, "total", data.generated_at) : [], [data, mode]);
  const calendar = useMemo(() => activityCalendar(rows, mode), [rows, mode]);
  const scroll = useRef<HTMLDivElement>(null), previous = useRef<{ width: number; end: boolean }>({ width: 0, end: true });
  useLayoutEffect(() => { if (scroll.current && previous.current.end) scroll.current.scrollLeft = scroll.current.scrollWidth; }, [data, mode]);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (previous.current.end || previous.current.width === 0) element.scrollLeft = element.scrollWidth;
      previous.current.width = element.clientWidth;
    });
    observer.observe(element); return () => observer.disconnect();
  }, [data]);
  const formatter = useMemo(() => new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: filters.timezone }), [filters.timezone]);
  const dateLabel = (at: number) => formatter.format(at);
  const weekly = mode === "weekly", cumulative = mode === "cumulative", max = Math.max(1, ...rows.map(row => row.value));
  const available = !!data && hasTokenCoverage(data), active = rows.find(row => row.key === focused);
  const beforeCoverage = (row: UsageActivityRow) => data?.observation_since != null && row.to <= data.observation_since && row.calls === 0;
  const hint = (row: UsageActivityRow) => `${cumulative ? "Through " : ""}${dateLabel(row.from)}${weekly ? ` – ${dateLabel(row.to - 1)}` : ""} · ${beforeCoverage(row) ? "No recorded history" : `${count(row.value)} ${cumulative ? "cumulative " : ""}tokens · ${count(row.countedCalls)} calls`}`;
  return <section className="usage-panel usage-calendar" aria-label="Token activity" aria-busy={pending}>
    <header className="usage-panel-heading"><div><h2>Token activity</h2><p>Last 12 months · recorded tokens · {filters.timezone}</p></div><UsageSourceSelect source={source} onChange={onSource} label="Token activity agent" /></header>
    <UsageModeTabs mode={mode} onChange={setMode} label="Token activity display" />
    {error && <div className="usage-warning" role="alert"><span>{error}</span><button type="button" onClick={onRetry}>Retry activity history</button></div>}
    {available && rows.length ? <>
      <div className="usage-heat-scroll" ref={scroll} tabIndex={0} aria-label="Token activity calendar; scroll horizontally for more months" onScroll={event => { const el = event.currentTarget; previous.current.end = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2; }}>
        <div className="usage-heat-inner" style={{ "--heat-columns": calendar.columns } as CSSProperties}>
          <div className="usage-heat-months">{calendar.months.map(month => <span key={month.key} style={{ gridColumn: month.column + 1 }}>{new Intl.DateTimeFormat("en-US", { month: "short", timeZone: filters.timezone }).format(month.at)}</span>)}</div>
          <div className="usage-heat-layout"><div className={`usage-heat-weekdays${weekly ? " weekly-axis" : ""}`} aria-hidden="true">{(weekly ? ["Week"] : ["Mon", "", "Wed", "", "Fri", "", ""]).map((label, index) => <span key={index}>{label}</span>)}</div>
            <div className={`usage-heat-grid${weekly ? " weekly-grid" : ""}`} role="group" aria-label={`${weekly ? "Weekly" : cumulative ? "Cumulative" : "Daily"} token calendar`}>
              {calendar.cells.map((row, index) => row ? <button key={row.key} type="button" className="usage-heat-cell" data-level={row.value === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(row.value / max * 4)))} data-value={row.value} title={hint(row)} aria-label={`${hint(row)}. Inspect recorded period.`} disabled={beforeCoverage(row)} onMouseEnter={() => setFocused(row.key)} onMouseLeave={() => setFocused(null)} onFocus={() => setFocused(row.key)} onBlur={() => setFocused(null)} onClick={() => onRange(row.rangeFrom, row.to)} /> : <span key={`outside-${index}`} className="usage-heat-cell outside" aria-hidden="true" />)}
            </div>
          </div>
        </div>
      </div>
      <footer className="usage-heat-footer"><span aria-live="polite">{active ? hint(active) : `${dateLabel(filters.from)} – ${dateLabel(filters.to - 1)} · ${weekly ? "one cell per week" : cumulative ? "recorded total through each day" : "one cell per day"}`}</span><span className="usage-heat-legend" aria-label="Token intensity"><span>Less</span>{[0, 1, 2, 3, 4].map(level => <i key={level} data-level={level} />)}<span>More</span></span></footer>
    </> : !error && <div className="usage-history-empty">{pending || !data ? "Loading activity history…" : "No indexed history for this agent."}</div>}
  </section>;
}
