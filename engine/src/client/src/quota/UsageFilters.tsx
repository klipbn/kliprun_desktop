import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CalendarDays, ChevronDown, X } from "lucide-react";
import type { StatsFilters } from "@shared/usage";
import { SESSION_SOURCES } from "@shared/types";
import { dateRange, dateText } from "../statistics/filters";
import { sourceName } from "../statistics/format";
import { USAGE_PERIODS, type UsageActivityMode, type UsagePeriod } from "./overview";

export function UsageSourceSelect({ source, onChange, label }: { source: string; onChange: (value: string) => void; label: string }) {
  return <label className="usage-agent-filter"><span>Agent</span><select aria-label={label} value={source} onChange={event => onChange(event.target.value)}><option value="">All agents</option>{SESSION_SOURCES.map(id => <option key={id} value={id}>{sourceName(id)}</option>)}</select></label>;
}
export function UsageModeTabs({ mode, onChange, label }: { mode: UsageActivityMode; onChange: (mode: UsageActivityMode) => void; label: string }) {
  return <div className="usage-modes" role="group" aria-label={label}>{([ ["daily", "Daily"], ["weekly", "Weekly"], ["cumulative", "Cumulative"] ] as const).map(([key, text]) => <button type="button" key={key} aria-pressed={mode === key} onClick={() => onChange(key)}>{text}</button>)}</div>;
}
export function UsagePeriodPicker({ period, filters, onPeriod, onCustom }: { period: UsagePeriod; filters: StatsFilters; onPeriod: (period: UsagePeriod) => void; onCustom: (range: Pick<StatsFilters, "from" | "to">) => void }) {
  const [open, setOpen] = useState(false), [from, setFrom] = useState(() => dateText(filters.from, filters.timezone)), [to, setTo] = useState(() => dateText(filters.to - 1, filters.timezone));
  const ref = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), id = useId();
  useEffect(() => { setFrom(dateText(filters.from, filters.timezone)); setTo(dateText(filters.to - 1, filters.timezone)); }, [filters.from, filters.to, filters.timezone]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  const range = dateRange(from, to, filters.timezone);
  const label = filters.period === "custom" ? `${dateText(filters.from, filters.timezone)} – ${dateText(filters.to - 1, filters.timezone)}` : USAGE_PERIODS.find(item => item.key === period)?.label ?? "Custom range";
  const close = () => { setOpen(false); button.current?.focus(); };
  return <div className="usage-period-picker" ref={ref}><button ref={button} className="usage-date-button" type="button" aria-label="Token usage period" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}><CalendarDays size={14} /><span>{label}</span><ChevronDown size={12} /></button>
    {open && <div id={id} className="usage-period-popover" role="dialog" aria-label="Token history period"><div className="usage-period-presets">{USAGE_PERIODS.map(item => <button type="button" key={item.key} aria-pressed={filters.period === item.key} onClick={() => { onPeriod(item.key); close(); }}>{item.label}</button>)}</div>
      <div className="usage-custom-dates"><label>From<input type="date" aria-label="Custom period start" max={to || undefined} value={from} onChange={event => setFrom(event.target.value)} /></label><label>To<input type="date" aria-label="Custom period end, inclusive" min={from || undefined} value={to} onChange={event => setTo(event.target.value)} /></label><div><span role="status">{range ? "Includes the final day" : "Choose a valid date range"}</span><button type="button" disabled={!range} onClick={() => { if (range) { onCustom(range); close(); } }}>Apply dates</button></div></div>
    </div>}
  </div>;
}
export function UsageDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), heading = useId();
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} className="usage-dialog" aria-labelledby={heading} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
  }}><header><h2 id={heading}>{title}</h2><button type="button" className="usage-icon-button" aria-label={`Close ${title}`} onClick={onClose}><X size={17} /></button></header>{children}</dialog>;
}
