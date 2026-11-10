import { expect, test } from "bun:test";
import { currentTarget } from "../sessions/SessionMoveMenu";
import { emptyWorkspace, createProject, createGroup, moveSessions, projectFor, groupFor, renameProject, validateWorkspace, loadWorkspace, saveWorkspace, sortSessions } from "../sessions/model";

test("hidden sessions survive workspace reload without losing project assignments", () => {
  const state = { ...moveSessions(createProject(emptyWorkspace(), "p", "Research"), ["parent"], "p", null), hiddenSessions: ["parent", "child"] };
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  saveWorkspace(state, storage, {});
  const restored = loadWorkspace(storage, {});
  expect(restored).toMatchObject({ hiddenSessions: ["parent", "child"] });
  expect(projectFor(restored, "parent")?.name).toBe("Research");
  for (const hiddenSessions of [["parent", "parent"], [""], ["bad\0id"], "parent", [1]]) {
    expect(validateWorkspace({ ...state, hiddenSessions })).toBeNull();
  }
});

test("renaming a project keeps its groups and assignments and rejects duplicate names", () => {
  let state = createProject(createProject(emptyWorkspace(), "p", "Research"), "other", "Work");
  state = moveSessions(createGroup(state, "p", "g", "Reading"), ["session"], "p", "g");
  const renamed = renameProject(state, "p", "  Мой проект  ");
  expect(projectFor(renamed, "session")?.name).toBe("Мой проект");
  expect(groupFor(renamed, "session")?.name).toBe("Reading");
  expect(renamed.assignments).toEqual(state.assignments);
  expect(projectFor(state, "session")?.name).toBe("Research");
  for (const name of ["", "  ", "work", "x".repeat(61), "bad\0name"]) expect(() => renameProject(state, "p", name)).toThrow();
  expect(() => renameProject(state, "missing", "New name")).toThrow();
  expect(projectFor(renameProject(state, "p", "research"), "session")?.name).toBe("research");
});

test("workspace restores sidebar width without changing projects and rejects unusable widths", () => {
  const state = { ...createProject(emptyWorkspace(), "project", "Research"), sidebarWidth: 280 };
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  saveWorkspace(state, storage, {});
  expect(loadWorkspace(storage, {})).toEqual(state);
  for (const width of [0, 117, 481, Infinity, "280"]) expect(validateWorkspace({ ...state, sidebarWidth: width })).toBeNull();
});

test("workspace moves keep group membership scoped to the destination project", () => {
  let state = createProject(emptyWorkspace(), "p1", "Research");
  state = createProject(state, "p2", "Work");
  state = createGroup(state, "p1", "g1", "Reading");
  state = moveSessions(state, ["ses_a", "ses_b"], "p1", "g1");
  expect(groupFor(state, "ses_a")?.name).toBe("Reading");
  const moved = moveSessions(state, ["ses_a"], "p2", null);
  expect(projectFor(moved, "ses_a")?.name).toBe("Work");
  expect(groupFor(moved, "ses_a")).toBeUndefined();
  expect(groupFor(moved, "ses_b")?.name).toBe("Reading");
  expect(() => moveSessions(state, ["ses_a"], "p2", "g1")).toThrow();
  expect(projectFor(moveSessions(moved, ["ses_a"], null, null), "ses_a")).toBeUndefined();
  expect(() => createGroup(state, "p1", "g2", "reading")).toThrow();
  expect(createGroup(state, "p2", "g2", "Reading").projects[1].groups).toHaveLength(1);
});

test("native workspace survives origin changes and malformed saved state is rejected", () => {
  const state = moveSessions(createProject(emptyWorkspace(), "p", "A \"project\""), ["ses_a"], "p", null);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const host = { kliprunSessionWorkspace: state };
  saveWorkspace(state, storage, host);
  expect(loadWorkspace({ getItem: () => null }, host)).toEqual(state);
  expect(loadWorkspace(storage, {})).toEqual(state);
  expect(validateWorkspace({ ...state, assignments: { ses_a: { projectId: "missing", groupId: null } } })).toBeNull();
});

test("sessions sort newest first with stable IDs for tied updates", () => {
  expect(sortSessions([{ id: "new", updated_at: 20 }, { id: "old", updated_at: 1 }, { id: "tied", updated_at: 20 }]).map(s => s.id)).toEqual(["new", "tied", "old"]);
});

test("the move menu marks the destination shared by all chosen sessions", () => {
  let state = createProject(createProject(emptyWorkspace(), "p1", "Reports"), "p2", "Infra");
  state = createGroup(state, "p1", "g1", "Weekly");
  state = moveSessions(state, ["a", "b"], "p1", "g1");
  expect(currentTarget(state, ["a"])).toEqual({ projectId: "p1", groupId: "g1" });
  expect(currentTarget(state, ["a", "b"])).toEqual({ projectId: "p1", groupId: "g1" });
  expect(currentTarget(state, ["c"])).toEqual({ projectId: null, groupId: null });
  expect(currentTarget(state, ["a", "c"])).toBeUndefined();
});
