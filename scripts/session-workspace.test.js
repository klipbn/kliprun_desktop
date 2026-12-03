async (page, base = "http://127.0.0.1:18839") => {
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 } });
  const p = await context.newPage(), errors = [];
  p.on('pageerror', error => errors.push(error.message));
  const check = (value, message) => { if (!value) throw new Error(message); };
  const click = name => p.getByRole('button', { name, exact: true }).click();
  const row = title => p.locator('.sw-row').filter({ has: p.getByRole('button', { name: `Open session: ${title}`, exact: true }) });
  const section = name => p.locator('.sw-section').filter({ has: p.locator('.sw-section-heading span', { hasText: new RegExp(`^${name}$`) }) });
  const view = name => p.locator('.sw-sidebar button').filter({ has: p.locator('span', { hasText: new RegExp(`^${name}$`) }) }).click();
  async function create(kind, name) {
    await click(`New ${kind}`); await p.getByLabel(`${kind === 'group' ? 'Group' : 'Project'} name`, { exact: true }).fill(name); await click(`Create ${kind}`);
  }
  try {
    await p.goto(`${base}/sessions`);
    await p.getByRole('button', { name: 'New project', exact: true }).waitFor();
    await p.waitForFunction(() => document.querySelectorAll('.sw-row').length === 7);
    check(await p.locator('.sw-section-heading').count() === 0, 'All sessions is flat');
    check(await p.getByLabel('Group sessions by', { exact: true }).count() === 0, 'No grouping control in All sessions');
    check((await p.locator('.sw-sidebar>button span').allTextContents()).join('|') === 'All sessions|No project', 'Sidebar views');
    check(await p.getByRole('button', { name: /^Favorite / }).count() === 0, 'No favorite buttons');
    const catalog = await (await p.request.get(`${base}/api/session-catalog`)).json();
    const expectedTitles = catalog.sessions.slice().sort((a,b) => b.updated_at-a.updated_at || a.id.localeCompare(b.id)).map(s=>s.title);
    const titles = () => p.locator('.sw-session-title>span').allTextContents();
    check(JSON.stringify(await titles()) === JSON.stringify(expectedTitles), 'All sessions newest first');
    await view('No project'); check(await p.locator('.sw-row').count() === 7, 'Initially unassigned');
    check(await p.locator('.sw-section-heading').count() === 0, 'No project is flat');
    await view('All sessions');
    const text = await row('Implement search API').innerText();
    check(text.includes('10h 59m') && !text.includes('42%') && !text.includes('glm-5.3'), 'Worked without context or model');
    check((await p.locator('.sw-column-labels').innerText()).replace(/\s+/g, ' ').trim() === 'Session Project Worked Updated', 'Session columns');
    check(await p.locator('.sw-updated').evaluateAll(times => times.every(time => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(time.textContent))), 'Complete update timestamps');
    await create('project', 'aurora'); await create('group', 'Research'); await create('group', 'Work');
    await click('New group'); await p.getByLabel('Group name', { exact: true }).fill('research'); await click('Create group');
    check(await p.getByRole('alert').count() === 1, 'Duplicate group rejected'); await click('Cancel');
    await view('All sessions');
    for (const title of ['Review database migration', 'Investigate flaky tests', 'Refine onboarding UI', 'Draft release notes']) await p.getByRole('checkbox', { name: `Select ${title}`, exact: true }).check();
    await click('Move to…'); check(await p.getByRole('dialog').count() === 0, 'Move opens a menu, not a window');
    check(await p.getByRole('menu', { name: 'Move 4 sessions to' }).isVisible(), 'Batch move menu');
    await p.getByRole('menuitemradio', { name: 'aurora', exact: true }).click();
    await view('aurora'); check(await section('Uncategorized').locator('.sw-row').count() === 4, 'Project assignment');
    for (const title of ['Review database migration', 'Investigate flaky tests']) await p.getByRole('checkbox', { name: `Select ${title}`, exact: true }).check();
    await click('Move to…'); check(await p.getByRole('menuitemradio', { name: 'aurora', exact: true }).getAttribute('aria-checked') === 'true', 'Current project marked');
    await p.getByRole('menuitemradio', { name: 'Research', exact: true }).click();
    await row('Refine onboarding UI').dragTo(section('Work').locator('.sw-section-heading'));
    check(await section('Research').locator('.sw-row').count() === 2, 'Two research sessions');
    check(await section('Work').locator('.sw-row').count() === 1, 'One work session');
    check(await section('Uncategorized').locator('.sw-row').count() === 1, 'One uncategorized session');
    await click('Undo'); check(await section('Uncategorized').locator('.sw-row').count() === 2, 'Undo group move');
    await row('Refine onboarding UI').dragTo(section('Work').locator('.sw-section-heading')); await click('Dismiss notice');
    await section('Research').locator('.sw-section-heading').click(); check(!await row('Review database migration').isVisible(), 'Collapse');
    await section('Research').locator('.sw-section-heading').focus(); await p.keyboard.press('Enter'); check(await row('Review database migration').isVisible(), 'Keyboard expand');
    check(await p.getByRole('button', { name: /^Favorite/ }).count() === 0, 'Favorite controls removed');
    await p.reload(); await p.getByRole('button', { name: 'New project', exact: true }).waitFor();
    await view('aurora'); check(await section('Research').locator('.sw-row').count() === 2, 'Groups persist');
    await create('project', 'atlas'); await view('All sessions');
    await click('Move Implement search API'); await p.keyboard.press('Escape'); check(await p.getByRole('menu').count() === 0, 'Escape closes the move menu');
    check(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'Move Implement search API', 'Focus returns to the folder button');
    await click('Move Implement search API'); await p.getByRole('menuitemradio', { name: 'atlas', exact: true }).click(); await click('Dismiss notice');
    check(await row('Implement search API').locator('.sw-session-project').innerText() === 'atlas', 'Assigned project is visible in the session row');
    check(await row('Review database migration').locator('.sw-session-project').innerText() === 'aurora', 'Each row shows its own project');
    check(JSON.stringify(await titles()) === JSON.stringify(expectedTitles), 'Assignments do not reorder All sessions');
    check(await p.locator('.sw-section-heading').count() === 0, 'No project headers in All sessions');
    await view('No project');
    check(await p.locator('.sw-row').count() === 2, 'No project filters assigned sessions');
    check(await p.getByLabel('Group sessions by', { exact: true }).count() === 0, 'No grouping in No project');
    const expectedUnassigned = catalog.sessions.filter(s => !['Implement search API','Review database migration','Investigate flaky tests','Refine onboarding UI','Draft release notes'].includes(s.title)).sort((a,b)=>b.updated_at-a.updated_at || a.id.localeCompare(b.id)).map(s=>s.title);
    check(JSON.stringify(await titles()) === JSON.stringify(expectedUnassigned), 'No project newest first');
    for (const name of ['All sessions', 'No project']) {
      await view(name);
      for (const width of [1440, 600]) {
        await p.setViewportSize({width,height:850});
        check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), `${name} page width ${width}`);
        check(await p.locator('.sw-list').evaluate(el=>el.scrollWidth<=el.clientWidth), `${name} list width ${width}`);
        check(await p.locator('.sw-section-heading').count()===0, `${name} stays flat at ${width}`);
        if (name === 'All sessions') {
          const project = row('Implement search API').locator('.sw-session-project');
          check(await project.isVisible() && await project.innerText() === 'atlas', `Project visible at ${width}`);
          await p.screenshot({path:`/private/tmp/kliprun-session-project-${width}.png`});
        }
      }
    }
    await p.screenshot({path:'/private/tmp/kliprun-sessions-no-project-small.png'});
    await p.setViewportSize({width:1440,height:900});
    for (const title of expectedUnassigned) await p.getByRole('checkbox', {name:`Select ${title}`,exact:true}).check();
    await click('Move to…'); await p.getByRole('menuitemradio', {name:'atlas',exact:true}).click();
    check(await p.getByText('No sessions without a project', {exact:true}).isVisible(), 'No project empty state');
    await click('Undo'); check(await p.locator('.sw-row').count()===2, 'Undo repopulates No project');
    await view('atlas');
    await row('Implement search API').dragTo(p.locator('.sw-sidebar>button').filter({hasText:'No project'}));
    await view('No project'); check(await p.locator('.sw-row').count() === 3, 'Drop on No project removes assignment');
    await click('Undo'); check(await p.locator('.sw-row').count() === 2, 'Undo restores project assignment');
    await view('All sessions');
    await p.getByLabel('Search sessions', { exact: true }).fill('cache'); check(await p.locator('.sw-row').count() === 1, 'Search');
    await p.getByLabel('Session agent', { exact: true }).selectOption('opencode'); check(await p.getByText('No matching sessions', {exact:true}).isVisible(), 'Empty filter'); await click('Clear filters');
    for (const [i,path] of ['/sessions','/','/orchestrator','/office','/git','/usage','/stats'].entries()) {
      await p.keyboard.press(`Control+${i+1}`); await p.waitForFunction(expected=>location.pathname===expected,path);
    }
    await p.keyboard.press('Control+2'); check(await p.locator('aside[aria-label="Recent sessions"]').count() === 0, 'Kanban sidebar removed');
    await p.keyboard.press('Control+1'); await p.getByRole('button',{name:'New project',exact:true}).waitFor();
    await click('Keyboard shortcuts'); check((await p.getByRole('dialog').innerText()).includes('⌃ 6'), 'Shortcut help'); await click('Close keyboard shortcuts');
    await view('aurora');
    for (const width of [1440,980,700,600]) {
      await p.setViewportSize({width,height:850});
      check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), `Page width ${width}`);
      check(await p.locator('.sw-list').evaluate(el=>el.scrollWidth<=el.clientWidth), `List width ${width}`);
      check(await row('Review database migration').locator('.sw-updated').isVisible(), `Updated visible at ${width}`);
      await click('Open session: Review database migration');
      check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), `Details width ${width}`);
      await click('Close details');
      await click('Move Review database migration');
      check(await p.getByRole('menu').evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), `Move menu fits ${width}`);
      await p.keyboard.press('Escape'); await click('New group');
      check(await p.getByRole('dialog').evaluate(el=>el.getBoundingClientRect().right<=innerWidth), `Dialog width ${width}`); await click('Cancel');
    }
    await p.screenshot({path:'/private/tmp/kliprun-sessions-small.png'}); await p.setViewportSize({width:1440,height:900});
    await p.screenshot({path:'/private/tmp/kliprun-sessions-groups.png'}); await view('All sessions'); await p.screenshot({path:'/private/tmp/kliprun-sessions-all.png'});
    const original = await (await p.request.get(`${base}/api/session-catalog`)).json();
    const extended = {...original,sessions:[...original.sessions,...Array.from({length:205},(_,i)=>({...original.sessions[0],id:`ses_demo_extra_${i}`,title:`Fictional archive ${i}`,directory:'/Users/demo/Projects/archive',updated_at:i}))]};
    await p.route('**/api/session-catalog',route=>route.fulfill({json:extended})); await p.reload(); await p.getByRole('button',{name:'Next sessions',exact:true}).waitFor();
    check(await p.locator('.sw-row').count()===100,'Bounded rendering');
    await p.getByLabel('Search sessions',{exact:true}).fill('Fictional archive 204'); check(await p.locator('.sw-row').count()===1,'Search beyond first page');
    await view('No project'); check(await row('Fictional archive 204').isVisible(),'No project search beyond first page');
    await p.getByLabel('Search sessions',{exact:true}).fill('');
    check(await p.locator('.sw-row').count()===100,'No project paginated');
    await click('Next sessions'); check(await p.locator('.sw-row').count()===100,'No project next page');
    await p.getByLabel('Search sessions',{exact:true}).fill('Fictional archive 0');
    check(await row('Fictional archive 0').isVisible(),'No project search resets pagination');
    await p.unroute('**/api/session-catalog'); await p.route('**/api/session-catalog',route=>route.fulfill({status:503,json:{error:'Unavailable'}}));
    await p.reload(); await p.getByRole('button',{name:'Retry',exact:true}).waitFor(); check((await p.locator('.sw-sidebar').innerText()).includes('aurora'),'Failure preserves organization');
    await p.unroute('**/api/session-catalog');
    await p.reload();
    const projects = p.locator('#sw-projects button span');
    const project = name => p.locator('#sw-projects button').filter({ has: p.getByText(name, { exact: true }) });
    await p.setViewportSize({ width: 1440, height: 900 });
    await project('atlas').dragTo(project('aurora'));
    check((await projects.allTextContents()).join('|') === 'atlas|aurora', 'Drag reorders projects');
    await project('atlas').press('Alt+ArrowDown');
    check((await projects.allTextContents()).join('|') === 'aurora|atlas', 'Keyboard reorders projects');
    check(await project('atlas').evaluate(el => document.activeElement === el), 'Keyboard reorder retains focus');
    await row('Implement search API').dragTo(project('aurora'));
    check(await row('Implement search API').locator('.sw-session-project').innerText() === 'aurora', 'Dropping a session still assigns it to the project');
    check((await projects.allTextContents()).join('|') === 'aurora|atlas', 'Session drop leaves project order intact');
    await click('Undo'); await click('Dismiss notice');
    await p.setViewportSize({ width: 420, height: 850 });
    await click('Rename project: aurora');
    const nameInput = p.getByLabel('Project name', { exact: true });
    check(await nameInput.inputValue() === 'aurora', 'Sidebar rename pre-fills the project name');
    await nameInput.fill('atlas'); await click('Save');
    check(await p.getByRole('alert').innerText() === 'This name is already in use.', 'Duplicate project name rejected');
    await nameInput.fill('Аврора'); await click('Save');
    check(await p.getByRole('heading', { name: 'All sessions', exact: true }).isVisible(), 'Sidebar rename keeps the current view');
    await project('Аврора').press('Alt+ArrowDown');
    await p.reload();
    await project('Аврора').waitFor();
    check((await projects.allTextContents()).join('|') === 'atlas|Аврора', 'Project order and name survive reload');
    check(await p.locator('#sw-projects').evaluate(el => el.scrollWidth <= el.clientWidth), 'Project controls fit the narrow sidebar');
    await view('Аврора');
    check(await section('Research').locator('.sw-row').count() === 2, 'Renamed project retains its groups and sessions');
    check(!errors.length,errors.join('\n')); return {passed:true,checks:'Groups, session moves, project reorder and rename, persistence, filters, navigation, responsive layouts, pagination, catalog failure',errors};
  } finally {await context.close();}
}
