import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { BoardPayload } from "@shared/types";
import { sessionCards } from "@shared/readTracker";
import fixture from "../../../../../docs/screenshots/mock-api.json";
import { visibleBoard } from "../cardVisibility";
import { SessionCard } from "../components/SessionCard";
import Office from "../office/Office";

const board = fixture.board as BoardPayload;

test("hiding a parent removes its helpers from Kanban and Office and restoring brings them back", () => {
  const hidden = visibleBoard(board, ["ses_demo_search"]);
  expect(hidden.columns.running.count).toBe(1);
  expect(sessionCards(hidden.columns.running.cards).map(card => card.session_id)).toEqual(["codex:00000000-0000-4000-8000-000000000001"]);
  const office = renderToStaticMarkup(<Office board={hidden} onSelect={() => {}} isRead={() => true} reduceMotion />);
  expect(office).not.toContain("Implement search API");
  expect(office).not.toContain("Run integration checks");
  expect(office).toContain("Refine onboarding UI");
  expect(sessionCards(visibleBoard(board, []).columns.running.cards).map(card => card.session_id)).toEqual([
    "ses_demo_search", "ses_demo_checks", "codex:00000000-0000-4000-8000-000000000001",
  ]);
  expect(board.columns.running.cards[0].children).toHaveLength(1);
});

test("hiding only a helper keeps its parent visible and updates the column count", () => {
  const result = visibleBoard(board, ["ses_demo_checks"]);
  expect(result.columns.running.count).toBe(2);
  expect(result.columns.running.cards[0].children).toEqual([]);
  expect(result.columns.running.cards[0].session_id).toBe("ses_demo_search");
});

test("Kanban shows assigned project names, inherited helper projects and unassigned projects", () => {
  const render = (projectNames: Record<string, string>) => renderToStaticMarkup(<SessionCard card={board.columns.running.cards[0]}
    depth={0} selectedId={null} activeTerminalId={null} now={0} isRead={() => true} priorities={{}} onPriorityChange={() => {}}
    onSelect={() => {}} projectNames={projectNames} onHide={() => {}} />);
  const html = render({ ses_demo_search: "Мой проект" });
  expect(html.match(/title="Project: Мой проект"/g)).toHaveLength(2);
  expect(html).toContain('aria-label="Hide Implement search API"');
  expect(render({})).toContain("No project");
});
