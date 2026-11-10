async (page, base = "http://127.0.0.1:18857") => {
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 900 } });
  const p = await context.newPage(), errors = [];
  p.setDefaultTimeout(5000);
  p.on('pageerror', error => errors.push(error.message));
  const check = (value, message) => { if (!value) throw new Error(message); };
  const click = name => p.getByRole('button', { name, exact: true }).click();
  const view = name => p.locator('.sw-sidebar button').filter({ has: p.locator('span', { hasText: name }) }).click();
  const card = id => p.getByTestId(`card-${id}`);
  async function create(name) {
    await click('New project'); await p.getByLabel('Project name', { exact: true }).fill(name); await click('Create project');
  }
  try {
    await p.goto(`${base}/sessions`);
    await create('Research');
    await click('New group'); await p.getByLabel('Group name', { exact: true }).fill('Reading'); await click('Create group');
    await view('All sessions');
    await click('Move Implement search API'); await p.getByRole('menuitemradio', { name: 'Reading', exact: true }).click();
    await view('Research');
    await click('Rename project');
    check(await p.getByLabel('Project name', { exact: true }).inputValue() === 'Research', 'Rename prefilled');
    await p.getByLabel('Project name', { exact: true }).fill('Discard'); await p.keyboard.press('Escape');
    check(await p.locator('.sw-title h1').innerText() === 'Research', 'Cancel keeps name');
    await create('Work'); await view('Research');
    await click('Rename project'); await p.getByLabel('Project name', { exact: true }).fill('work'); await click('Save');
    check(await p.getByRole('dialog').getByRole('alert').count() === 1, 'Duplicate rejected');
    await p.getByLabel('Project name', { exact: true }).fill('Мой проект');
    await p.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) { if (key === 'kliprun.sessionWorkspace') throw new Error('Storage is full.'); return setItem.call(this, key, value); };
      window.restoreWorkspaceStorage = () => { Storage.prototype.setItem = setItem; };
    });
    await click('Save');
    check(await p.getByRole('dialog').getByRole('alert').count() === 1, 'Save failure visible inside rename dialog');
    check(await p.locator('.sw-title h1').innerText() === 'Research', 'Failed rename keeps project');
    await p.evaluate(() => window.restoreWorkspaceStorage()); await click('Save');
    check(await p.locator('.sw-title h1').innerText() === 'Мой проект', 'Project renamed');
    check(await p.locator('.sw-section').filter({ hasText: 'Reading' }).getByText('Implement search API', { exact: true }).count() === 1, 'Group assignment retained');
    await p.keyboard.press('Control+2'); await card('ses_demo_search').waitFor();
    check(await card('ses_demo_search').getByTestId('card-project').first().innerText() === 'Мой проект', 'Project on parent');
    check(await card('ses_demo_checks').getByTestId('card-project').innerText() === 'Мой проект', 'Helper inherits project');
    check(await card('ses_demo_review').getByTestId('card-project').innerText() === 'No project', 'Unassigned card');
    await click('Hide Implement search API');
    check(await card('ses_demo_search').count() === 0 && await card('ses_demo_checks').count() === 0, 'Parent and helper hidden');
    check(await p.getByTestId('column-count-running').innerText() === '1', 'Visible count');
    check(await p.getByRole('button', { name: 'Hidden (1)', exact: true }).count() === 1, 'One hidden family');
    await p.keyboard.press('Control+3'); await p.getByTestId('office-page').waitFor();
    check(await p.getByLabel('Find coworker', { exact: true }).locator('option').filter({ hasText: 'Implement search API' }).count() === 0, 'Parent absent from Office');
    check(await p.getByLabel('Find coworker', { exact: true }).locator('option').filter({ hasText: 'Run integration checks' }).count() === 0, 'Helper absent from Office');
    await p.reload(); await p.getByTestId('office-page').waitFor();
    check(await p.getByLabel('Find coworker', { exact: true }).locator('option').filter({ hasText: 'Implement search API' }).count() === 0, 'Hidden persists');
    await p.keyboard.press('Control+1'); await view('Мой проект');
    check(await p.getByRole('button', { name: 'Open session: Implement search API', exact: true }).isVisible(), 'Hidden remains in Sessions');
    await p.keyboard.press('Control+2');
    for (const width of [1440, 600]) {
      await p.setViewportSize({ width, height: 850 });
      await click('Hidden (1)');
      const dialog = p.getByRole('dialog', { name: 'Hidden cards' });
      check(await dialog.isVisible(), 'Restore dialog visible');
      check((await dialog.innerText()).includes('Мой проект'), 'Hidden card project label');
      check(await dialog.evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), `Dialog fits ${width}`);
      await p.screenshot({ path: `/private/tmp/kliprun-hidden-cards-${width}.png` });
      await p.keyboard.press('Escape');
    }
    await click('Hidden (1)'); await click('Restore Implement search API');
    await click('Close hidden cards');
    check(await card('ses_demo_search').isVisible() && await card('ses_demo_checks').isVisible(), 'Restore family');
    await click('Hide Run integration checks');
    check(await card('ses_demo_search').isVisible() && await card('ses_demo_checks').count() === 0, 'Hide helper only');
    await click('Hide Implement search API');
    await click('Hidden (2)'); await click('Restore Implement search API'); await click('Close hidden cards');
    check(await card('ses_demo_search').isVisible() && await card('ses_demo_checks').count() === 0, 'Restoring parent retains separately hidden helper');
    await click('Hidden (1)'); await click('Restore Run integration checks'); await click('Close hidden cards');
    await p.keyboard.press('Control+3'); await p.getByTestId('office-page').waitFor();
    check(await p.getByLabel('Find coworker', { exact: true }).locator('option').filter({ hasText: 'Run integration checks' }).count() === 1, 'Restored helper in Office');
    await p.keyboard.press('Control+2');
    check(await card('ses_demo_search').getByTestId('card-project').first().innerText() === 'Мой проект', 'Project retained after restoring');
    for (const theme of ['graphite', 'daybreak']) for (const width of [1440, 600]) {
      await p.setViewportSize({ width, height: 900 });
      await p.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Page fits ${theme} ${width}`);
      check(await p.getByTestId('card-project').evaluateAll(elements => elements.every(el => el.scrollWidth <= el.clientWidth)), `Project labels fit ${theme} ${width}`);
      await p.screenshot({ path: `/private/tmp/kliprun-kanban-project-${theme}-${width}.png`, animations: 'disabled' });
    }
    await p.keyboard.press('Control+1'); await view('Мой проект');
    for (const width of [1440, 600]) {
      await p.setViewportSize({ width, height: 850 });
      await click('Rename project');
      check(await p.getByRole('dialog').evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), `Rename fits ${width}`);
      await p.screenshot({ path: `/private/tmp/kliprun-project-rename-${width}.png`, animations: 'disabled' });
      await click('Cancel');
    }
    await p.setViewportSize({ width: 1440, height: 900 });
    await view('All sessions'); await click('Open session: Investigate flaky tests');
    await p.keyboard.press('Control+2'); await p.getByTestId('details-panel').waitFor();
    await click('Hide Implement search API');
    check(await p.getByTestId('details-panel').count() === 1, 'Hiding another card keeps historical session details');
    await click('Hidden (1)'); await click('Restore Implement search API'); await click('Close hidden cards');
    await card('ses_demo_search').getByRole('button', { name: 'Implement search API', exact: true }).click();
    await click('Hide Implement search API');
    check(await p.getByTestId('details-panel').count() === 0, 'Hiding selected card closes its details');
    await click('Hidden (1)'); await click('Restore Implement search API'); await click('Close hidden cards');
    await p.evaluate(() => { Storage.prototype.setItem = function() { throw new Error('Storage is full.'); }; });
    await click('Hide Implement search API');
    check(await card('ses_demo_search').isVisible() && await p.getByRole('alert').count() === 1, 'Failed hide keeps card and reports error');
    check(!errors.length, errors.join('\n'));
    return { passed: true, layouts: [1440, 600], errors };
  } finally { await context.close(); }
}
