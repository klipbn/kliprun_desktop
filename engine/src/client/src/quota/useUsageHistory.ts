import { useEffect, useMemo, useState } from "react";
import type { StatsDashboardPayload, StatsFilters } from "@shared/usage";
import { canonicalSource, isSessionSource } from "@shared/types";
import { browserTimezone, serializeFilters } from "../statistics/filters";
import { useStatsRequest } from "../statistics/useStatsRequest";
import { annualUsageFilters, usageFilters, type UsagePeriod } from "./overview";

type Range = Pick<StatsFilters, "from" | "to">;
type Selection = { period: UsagePeriod; source: string; model: string; project: string; custom: Range | null; drilldown: Range | null };
function initial(now: number): Selection {
  const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const raw = q.get("period"), from = Number(q.get("from")), to = Number(q.get("to"));
  const custom = raw === "custom" && q.has("from") && q.has("to") && Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && to > from && to <= now + 366 * 86400_000 ? { from, to } : null;
  const period: UsagePeriod = raw === "custom" && custom ? "custom" : raw === "today" || raw === "30" || raw === "all" ? raw : "7";
  const source = canonicalSource(q.get("source") ?? "");
  return { period, source: isSessionSource(source) ? source : "", model: q.get("model") ?? "", project: q.get("project") ?? "", custom, drilldown: null };
}
function parameters(filters: StatsFilters) { const query = serializeFilters(filters); query.set("period", filters.period ?? "custom"); return query.toString(); }
export function useUsageHistory(now: number, refresh: number) {
  const [selection, setSelection] = useState(() => initial(now));
  const timezone = browserTimezone(), localDay = new Date(now).toDateString();
  const filters = useMemo<StatsFilters>(() => {
    const range = selection.drilldown ?? (selection.period === "custom" ? selection.custom : null);
    const base = usageFilters(selection.period === "custom" ? "7" : selection.period, selection.source, now, timezone);
    return { ...base, ...range, period: range ? "custom" : selection.period, granularity: !range && selection.period === "all" ? "month" : "day", models: selection.model ? [selection.model] : [], projects: selection.project ? [selection.project] : [] };
  }, [selection, timezone, localDay]);
  const annual = useMemo(() => annualUsageFilters(filters, now), [filters, localDay]);
  const query = parameters(filters), annualQuery = parameters(annual);
  const dashboard = useStatsRequest<StatsDashboardPayload>(`/api/stats?${query}`, refresh);
  const calendar = useStatsRequest<StatsDashboardPayload>(`/api/stats?${annualQuery}`, refresh);
  useEffect(() => {
    const query = new URLSearchParams({ period: filters.period ?? selection.period });
    if (filters.period === "custom") { query.set("from", String(filters.from)); query.set("to", String(filters.to)); }
    for (const key of ["source", "model", "project"] as const) if (selection[key]) query.set(key, selection[key]);
    window.history.replaceState(window.history.state, "", `/usage?${query}`);
  }, [selection, filters]);
  const setPeriod = (period: UsagePeriod) => setSelection(previous => ({ ...previous, period, drilldown: null }));
  const setSource = (source: string) => setSelection(previous => ({ ...previous, source }));
  const setCustom = (range: Range) => setSelection(previous => ({ ...previous, period: "custom", custom: range, drilldown: null }));
  const selectRange = (from: number, to: number) => setSelection(previous => ({ ...previous, drilldown: { from, to } }));
  const selectBreakdown = (key: "source" | "model" | "project", value: string) => setSelection(previous => ({ ...previous, [key]: previous[key] === value ? "" : value }));
  const clear = (key: "source" | "model" | "project" | "range") => setSelection(previous => key === "range" ? { ...previous, drilldown: null } : { ...previous, [key]: "" });
  const clearAll = () => setSelection(previous => ({ ...previous, source: "", model: "", project: "", drilldown: null }));
  return { selection, period: selection.period, source: selection.source, setPeriod, setSource, setCustom, selectRange, selectBreakdown, clear, clearAll, filters, dashboard, calendar };
}
