// Playwright callback against the fixture-only preview; no user session data.
async (page, base = 'http://127.0.0.1:18841') => {
  const context = await page.context().browser().newContext({ viewport: {width:1440,height:900}, timezoneId:'America/New_York' });
  const p = await context.newPage(), errors = [];
  const check = (value, message) => { if (!value) throw new Error(message); };
  const count = async (expected, message) => { try { await p.waitForFunction(n => document.querySelectorAll('.sw-row').length === n, expected); } catch { throw new Error(`${message}: expected ${expected}, got ${await p.locator('.sw-row').count()}`); } check(await p.locator('.sw-row').count() === expected, message); };
  const view = name => p.locator('.sw-sidebar>button').filter({has:p.locator('span',{hasText:new RegExp(`^${name}$`)})}).click();
  const period = value => p.getByLabel('Session updated date',{exact:true}).selectOption(value);
  p.setDefaultTimeout(4000);
  p.on('pageerror', error => errors.push(error.message));
  try {
    const catalog = await (await p.request.get(`${base}/api/session-catalog`)).json();
    const cases = [
      ['today-end','Today end','2026-10-14T23:59:59.999-04:00','codex'],
      ['today-start','Today start','2026-10-14T00:00:00-04:00','opencode'],
      ['yesterday','Yesterday','2026-10-13T23:59:59.999-04:00','codex'],
      ['three-start','Three day start','2026-10-12T00:00:00-04:00','codex'],
      ['before-three','Before three days','2026-10-11T23:59:59.999-04:00','codex'],
      ['seven-start','Seven day start','2026-10-08T00:00:00-04:00','codex'],
      ['before-seven','Before seven days','2026-10-07T23:59:59.999-04:00','codex'],
    ];
    const sessions = cases.map(([,title,date,source],index)=>({...catalog.sessions[index],title,source,updated_at:Date.parse(date),created_at:0}));
    await p.route('**/api/session-catalog*',route=>route.fulfill({json:{...catalog,sessions}}));
    await p.goto(`${base}/sessions`); await count(7,'All dates');
    await period('today'); await count(2,'Today includes local midnight and the entire final day');
    check((await p.locator('.sw-session-title>span').allTextContents()).join('|')==='Today end|Today start','Updated order');
    await period('3'); await count(4,'Three days includes today and two previous days');
    await period('7'); await count(6,'Seven days uses local calendar boundaries');
    await period('custom');
    await p.getByLabel('Updated from',{exact:true}).fill('2026-10-12');
    await p.getByLabel('Updated through, inclusive',{exact:true}).fill('2026-10-12');
    await count(1,'Custom single day');
    check((await p.locator('.sw-session-title>span').allTextContents())[0]==='Three day start','Custom lower bound');
    await p.getByLabel('Updated through, inclusive',{exact:true}).fill('2026-10-14'); await count(4,'Inclusive range');
    await p.getByLabel('Search sessions',{exact:true}).fill('Today'); await count(2,'Date plus search');
    await p.getByLabel('Session agent',{exact:true}).selectOption('codex'); await count(1,'Date plus search plus agent');
    await p.getByLabel('Search sessions',{exact:true}).fill('');
    await p.getByLabel('Session agent',{exact:true}).selectOption(''); await count(4,'Clear other filters');
    await p.getByRole('button',{name:'New project',exact:true}).click();
    await p.getByLabel('Project name',{exact:true}).fill('Dates project');
    await p.getByRole('button',{name:'Create project',exact:true}).click();
    await view('All sessions');
    await p.getByRole('button',{name:'Move Today end',exact:true}).click();
    await p.getByRole('menuitemradio',{name:'Dates project',exact:true}).click();
    await period('today'); await view('No project'); await count(1,'No project respects date');
    await p.locator('#sw-projects button').filter({hasText:'Dates project'}).click(); await count(1,'Project respects date');
    await period('custom');
    await p.getByLabel('Updated from',{exact:true}).fill('2026-10-01');
    await p.getByLabel('Updated through, inclusive',{exact:true}).fill('2026-10-01');
    await count(0,'Date-filtered project empty');
    check(await p.getByRole('button',{name:'Clear filters',exact:true}).isVisible(),'Empty project offers reset');
    await p.getByRole('button',{name:'Clear filters',exact:true}).click(); await count(1,'Clear filters removes date restriction');
    await view('All sessions'); await period('custom');
    await p.getByLabel('Updated from',{exact:true}).fill('2026-10-15');
    await p.getByLabel('Updated through, inclusive',{exact:true}).fill('2026-10-14');
    check(await p.getByRole('alert').filter({hasText:'Enter a valid date range.'}).isVisible(),'Invalid range explained');
    await count(0,'Invalid range does not show unfiltered sessions');
    await p.getByRole('button',{name:'Clear filters',exact:true}).click(); await count(7,'Clear date filter');
    // Filtering covers the complete catalog and resets pagination and selection.
    const extra = Array.from({length:205},(_,i)=>({...sessions[0],id:`extra-${i}`,title:`Date archive ${i}`,updated_at:Date.parse('2026-10-10T12:00:00-04:00')-i}));
    await p.unroute('**/api/session-catalog*');
    await p.route('**/api/session-catalog*',route=>route.fulfill({json:{...catalog,sessions:[...sessions,...extra]}}));
    await p.reload(); await count(100,'Paged catalog');
    await p.getByRole('button',{name:'Next sessions',exact:true}).click(); await count(100,'Second page');
    await p.locator('.sw-row input[type=checkbox]').first().check();
    await period('today'); await count(2,'Date resets pagination');
    check(await p.locator('.sw-batch').count()===0,'Date clears hidden selection');
    await period('custom');
    await p.getByLabel('Updated from',{exact:true}).fill('2026-10-10');
    await p.getByLabel('Updated through, inclusive',{exact:true}).fill('2026-10-10');
    await count(100,'Date-filtered results still paginate');
    await p.getByLabel('Search sessions',{exact:true}).fill('Date archive 204'); await count(1,'Date plus search beyond first page');
    await p.getByLabel('Search sessions',{exact:true}).fill('');
    for (const width of [1440, 980, 620, 500]) {
      await p.setViewportSize({width,height:850});
      check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Page fits ${width}`);
      check(await p.locator('.sw-toolbar').evaluate(el=>el.scrollWidth<=el.clientWidth),`Date toolbar fits ${width}`);
      check(await p.getByLabel('Updated through, inclusive',{exact:true}).isVisible(),`Dates visible ${width}`);
    }
    await p.screenshot({path:'/private/tmp/kliprun-session-dates-small.png'});
    await p.setViewportSize({width:1440,height:900});
    await p.screenshot({path:'/private/tmp/kliprun-session-dates.png'});
    check(!errors.length,errors.join('\n'));
    return {passed:true,presets:true,inclusiveLocalDates:true,combinedFilters:true,allViews:true,invalidRange:true,pagination:true,fourSizes:true};
  } finally { await context.close(); }
}
