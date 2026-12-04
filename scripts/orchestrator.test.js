// Fixture-only Playwright callback. Supply a gallery path to refresh the Orchestrator gallery.
async (page, base, gallery) => {
  const errors = [];
  const fixture = await (await page.request.get(base+'/api/orchestrator')).json();
  const sample = fixture.tasks.find(t=>t.title==='Add keyboard navigation');
  page.on('pageerror', (error) => errors.push(error.message));
  for (const [width, height] of [
    [1440, 900],
    [900, 650],
    [500, 660],
  ]) {
    for (const theme of ['graphite', 'daybreak']) {
      await page.setViewportSize({ width, height });
      await page.goto(base + '/orchestrator');
      await page.evaluate((theme) => {
        window.kliprunPreferences = { theme, reduceMotion: true };
        window.dispatchEvent(new Event('kliprun:preferences'));
      }, theme);
      const card = page.getByRole('article', { name: 'Add keyboard navigation' });
      await card.waitFor();
      if ((await page.locator('.orch-column').count()) !== 5) throw Error('Five stage columns expected.');
      await page.screenshot({ path: '/private/tmp/orchestrator-' + width + '-' + theme + '.png' });
      if (gallery && width === 1440 && theme === 'graphite') await page.screenshot({ path: gallery + '/orchestrator.png', animations: 'disabled' });
      await card.click();
      await page.getByRole('button', { name: 'Files', exact: true }).last().click();
      await page.getByRole('heading', { name: 'Keyboard navigation', exact: true }).waitFor();
      if (gallery && width === 1440 && theme === 'graphite')
        await page.screenshot({ path: gallery + '/orchestrator-details.png', animations: 'disabled' });
      await page.getByRole('navigation', { name: 'Task details' }).getByRole('button', { name: 'Settings' }).click();
      const planModel = page.getByRole('button', { name: 'Plan model', exact: true });
      if (!(await planModel.isDisabled()) || (await planModel.innerText()).trim() !== 'demo-plan')
        throw Error('Plan settings did not preserve the locked model');
      const editModel = page.getByRole('button', { name: 'Implementation model', exact: true });
      await editModel.click();
      await page.getByRole('option', { name: 'demo-code', selected: true, exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Close details' }).click();
      await page.getByRole('button', { name: 'New task' }).click();
      await page.getByLabel('Title', { exact: true }).fill(sample.title);
      await page.getByLabel('Description',{exact:true}).fill(sample.description);
      const dialog = page.getByRole('dialog', { name: 'New task' });
      const folder = dialog.getByRole('button', { name: 'Working folder', exact: true });
      if ((await folder.innerText()).trim() !== 'Select a folder') throw Error('Working folder must not be preselected');
      await folder.click();
      await page
        .getByRole('listbox', { name: 'Working folder choices' })
        .getByRole('option')
        .filter({ hasNotText: 'Select a folder' })
        .first()
        .click();
      const agent = dialog.getByLabel('Implementation agent', { exact: true });
      const model = dialog.getByRole('button', { name: 'Implementation model', exact: true });
      for (const source of ['claude', 'antigravity', 'opencode', 'codex']) await agent.selectOption(source);
      await model.click();
      await dialog.getByRole('option', { name: 'demo-code', exact: true }).click();
      await model.click();
      const current = dialog.getByRole('option', { name: 'demo-code', exact: true, selected: true });
      await current.waitFor();
      if (width === 1440 && theme === 'graphite')
        await page.screenshot({ path: (gallery || '/private/tmp') + '/orchestrator-new-task.png', animations: 'disabled' });
      if (
        await current.evaluate(
          (el) =>
            !el.contains(document.elementFromPoint(el.getBoundingClientRect().x + 10, el.getBoundingClientRect().y + 10)),
        )
      )
        throw Error('Modal covers model choices');
      await page.keyboard.press('Escape');
      if (!(await dialog.isVisible()) || (await model.getAttribute('aria-expanded')) !== 'false')
        throw Error('Escape should close only the picker');
      await agent.selectOption('opencode');
      if ((await model.innerText()).trim() !== 'OpenCode default') throw Error('Model did not follow the agent');
      const custom = 'fixture-provider/' + 'long-model-name-'.repeat(5) + 'custom';
      await model.click();
      await dialog.getByRole('combobox', { name: 'Search implementation model' }).fill(custom);
      await page.keyboard.press('Enter');
      if ((await model.innerText()).trim() !== custom || (await model.evaluate((el) => el.scrollWidth > el.clientWidth + 1)))
        throw Error('Chosen ID is clipped');
      await dialog.getByLabel('Implementation effort', { exact: true }).selectOption('high');
      if (await dialog.getByLabel('Plan effort', { exact: true }).isDisabled()) throw Error('Claude effort is unavailable');
      await dialog.getByRole('switch', { name: 'Enable Supervisor' }).check();
      await dialog.getByRole('button', { name: 'Supervisor model' }).click();
      await dialog.getByRole('option', { name: 'demo-code', exact: true }).click();
      await dialog.getByRole('switch', { name: 'Enable Review' }).uncheck();
      if (await dialog.getByRole('button', { name: 'Review model' }).count())
        throw Error('Disabled Review still exposes its model');
      const primary = dialog.getByRole('button', { name: 'Save & Start', exact: true });
      if (await primary.evaluate((el) => el.getBoundingClientRect().bottom > innerHeight))
        throw Error('Primary action is below the viewport');
      if (await dialog.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) throw Error('Form overflows horizontally');
      if (width === 1440) {
        let saved,
          starts = 0;
        await page.route('**/api/orchestrator/tasks', (route) => {
          saved = route.request().postDataJSON().task;
          return route.fulfill({ json: { ...saved, id: 'new-fixture' } });
        });
        await page.route('**/api/orchestrator/tasks/new-fixture/start', (route) => {
          starts++;
          return route.fulfill({ json: { ok: true } });
        });
        const start = theme === 'graphite';
        await (start ? primary : dialog.getByRole('button', { name: 'Save to To Do', exact: true })).click();
        await dialog.waitFor({ state: 'hidden' });
        if (starts !== Number(start)) throw Error('Incorrect start action');
        if (
          saved.stages.implementation.model !== custom ||
          saved.stages.implementation.effort !== 'high' ||
          !saved.directory ||
          saved.stages.review.enabled ||
          saved.supervisor.model !== 'demo-code'
        )
          throw Error('Saved setup differs from form');
        await page.unroute('**/api/orchestrator/tasks');
        await page.unroute('**/api/orchestrator/tasks/new-fixture/start');
      } else {
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      }
      await page.getByRole('searchbox', { name: 'Search tasks' }).fill('Restore panel');
      if ((await page.locator('.orch-card').count()) !== 1) throw Error('Task search failed.');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) throw Error('Page overflow at ' + width);
    }
  }
  await page.setViewportSize({width:1440,height:900});
  const views=page.getByRole('navigation', {name:'Views'});
  await views.waitFor();
  if (await views.getByRole('button',{name:'Workflow',exact:true}).count()) throw Error('Workflow is still in the navigation');
  await page.getByRole('button', {name:'New task',exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'New task'});
  await dialog.getByLabel('Title', {exact:true}).fill(sample.title);
  const before = await dialog.boundingBox();
  const move = async (x, y, dx, dy) => {
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, {steps: 5}); await page.mouse.up();
  };
  await move(before.x + 160, before.y + 22, -75, 42);
  const moved = await dialog.boundingBox();
  if (Math.abs(moved.x - before.x + 75) > 2 || Math.abs(moved.y - before.y - 42) > 2)
    throw Error('Dragging New task by its title bar must move the dialog');
  const grip = dialog.getByRole('button', {name:'Resize New task window'});
  const corner = await grip.boundingBox();
  await move(corner.x + corner.width / 2, corner.y + corner.height / 2, -240, -110);
  const smaller = await dialog.boundingBox();
  if (Math.abs(smaller.width - moved.width + 240) > 2 || Math.abs(smaller.height - moved.height + 110) > 2 ||
      Math.abs(smaller.x - moved.x) > 2 || Math.abs(smaller.y - moved.y) > 2)
    throw Error('Corner resize must keep the opposite corner anchored');
  const primary = dialog.getByRole('button', {name:'Save & Start', exact:true});
  if (!(await primary.evaluate(el => el.getBoundingClientRect().bottom <= el.closest('dialog').getBoundingClientRect().bottom)))
    throw Error('Resized dialog lost its save action');
  const smallCorner = await grip.boundingBox();
  await move(smallCorner.x + smallCorner.width / 2, smallCorner.y + smallCorner.height / 2, 340, 170);
  const larger = await dialog.boundingBox();
  if (larger.width <= before.width || larger.height <= before.height) throw Error('New task cannot grow beyond its default size');
  await page.setViewportSize({width: 500,height: 440});
  await page.waitForFunction(() => {
    const r = document.querySelector('dialog[open]').getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  });
  if (await dialog.getByLabel('Title', {exact:true}).inputValue() !== sample.title) throw Error('Moving the form lost its draft');
  await page.setViewportSize({width:1440,height:900});
  await grip.focus();
  await grip.press('ArrowRight');
  const wider = await dialog.boundingBox();
  if (wider.width <= 484) throw Error('Keyboard resize did not grow the window');
  await dialog.getByRole('button', {name:'Close dialog'}).click();
  await page.getByRole('button', {name:'New task', exact:true}).click();
  const reopened = await dialog.boundingBox();
  if (Math.abs(reopened.width - wider.width) > 2) throw Error('New task forgot its adjusted bounds');
  await dialog.getByRole('button', {name:'Cancel', exact:true}).click();
  if (errors.length) throw Error(errors.join('\n'));
}
