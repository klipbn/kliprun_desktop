// Playwright callback using only docs/screenshots/preview.ts and its fictional data.
async (page, base='http://127.0.0.1:18841') => {
  const context=await page.context().browser().newContext({viewport:{width:1440,height:1000},timezoneId:'Europe/Moscow'});
  const p=await context.newPage(),errors=[],requests=[];
  p.setDefaultTimeout(5000);
  p.on('pageerror',error=>errors.push(error.message));
  p.on('request',request=>requests.push(request.url()));
  const check=(value,message)=>{if(!value)throw Error(message);};
  const ready=()=>p.waitForFunction(()=>document.querySelector('.usage-trend')?.getAttribute('aria-busy')==='false'&&document.querySelector('.usage-calendar')?.getAttribute('aria-busy')==='false'&&document.querySelector('[data-testid="usage-total-tokens"]')?.textContent!=='—');
  const total=()=>p.getByTestId('usage-total-tokens').innerText();
  const values=()=>p.locator('.usage-chart-bars [data-value]').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.value)));
  const heatValues=()=>p.locator('.usage-heat-cell[data-value]').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.value)));
  const mode=(label,name)=>p.getByRole('group',{name:label,exact:true}).getByRole('button',{name,exact:true}).click();
  await p.route('**/api/quota/codex*',async route=>{const response=await route.fetch(),quota=await response.json();await route.fulfill({response,json:{...quota,limits:quota.limits.filter(l=>l.kind==='weekly')}});});
  try{
    await p.goto(`${base}/usage`);await ready();
    const toggle=p.locator('.status-usage-toggle');if(await toggle.getAttribute('aria-expanded')==='true')await toggle.click();
    await p.evaluate(()=>{window.kliprunPreferences={...window.kliprunPreferences,usageProviders:['codex','claude']};dispatchEvent(new Event('kliprun:preferences'));});
    await p.waitForFunction(()=>document.querySelectorAll('.usage-provider-grid [data-provider]').length===2);
    check(await total()==='951K','Selected-period total');
    check(!requests.some(url=>url.includes('/api/stats/sessions')),'Removed task ranking is still requested');
    check(await p.getByText('Most token-intensive tasks',{exact:true}).count()===0,'Removed tasks are visible');
    const quotaText=await p.locator('.usage-provider-grid').innerText();
    check(!(quotaText.includes('Month')),'Monthly limits visible');
    check(await p.locator('.usage-provider-grid [data-provider="codex"] [data-kind="fiveHour"][data-missing="true"]').count()===1,'Weekly-only Codex missing slot');
    check((await values()).reduce((a,b)=>a+b,0)===951000,'Daily totals');
    await mode('Token usage display','Weekly');check((await values()).reduce((a,b)=>a+b,0)===951000,'Weekly totals');
    await mode('Token usage display','Cumulative');check((await values()).at(-1)===951000,'Cumulative total');
    check(await p.locator('.usage-cumulative-line').count()===1,'Cumulative line missing');
    await p.getByLabel('Token usage agent',{exact:true}).selectOption('codex');await ready();
    check(await total()==='286K','Agent source total');check(await p.getByLabel('Token activity agent',{exact:true}).inputValue()==='codex','Agent filters not linked');
    check((await heatValues()).reduce((a,b)=>a+b,0)===2914000,'Annual daily total');
    await mode('Token activity display','Weekly');check((await heatValues()).reduce((a,b)=>a+b,0)===2914000,'Annual weekly total');
    await mode('Token activity display','Cumulative');check((await heatValues()).at(-1)===2914000,'Annual cumulative total');
    await p.getByLabel('Token activity agent',{exact:true}).selectOption('claude');
    await p.waitForFunction(()=>document.querySelector('.usage-calendar')?.getAttribute('aria-busy')==='false'&&document.querySelector('.usage-trend')?.getAttribute('aria-busy')==='false');
    check(await total()==='—','Unindexed source claimed zero');check(await p.getByLabel('Token usage agent',{exact:true}).inputValue()==='claude','Reverse source sync');
    check(await p.locator('.usage-provider-grid').innerText()===quotaText,'History filter changed provider limits');
    await p.getByRole('button',{name:'Clear filters',exact:true}).click();await ready();
    await mode('Token activity display','Daily');
    await p.locator('.usage-heat-cell[title^="Oct 9, 2026 ·"]').click();await ready();check(await total()==='441K','Calendar range drilldown');
    await p.locator('.usage-filter-chips button').filter({hasText:'Oct 9'}).click();await ready();check(await total()==='951K','Clear drilldown');
    await p.locator('.usage-date-button').click();await p.getByRole('button',{name:'Last 30 days',exact:true}).click();await ready();check(await total()==='4.5M','Thirty-day range');
    await p.locator('.usage-date-button').click();await p.getByLabel('Custom period start',{exact:true}).fill('2026-10-09');await p.getByLabel('Custom period end, inclusive',{exact:true}).fill('2026-10-09');await p.getByRole('button',{name:'Apply dates',exact:true}).click();await ready();check(await total()==='441K','Inclusive manual dates');
    await p.reload();await ready();check(await total()==='441K','Custom range URL restore');
    await p.locator('.usage-date-button').click();await p.getByRole('button',{name:'Last 7 days',exact:true}).click();await ready();
    await p.locator('.usage-breakdown[aria-label="Top models"] a').first().click();await ready();check(await total()==='524K','Model filter');
    await p.getByRole('button',{name:'Clear filters',exact:true}).click();await ready();
    await p.locator('.usage-breakdown[aria-label="Top projects"] a').first().click();await ready();check(await total()==='559K','Project filter');
    await p.getByRole('button',{name:'Clear filters',exact:true}).click();await ready();
    await p.getByRole('button',{name:'Token details',exact:true}).click();await p.getByRole('dialog',{name:'Token details',exact:true}).waitFor();
    check((await p.getByRole('dialog').innerText()).includes('Cached input'),'Composition details missing');
    await p.getByRole('button',{name:/^Cached input /}).click();check(await p.getByLabel('Token chart metric',{exact:true}).inputValue()==='cache_read','Composition does not control chart metric');
    await p.getByLabel('Token chart metric',{exact:true}).selectOption('total');
    await p.getByRole('button',{name:'Token details',exact:true}).click();await p.keyboard.press('Escape');
    check(await p.getByRole('dialog').count()===0,'Escape did not close native dialog');
    await p.getByRole('button',{name:'Data notes',exact:true}).first().click();await p.getByRole('dialog',{name:'Data notes',exact:true}).waitFor();
    check((await p.getByRole('dialog').innerText()).includes('indexed sessions'),'Coverage details missing');await p.getByRole('button',{name:'Close Data notes',exact:true}).click();
    let fault='none',releaseOld,startedOld;
    const oldStarted=new Promise(resolve=>{startedOld=resolve;});
    await p.route('**/api/stats?**',async route=>{
      const url=route.request().url(),q={get:key=>decodeURIComponent(url.match(new RegExp(`[?&]${key}=([^&]*)`))?.[1]||'')};
      if(fault==='main'&&q.get('period')==='7'||fault==='annual'&&q.get('period')==='custom')return route.fulfill({status:503,json:{error:'Fixture history temporarily unavailable'}});
      if(fault==='hold'&&q.get('period')==='7'&&q.get('source')==='codex'){startedOld();await new Promise(resolve=>{releaseOld=resolve;});}
      try{await route.continue();}catch{/* cancelled by a newer filter */}
    });
    fault='main';await p.getByRole('button',{name:'Refresh usage',exact:true}).click();
    await p.getByRole('button',{name:'Retry token history',exact:true}).waitFor();
    check(await total()==='—','Failed request claimed zero');
    await p.waitForFunction(()=>document.querySelector('.usage-calendar')?.getAttribute('aria-busy')==='false');
    check(await p.locator('.usage-heat-cell[data-value]').count()>300,'Main request failure removed independent calendar');
    fault='none';await p.getByRole('button',{name:'Retry token history',exact:true}).click();await ready();check(await total()==='951K','Main retry');
    fault='annual';await p.getByRole('button',{name:'Refresh usage',exact:true}).click();await p.getByRole('button',{name:'Retry activity history',exact:true}).waitFor();
    await p.waitForFunction(()=>document.querySelector('.usage-trend')?.getAttribute('aria-busy')==='false');
    check(await total()==='951K','Calendar failure changed token summary');
    fault='none';await p.getByRole('button',{name:'Retry activity history',exact:true}).click();await ready();
    fault='hold';await p.getByLabel('Token usage agent',{exact:true}).selectOption('codex');await oldStarted;
    await p.getByLabel('Token activity agent',{exact:true}).selectOption('opencode');await ready();check(await total()==='665K','New source while old request waits');
    releaseOld();await p.waitForTimeout(100);check(await total()==='665K','Obsolete response overwrote new source');
    fault='none';await p.unroute('**/api/stats?**');await p.getByRole('button',{name:'Clear filters',exact:true}).click();await ready();
    await mode('Token usage display','Daily');
    for(const theme of ['graphite','default','ember','dusk','daybreak','paper']){
      await p.evaluate(theme=>{window.kliprunPreferences={...window.kliprunPreferences,theme};dispatchEvent(new Event('kliprun:preferences'));},theme);
      await p.waitForFunction(theme=>document.documentElement.dataset.theme===theme,theme);
      for(const width of [1440,980,620,500,380,320]){
        await p.setViewportSize({width,height:950});
        for(const name of ['Daily','Weekly','Cumulative']){
          await mode('Token activity display',name);
          check(await p.getByTestId('usage-screen').evaluate(el=>el.scrollWidth<=el.clientWidth),`Page overflow ${theme}/${width}/${name}`);
          check(await p.locator('.usage-provider-grid .status-quota').evaluateAll(cards=>cards.every(c=>c.scrollWidth<=c.clientWidth)),`Plan overflow ${theme}/${width}`);
        }
      }
    }
    await p.setViewportSize({width:320,height:760});
    await p.locator('.usage-date-button').click();
    check(await p.getByRole('dialog',{name:'Token history period',exact:true}).evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}),'Date popover clips at 320px');
    await p.keyboard.press('Escape');
    await p.setViewportSize({width:1440,height:900});
    await p.getByTestId('usage-screen').evaluate(el=>{el.style.width='420px';el.style.flex='none';});
    check(await p.getByTestId('usage-screen').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Constrained 420px pane overflows');
    await p.locator('.usage-date-button').click();
    check(await p.getByRole('dialog',{name:'Token history period',exact:true}).evaluate(el=>{const r=el.getBoundingClientRect(),parent=el.closest('.usage-screen').getBoundingClientRect();return r.left>=parent.left&&r.right<=parent.right;}),'Date popover ignores constrained pane');
    await p.keyboard.press('Escape');
    await p.getByTestId('usage-screen').evaluate(el=>{el.style.width='';el.style.flex='';});
    await p.evaluate(()=>{window.kliprunPreferences={...window.kliprunPreferences,theme:'graphite'};dispatchEvent(new Event('kliprun:preferences'));});
    await p.setViewportSize({width:1440,height:1100});await mode('Token activity display','Daily');
    await p.evaluate(()=>{window.kliprunPreferences={...window.kliprunPreferences,usageProviders:['codex','claude']};dispatchEvent(new Event('kliprun:preferences'));});
    await p.waitForFunction(()=>document.querySelectorAll('.usage-provider-grid [data-provider]').length===2);
    check(await p.locator('.usage-provider-grid [data-provider="codex"] [data-kind="fiveHour"][data-missing="true"]').count()===1,'Weekly-only Codex lost alignment after refresh');
    await p.locator('.usage-screen').evaluate(el=>{el.scrollTop=0;});await p.screenshot({path:'/private/tmp/kliprun-usage-approved-overview.png'});
    check(!requests.some(url=>url.includes('/api/stats/sessions')),'Removed task ranking requested after interactions');
    check(requests.every(url=>url.startsWith(base+'/')),'Unexpected external request');
    check(!errors.length,errors.join('\n'));
    return {passed:true,totals:true,linkedSources:true,calendar:true,manualDates:true,urlRestore:true,dialogs:true,errorRecovery:true,staleRequestCancellation:true,weeklyOnlyCodex:true,sixThemes:true,sixWidths:true,constrainedPane:true,noTaskRequests:true};
  }finally{await context.close();}
}
