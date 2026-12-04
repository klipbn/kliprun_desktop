import { useEffect, useRef, useState } from "react";
import { EyeOff, X } from "lucide-react";

interface HiddenCard { id: string; title: string; project: string }
const BUTTON = "rounded-md border border-border px-2.5 py-1.5 text-xs text-text-secondary transition-colors duration-150 hover:border-accent/50 hover:bg-background hover:text-text-primary active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export function HiddenCards({ cards, onRestore }: { cards: HiddenCard[]; onRestore: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={`${BUTTON} flex items-center gap-1.5`} onClick={() => setOpen(true)}>
      <EyeOff className="w-3.5 h-3.5" />Hidden ({cards.length})
    </button>
    {open && <HiddenCardsDialog cards={cards} onRestore={onRestore} onClose={() => setOpen(false)} />}
  </>;
}

function HiddenCardsDialog({ cards, onRestore, onClose }: { cards: HiddenCard[]; onRestore: (id: string) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onClose={onClose} aria-labelledby="hidden-cards-title"
    className="m-auto w-[480px] max-w-[calc(100vw-32px)] max-h-[85vh] overflow-auto rounded-xl border border-border bg-surface p-4 text-text-primary shadow-[var(--shadow-dialog)]">
    <header className="flex items-center justify-between gap-3 mb-2">
      <h2 id="hidden-cards-title" className="font-semibold text-sm">Hidden cards</h2>
      <button type="button" aria-label="Close hidden cards" className={BUTTON} onClick={() => dialog.current?.close()}><X className="w-3.5 h-3.5" /></button>
    </header>
    <p className="text-xs text-text-secondary mb-3">Restore a card to show it and its helpers in Kanban and Office.</p>
    {cards.length ? <ul className="space-y-2">{cards.map(card => <li key={card.id} className="flex items-center gap-3 rounded-lg border border-border bg-background/40 p-2.5 transition-colors duration-150 hover:border-accent/40">
      <div className="flex-1 min-w-0"><p className="truncate text-sm" title={card.title}>{card.title}</p><p className="truncate text-xs text-text-secondary" title={card.project}>{card.project}</p></div>
      <button type="button" className={`${BUTTON} shrink-0`} aria-label={`Restore ${card.title}`} onClick={() => onRestore(card.id)}>Restore</button>
    </li>)}</ul> : <p role="status" className="py-4 text-xs text-text-secondary">No hidden cards.</p>}
  </dialog>;
}
