import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDashboard, buildSessionDetail, rankSessions } from "../../engine/src/server/usage/aggregate.ts";
import { buildSessionCatalog } from "../../engine/src/server/usage/catalog.ts";
import { parseStatsFilters } from "../../engine/src/server/usage/time.ts";
import { UsageStore } from "../../engine/src/server/usage/store.ts";
import { Hono } from 'hono';
import { WorkflowRunner } from '../../engine/src/server/workflow/runner.ts';
import { WorkflowStore } from '../../engine/src/server/workflow/store.ts';
import { registerWorkflowRoutes } from '../../engine/src/server/workflow/routes.ts';
import { parseRecentSessionsQuery } from "../../engine/src/server/usage/recent.ts";
import { OFFICE_LAYOUTS } from "../../engine/src/client/src/office/preferences.ts";
const root = fileURLToPath(new URL("../../", import.meta.url));
const fixture = await Bun.file(join(root, "docs/screenshots/mock-api.json")).json();
let workflowClock = fixture.workflow.startedAt;
Date.now = () => workflowClock;
const workflowStore = new WorkflowStore(':memory:');
let workflowRevision = 0;
const workflowRunner = new WorkflowRunner(workflowStore, {
  prepare: async flow => ({ directory: flow.directory, root: flow.directory, branch: flow.branch, baseHead: 'a'.repeat(40), remotes: { origin: 'https://github.com/example/aurora.git' } }),
  inspect: async () => ({ head: 'a'.repeat(40), tree: String(workflowRevision), fingerprint: String(workflowRevision), paths: ['src/api.ts'] }),
  validateFiles: async (_run, paths) => paths, isAlive: async () => false,
  agent: async (run, node, _prompt, signal) => {
    await Bun.sleep(1200); signal.throwIfAborted(); workflowClock += fixture.workflow.stepDurationMs;
    if (node.resultKind === 'code') workflowRevision++;
    return { text: node.resultKind === 'review' ? fixture.workflow.results[run.attempts.filter(a => a.nodeId === node.id).length === 1 ? 'review_changes' : 'review_approved'] : fixture.workflow.results[node.resultKind === 'code' ? 'build' : 'plan'], files: [] };
  },
  publish: async () => ({ text: 'Fixture publication confirmed.', files: [], publication: fixture.workflow.publication }),
});
workflowRunner.save(fixture.workflow.definition);
const workflowApp = new Hono(); registerWorkflowRoutes(workflowApp, workflowRunner, workflowStore, '/fixture-only');
const recent = new UsageStore(":memory:");
for (const session of fixture.recent_sessions.sessions) recent.upsertSession(session);
const build = join(root, "engine/src/client/dist");
const requests: string[] = [];
const clock = `<script>const OriginalDate = Date; window.Date = class extends OriginalDate { constructor(...args) { super(...(args.length ? args : [${fixture.board.generated_at}])); } static now() { return ${fixture.board.generated_at}; } }; window.kliprunCardPriorities = ${JSON.stringify(fixture.card_priorities)}; window.kliprunPreferences = { detailTab: "agent-text", reduceMotion: true }; window.webkit = { messageHandlers: { desktopAction: {postMessage(){}}, sessionSelected: {postMessage(){}} } };</script>`;
// Seed the fixture as a returning user, preserving later edits and reloads.
const filesSeed = `<script>
if (!localStorage.getItem("kliprun.git.repository")) localStorage.setItem("kliprun.git.repository", ${JSON.stringify(fixture.git.status.root)});
if (!localStorage.getItem("kliprun.git.workspace")) localStorage.setItem("kliprun.git.workspace", ${JSON.stringify(JSON.stringify({
  version: 1, folders: { recent: fixture.git.repositories, pinned: [] },
  repositories: { [fixture.git.status.root]: { tab: "changes" } },
}))});
</script>`;
const server = Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.KLIPRUN_PREVIEW_PORT ?? 18796), idleTimeout: 0, async fetch(request) {
  const url = new URL(request.url), path = url.pathname;
  if (path === "/__preview/requests") return Response.json(requests);
  if (path === "/__preview/git-diff-examples") return Response.json(fixture.git.diff_examples);
  if (path.startsWith("/api/")) requests.push(path+url.search);
  if (path.startsWith('/api/orchestrator')) {
    const data = fixture.orchestrator;
    if (path === '/api/orchestrator') return Response.json({tasks:data.tasks,selection:data.selection});
    if (path === '/api/orchestrator/models') return Response.json(data.models);
    if (path === '/api/orchestrator/selection') return Response.json({ok:true});
    if (path.endsWith('/files')) return Response.json({files:Object.keys(data.files)});
    const file = path.split('/files/')[1];
    if (file && Object.hasOwn(data.files,file) && request.method === 'GET') return Response.json({text:data.files[file]});
    return Response.json({error:'Unavailable in the fixture preview.'},{status:409});
  }
  if (path === '/api/workflows/models') return Response.json({ models: { codex: ['demo-codex'], opencode: ['demo/model'], claude: ['demo-claude'] } });
  if (path === '/api/workflows/workspace') return Response.json({ directory: url.searchParams.get('directory'), git: { ...fixture.git.status, branch: fixture.workflow.definition.branch, files: [] } });

  if (path.startsWith('/api/workflows')) return workflowApp.fetch(request);
  if (path === "/api/git/folder") return Response.json({ root: url.searchParams.get("directory"), repository: true });
  if (path === "/api/git/repositories") return Response.json({ repositories: fixture.git.repositories });
  if (path === "/api/git/status") return Response.json({ ...fixture.git.status, root: url.searchParams.get("directory") ?? fixture.git.status.root });
  if (path === "/api/git/files") {
    const prefix = url.searchParams.get("path"), ignored = Object.keys(fixture.git.ignored_files ?? {}), search = url.searchParams.get("search")?.normalize("NFKC").toLowerCase();
    const names = [...new Set([...Object.keys(fixture.git.text_files), ...ignored])].filter(name => !prefix || name.startsWith(`${prefix}/`));
    const entries = search ? names.filter(name => name.normalize("NFKC").toLowerCase().includes(search) && (url.searchParams.get("includeIgnored") !== "false" || !ignored.includes(name)))
      : [...new Set(names.map(name => `${prefix ? `${prefix}/` : ""}${name.slice(prefix ? prefix.length + 1 : 0).split("/")[0]}`))];
    entries.sort();
    const offset = Number(url.searchParams.get("offset") ?? 0), page = entries.slice(offset, offset + 500);
    const directories = search ? [] : page.filter(name => names.some(file => file.startsWith(`${name}/`)));
    const files = page.filter(name => !directories.includes(name));
    const ignoredEntries = page.filter(name => ignored.includes(name) || directories.includes(name) && names.filter(file => file.startsWith(`${name}/`)).every(file => ignored.includes(file)));
    return Response.json({ root: url.searchParams.get("directory"), files, directories, ignored: ignoredEntries, ...(entries.length > offset + 500 ? { nextOffset: offset + 500 } : {}), truncated: false });
  }
  if (path === "/api/git/file-base") {
    const name = url.searchParams.get("path") ?? "";
    return Response.json(Object.hasOwn(fixture.git.ignored_files ?? {}, name) ? { content: null, notice: "Ignored by Git" } : { content: fixture.git.file_baselines?.[name] ?? fixture.git.text_files[name] ?? "" });
  }
  if (path === "/api/git/file") {
    if (request.method !== "GET") return Response.json({ error: "Fixture preview: files are not modified." }, { status: 409 });
    const name = url.searchParams.get("path") ?? "", content = fixture.git.text_files[name] ?? fixture.git.ignored_files?.[name];
    return content === undefined ? Response.json({ error: "Unknown demo file." }, { status: 404 })
      : Response.json({ root: url.searchParams.get("directory"), path: name, content, revision: "demo-revision-1" });
  }
  if (path === "/api/git/history") return Response.json(fixture.git.history);
  if (path === "/api/git/commit") return Response.json(fixture.git.commits[url.searchParams.get("revision") ?? ""] ?? { error: "Unknown demo commit" });
  if (path === "/api/git/diff") return Response.json(fixture.git.diffs[url.searchParams.get("path") ?? ""] ?? { patch: "", binary: false, truncated: false });
  if (path === "/api/git/action" || path === "/api/git/init") return Response.json({ error: "Fixture preview: repositories are not modified." }, { status: 409 });
  if (path === "/api/session-catalog") {
    const catalog = buildSessionCatalog(fixture.statistics_dataset);
    const byId = new Map(catalog.sessions.map(s => [s.id, s]));
    return Response.json({ observed_at: catalog.observed_at, sessions: fixture.recent_sessions.sessions.map(s => ({ ...s, running_ms: byId.get(s.id)?.running_ms ?? null, top_model: byId.get(s.id)?.top_model ?? null, top_model_ms: byId.get(s.id)?.top_model_ms ?? null })) });
  }
  if (path === "/api/board") return Response.json(fixture.board);
  if (path === "/api/recent-sessions") {
    try { return Response.json(recent.recentSessions(parseRecentSessionsQuery(url))); }
    catch { return Response.json({ error: "Invalid session history filters" }, { status: 400 }); }
  }
  if (path === "/api/stats") return Response.json(buildDashboard(fixture.statistics_dataset, parseStatsFilters(url, fixture.board.generated_at), fixture.board.generated_at));
  if (path === "/api/stats/sessions") return Response.json(rankSessions(fixture.statistics_dataset, parseStatsFilters(url, fixture.board.generated_at), url.searchParams.get("sort") ?? "tokens", Number(url.searchParams.get("page") ?? 1), Number(url.searchParams.get("limit") ?? 50)));
  if (path.startsWith("/api/stats/session/")) return Response.json(buildSessionDetail(fixture.statistics_dataset, parseStatsFilters(url, fixture.board.generated_at), decodeURIComponent(path.split("/").at(-1)!)));
  if (path === "/api/stats/office-usage") return Response.json(fixture.office_usage);
  if (path.startsWith("/api/quota/")) return Response.json(fixture.quotas[path.split("/").at(-1)!]);
  if (path.startsWith("/api/session/")) return Response.json(fixture.details);
  if (path === "/api/stream") return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(": preview\n\n")); } }), {headers:{"Content-Type":"text/event-stream"}});
  if (path.startsWith("/__demo/")) {
    const name = path.slice("/__demo/".length);
    if (!["terminal-demo.html", "kanban-details.png"].includes(name)) return new Response("Not found", { status: 404 });
    return new Response(Bun.file(join(root, "docs/screenshots", name)));
  }
  const file = Bun.file(join(build, path));
  if (path !== "/" && await file.exists()) return new Response(file);
  const officeLayout = url.searchParams.get("office");
  const office = officeLayout && Object.hasOwn(OFFICE_LAYOUTS, officeLayout)
    ? `<script>window.kliprunOfficePreferences=${JSON.stringify({ layout: officeLayout, labels: true, links: true, animate: true })};</script>` : "";
  return new Response((await Bun.file(join(build, "index.html")).text()).replace("<head>", `<head>${clock}${filesSeed}${office}`), {headers:{"Content-Type":"text/html"}});
}});
console.log(`Fixture-only preview: ${server.url}`);
