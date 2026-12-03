// Playwright callback against the fixture-only preview; verifies that large session histories generate no workspace discovery.
async (page, base = "http://127.0.0.1:18796") => {
  const context = await page.context().browser().newContext(); page = await context.newPage(); page.setDefaultTimeout(5000);
  const response = await page.request.get(`${base}/api/session-catalog`);
  const seed = await response.json();
  const projects = Array.from({ length: 100 }, (_, index) => `/Users/demo/Projects/archives/${String(index).padStart(3, "0")}-${"project".repeat(19)}/worktrees/session`);
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const requests = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/git/")) requests.push(url);
  });
  const active = "/Users/demo/Projects/atlas";
  await context.addInitScript(({ active, projects }) => {
    window.kliprunGitRepository = active;
    window.kliprunGitWorkspace = { version: 1, folders: { recent: [active, "/Users/demo/Projects/aurora"], pinned: projects },
      repositories: { [active]: { tab: "changes" } } };
  }, { active, projects });
  await page.route(`${base}/api/session-catalog`, route => route.fulfill({ json: { ...seed, sessions: [...seed.sessions, ...projects.map((directory, i) => ({ ...seed.sessions[0], id: `ses_demo_discovery_${i}`, directory }))] } }));
  try {
    await page.setViewportSize({ width: 1440, height: 900 }); await page.goto(`${base}/git`);
    await page.locator('.git-file-select[title="src/api/search.ts"]').waitFor();
    await page.getByRole("button", { name: "Recent", exact: true }).click();
    assert(await page.getByRole("option").count() === 2, "Session folders appeared in Recent");
    await page.keyboard.press("Escape");
    assert(await page.locator(".files-pin").count() === 0, "Hidden pins still created toolbar buttons");
    await page.getByRole("button", { name: "Pinned", exact: true }).click();
    await page.getByRole("searchbox", { name: "Search folders" }).fill(projects.at(-1));
    assert(await page.getByRole("option").count() === 1, "A pinned folder outside Recent could not be found");
    assert(requests.every(url => url.pathname !== "/api/git/repositories" && url.searchParams.get("directory") === active), "Files loaded an inactive folder");
    return { sessionDirectories: projects.length, pins: projects.length, inactiveFolderRequests: 0 };

  } finally { await context.close(); }
}
