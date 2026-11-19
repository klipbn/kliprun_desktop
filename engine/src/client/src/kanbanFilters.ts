import { COLUMNS, COLUMN_TITLES, SESSION_SOURCE_NAMES, type BoardPayload, type CardPayload } from "@shared/types";
import { sessionCards } from "@shared/readTracker";
import type { SessionWorkspace } from "./sessions/model";

export const FILTER_FIELDS = ["project", "agent", "model"] as const;
export type KanbanFilters = Record<typeof FILTER_FIELDS[number], string>;
export const EMPTY_KANBAN_FILTERS: KanbanFilters = { project: "", agent: "", model: "" };
type CardFilterValues = KanbanFilters & { searchableText: string };
const normalize = (value: string) => value.normalize("NFKC").toLowerCase();

export function kanbanFacets(board: BoardPayload | null, workspace: SessionWorkspace) {
  const cards = sessionCards(board ? COLUMNS.flatMap(key => board.columns[key].cards) : []);
  const byId = new Map(cards.map(card => [card.session_id, card]));
  const projects = new Map(workspace.projects.map(project => [project.id, project.name]));
  const options = { project: new Map<string, string>(), agent: new Map<string, string>(), model: new Map<string, string>() };
  const values = new Map<string, CardFilterValues>();
  const projectNames: Record<string, string> = Object.create(null);

  for (const card of cards) {
    let projectId: string | undefined;
    let current: CardPayload | undefined = card;
    const seen = new Set<string>();
    while (current && !seen.has(current.session_id)) {
      seen.add(current.session_id);
      projectId = workspace.assignments[current.session_id]?.projectId;
      if (projectId || !current.parent_id) break;
      current = byId.get(current.parent_id);
    }
    const project = projectId ? `project:${projectId}` : "none";
    const name = (projectId && projects.get(projectId)) || "No project";
    const model = card.model_ref || card.context?.model || "";
    projectNames[card.session_id] = name;
    options.project.set(project, name);
    options.agent.set(card.source, SESSION_SOURCE_NAMES[card.source]);
    if (model) options.model.set(model, model);
    const searchableText = normalize([
      card.title || "Untitled Session", name, SESSION_SOURCE_NAMES[card.source], card.agent?.name,
      model, card.context?.model, card.branch, card.directory_name, card.directory,
      COLUMN_TITLES[card.column], card.stage, card.reason, card.error, card.prompt_snippet, card.last_tool,
      ...card.mrs.slice(0, 3).flatMap(link => [link.label, link.url]), ...card.subagent_error_notes,
    ].join("\n"));
    values.set(card.session_id, { project, agent: card.source, model, searchableText });
  }
  return { options, values, projectNames };
}

export function filterKanban(board: BoardPayload, values: Map<string, CardFilterValues>, filters: KanbanFilters, query: string): BoardPayload {
  const fields = FILTER_FIELDS.filter(field => filters[field]);
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (!fields.length && !terms.length) return board;
  const filter = (cards: CardPayload[]): CardPayload[] => cards.flatMap(card => {
    const children = filter(card.children);
    const entry = values.get(card.session_id);
    const match = entry && fields.every(field => entry[field] === filters[field]) && terms.every(term => entry.searchableText.includes(term));
    return match ? [{ ...card, children }] : children;
  });
  const columns = { ...board.columns };
  for (const key of COLUMNS) {
    const cards = filter(board.columns[key].cards);
    columns[key] = { ...board.columns[key], cards, count: sessionCards(cards).length };
  }
  return { ...board, columns };
}
