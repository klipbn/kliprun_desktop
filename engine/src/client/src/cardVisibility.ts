import { COLUMNS, type BoardPayload, type CardPayload } from "@shared/types";
import { sessionCards } from "@shared/readTracker";

export function visibleBoard(board: BoardPayload, hiddenSessions: string[]): BoardPayload {
  if (!hiddenSessions.length) return board;
  const hidden = new Set(hiddenSessions);
  const cards = sessionCards(COLUMNS.flatMap(key => board.columns[key].cards));
  // Helpers may arrive separately from their parent in another column.
  let changed = true;
  while (changed) {
    changed = false;
    for (const card of cards) if (card.parent_id && hidden.has(card.parent_id) && !hidden.has(card.session_id)) {
      hidden.add(card.session_id); changed = true;
    }
  }
  const filter = (items: CardPayload[]): CardPayload[] => items.filter(card => !hidden.has(card.session_id))
    .map(card => ({ ...card, children: filter(card.children) }));
  const columns = { ...board.columns };
  for (const key of COLUMNS) {
    const cards = filter(board.columns[key].cards);
    columns[key] = { ...board.columns[key], cards, count: sessionCards(cards).length };
  }
  return { ...board, columns };
}
