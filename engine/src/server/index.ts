/**
 * KlipRun Bun server: single process, read-only access to the OpenCode DB.
 * Never manages `opencode serve` processes; never writes to OpenCode storage.
 */
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { DEFAULT_PORT } from "@shared/constants";
import { BoardService } from "./boardService";
import { Watcher, type CombinedEvent } from "./watcher";
import { registerBoardRoute, registerHealthRoute, registerSessionRoute, registerTerminalLinksRoute } from "./routes/api";
import { authorizedDesktopRequest } from "./desktopAuth";
import { availableLoopbackPort } from "./desktopPort";
import { closeAllSSEConnections, registerStreamRoute } from "./routes/stream";
import { checkDbExists, getDbPath } from "./storage/db";
import { StatsService, registerStatsRoutes } from "./usage/service";
import { QuotaService, registerQuotaRoutes } from "./quota";
import { registerGitRoutes } from "./routes/git";
import { homedir } from 'node:os';
import { join } from 'node:path';
import { OrchestratorStore } from './orchestrator/store';
import { OrchestratorRunner } from './orchestrator/runner';
import { registerOrchestrator } from './orchestrator/routes';
import { AutomationStore } from './automations/store';
import { AutomationRunner } from './automations/runner';
import { registerAutomations } from './automations/routes';
import { storedTurns } from './orchestrator/storedTurns';
import { SessionIndex } from './orchestrator/sessionIndex';
import { WorkflowStore } from './workflow/store';
import { WorkflowRunner } from './workflow/runner';
import { createAgentAdapter, ownedProcessAlive, recoverAgentResult } from './workflow/agents';
import { prepareWorkspace, inspectWorkspace, publishWorkflow, validateOutputFiles } from './workflow/git';
import { registerWorkflowRoutes } from './workflow/routes';
import { VisibleAgents } from './workflow/visible';
import { OpenCode2Adapter } from './opencode2/adapter';
import { connectOpenCode2 } from './opencode2/client';
import { scanOpenCode2Terminals } from './opencode2/liveness';

function resolvePort(args: string[]): number {
  const flagIndex = args.indexOf("--port");
  if (flagIndex !== -1 && args[flagIndex + 1]) {
    const parsed = Number.parseInt(args[flagIndex + 1], 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  const env = process.env.KLIPRUN_BUN_PORT;
  if (env) {
    const parsed = Number.parseInt(env, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_PORT;
}

const requestedPort = resolvePort(process.argv.slice(2));
const port = requestedPort === 0 ? await availableLoopbackPort() : requestedPort;
const token = process.env.KLIPRUN_DESKTOP_TOKEN;
if (!token) throw new Error("KLIPRUN_DESKTOP_TOKEN is required");

const app = new Hono();
app.get("/_desktop/auth", c => {
  const supplied = c.req.query("token");
  if (!supplied || !authorizedDesktopRequest(`Bearer ${supplied}`, token)) return c.json({ error: "unauthorized" }, 401);
  c.header("Set-Cookie", `kliprun_desktop_auth=${token}; HttpOnly; SameSite=Strict; Path=/`);
  c.header("Cache-Control", "no-store");
  return c.redirect("/", 302);
});
app.use("*", async (c, next) => {
  if (!authorizedDesktopRequest(c.req.header("Authorization"), token, c.req.header("Cookie"))) return c.json({ error: "unauthorized" }, 401);
  await next();
});

const statistics = new StatsService();
const openCode2 = new OpenCode2Adapter({ connect: () => connectOpenCode2(), liveTerminals: scanOpenCode2Terminals });
const service = new BoardService({ openCode2, observe: observation => statistics.observe(observation) });
const watcher = new Watcher(undefined, undefined, () => [...service.codex.watchPaths(), ...service.claude.watchPaths(), ...service.antigravity.watchPaths()]);

registerHealthRoute(app, service);
registerBoardRoute(app, service);
registerSessionRoute(app, service);
registerTerminalLinksRoute(app, service);
registerStreamRoute(app, watcher, service);
registerStatsRoutes(app, statistics);
registerQuotaRoutes(app, new QuotaService());
registerGitRoutes(app);
const workflowState = process.env.KLIPRUN_BUN_HOME ?? join(homedir(), '.kliprun_bun');
const workflowStore = new WorkflowStore(join(workflowState, 'workflows.sqlite3'));
// Only the desktop app can show terminal tabs; without it, agents run headless.
const visibleAgents = process.env.KLIPRUN_VISIBLE_AGENTS === '1' ? new VisibleAgents() : undefined;
const workflows = new WorkflowRunner(workflowStore, {
  prepare: (flow, claim) => prepareWorkspace(flow, key => {
    claim(key);
    orchestrator.writerStarted(key);
  }),
  inspect: inspectWorkspace, validateFiles: validateOutputFiles,
  agent: createAgentAdapter(workflowState, visibleAgents), publish: publishWorkflow, isAlive: ownedProcessAlive, recover: recoverAgentResult,
});
const agentSettings = registerWorkflowRoutes(app, workflows, workflowStore, workflowState, visibleAgents);
const orchestratorStore = new OrchestratorStore(join(workflowState,'orchestrator.sqlite3'));
const orchestrator = new OrchestratorRunner(orchestratorStore, workflowState, agentSettings);
workflows.externalFolderOwner = key => orchestrator.owner(key);
orchestrator.workflowOwner = key => workflows.folderOwner(key);
let sessionIndex = new SessionIndex(orchestrator.list());
orchestrator.onChange = () => { sessionIndex = new SessionIndex(orchestrator.list()); service.invalidate(); };
service.orchestratorSessions = () => sessionIndex;
statistics.present = result => sessionIndex.statistics(result);
orchestrator.sessionForAntigravityPID = pid => {
  const matches = service.antigravity.terminalLinks().filter(link => link.pid === pid);
  return matches.length === 1 ? matches[0].session_id : undefined;
};
orchestrator.storeTurn = storedTurns(openCode2, service.antigravity, agentSettings);

function cardForSession(id: string) {
  const rows = Object.values(service.getBoard().data.columns).flatMap(column => column.cards);
  for (const card of rows) {
    if (card.session_id === id) return card;
    rows.push(...card.children);
  }
}
async function orchestratorMessages(id: string) {
  const detail = id.startsWith('opencode2:') ? await service.getOpenCode2SessionDetail(id) : service.getSessionDetail(id);
  return detail.messages.slice().sort((a, b) => (b.completed ?? b.created ?? 0) - (a.completed ?? a.created ?? 0));
}
orchestrator.inspectActivity = async attempt => {
  if (!attempt.sessionId) return {};
  const card = cardForSession(attempt.sessionId);
  return {
    at: card?.last_event_at, turns: card?.message_count, tokens: card?.tokens_total, context: card?.context?.percent,
    messages: (await orchestratorMessages(attempt.sessionId)).slice(0, 30).reverse(),
  };
};
orchestrator.actualModel = id => cardForSession(id)?.model_ref ?? undefined;
orchestrator.lastAgentResponse = async attempt => {
  if (!attempt.sessionId) return;
  const messages = await orchestratorMessages(attempt.sessionId);
  return messages.find(m => m.role === 'assistant' && (m.completed ?? m.created ?? 0) >= attempt.startedAt && m.text.trim())?.text;
};
registerOrchestrator(app, orchestrator);
const automationStore = new AutomationStore(join(workflowState, 'automations.sqlite3'));
const automations = new AutomationRunner(automationStore, workflowState, agentSettings);
registerAutomations(app, automations);
automations.startScheduler(15_000);
let ticking = false;
const orchestratorTimer = setInterval(async () => {
  if (ticking) return;
  ticking = true;
  try { await orchestrator.tick(); } catch (error) { console.warn('[orchestrator]', error); }
  finally { ticking = false; }
}, 1000);

app.all("/api/*", c => {
  c.header("Cache-Control", "no-store");
  return c.json({ error: "This API is unavailable in the running app. Restart KlipRun and try again." }, 404);
});
app.use("*", serveStatic({ root: "./src/client/dist" }));
app.use("*", serveStatic({ path: "./src/client/dist/index.html" }));

watcher.on("change", (event: CombinedEvent) => {
  if (event.source === "hermes") service.refreshLivenessNow();
  service.invalidate();
});

openCode2.start(() => watcher.emit("change", { source: "opencode2" } satisfies CombinedEvent));
watcher.start();
service.start();

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  // SSE heartbeat is every 30 s; Bun's 10 s default closes quiet streams.
  idleTimeout: 60,
  // Saving a 40 MB HTML report sends JSON-escaped text, above Bun's 128 MiB default.
  maxRequestBodySize: 192 * 1024 * 1024,
  fetch: app.fetch,
});

console.log(JSON.stringify({ ready: true, port: server.port }));
console.log(`[kliprun-bun] watching db: ${getDbPath()} (exists: ${checkDbExists()})`);

async function shutdown() {
  console.log("[kliprun-bun] shutting down…");
  closeAllSSEConnections();
  watcher.stop();
  service.stop();
  clearInterval(orchestratorTimer);
  await automations.shutdown();
  automationStore.close();
  await orchestrator.shutdown();
  orchestratorStore.close();
  await workflows.close();
  workflowStore.close();
  await statistics.close();
  server.stop(true);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
