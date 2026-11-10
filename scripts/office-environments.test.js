// Real Office UI against fictional sessions only; screenshots stay outside Git.
async (page, base = 'http://127.0.0.1:18858') => {
  const context = await page.context().browser().newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await context.newPage(), errors = [], external = [];
  p.setDefaultTimeout(5000);
  p.on('pageerror', error => errors.push(error.message));
  p.on('request', request => { if (!request.url().startsWith(base + '/')) external.push(request.url()); });
  const check = (value, message) => { if (!value) throw new Error(message); };
  const layouts = [['orbital', 'Orbital Station'], ['greenhouse', 'Greenhouse'], ['arcade', 'Neon Arcade'], ['factory', 'Soviet Factory'], ['horde', 'Golden Horde']];
  const choose = async (id, name) => {
    const button = p.getByRole('button', { name, exact: true });
    if (await button.isVisible()) await button.click();
    else await p.getByRole('combobox', { name: 'Office layout', exact: true }).selectOption(id);
    await p.getByRole('button', { name: 'Fit', exact: true }).click();
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  try {
    await p.goto(base + '/office?office=factory');
    await p.locator('[data-office-environment="factory"]').waitFor();
    await p.goto(base + '/office');
    await p.getByTestId('office-page').waitFor();
    const usage = p.getByRole('button', { name: 'Hide usage details', exact: true });
    if (await usage.isVisible()) await usage.click();
    check(await p.locator('.office-layout-picker option').count() === 8, 'Eight offices including existing layouts');
    for (const [id, name] of layouts) {
      await choose(id, name);
      check(await p.locator(`[data-office-environment="${id}"]`).count() === 1, `Own environment ${id}`);
      check(await p.locator('.office-resident').count() === 6, `Coworkers retained ${id}`);
      check(await p.locator('.office-page').getAttribute('data-layout') === id, `Selected ${id}`);
      await p.reload(); await p.locator(`[data-office-environment="${id}"]`).waitFor();
      await p.getByRole('button', { name: 'Zoom in', exact: true }).click();
      check(+(await p.locator('.office-world').getAttribute('data-zoom')) > 1, `Zoom ${id}`);
      await p.getByRole('button', { name: 'Fit', exact: true }).click();
      for (const [width, height] of [[1440, 1000], [980, 660], [520, 660], [520, 330]]) {
        await p.setViewportSize({ width, height });
        await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No page overflow ${id} ${width}`);
        check(await p.locator('.office-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth), `Picker fits ${id} ${width}`);
        check(await p.locator('.office-world').evaluate(svg => { const r = svg.getBoundingClientRect(); return r.width > 100 && r.height > 0; }), `Stage visible ${id} ${width}`);
        if (width === 1440 || width === 520 && height === 660) await p.screenshot({ path: `/private/tmp/kliprun-office-${id}-${width}.png`, animations: 'disabled' });
      }
      await p.setViewportSize({ width: 1440, height: 1000 });
    }
    await p.evaluate(() => { window.kliprunPreferences.reduceMotion = false; window.dispatchEvent(new Event('kliprun:preferences')); });
    await p.waitForFunction(() => !document.querySelector('.office-page').classList.contains('office-quiet'));
    await p.getByRole('button', { name: 'Office settings', exact: true }).click();
    await p.getByRole('checkbox', { name: 'Name tags', exact: true }).uncheck();
    await p.getByRole('checkbox', { name: 'Walking and animations', exact: true }).uncheck();
    await p.getByRole('button', { name: 'Close Office panel', exact: true }).click();
    check(await p.locator('.office-hide-labels').count() === 1, 'Name-tag choice retained');
    check(await p.locator('.office-page.office-quiet').count() === 1, 'Reduced motion respected');
    check(await p.locator('.office-flame').evaluate(el => getComputedStyle(el).animationName === 'none'), 'Campfire animation stops with animation preference');
    check(!errors.length && !external.length, JSON.stringify({ errors, external }));
    return { passed: true, environments: layouts.map(([id]) => id), widths: [1440, 980, 520], errors, externalRequests: external.length };
  } finally { await context.close(); }
}
