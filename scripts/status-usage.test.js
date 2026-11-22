// Playwright callback against docs/screenshots/preview.ts; fixture data only.
async (page, base = 'http://127.0.0.1:18839') => {
  const check = (value, message) => { if (!value) throw new Error(message); };
  page.setDefaultTimeout(4000);
  await page.route('**/api/quota/codex', async route => {
    const response = await route.fetch(), quota = await response.json();
    await route.fulfill({response, json:{...quota, limits:quota.limits.filter(limit=>limit.kind==='weekly')}});
  });
  await page.goto(base);
  await page.locator('.status-usage-toggle').waitFor();
  await page.locator('.status-quota[data-provider="gemini"]').waitFor();
  for (const width of [1440, 980, 620, 500]) {
    await page.setViewportSize({ width, height: 900 });
    for (const expanded of [true, false]) {
      const toggle = page.locator('.status-usage-toggle');
      if ((await toggle.getAttribute('aria-expanded') === 'true') !== expanded) await toggle.click();
      check((await toggle.innerText()).trim() === '', 'Usage toggle is icon only');
      check(await toggle.getAttribute('aria-label') === (expanded ? 'Hide usage details' : 'Show usage details'), 'Usage toggle has an accessible label');
      check(await toggle.evaluate(button => button.nextElementSibling?.getAttribute('data-testid') === 'version'), 'Usage toggle sits immediately before the version');
      check(await page.locator('.status-usage-heading').count() === 0, 'No redundant usage heading');
      check(await page.getByRole('button', {name:'Hide usage details',exact:true}).count() === (expanded ? 1 : 0), 'Only one collapse control');
      check(await page.locator('.status-quota-reset').count() === (expanded ? 11 : 0), 'Wrong reset visibility');
      check(await page.locator('.status-quota').count() === 6, 'Provider list changed');
      const gemini = page.locator('.status-quota[data-provider="gemini"]');
      check(await gemini.locator('[role="meter"]').count() === 2 && !(await gemini.getAttribute('title')).includes('Argon'), 'Gemini shows only shared limits');
      check(!(await page.locator('.status-quotas').innerText()).includes('Month'), 'Monthly limits hidden');
      if (expanded) {
        const codex = page.locator('.status-quota[data-provider="codex"]');
        check(await codex.locator('[data-kind="fiveHour"][data-missing="true"]').count() === 1, 'Weekly-only Codex keeps a missing slot');
        check(await codex.locator('[data-kind="fiveHour"] [role="meter"]').count() === 0, 'Missing window has no invented allowance');
        check(await page.locator('.status-quota-ring-reset').count() === 11, 'All reported windows have reset rings');
      }
      for (const id of ['session-count', 'project-count', 'running-count', 'unread-count', 'version']) {
        check(await page.getByTestId(id).isVisible(), `${id} disappeared`);
      }
      check(await page.locator('.status-bar').evaluate(f => f.scrollWidth <= f.clientWidth), 'Footer overflows');
      check(await page.locator('.status-quota').evaluateAll(items => items.every(x => x.scrollWidth <= x.clientWidth)), 'Provider overflows');
      await page.reload();
      await page.locator('.status-usage-toggle').waitFor();
      await page.locator('.status-quota[data-provider="gemini"]').waitFor();
      check(await page.locator('.status-usage-toggle').getAttribute('aria-expanded') === String(expanded), 'Choice lost after reload');
    }
  }
  for (const width of [1440, 980, 620, 500]) {
    await page.setViewportSize({ width, height: 900 });
    for (const providers of [['claude'], ['codex', 'claude'], ['openai', 'codex', 'claude', 'zai', 'kimi']]) {
      await page.evaluate(providers => {
        window.kliprunPreferences = { ...window.kliprunPreferences, usageProviders: providers };
        window.dispatchEvent(new Event('kliprun:preferences'));
      }, providers);
      await page.waitForFunction(count => document.querySelectorAll('.status-quota').length === count, providers.length);
      if (await page.locator('.status-usage-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('.status-usage-toggle').click();
      const layout = await page.locator('.status-quotas-expanded').evaluate(strip => {
        const bounds = strip.getBoundingClientRect();
        const rows = new Map();
        const items = [...strip.querySelectorAll('.status-quota')].map(item => item.getBoundingClientRect());
        for (const r of items) rows.set(r.top, Math.max(rows.get(r.top) ?? 0, r.right));
        return { rightAligned: [...rows.values()].every(right => Math.abs(right - (bounds.left + strip.clientWidth)) < 2),
          inRightHalf: items[0].left > bounds.left + bounds.width / 2 };
      });
      check(layout.rightAligned, `Expanded provider rows align right at ${width}`);
      if (width === 1440 && providers.length <= 2) check(layout.inRightHalf, 'Expanded provider group stays on the right');
      if (providers.includes('codex') && providers.includes('claude')) {
        const aligned = await page.locator('.status-quotas-expanded').evaluate(strip => {
          const c = strip.querySelector('[data-provider="codex"]'), a = strip.querySelector('[data-provider="claude"]');
          if(Math.abs(c.getBoundingClientRect().top-a.getBoundingClientRect().top)>1)return true;
          return ['fiveHour','weekly'].every(kind=>Math.abs(c.querySelector(`[data-kind="${kind}"]`).getBoundingClientRect().top-a.querySelector(`[data-kind="${kind}"]`).getBoundingClientRect().top)<1);
        });
        check(aligned, `Missing Codex window shifted weekly row at ${width}`);
      }
    }
  }
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{window.kliprunPreferences={...window.kliprunPreferences,usageProviders:['codex']};window.dispatchEvent(new Event('kliprun:preferences'));});
  await page.waitForFunction(()=>document.querySelectorAll('.status-quota').length===1);
  check(await page.locator('.status-quota-window').count()===1, 'Only weekly providers do not need an empty five-hour row');
  await page.evaluate(()=>{window.kliprunPreferences={...window.kliprunPreferences,usageProviders:['codex','claude']};window.dispatchEvent(new Event('kliprun:preferences'));});
  await page.waitForFunction(()=>document.querySelectorAll('.status-quota').length===2);
  for (const theme of ['default','ember','dusk','graphite','daybreak','paper']) {
    await page.evaluate(theme=>{window.kliprunPreferences={...window.kliprunPreferences,theme};window.dispatchEvent(new Event('kliprun:preferences'));},theme);
    await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme,theme);
    for (const width of [1440,500]) {
      await page.setViewportSize({width,height:900});
      check(await page.locator('.status-quota').evaluateAll(items=>items.every(x=>x.scrollWidth<=x.clientWidth)), `Card fits ${theme} at ${width}`);
      check(await page.locator('.status-quota-capacity,.status-quota-reset,.status-quota-columns').evaluateAll(items=>items.every(x=>x.scrollWidth<=x.clientWidth+1)), `Readable metrics fit ${theme} at ${width}`);
    }
  }
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{window.kliprunPreferences={...window.kliprunPreferences,theme:'graphite'};window.dispatchEvent(new Event('kliprun:preferences'));});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='graphite');
  await page.waitForTimeout(350);
  await page.mouse.move(200,150);
  await page.screenshot({path:'/private/tmp/kliprun-usage-rings-weekly-codex.png'});
  // Native snapshot wins over storage from a previous browser origin.
  await page.addInitScript(() => {
    window.kliprunUsageExpanded = true;
    window.usageWrites = [];
    addEventListener('DOMContentLoaded', () => {
      window.webkit.messageHandlers.usageExpanded = { postMessage: value => window.usageWrites.push(value) };
    });
  });
  await page.reload();
  await page.locator('.status-usage-toggle').waitFor();
  check(await page.locator('.status-usage-toggle').getAttribute('aria-expanded') === 'true', 'Native state not restored');
  await page.getByRole('button', { name: 'Hide usage details', exact: true }).click();
  check(await page.evaluate(() => window.usageWrites.at(-1) === false), 'Native preference not saved');
  await page.unroute('**/api/quota/codex');
  return 'Dual rings, weekly-only Codex alignment, compact/expanded state, native snapshot, six themes and four widths passed';
}
