import { expect, test } from "bun:test";
import { connectOpenCode2 } from "../opencode2/client";

const endpoint = { url: "http://127.0.0.1:4096", auth: { type: "basic" as const, username: "opencode", password: "secret" } };

test("OpenCode 2 connection discovers only a compatible registered service", async () => {
  let requested = false;
  let options: { baseUrl: string; headers?: unknown } | undefined;
  const expected = { marker: "client" };
  const result = await connectOpenCode2({
    discover: async compatibility => {
      requested = true;
      expect(compatibility?.version?.("2.2.5")).toBe(true);
      expect(compatibility?.version?.("1.9.9")).toBe(false);
      return endpoint;
    },
    headers: value => {
      expect(value).toBe(endpoint);
      return { authorization: "Basic secret" };
    },
    make: value => {
      options = value;
      return expected;
    },
  });

  expect(requested).toBe(true);
  expect(result).toBe(expected);
  expect(options).toEqual({ baseUrl: endpoint.url, headers: { authorization: "Basic secret" } });
});

test("OpenCode 2 connection stays inactive when no service is registered", async () => {
  let constructed = false;
  const result = await connectOpenCode2({
    discover: async () => undefined,
    headers: () => undefined,
    make: () => { constructed = true; return {}; },
  });
  expect(result).toBeUndefined();
  expect(constructed).toBe(false);
});
