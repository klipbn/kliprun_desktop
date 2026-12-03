// Fixture-only regression for Files selection, folder pins and in-place initialization.
async (page, base = "http://127.0.0.1:18796") => {
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage(); page.setDefaultTimeout(6000);
  const atlas = "/Users/demo/Projects/atlas", notes = "/Users/demo/Projects/notes";
  const errors = [], requests = [], initializations = [];
  let initialized = false;
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", request => { const url = new URL(request.url()); if (url.pathname.startsWith("/api/git/")) requests.push(url); });
  await page.route("**/api/git/folder?*", route => {
    const path = new URL(route.request().url()).searchParams.get("directory");
    return route.fulfill({ json: { root: path, repository: path !== notes || initialized } });
  });
  await page.route("**/api/git/init", route => {
    initializations.push(route.request().postDataJSON()); initialized = true;
    return route.fulfill({ json: { root: notes, repository: true } });
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const open = async path => {
    await page.evaluate(value => window.dispatchEvent(new CustomEvent("kliprun:repository", { detail: value })), path);
    await active(path);
  };
  const active = path => page.waitForFunction(p => document.querySelector(".files-open")?.title === p, path);
  try {
    await page.goto(base + "/");
    await page.evaluate(() => { localStorage.removeItem("kliprun.git.repository"); localStorage.removeItem("kliprun.git.workspace"); });
    await page.getByTestId("git-button").click();
    await page.getByText("Open a folder", { exact: true }).waitFor();
    check(await button("Recent").isDisabled(), "First launch populated Recent from sessions");
    await open(atlas);
    await active(atlas);
    await button("Pin folder").click();
    await open(notes);
    await page.getByRole("treeitem", { name: "Open file README.md", exact: true }).click();
    await page.getByRole("textbox", { name: "Edit README.md", exact: true }).waitFor();
    check(!await page.getByRole("tab", { name: "History", exact: true }).count(), "Plain folder showed Git tabs");
    check(!requests.some(url => url.searchParams.get("directory") === notes && /\/(status|diff|file-base|history)$/.test(url.pathname)), "Plain folder loaded Git data");
    await button("Pin folder").click();
    for (const name of ["alpha", "beta"]) {
      await open("/Users/demo/Projects/" + name);
      await button("Pin folder").click();
    }
    await button("notes").click(); await active(notes);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("kliprun:terminal-selection", { detail: "ses_demo_review" })));
    await button("Initialize Git repository").waitFor();
    await page.getByTestId("kanban-button").click();
    await page.getByTestId("git-button").click(); await active(notes);
    const reloadRequests = requests.length;
    await page.evaluate(notes => {
      const saved = JSON.parse(localStorage.getItem("kliprun.git.workspace"));
      saved.repositories[notes].files.push({ path: "queries/projects.sql", pinned: true });
      localStorage.setItem("kliprun.git.workspace", JSON.stringify(saved));
    }, notes);
    await page.reload(); await active(notes);
    await page.getByRole("textbox", { name: "Edit README.md", exact: true }).waitFor();
    check((await page.locator(".files-pins .files-pin").count()) === 4, "Reload lost pinned folders");
    check(!requests.slice(reloadRequests).some(url => url.searchParams.get("directory") !== notes || url.searchParams.get("path") === "queries/projects.sql"), "Reload read an inactive folder or document");
    await page.setViewportSize({ width: 500, height: 700 });
    await button("Pinned").click();
    await page.getByRole("option").filter({ hasText: atlas }).click(); await active(atlas);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Pinned menu overflowed the window");
    await button("Recent").click(); await page.getByRole("option").filter({ hasText: notes }).click(); await active(notes);
    await button("Initialize Git repository").click();
    await page.getByRole("tab", { name: "History", exact: true }).waitFor();
    await page.getByRole("textbox", { name: "Edit README.md", exact: true }).waitFor();
    check(initializations.length === 1 && initializations[0].directory === notes, "Git init targeted another folder");
    await button("Unpin folder").click(); await button("Pin folder").waitFor();
    check(!requests.some(url => url.pathname === "/api/git/repositories"), "Files scanned session folders");
    check(!errors.length, errors.join(", "));
    return { restored: true, pins: true, smallMenu: true, sessionIndependent: true, plainFiles: true, gitInit: true };
  } finally { await context.close(); }
}
