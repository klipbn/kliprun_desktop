import { memo } from "react";
import {
  Bot,
  CircleAlert,
  CircleHelp,
  EyeOff,
  Folder,
  GitBranch,
  GitMerge,
  Loader2,
  Mail,
  MailOpen,
  SquareTerminal,
  Zap,
} from "lucide-react";
import type { CardPayload } from "@shared/types";
import { SESSION_SOURCE_NAMES } from "@shared/types";
import type { TrackedCard } from "@shared/readTracker";
import { formatDuration, formatRelativeTimeVerbose, formatTokens } from "@shared/format";
import type { CardPriorities, CardPriority } from "../cardPriorities";
import { HarnessIcon } from "./HarnessIcon";
import { PriorityPicker } from "./PriorityPicker";

function StatusIcon({ card, read }: { card: CardPayload; read: boolean }) {
  if (card.stage === "Status unknown") {
    return <CircleHelp className="w-4 h-4 text-text-secondary shrink-0" aria-label="Status unknown" />;
  }
  if (card.column === "attention") {
    return (
      <CircleAlert className="w-4 h-4 text-warning shrink-0" data-testid="card-icon-attention" aria-label="Needs attention" />
    );
  }
  if (card.column === "running") {
    return <Loader2 className="w-4 h-4 text-accent shrink-0 animate-spin" data-testid="card-icon-running" aria-label="Thinking" />;
  }
  if (read) {
    return <MailOpen className="w-4 h-4 text-text-secondary shrink-0" data-testid="card-icon-read" aria-label="Opened" />;
  }
  return <Mail className="w-4 h-4 text-warning shrink-0" data-testid="card-icon-unread" aria-label="Idle" />;
}

function barColor(percent: number): string {
  if (percent >= 90) return "bg-error";
  if (percent >= 70) return "bg-warning";
  return "bg-accent";
}

interface Props {
  card: CardPayload;
  depth: number;
  selectedId: string | null;
  activeTerminalId: string | null;
  now: number;
  isRead: (card: TrackedCard) => boolean;
  priorities: CardPriorities;
  onPriorityChange: (id: string, priority: CardPriority | null) => void;
  onSelect: (id: string) => void;
  projectNames: Record<string, string>;
  parentProjectName?: string;
  onHide: (id: string) => void;
}

export const SessionCard = memo(function SessionCard({ card, depth, selectedId, activeTerminalId, now, isRead, priorities, onPriorityChange, onSelect, projectNames, parentProjectName, onHide }: Props) {
  const selected = card.session_id === selectedId;
  const unresolved = card.terminal?.session_id === null;
  const activeTerminal = card.session_id === activeTerminalId;
  const read = card.column === "idle" && isRead(card);
  const priority = priorities[card.session_id];
  const isAttention = card.column === "attention";
  const isRunning = card.column === "running";
  const projectName = projectNames[card.session_id] ?? parentProjectName ?? "No project";

  const actionLine = unresolved ? "Connecting session…" : isAttention
    ? "⚡ Needs your input"
    : card.stage || "No active task";

  const durationMs = isRunning
    ? card.running_since !== null
      ? Math.max(0, now - card.running_since)
      : null
    : isAttention
      ? card.stage_since
        ? Math.max(0, now - card.stage_since)
        : null
      : null;

  const context = card.context;

  return (
    <article
      data-testid={`card-${card.session_id}`}
      onClick={(event) => { event.stopPropagation(); if (!unresolved) onSelect(card.session_id); }}
      className={`group w-full text-left rounded-lg border ${
        activeTerminal
          ? "border-accent/60 bg-accent/10 ring-2 ring-accent shadow-[0_0_20px_rgba(88,166,255,0.22)]"
          : selected
            ? "border-accent/55 bg-background ring-2 ring-accent/65 shadow-[var(--shadow-card)]"
            : "border-border bg-surface shadow-[var(--shadow-card)] hover:border-accent/40 hover:bg-background hover:shadow-[var(--shadow-card-hover)]"
      } transition-all duration-150 ease-out p-2.5 flex flex-col gap-1.5 animate-fade-in cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        depth > 0 ? "border-dashed" : ""
      }`}
    >
      <div className="flex items-center gap-2 w-full min-w-0">
        <StatusIcon card={card} read={read} />
        <h3
          className="text-sm font-medium truncate flex-1 min-w-0 text-white"
          title={card.title}
        >
          <button type="button" className="w-full truncate text-left outline-none focus-visible:underline">
            {card.title || "Untitled Session"}
          </button>
        </h3>
        {activeTerminal && <span className="inline-flex items-center gap-1 rounded-md border border-accent/60 bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent shrink-0" data-testid="active-terminal-badge"><SquareTerminal className="w-3 h-3" />Terminal</span>}
        <PriorityPicker title={card.title || "Untitled Session"} priority={priority ?? null}
          onChange={value => onPriorityChange(card.session_id, value)} />
        <span className="text-[11px] tabular-nums text-text-secondary shrink-0">
          {formatRelativeTimeVerbose(card.last_event_at || null)}
        </span>
        <button type="button" aria-label={`Hide ${card.title || "Untitled Session"}`} title="Hide from Kanban and Office"
          onClick={event => { event.stopPropagation(); onHide(card.session_id); }}
          className="shrink-0 rounded-md p-1 text-text-secondary opacity-55 transition-all duration-150 group-hover:opacity-100 hover:bg-white/10 hover:text-text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent">
          <EyeOff className="w-3.5 h-3.5" />
        </button>
      </div>

      {card.orchestrator && <a className="pl-6 text-xs text-accent hover:underline underline-offset-2 truncate" href={'/orchestrator?task='+encodeURIComponent(card.orchestrator.taskId)}
        onClick={e=>{e.stopPropagation();e.preventDefault();window.history.pushState(null,'',e.currentTarget.href);window.dispatchEvent(new PopStateEvent('popstate'));}}>
        Orchestrator · {card.orchestrator.stage[0].toUpperCase()+card.orchestrator.stage.slice(1)}</a>}
      <div className="flex items-center gap-1 pl-6 min-w-0 text-[11px] text-text-secondary" title={`Project: ${projectName}`} data-testid="card-project">
        <Folder className="w-3 h-3 shrink-0 opacity-80" /><span className="truncate">{projectName}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pl-6 w-full min-w-0 text-xs">
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] border border-border/90 bg-background/40 text-text-secondary shrink-0" data-testid="card-source">
          <HarnessIcon source={card.source} />
          {SESSION_SOURCE_NAMES[card.source]}
        </span>
        <span
          className={`truncate flex-1 min-w-0 ${
            isAttention ? "text-warning font-medium" : "text-text-secondary"
          }`}
          title={card.reason ?? card.stage}
          data-testid="card-action"
        >
          {actionLine}
        </span>
        {card.agent && card.source === "opencode" && (
          <span className="max-w-full truncate px-1.5 py-0.5 rounded-md text-[10px] bg-surface border border-border text-text-secondary shrink-0">
            {card.agent.name}
          </span>
        )}
        {card.mrs.slice(0, 3).map((mr) => (
          <a
            key={mr.url}
            href={mr.url}
            target="_blank"
            rel="noreferrer"
            title={mr.url}
            onClick={(event) => event.stopPropagation()}
            className="flex items-center gap-0.5 min-w-0 max-w-full px-1.5 py-0.5 rounded-md text-[10px] bg-accent/10 border border-accent/40 text-accent transition-colors duration-150 hover:bg-accent/20 hover:border-accent/65"
            data-testid="card-mr"
          >
            <GitMerge className="w-3 h-3 shrink-0" />
            <span className="truncate">{mr.label}</span>
          </a>
        ))}
      </div>

      {(durationMs !== null || (!context && card.tokens_total !== null) || card.branch || card.subagent_count > 0) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-[11px] tabular-nums text-text-secondary min-w-0">
          {durationMs !== null && <span data-testid="card-duration">{formatDuration(durationMs)}</span>}
          {!context && card.tokens_total !== null && (
            <span title={`Context tokens (${card.model_ref ?? "unknown model"})`}>
              {formatTokens(card.tokens_total)} tok
            </span>
          )}
          {card.branch && (
            <span className="flex items-center gap-0.5 min-w-0 max-w-full" title={`git branch: ${card.branch}`}>
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{card.branch}</span>
            </span>
          )}
          {card.subagent_count > 0 && (
            <span
              className={`flex items-center gap-0.5 shrink-0 ${
                card.subagent_active > 0 ? "text-accent" : ""
              }`}
              title={
                card.subagent_active > 0
                  ? `Subagents: ${card.subagent_active} working of ${card.subagent_count}`
                  : `Subagents: ${card.subagent_count} finished`
              }
              data-testid="card-subagents"
            >
              <Bot className="w-3 h-3" />
              {card.subagent_active > 0
                ? `${card.subagent_active}/${card.subagent_count}`
                : card.subagent_count}
            </span>
          )}
          {card.subagent_errors > 0 && (
            <span
              className="flex items-center gap-0.5 shrink-0 text-error"
              title={[
                `Subagents: ${card.subagent_errors} of ${card.subagent_count} failed`,
                ...card.subagent_error_notes,
              ].join("\n")}
              data-testid="card-subagent-errors"
            >
              <CircleAlert className="w-3 h-3" />
              {card.subagent_errors}
            </span>
          )}
          <span className="flex items-center gap-0.5 min-w-0 truncate" title={card.directory}>
            <Folder className="w-3 h-3 shrink-0" />
            <span className="truncate">{card.directory_name}</span>
          </span>
        </div>
      )}

      {context && (
        <div className="pl-6 flex flex-col gap-1" data-testid="card-context" title={`${context.model}: ${formatTokens(context.used)} of ${formatTokens(context.limit)} context tokens`}>
          <div className="h-1.5 rounded-full bg-border/80 overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width,background-color] duration-300 ease-out ${barColor(context.percent)}`}
              style={{ width: `${Math.max(2, context.percent)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] tabular-nums text-text-secondary gap-2">
            <span className="truncate">
              <span className="text-white">{context.model}</span>
              <span className="mx-1">·</span>
              {Math.round(context.percent)}% context
            </span>
            <span className="shrink-0">
              {formatTokens(context.used)} / {formatTokens(context.limit)}
            </span>
          </div>
        </div>
      )}

      {typeof card.error === "string" && card.error.length > 0 && (
        <div
          className="pl-6 text-[11px] text-error truncate"
          title={card.reason ?? undefined}
          data-testid="card-error"
        >
          <Zap className="w-3 h-3 inline mr-0.5" />
          {card.error}
        </div>
      )}

      {card.children.length > 0 && (
        <div className="pl-3 border-l border-border space-y-1.5 mt-1">
          {card.children.map((child) => (
            <SessionCard
              key={child.session_id}
              card={child}
              depth={depth + 1}
              selectedId={selectedId}
              activeTerminalId={activeTerminalId}
              now={now}
              isRead={isRead}
              priorities={priorities}
              onPriorityChange={onPriorityChange}
              onSelect={onSelect}
              projectNames={projectNames}
              parentProjectName={projectName}
              onHide={onHide}
            />
          ))}
        </div>
      )}
    </article>
  );
});
