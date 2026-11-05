import { expect, test } from "bun:test";
import * as model from "../sessions/model";

const now = new Date(2026, 10, 4, 15, 30).getTime();

test("session date presets use local calendar days including today", () => {
  expect(model.sessionUpdatedRange("all", now)).toEqual({ from: -Infinity, to: Infinity });
  expect(model.sessionUpdatedRange("today", now)).toEqual({ from: new Date(2026, 10, 4).getTime(), to: new Date(2026, 10, 5).getTime() });
  expect(model.sessionUpdatedRange("3", now)).toEqual({ from: new Date(2026, 10, 2).getTime(), to: new Date(2026, 10, 5).getTime() });
  expect(model.sessionUpdatedRange("7", now)).toEqual({ from: new Date(2026, 9, 29).getTime(), to: new Date(2026, 10, 5).getTime() });
});

test("manual session dates include the whole final day and reject invalid ranges", () => {
  expect(model.sessionUpdatedRange("custom", now, "2026-11-01", "2026-11-01")).toEqual({ from: new Date(2026, 10, 1).getTime(), to: new Date(2026, 10, 2).getTime() });
  for (const [from, to] of [["", "2026-11-04"], ["2026-11-01", ""], ["2026-11-04", "2026-11-01"], ["2026-02-30", "2026-11-04"], ["not-a-date", "2026-11-04"]]) {
    expect(model.sessionUpdatedRange("custom", now, from, to)).toBeNull();
  }
});
