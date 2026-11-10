import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { CardPayload } from "@shared/types";
import { SessionCard } from "../components/SessionCard";
import { HarnessIcon } from "../components/HarnessIcon";
import { sourceColor, sourceName } from "../statistics/format";
import { UsageDashboard } from "../quota/Usage";
import Sessions from "../sessions/Sessions";
import { emptyWorkspace } from "../sessions/model";

const card: CardPayload = {
  source: "opencode2", session_id: "opencode2:ses_demo", title: "V2 session", directory: "/demo", directory_name: "demo",
  prompt_snippet: null, parent_id: null, agent: { name: "build" }, column: "running", stage: "Working", stage_since: 0,
  running_since: 0, last_event_at: 0, reason: null, error: null, last_tool: null, message_count: 0, finished_at: null,
  tokens_total: null, model_ref: null, context: null, branch: null, mrs: [], subagent_count: 0, subagent_active: 0,
  subagent_errors: 0, subagent_error_notes: [], children: [],
};

test("OpenCode 2 cards keep their source, agent and existing OpenCode artwork", () => {
  const html = renderToStaticMarkup(<SessionCard card={card} depth={0} selectedId={null} activeTerminalId={null} now={0}
    projectNames={{}} onHide={() => {}}
    isRead={() => false} priorities={{}} onPriorityChange={() => {}} onSelect={() => {}} />);
  expect(html).toContain("OpenCode 2");
  expect(html).toContain(">build</span>");
  expect(html).toContain("harness-icon-opencode2");
  expect(renderToStaticMarkup(<HarnessIcon source="opencode2" />)).toContain('src="/harness-icons/opencode.svg"');
});

test("OpenCode 2 statistics has a distinct name and series color", () => {
  expect(sourceName("opencode2")).toBe("OpenCode 2");
  expect(sourceColor("opencode2")).not.toBe(sourceColor("opencode"));
});

test("Sessions and Usage expose an OpenCode 2 history filter", () => {
  const sessions = renderToStaticMarkup(<Sessions sessions={[]} cards={new Map()} pending={false} error={null}
    workspace={emptyWorkspace()} onWorkspaceChange={() => {}}
    selectedId={null} onRetry={() => {}} onSelect={() => {}} />);
  const usage = renderToStaticMarkup(<UsageDashboard quotas={{}} pending={[]} errors={{}} now={0} onRefresh={() => {}} />);
  for (const html of [sessions, usage]) expect(html).toContain('<option value="opencode2">OpenCode 2</option>');
});
