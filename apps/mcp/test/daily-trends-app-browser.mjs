import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const source = readFileSync(join(root, 'src/daily-trends-app-markup.ts'), 'utf8');
const html = source.match(/String\.raw`([\s\S]*)`;\s*$/)[1];
const output = resolve(process.env.DAILY_TRENDS_QA_OUTPUT || '/tmp/getmcpads-daily-trends-qa');
mkdirSync(output, { recursive: true });

const DEFS = {
  spend: { key: 'spend', label: 'Spend', format: 'currency', aggregation: 'sum', category: 'Overview' },
  purchase_roas: { key: 'purchase_roas', label: 'Purchase ROAS', format: 'ratio', aggregation: 'derived', category: 'Purchases' },
  inline_link_click_ctr: { key: 'inline_link_click_ctr', label: 'Link CTR', format: 'percent', aggregation: 'derived', category: 'Clicks' },
  cost_per_inline_link_click: { key: 'cost_per_inline_link_click', label: 'Cost per link click', format: 'currency', aggregation: 'derived', category: 'Clicks' },
  impressions: { key: 'impressions', label: 'Impressions', format: 'number', aggregation: 'sum', category: 'Overview' },
  ctr: { key: 'ctr', label: 'CTR', format: 'percent', aggregation: 'derived', category: 'Overview' },
  conversions: { key: 'conversions', label: 'Conversions', format: 'number', aggregation: 'sum', category: 'Results' },
  roas: { key: 'roas', label: 'ROAS', format: 'ratio', aggregation: 'derived', category: 'Results' },
};
const day = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const span = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;
const utcDay = (offset) => { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const seed = (iso) => Math.round(Date.parse(iso) / 86400000);
const value = (key, iso, scale = 1) => {
  const s = seed(iso);
  const wave = Math.sin(s / 2.7) * 0.5 + Math.sin(s / 6.1) * 0.35;
  const r = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  switch (key) {
    case 'spend': return r((132 + 34 * wave + (s % 5) * 3) * scale);
    case 'purchase_roas': case 'roas': return r(3.75 + 0.85 * wave);
    case 'inline_link_click_ctr': case 'ctr': return r(2.05 + 0.32 * Math.sin(s / 3.4));
    case 'cost_per_inline_link_click': return r(0.62 - 0.08 * wave, 3);
    case 'impressions': return Math.round((41000 + 9000 * wave) * scale);
    case 'conversions': return Math.max(0, Math.round((14 + 6 * wave) * scale));
    default: return r(10 + wave);
  }
};
const totalOf = (key, days, scale) => {
  const vals = days.map((d) => value(key, d, scale));
  const sum = vals.reduce((a, b) => a + b, 0);
  return DEFS[key]?.aggregation === 'sum' ? Math.round(sum * 100) / 100 : Math.round((sum / vals.length) * 1000) / 1000;
};
function report({ platform, account_id, since, until, metrics, subject, compare_previous, currency = 'USD', missing = [], scale = 1, partial = false, warnings = [] }) {
  const n = span(since, until), days = Array.from({ length: n }, (_, i) => day(since, i));
  const daily = days.map((d) => ({ date: d, metrics: Object.fromEntries(metrics.map((k) => [k, missing.includes(d) ? null : value(k, d, scale)])) }));
  const totals = Object.fromEntries(metrics.map((k) => [k, totalOf(k, days.filter((d) => !missing.includes(d)), scale)]));
  const data = {
    platform, account_id, subject, metrics, metricDefinitions: metrics.map((k) => DEFS[k]), currency, timezone: platform === 'meta_ads' ? 'America/New_York' : 'Europe/Paris',
    period: { since, until }, daily, totals, coverage: { partial, scope: 'Whole-ad metrics for the selected ad IDs' },
    warnings: [...warnings, 'Only the selected IDs are compared in both periods. Whole-ad outcomes do not isolate the contribution of one image or video.', 'A day with no returned row is unavailable, not an invented zero. Conversion attribution can revise recent dates. First delivery is unknown; daily trends alone do not establish creative fatigue.'],
    firstSeen: null, fetchedAt: '2026-10-09T09:42:00Z',
  };
  if (compare_previous) {
    const pSince = day(since, -n), pDays = Array.from({ length: n }, (_, i) => day(pSince, i));
    const pScale = scale * 0.88;
    const pDaily = pDays.map((d) => ({ date: d, metrics: Object.fromEntries(metrics.map((k) => [k, value(k, d, pScale)])) }));
    const pTotals = Object.fromEntries(metrics.map((k) => [k, totalOf(k, pDays, pScale)]));
    const deltas = Object.fromEntries(metrics.map((k) => { const a = totals[k], b = pTotals[k], abs = a - b; return [k, { absolute: abs, relativePercent: b === 0 ? null : (abs / Math.abs(b)) * 100, percentagePoints: DEFS[k].format === 'percent' ? abs : null }]; }));
    data.comparison = { period: { since: pSince, until: day(since, -1) }, daily: pDaily, totals: pTotals, deltas };
  }
  return data;
}
const META_ARGS = { platform: 'meta_ads', account_id: 'act_1048', since: utcDay(-7), until: utcDay(-1), metrics: ['spend', 'purchase_roas', 'inline_link_click_ctr', 'cost_per_inline_link_click'], subject: { type: 'ad', ids: ['120211223344556'] }, compare_previous: true };
const META_DISPLAY = { title: 'Running / Prospecting / Morning stride 4:5', ads: [{ id: '120211223344556', name: 'Running / Prospecting / Morning stride 4:5' }], thumbnail: 'https://scontent.xx.fbcdn.net/v/fixture/runner.jpg', kind: 'image', platformLabel: 'Meta', account: { id: 'act_1048', name: 'Motion' } };
const TIKTOK_ARGS = { platform: 'tiktok_ads', account_id: '7990000000000000002', since: utcDay(-30), until: utcDay(-1), metrics: ['spend', 'ctr', 'conversions'], subject: { type: 'ad', ids: ['1870090482289826', '1870090927309890', '1870091122334455'] }, compare_previous: true };
const TIKTOK_DISPLAY = { title: '3 ads', ads: [{ id: '1870090482289826', name: 'FR_Prospection_V1.mp4' }, { id: '1870090927309890', name: 'FR_Retargeting_V2' }, { id: '1870091122334455', name: null }], thumbnail: null, kind: 'video', platformLabel: 'TikTok', account: { id: '7990000000000000002', name: 'Performance_Acquisition' } };
const AMAZON_ARGS = { platform: 'amazon_ads', account_id: '3366', since: utcDay(-14), until: utcDay(-1), metrics: ['spend', 'roas', 'ctr'], subject: { type: 'ad', ids: ['998877'] }, compare_previous: true, adProduct: 'SP', attributionDays: '14' };
const AMAZON_DISPLAY = { title: 'Ad 998877', ads: [{ id: '998877', name: null }], thumbnail: null, kind: null, platformLabel: 'Amazon Ads', account: { id: '3366', name: null } };

const SCENARIOS = {
  meta: { args: META_ARGS, result: () => ({ ...report({ ...META_ARGS, missing: [utcDay(-4)] }), displayMode: 'daily_trends', display: META_DISPLAY, workspace: { id: 'ws_motion', name: 'Motion Group', permission: 'read' } }) },
  tiktok: { args: TIKTOK_ARGS, result: () => ({ ...report({ ...TIKTOK_ARGS, currency: 'EUR', scale: 1.4, partial: true, missing: [utcDay(-19), utcDay(-18)] }), displayMode: 'daily_trends', display: TIKTOK_DISPLAY }) },
  amazon: { args: AMAZON_ARGS, result: () => ({ status: 'PENDING', reportPending: true, message: 'Amazon is preparing the requested reports.', reportJobs: { a: 'job-1' }, nextAction: { tool: 'open_daily_trends', args: { ...AMAZON_ARGS, reportJobs: { a: 'job-1' } }, retryAfterSeconds: 5 } }) },
};

const claude = (dark) => ({
  '--color-background-primary': dark ? '#30302E' : '#FFFFFF',
  '--color-background-secondary': dark ? '#262624' : '#F5F4ED',
  '--color-text-primary': dark ? '#FAF9F5' : '#141413',
  '--color-text-secondary': dark ? '#C2C0B6' : '#3D3D3A',
  '--color-border-primary': dark ? 'rgba(222,220,209,.4)' : 'rgba(31,30,29,.4)',
  '--color-border-tertiary': dark ? 'rgba(222,220,209,.15)' : 'rgba(31,30,29,.15)',
  '--font-sans': 'system-ui, sans-serif', '--font-mono': 'ui-monospace, monospace',
});

const poster = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500" viewBox="0 0 400 500"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9d4ca"/><stop offset="1" stop-color="#8f877a"/></linearGradient></defs><rect width="400" height="500" fill="url(#g)"/><circle cx="210" cy="150" r="46" fill="#3b3a36"/><path d="M150 470 L205 230 L260 470 Z" fill="#2c2b28"/><rect x="0" y="440" width="400" height="60" fill="#5f5a51"/></svg>`;
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const scenario = SCENARIOS[url.searchParams.get('s') || 'meta'];
  const dark = url.searchParams.get('theme') === 'dark';
  const caps = url.searchParams.get('caps') === 'none' ? {} : { serverTools: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} } };
  const display = url.searchParams.get('display') || 'inline';
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:${dark ? '#262624' : '#F5F4ED'}}iframe{display:block;width:100%;height:${display === 'fullscreen' ? '100vh' : '600px'};border:0}</style><script>
    window.received=[];window.replyMode='ok';window.held=[];
    const args=${JSON.stringify(scenario.args)};const first=${JSON.stringify(scenario.result())};
    const meta=${JSON.stringify(SCENARIOS.meta.result())};const amazonDone=${JSON.stringify({ ...report({ ...AMAZON_ARGS, scale: 0.6 }), displayMode: 'daily_trends', display: AMAZON_DISPLAY })};
    window.deliver=(method,params)=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');
    const DEFS=${JSON.stringify(DEFS)};const day=${day};const span=${span};const seed=${seed};const value=${value};const totalOf=${totalOf};
    window.generate=${report};
    addEventListener('message',event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;window.received.push(m);
      const reply=data=>event.source.postMessage({jsonrpc:'2.0',id:m.id,...data},'*');
      if(m.method==='ui/initialize')reply({result:{protocolVersion:'2026-01-26',hostInfo:{name:'Claude',version:'1'},hostCapabilities:${JSON.stringify(caps)},hostContext:{theme:'${dark ? 'dark' : 'light'}',styles:{variables:${JSON.stringify(claude(dark))}},displayMode:'${display}',availableDisplayModes:['inline','fullscreen'],locale:'en-US',timeZone:'Europe/Paris',safeAreaInsets:{top:0,right:0,bottom:${display === 'fullscreen' ? 24 : 0},left:0}}}});
      if(m.method==='ui/notifications/initialized'){window.deliver('ui/notifications/tool-input',{arguments:args});window.deliver('ui/notifications/tool-result',{structuredContent:first,content:[{type:'text',text:'Synthetic daily trends'}]});}
      if(m.method==='ui/notifications/size-changed'&&'${display}'!=='fullscreen')document.querySelector('iframe').style.height=m.params.height+'px';
      if(m.method==='ui/request-display-mode')reply({result:{mode:m.params.mode}});
      if(m.method==='ui/message')reply(window.replyMode==='refuse'?{error:{code:-32000,message:'Message declined'}}:{result:{}});
      if(m.method==='ui/update-model-context')reply({result:{}});
      if(m.method==='tools/call'){
        const name=m.params.name,a=m.params.arguments;
        const send=data=>reply({result:{structuredContent:data,content:[{type:'text',text:'ok'}]}});
        if(window.replyMode==='fail'){reply({result:{isError:true,content:[{type:'text',text:JSON.stringify({error:{code:'UPSTREAM',message:'Meta is limiting requests right now.'}})}]}});return;}
        if(name==='open_daily_trends'){send(amazonDone);return;}
        if(name==='get_creative_trends'){
          const data=window.generate({...a,currency:a.platform==='tiktok_ads'?'EUR':'USD'});
          if(window.replyMode==='hold'){window.held.push(()=>send(data));return;}
          send(data);return;
        }
      }
    });
  </script><iframe title="Daily trends" sandbox="allow-scripts allow-same-origin"></iframe><script>document.querySelector('iframe').srcdoc=${JSON.stringify(html).replaceAll('<', '\\u003c')};</script>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let browser;
const shots = [];
try {
  browser = await chromium.launch({ headless: true, channel: process.env.DAILY_TRENDS_BROWSER_CHANNEL || 'chrome' });
  const errors = [];
  async function open(params, viewport, extra = {}) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2, ...extra });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://scontent.xx.fbcdn.net/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: poster }));
    await page.goto(`${base}/?${new URLSearchParams(params)}`);
    const frame = page.frameLocator('iframe');
    return { page, frame };
  }
  async function shot(page, name) {
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(output, name), fullPage: true });
    shots.push(join(output, name));
  }
  async function sent(page, method, min = 1) {
    await page.waitForFunction(([m, n]) => window.received.filter((x) => x.method === m).length >= n, [method, min]);
    return page.evaluate((m) => window.received.filter((x) => x.method === m).map((x) => x.params), method);
  }
  async function preset(frame, key) {
    await frame.locator('#period').click();
    await frame.locator(`#pop [data-preset="${key}"]`).click();
  }
  async function noOverflow(frame, label) {
    const over = await frame.locator('body').evaluate(() => {
      const w = document.documentElement.clientWidth;
      return [...document.querySelectorAll('.wrap *')].filter((el) => {
        if (el.closest('.tabs,.table-wrap,.sprite,svg')) return false;
        const r = el.getBoundingClientRect();
        return r.width && (r.right > w + 1 || r.left < -1);
      }).map((el) => el.className || el.tagName).slice(0, 5);
    });
    assert.deepEqual(over, [], `${label}: nothing spills past the frame`);
  }

  async function axisApart(frame, label) {
    const boxes = await frame.locator('#plot text.axis').evaluateAll((els) => { const bottom = Math.max(...els.map((el) => +el.getAttribute('y'))); return els.filter((el) => +el.getAttribute('y') === bottom).map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.right]; }).sort((a, b) => a[0] - b[0]); });
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i][0] - boxes[i - 1][1] >= 7.5, `${label}: date labels ${i - 1} and ${i} are ${Math.round(boxes[i][0] - boxes[i - 1][1])} px apart`);
  }

  for (const theme of ['light', 'dark']) {
    for (const width of [320, 390, 760, 1280]) {
      const { page, frame } = await open({ s: 'meta', theme }, { width, height: 900 });
      await frame.locator('.kpi .fig').first().waitFor();
      await noOverflow(frame, `meta ${theme} ${width}`);
      await axisApart(frame, `meta ${theme} ${width}`);
      if (theme === 'light' && width === 760) {
        assert.equal(await frame.locator('h1').innerText(), META_DISPLAY.title);
        assert.deepEqual(await frame.locator('.kpi .lbl').allInnerTexts(), ['Spend', 'Purchase ROAS', 'Link CTR'], 'Labels read as words, not mono capitals');
        const initial = SCENARIOS.meta.result();
        for (const key of META_ARGS.metrics.slice(0, 3)) {
          const points = DEFS[key].format === 'percent';
          const delta = initial.comparison.deltas[key][points ? 'percentagePoints' : 'relativePercent'];
          const flat = Math.abs(delta) < (points ? 0.005 : 0.05);
          const expected = key === 'spend' || flat ? null : delta > 0 ? 'good' : 'bad';
          assert.equal(await frame.locator(`.kpi[data-key="${key}"] .d`).getAttribute('data-tone'), expected, `${key}: spend is neutral; returns and rates follow their actual change`);
          if (points && !flat) assert.match(await frame.locator(`.kpi[data-key="${key}"] .d`).innerText(), /^[0-9.]+ pp/, 'A rate changes in points');
        }
        assert.equal(await frame.locator('#period .lbl').innerText(), 'Last 7 days');
        assert.equal(await frame.locator('.gapband').count(), 1, 'The missing day is drawn as a gap');
        assert.equal(await frame.locator('path.line[data-series="current"]').count(), 2, 'The line breaks at the missing day');
        assert.equal(await frame.locator('path.line.prev').count(), 1);
        await frame.locator('#plot').focus();
        await page.keyboard.press('Home');
        assert.equal(await frame.locator('#plot').getAttribute('aria-valuenow'), '1');
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
        assert.match(await frame.locator('#ro-value').innerText(), /No data for this day/);
        assert.match(await frame.locator('#plot').getAttribute('aria-valuetext'), /no data/);
        await page.keyboard.press('ArrowRight');
        assert.match(await frame.locator('#ro-value').innerText(), /^\$\d/);
        const box = await frame.locator('#plot').boundingBox();
        await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
        assert.equal(await frame.locator('#plot').getAttribute('aria-valuenow'), '7');
        await shot(page, `meta-${theme}-${width}-inspect.png`);
        await frame.locator('.tab', { hasText: 'Cost per link click' }).click();
        assert.equal(await frame.locator('.tab[aria-selected="true"]').innerText(), 'Cost per link click', 'KPI names read as words, not mono capitals');
        await frame.locator('[data-fk="view-table"]').click();
        assert.equal(await frame.locator('tbody tr').count(), 7);
        assert.match(await frame.locator(`tr[data-day="${utcDay(-4)}"]`).innerText(), /n\/a/);
        await shot(page, `meta-${theme}-${width}-table.png`);
        await frame.locator('[data-fk="view-chart"]').click();
        await page.evaluate(() => { window.replyMode = 'hold'; });
        await preset(frame, 'last_14_days');
        await frame.locator('#app[data-busy="true"]').waitFor();
        assert.equal(await frame.locator('.kpi .fig').count(), 3, 'The figures stay while loading');
        await sent(page, 'tools/call', 1);
        await shot(page, `meta-${theme}-${width}-loading.png`);
        await preset(frame, 'last_30_days');
        const calls = await sent(page, 'tools/call', 2);
        assert.deepEqual(calls.at(-1), { name: 'get_creative_trends', arguments: { workspace_id: 'ws_motion', platform: 'meta_ads', account_id: 'act_1048', since: utcDay(-30), until: utcDay(-1), metrics: META_ARGS.metrics, subject: META_ARGS.subject, compare_previous: true } });
        await page.evaluate(() => { window.replyMode = 'ok'; window.held[1](); });
        await frame.locator('#app[data-busy="false"]').waitFor();
        await page.evaluate(() => window.held[0]());
        await page.waitForTimeout(150);
        assert.equal(await frame.locator('#period .lbl').innerText(), 'Last 30 days', 'The late 14-day answer is ignored');
        await axisApart(frame, `meta ${theme} ${width} 30 days`);
        assert.equal(await frame.locator('tbody tr').count(), 0);
        await page.evaluate(() => { window.replyMode = 'fail'; });
        await preset(frame, 'last_7_days');
        await frame.locator('.status .err').waitFor();
        assert.equal(await frame.locator('#period .lbl').innerText(), 'Last 30 days');
        assert.equal(await frame.locator('#try-again').isVisible(), true);
        assert.match(await frame.locator('.status').innerText(), /figures shown are unchanged/);
        await page.evaluate(() => { window.replyMode = 'ok'; });
        await frame.locator('#try-again').click();
        await frame.locator('#app[data-busy="false"]').waitFor();
        assert.equal(await frame.locator('#period .lbl').innerText(), 'Last 7 days');
        await frame.locator('#kpis-toggle').click();
        await frame.locator('#kpi-list input[data-key="cost_per_inline_link_click"]').uncheck();
        await shot(page, `meta-${theme}-${width}-kpis.png`);
        await frame.locator('#kpi-apply').click();
        const last = (await sent(page, 'tools/call', 5)).at(-1).arguments.metrics;
        await frame.locator('#app[data-busy="false"]').waitFor();
        assert.deepEqual(last, ['spend', 'purchase_roas', 'inline_link_click_ctr']);
        assert.equal(await frame.locator('.tab').count(), 3);
        const before = await page.evaluate(() => window.received.filter((m) => m.method === 'tools/call').length);
        await frame.locator('.switch').click();
        assert.equal(await frame.locator('path.line.prev').count(), 0);
        assert.equal(await page.evaluate(() => window.received.filter((m) => m.method === 'tools/call').length), before);
        await frame.locator('.switch').click();
        await frame.locator('#discuss').click();
        const msg = (await sent(page, 'ui/message', 1)).at(-1).content[0].text;
        assert.match(msg, /120211223344556/);
        assert.match(msg, /act_1048/);
        assert.match(msg, /Do not attribute changes to causes or to creative fatigue/);
        await page.waitForTimeout(400);
        const ctx = await page.evaluate(() => window.received.filter((m) => m.method === 'ui/update-model-context').at(-1).params.structuredContent);
        assert.equal(ctx.kind, 'getmcpads_daily_trends_context');
        assert.deepEqual(ctx.period, { since: utcDay(-7), until: utcDay(-1) });
      } else {
        await shot(page, `meta-${theme}-${width}.png`);
      }
      await page.close();
    }
  }

  for (const theme of ['light', 'dark']) {
    for (const width of [320, 390, 1280]) {
      const { page, frame } = await open({ s: 'meta', theme }, { width, height: 900 });
      await frame.locator('.kpi .fig').first().waitFor();
      await frame.locator('#period').click();
      await frame.locator('#pop-el[role="dialog"]').waitFor();
      assert.equal(await frame.locator('#pop .cal-month').count(), width >= 820 ? 2 : 1);
      assert.match(await frame.locator('#cal-sum').innerText(), /^7 days · compared with /);
      const box = await frame.locator('#pop-el').boundingBox(), vw = width;
      assert.ok(box.x >= 0 && box.x + box.width <= vw + 1, `picker inside ${width}px`);
      const showDay = async (iso) => { for (let i = 0; i < 3 && !(await frame.locator(`#pop .cal-day[data-iso="${iso}"]`).count()); i++) await frame.locator(iso < (await frame.locator('#pop .cal-day').first().getAttribute('data-iso')) ? '#cal-prev' : '#cal-next').click(); };
      await showDay(utcDay(-10)); await frame.locator(`#pop .cal-day[data-iso="${utcDay(-10)}"]`).click();
      await showDay(utcDay(-3)); await frame.locator(`#pop .cal-day[data-iso="${utcDay(-3)}"]`).click();
      assert.match(await frame.locator('#cal-sum').innerText(), /^8 days · /);
      assert.match(await frame.locator('#cal-sum').innerText(), /^\d+ days · compared with /);
      await shot(page, `picker-${theme}-${width}.png`);
      await page.keyboard.press('Escape');
      assert.equal(await frame.locator('#pop-el').count(), 0);
      await page.close();
    }
  }

  for (const theme of ['light', 'dark']) {
    const { page, frame } = await open({ s: 'meta', theme, display: 'fullscreen' }, { width: 1280, height: 860 });
    await frame.locator('.kpi .fig').first().waitFor();
    await noOverflow(frame, `fullscreen ${theme}`);
    assert.equal(await frame.locator('#fullscreen').getAttribute('aria-label'), 'Exit full screen');
    await shot(page, `meta-${theme}-1280-fullscreen.png`);
    await page.close();
  }

  for (const theme of ['light', 'dark']) {
    for (const width of [390, 760]) {
      const { page, frame } = await open({ s: 'tiktok', theme }, { width, height: 900 });
      await frame.locator('.kpi .fig').first().waitFor();
      await noOverflow(frame, `tiktok ${theme} ${width}`);
      await axisApart(frame, `tiktok ${theme} ${width}`);
      assert.equal(await frame.locator('h1').innerText(), '3 ads');
      assert.equal(await frame.locator('#partial').isVisible(), true, 'Partial coverage is visible');
      assert.match(await frame.locator('.kpi .fig').first().innerText(), /€/);
      await frame.locator('#ads-toggle').click();
      assert.deepEqual(await frame.locator('#ads .id').allInnerTexts(), TIKTOK_ARGS.subject.ids);
      assert.match(await frame.locator('#ads').innerText(), /Name unavailable/);
      assert.equal(await frame.locator('.gapband').count(), 2);
      await shot(page, `tiktok-${theme}-${width}.png`);
      await page.close();
    }
  }

  {
    const { page, frame } = await open({ s: 'amazon', theme: 'light' }, { width: 760, height: 700 });
    await frame.locator('.calm').waitFor();
    assert.match(await frame.locator('.calm').innerText(), /Amazon report in preparation/);
    assert.equal(await frame.locator('#plot').count(), 0, 'No empty chart while pending');
    await shot(page, 'amazon-pending-light-760.png');
    await frame.locator('.kpi .fig').first().waitFor({ timeout: 12000 });
    const call = await page.evaluate(() => window.received.filter((m) => m.method === 'tools/call').at(-1).params);
    assert.equal(call.name, 'open_daily_trends');
    assert.deepEqual(call.arguments.reportJobs, { a: 'job-1' });
    await frame.locator('#period').click();
    assert.equal(await frame.locator('#pop [data-preset="last_90_days"]').count(), 0, 'Amazon stops at 31 days');
    await page.keyboard.press('Escape');
    await shot(page, 'amazon-ready-light-760.png');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'meta', theme: 'dark' }, { width: 760, height: 900 }, { reducedMotion: 'reduce' });
    await frame.locator('.kpi .fig').first().waitFor();
    assert.equal(await frame.locator('#plot svg.draw').count(), 0);
    assert.equal(await frame.locator('.kpi .fig.fresh').count(), 0);
    await frame.locator('.tab[aria-selected="true"]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await frame.locator('.tab[aria-selected="true"]').getAttribute('data-key'), 'purchase_roas');
    const ring = await frame.locator('.tab[aria-selected="true"]').evaluate((el) => getComputedStyle(el).outlineStyle);
    assert.equal(ring, 'solid', 'The focused tab draws its ring');
    await frame.locator('#kpis-toggle').click();
    await shot(page, 'meta-dark-760-kpis-reduced-motion.png');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'meta', theme: 'light', caps: 'none' }, { width: 390, height: 900 });
    await frame.locator('.kpi .fig').first().waitFor();
    await preset(frame, 'last_14_days');
    await frame.locator('#fallback').waitFor();
    assert.match(await frame.locator('#fallback-text').inputValue(), /open_daily_trends/);
    assert.equal(await page.evaluate(() => window.received.filter((m) => m.method === 'tools/call').length), 0);
    await page.close();
  }

  assert.deepEqual(errors, []);
  console.log(`Daily trends app passed its browser checks. Screenshots: ${output}`);
} finally {
  await browser?.close();
  server.close();
}
