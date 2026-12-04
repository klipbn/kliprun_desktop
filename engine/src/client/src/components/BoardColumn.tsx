import { useState } from "react";
import { CircleAlert, Inbox, Mail, SquareTerminal } from "lucide-react";
import { COLUMN_TITLES, type BoardColumn as BoardColumnData, type ColumnKey } from "@shared/types";
import type { CardPriorities, CardPriority } from "../cardPriorities";
import { moveCard, orderedCards } from "../cardOrder";
import { SessionCard } from "./SessionCard";

const COLUMN_ACCENT: Record<ColumnKey, string> = {
  attention: "text-warning",
  running: "text-accent",
  idle: "text-success",
};

const COLUMN_BADGE: Record<ColumnKey, string> = {
  attention: "bg-warning/15 text-warning border-warning/40",
  running: "bg-accent/10 text-accent border-accent/40",
  idle: "bg-success/15 text-success border-success/40",
};

/** Column header icons. */
function ColumnIcon({ columnKey }: { columnKey: ColumnKey }) {
  const cls = "w-4 h-4 shrink-0";
  if (columnKey === "attention") return <CircleAlert className={`${cls} text-warning`} aria-label="Needs attention" />;
  if (columnKey === "running") return <SquareTerminal className={`${cls} text-accent`} aria-label="Running" />;
  return <Mail className={`${cls} text-success`} aria-label="IDLE" />;
}

interface Props {
  columnKey: ColumnKey;
  order: string[];
  onOrderChange?: (column: ColumnKey, ids: string[]) => void;
  column: BoardColumnData;
  selectedId: string | null;
  activeTerminalId: string | null;
  now: number;
  isRead: (card: import("@shared/readTracker").TrackedCard) => boolean;
  priorities: CardPriorities;
  onPriorityChange: (id: string, priority: CardPriority | null) => void;
  onSelect: (id: string) => void;
  projectNames: Record<string, string>;
  onHide: (id: string) => void;
}

export function BoardColumn({ columnKey, column, selectedId, activeTerminalId, now, isRead, priorities, onPriorityChange, onSelect, order, onOrderChange, projectNames, onHide }: Props) {
  const title = COLUMN_TITLES[columnKey];
  const highlight = columnKey === "attention" && column.count > 0;

  const cards = orderedCards(column.cards, order);
  const [dropID, setDropID] = useState<string | null>(null);
  const dragType = `application/x-kliprun-card-${columnKey}`;
  const move = (from: string, to: string) => onOrderChange?.(columnKey, moveCard(cards.map(card => card.session_id), from, to));

  return (
    <section
      className={`min-h-0 flex flex-col rounded-xl border transition-colors duration-200 ${
        highlight ? "border-warning/45 shadow-[inset_0_1px_0_rgba(210,153,34,0.16)]" : "border-border"
      } bg-surface/55`}
      data-testid={`column-${columnKey}`}
    >
      <div className="shrink-0 flex items-center justify-between px-3.5 py-2.5 border-b border-border/80">
        <h2 className={`font-semibold text-xs uppercase tracking-wider flex items-center gap-1.5 ${COLUMN_ACCENT[columnKey]}`}>
          <ColumnIcon columnKey={columnKey} />
          {title}
        </h2>
        <span
          className={`px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums border ${COLUMN_BADGE[columnKey]}`}
          data-testid={`column-count-${columnKey}`}
        >
          {column.count}
        </span>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
        {cards.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-text-secondary/80 select-none">
            <Inbox className="w-5 h-5 opacity-70" />
            <span className="text-xs">No sessions</span>
          </div>
        ) : (
          cards.map((card) => (
            <div key={card.session_id} draggable={!!onOrderChange} tabIndex={onOrderChange ? 0 : undefined} aria-label={onOrderChange ? `Reorder ${card.title || "Untitled Session"}` : undefined}
              className={`rounded-lg outline-none transition-shadow duration-150 focus-visible:ring-2 focus-visible:ring-accent ${dropID === card.session_id ? "ring-2 ring-accent shadow-[0_0_0_3px_color-mix(in_srgb,var(--theme-accent)_18%,transparent)]" : ""}`}
              onDragStart={event => {
                event.dataTransfer.setData(dragType, card.session_id);
                event.dataTransfer.effectAllowed = "move";
                const cardElement = event.currentTarget.firstElementChild as HTMLElement;
                const bounds = cardElement.getBoundingClientRect();
                event.dataTransfer.setDragImage(cardElement, event.clientX - bounds.left, event.clientY - bounds.top);
              }}
              onDragEnd={() => setDropID(null)}
              onKeyDown={event => {
                if (!onOrderChange || event.target !== event.currentTarget || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                event.preventDefault();
                const target = cards[cards.indexOf(card) + (event.key === "ArrowUp" ? -1 : 1)];
                if (target) move(card.session_id, target.session_id);
              }}
              onDragOver={event => {
                if (!onOrderChange || !event.dataTransfer.types.includes(dragType)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropID(card.session_id);
              }}
              onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropID(null); }}
              onDrop={event => {
                if (!onOrderChange || !event.dataTransfer.types.includes(dragType)) return;
                event.preventDefault();
                move(event.dataTransfer.getData(dragType), card.session_id);
                setDropID(null);
              }}>
                <SessionCard
                  card={card}
                  depth={0}
                  selectedId={selectedId}
                  activeTerminalId={activeTerminalId}
                  now={now}
                  isRead={isRead}
                  priorities={priorities}
                  onPriorityChange={onPriorityChange}
                  onSelect={onSelect}
                  projectNames={projectNames}
                  onHide={onHide}
                />
            </div>
          ))
        )}
      </div>
    </section>
  );
}
