import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { CatalogSession } from "@shared/usage";
import Sessions from "../sessions/Sessions";
import { createProject, emptyWorkspace, moveSessions } from "../sessions/model";

test("Sessions identifies each assigned project directly in its row", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const state = moveSessions(createProject(emptyWorkspace(), "project", "Мой проект"), ["assigned"], "project", null);
  Object.defineProperty(globalThis, "window", { configurable: true, value: { kliprunSessionWorkspace: state } });
  try {
    const session: CatalogSession = {
      id: "assigned", source: "codex", parent_id: null, title: "Assigned session", directory: "/work/example",
      created_at: 0, updated_at: 0, running_ms: 0, top_model: null, top_model_ms: 0,
    };
    const html = renderToStaticMarkup(<Sessions sessions={[session, { ...session, id: "unassigned", title: "Unassigned session" }]}
      cards={new Map()} pending={false} error={null} selectedId={null} onRetry={() => {}} onSelect={() => {}} />);
    const rows = html.split('class="sw-row ').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('title="Project: Мой проект"');
    expect(rows[0]).toContain("Мой проект</span>");
    expect(rows[1]).not.toContain('title="Project:');
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("Sessions shows complete local update times for both recent and older sessions", () => {
  const session: CatalogSession = {
    id: "session", source: "codex", parent_id: null, title: "Example session", directory: "/work/example",
    created_at: 0, updated_at: 0, running_ms: 60_000, top_model: "example-model", top_model_ms: 60_000,
  };
  const html = renderToStaticMarkup(<Sessions
    sessions={[
      { ...session, id: "older", updated_at: new Date(2026, 9, 16, 18, 30).getTime() },
      { ...session, id: "recent", updated_at: new Date(2026, 9, 18, 0, 5).getTime() },
    ]}
    cards={new Map()} pending={false} error={null} selectedId={null}
    onRetry={() => {}} onSelect={() => {}}
  />);
  expect(html).toMatch(/<time[^>]*>2026-10-16 18:30<\/time>/);
  expect(html).toMatch(/<time[^>]*>2026-10-18 00:05<\/time>/);
  expect(html).toContain("Worked");
  expect(html).not.toContain('class="sw-section-heading"');
  expect(html).not.toContain('aria-label="Favorite');
  expect(html).not.toContain("Context");
  expect(html).not.toContain("Top model");
  expect(html).not.toContain("example-model");
});

test("All sessions is a flat list with a No project view and no favorite controls", () => {
  const html = renderToStaticMarkup(<Sessions sessions={[]}
    cards={new Map()} pending={false} error={null} selectedId={null}
    onRetry={() => {}} onSelect={() => {}} />);
  expect(html).toContain("No project");
  expect(html).toContain('aria-label="Session updated date"');
  for (const label of ["Today", "Last 3 days", "Last 7 days", "Custom range"]) expect(html).toContain(label);
  expect(html).not.toContain("Favorites");
  expect(html).not.toContain('aria-label="Group sessions by"');
  expect(html).not.toContain('aria-label="Collapse all groups"');
});
