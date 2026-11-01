import { expect, test } from "bun:test";
import { linkedSessionId } from "../sessionLink";

test("desktop links accept supported agent session IDs only", () => {
  expect(linkedSessionId("?session=ses_demo-1")).toBe("ses_demo-1");
  expect(linkedSessionId("?session=codex%3A12345678-1234-1234-1234-123456789abc"))
    .toBe("codex:12345678-1234-1234-1234-123456789abc");
  expect(linkedSessionId("?session=claude%3A12345678-1234-1234-1234-123456789abc"))
    .toBe("claude:12345678-1234-1234-1234-123456789abc");
  expect(linkedSessionId("?session=opencode2%3Ases_demo-1")).toBe("opencode2:ses_demo-1");
  expect(linkedSessionId("?session=opencode2:../../private")).toBeNull();
  expect(linkedSessionId("?session=claude:../../private")).toBeNull();
  expect(linkedSessionId("?session=https://example.org")).toBeNull();
  expect(linkedSessionId("?session=../../private")).toBeNull();
  expect(linkedSessionId("?session=")).toBeNull();
  expect(linkedSessionId("?date=all")).toBeNull();
});
