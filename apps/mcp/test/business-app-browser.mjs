import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = readFileSync(join(root, 'src/business-app-markup.ts'), 'utf8');
const html = source.match(/String\.raw`([\s\S]*)`;\s*$/)[1];
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const output = resolve(process.env.BUSINESS_QA_OUTPUT || '/tmp/getmcpads-business-qa');
mkdirSync(output, { recursive: true });

const metric = (key, label, format, current, previous, direction = 'neutral') => ({
  key, label, format, current, previous,
  absolute: current === null || previous === null ? null : current - previous,
  relativePercent: current === null || previous === null || previous === 0 ? null : (current - previous) / Math.abs(previous) * 100,
  direction, definition: `${label} as reported by this source. Missing values are not zero.`,
});
const platforms = ['meta_ads', 'tiktok_ads', 'google_ads', 'pinterest_ads', 'ga4', 'search_console'];
const review = {
  schemaVersion: 1, id: '0b789d03-7143-4b7d-b187-86dfdc7f96cf', clientId: '42182d35-22d2-4370-b2fa-5ecbfad7b6db',
  clientRevision: 1, clientName: 'Atelier Studio', objective: 'Grow qualified acquisition while preserving conversion quality.',
  title: 'Acquisition review', createdAt: '2026-09-06T12:00:00Z', period: { since: '2026-07-01', until: '2026-07-31' },
  comparisonPeriod: { since: '2026-05-31', until: '2026-06-30' }, status: 'partial', revision: 7,
  methodology: ['Each source retains its currency and attribution.', 'The comparison is descriptive. It does not establish causality.'],
  sources: platforms.map((platform, i) => {
    const metrics = platform === 'ga4'
      ? [metric('sessions', 'Sessions', 'number', 24801, 22310, 'higher'), metric('engagedSessions', 'Engaged sessions', 'number', 15227, 14122, 'higher'), metric('keyEvents', 'Key events', 'number', 1102, 890, 'higher'), metric('ecommercePurchases', 'Purchases', 'number', 591, 488, 'higher'), metric('purchaseRevenue', 'Purchase revenue', 'currency', 46000, 44950, 'higher')]
      : platform === 'search_console'
        ? [metric('clicks', 'Organic clicks', 'number', 8940, 7680, 'higher'), metric('impressions', 'Impressions', 'number', 302130, 280420, 'neutral'), metric('ctr', 'CTR', 'percent', 2.96, 2.74, 'higher')]
        : [metric('spend', 'Spend', 'currency', 12480 + i * 910, 11500 + i * 600), metric('impressions', 'Impressions', 'number', 948120, 821910), metric('clicks', 'Clicks', 'number', 24801, 22310, 'higher'), metric(i === 0 ? 'lead' : 'conversions', i === 0 ? 'Qualified leads' : i === 1 ? 'Optimization results' : 'Conversions', 'number', 291 - i * 26, i === 2 ? 0 : 240 - i * 15, 'higher'), metric('ctr', 'CTR', 'percent', 2.14 + i / 10, 1.89 + i / 10, 'higher'), metric('cpc', 'CPC', 'currency', 0.58, 0.69, 'lower'), metric('cpm', 'CPM', 'currency', 13.4, 14.1, 'lower'), metric('cpa', 'Cost per result', 'currency', 42.89 + i * 3, i === 2 ? null : 47.92 + i * 3, 'lower')];
    const rows = Array.from({ length: 7 }, (_, j) => ({
      id: `${platform}-entity-${j + 1}`,
      name: j === 0 ? platform === 'ga4' ? 'Paid Social' : platform === 'search_console' ? '/collections/new-season' : 'FR_Prospecting_Summer_Collection / Business Manager' : j === 1 ? 'Exact business label.mp4' : j === 2 ? '<img src=x onerror=alert(1)> is text' : `Campaign ${j + 1} ${'long business name '.repeat(j === 3 ? 15 : 0)}`,
      current: Object.fromEntries(metrics.map(m => [m.key, j === 6 ? null : m.format === 'percent' ? j === 5 ? 0 : 1.2 + j / 10 : Math.round(m.current / (j + 2))])),
      previous: Object.fromEntries(metrics.map(m => [m.key, j === 5 ? null : m.format === 'percent' ? 1 + j / 10 : j === 4 ? 0 : Math.round((m.previous || 0) / (j + 3))])),
    }));
    return {
      key: `${platform}:account-${i + 1}`, source: { platform, ...(i === 0 ? { result_metric: 'lead' } : {}), account_id: `account-${i + 1}`, label: i === 0 ? 'France · Atelier Studio' : 'Atelier Studio' },
      status: i === 3 ? 'error' : i === 5 ? 'partial' : 'ready', currency: i === 2 ? 'USD' : i === 5 ? null : 'EUR',
      timezone: i === 5 ? 'America/Los_Angeles' : 'Europe/Paris', fetchedAt: '2026-09-06T12:02:00Z',
      metrics: i === 3 ? [] : metrics,
      breakdown: { dimension: platform === 'ga4' ? 'sessionDefaultChannelGroup' : platform === 'search_console' ? 'page' : 'campaign', rows: i === 3 ? [] : rows, limit: 30, partial: i === 5 },
      warnings: i === 5 ? ['Search Console may omit anonymized queries and reporting rows.'] : [],
      attribution: platform === 'ga4' ? 'GA4 event and session definitions; not an Ads conversion total.' : 'Native platform attribution. Definitions are not interchangeable across sources.',
      findings: i === 3 ? [] : [{ id: `change-${i}`, title: `${metrics[0].label} changed over the period`, detail: 'The same metric is compared with the previous equal-length period. This is an observation, not proof of its cause.', metric: metrics[0].key, evidence: [`Current: ${metrics[0].current}`, `Previous: ${metrics[0].previous}`], nextStep: 'Inspect the largest campaign changes and verify the delivery context.', kind: 'change' }],
      error: i === 3 ? 'Pinterest could not complete this report.' : null,
    };
  }),
};

const readyPinterest = structuredClone(review.sources[2]);
Object.assign(readyPinterest, { key: review.sources[3].key, source: review.sources[3].source, status: 'ready', currency: 'EUR', error: null });
readyPinterest.breakdown.rows.forEach(row => { row.id = row.id.replace('google_ads', 'pinterest_ads'); });

const tokens = dark => ({
  '--color-background-primary': dark ? '#30302E' : '#FFFFFF', '--color-background-secondary': dark ? '#262624' : '#F5F4ED',
  '--color-text-primary': dark ? '#FAF9F5' : '#141413', '--color-text-secondary': dark ? '#C2C0B6' : '#3D3D3A',
  '--color-border-primary': dark ? 'rgba(222,220,209,.4)' : 'rgba(31,30,29,.4)',
  '--color-border-secondary': dark ? 'rgba(222,220,209,.3)' : 'rgba(31,30,29,.3)',
  '--color-border-tertiary': dark ? 'rgba(222,220,209,.15)' : 'rgba(31,30,29,.15)',
  '--font-text-md-size': '16px', '--font-text-sm-size': '14px', '--font-text-xs-size': '12px',
});
const json = v => JSON.stringify(v).replace(/</g, '\u003c');
const host = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#eee}iframe{border:0;display:block;width:100%;height:780px}</style></head><body><script>
window.received=[];window.qaOptions=window.qaOptions||{};window.qaReview=${json(review)};window.completeReview=structuredClone(window.qaReview);window.readyPinterest=${json(readyPinterest)};window.qaDecisions=[];window.activeCalls=0;window.maxCalls=0;window.contexts=[];window.handshake=false;
if(window.qaOptions.omitMeta)window.qaReview.sources=window.qaReview.sources.filter(s=>s.source.platform!=='meta_ads');
if(window.qaOptions.running){window.qaReview.sources.forEach((s,i)=>{if(i>0){s.status='pending';s.metrics=[];s.findings=[];s.breakdown.rows=[];}});window.qaReview.revision=1;window.qaReview.status='running';}
window.payload=function(r){return {sourceCoverage:{available:qaOptions.omitMeta&&!r.sources.some(s=>s.source.platform==='meta_ads')?[completeReview.sources[0].source]:[],unsupported:qaOptions.omitMeta?[{platform:'rtb_house',account_id:'other',label:'Other source'}]:[]},displayMode:'business_review',review:structuredClone(r),decisions:structuredClone(qaDecisions),progress:{completed:r.sources.filter(s=>s.status!=='pending').length,total:r.sources.length,failed:r.sources.filter(s=>s.status==='error').length},nextAction:r.sources.some(s=>s.status==='pending')?{tool:'continue_business_review',arguments:{id:r.id},retryAfterSeconds:qaOptions.asyncPolls>0?(qaOptions.retryAfterSeconds||0.08):0}:null};};
window.deliver=function(method,params){document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');};
window.deliverReview=function(r){qaReview=structuredClone(r);deliver('ui/notifications/tool-result',{structuredContent:payload(qaReview)});};
window.addEventListener('message',async event=>{if(event.source!==document.querySelector('iframe')?.contentWindow)return;const m=event.data;if(m?.jsonrpc!=='2.0')return;m.receivedAt=Date.now();received.push(m);const reply=(result,error)=>event.source.postMessage({jsonrpc:'2.0',id:m.id,...(error?{error}:{result})},'*');
if(m.method==='ui/initialize'){reply({protocolVersion:'2026-01-26',hostCapabilities:qaOptions.caps||{serverTools:{},message:{text:{}},updateModelContext:{structuredContent:{}}},hostContext:{theme:'light',styles:{variables:${json(tokens(false))}},availableDisplayModes:['inline','fullscreen'],displayMode:'inline',containerDimensions:{maxHeight:780},safeAreaInsets:{top:0,right:0,bottom:72,left:0}}});}
else if(m.method==='ui/notifications/initialized'){handshake=true;deliver('ui/notifications/tool-result',{structuredContent:payload(qaReview)});}
else if(m.method==='tools/call'){activeCalls++;maxCalls=Math.max(maxCalls,activeCalls);const {name,arguments:args}=m.params;let data;const captured=qaReview;await new Promise(r=>setTimeout(r,qaOptions.toolDelay||10));try{
if(name==='continue_business_review'){if(args.include_source){const added=structuredClone(completeReview.sources[0]);added.status='pending';added.metrics=[];captured.sources.push(added);captured.revision++;reply({structuredContent:payload(captured)});return;}if(qaOptions.failContinue){qaOptions.failContinue=false;reply({isError:true,content:[{type:'text',text:'Fixture report unavailable; retry explicitly.'}]});return;}const i=args.retry_source?captured.sources.findIndex(s=>s.key===args.retry_source):captured.sources.findIndex(s=>s.status==='pending');if(i>=0){if(captured.sources[i].source.platform==='pinterest_ads'&&qaOptions.asyncPolls>0&&!args.retry_source){qaOptions.asyncPolls--;captured.revision++;data=payload(captured);reply({structuredContent:data});return;}captured.sources[i]=structuredClone(args.retry_source&&i===3?readyPinterest:completeReview.sources.find(s=>s.key===captured.sources[i].key));if(args.retry_source){captured.sources[i].status='ready';if(!captured.sources[i].metrics.length)captured.sources[i].metrics=structuredClone(completeReview.sources[0].metrics);captured.sources[i].error=null;}captured.revision++;}captured.status=captured.sources.some(s=>s.status==='pending')?'running':captured.sources.some(s=>s.status==='error'||s.status==='partial')?'partial':'ready';data=payload(captured);}
else if(name==='save_business_decision'){if(qaOptions.failSave){qaOptions.failSave=false;reply({isError:true,content:[{type:'text',text:'BUSINESS_CONFLICT: reload before editing; your draft is preserved.'}]});return;}const previous=qaDecisions.find(d=>d.id===args.id);const s=captured.sources.find(s=>s.key===args.source_key);const decision={...args,id:args.id||'decision-'+(qaDecisions.length+1),revision:args.id?args.revision+1:1,client_id:captured.clientId,createdAt:previous?.createdAt||'2026-09-06T13:00:00Z',updatedAt:'2026-09-06T13:10:00Z',baseline:previous?.baseline||{reviewId:args.review_id,period:captured.period,comparisonPeriod:captured.comparisonPeriod,sourceKey:args.source_key,entity:args.entity_id?{...s.breakdown.rows.find(r=>r.id===args.entity_id),dimension:s.breakdown.dimension}:null,metrics:s?s.metrics.filter(m=>!args.metric_key||m.key===args.metric_key):[],currency:s?.currency||null,timezone:s?.timezone||null,fetchedAt:s?.fetchedAt||null}};qaDecisions=qaDecisions.filter(d=>d.id!==decision.id);qaDecisions.unshift(decision);data={decision,decisions:qaDecisions};}
else if(name==='list_business_decisions'){data={decisions:structuredClone(qaDecisions)};}else{reply(null,{code:-32601,message:'Unknown fixture tool '+name});return;}
reply(qaOptions.jsonOnly?{content:[{type:'text',text:JSON.stringify(data)}]}:{structuredContent:data});}finally{activeCalls--;}}
else if(m.method==='ui/message'){if(qaOptions.declineMessage)reply(null,{code:-32000,message:'Message declined'});else reply({});}
else if(m.method==='ui/update-model-context'){contexts.push(m.params);if(qaOptions.declineContext)reply(null,{code:-32000,message:'Context declined'});else reply({});}
else if(m.method==='ui/request-display-mode'){const mode=m.params.mode;document.querySelector('iframe').style.height=mode==='fullscreen'?'920px':'780px';reply({mode});}
});</script><iframe title="Business review" sandbox="allow-scripts allow-same-origin" src="/app"></iframe></body></html>`;

const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(req.url === '/app' ? html : host);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: process.env.MCP_BROWSER_CHANNEL || "chrome" });
const errors = [];
const pages = [];
async function setup(options = {}, width = 1100) {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, ...(options.touch ? { isMobile: true, hasTouch: true } : {}) });
  const page = await context.newPage();pages.push(context);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(o => { window.qaOptions = o; }, options);
  await page.goto(url);
  const frame = page.frameLocator('iframe');
  await frame.locator('.source-row').first().waitFor();
  return { page, frame };
}
async function snapshot(page, name) {
  await page.locator('iframe').evaluate(async iframe => { await Promise.all(iframe.contentDocument.getAnimations().map(a => a.finished.catch(() => {}))); });
  await page.screenshot({ path: join(output, name) });
}
async function checkFit(frame, width) {
  assert.ok(await frame.locator('body').evaluate(n => n.scrollWidth <= innerWidth + 1), `No horizontal overflow at ${width}`);
  const box = await frame.locator('#app').boundingBox();
  assert.ok(box.height <= 781, `Inline app stays within host height at ${width}`);
  assert.equal(await frame.locator('#app').evaluate(n => parseFloat(getComputedStyle(n).paddingBottom)), 96, 'Host safe area is preserved');
}

const decisionFor = (r, extra = {}) => ({ id: '8a4f6c1e-1b2c-4d5e-8f90-0a1b2c3d4e5f', review_id: r.id, revision: 1, client_id: r.clientId, title: 'Check the prospecting mix', action: 'Compare delivery settings and keep the control unchanged.', successCriterion: 'Qualified leads under comparable delivery.', status: 'planned', outcome: '', source_key: r.sources[0].key, metric_key: 'lead', entity_id: null, page_id: null, follow_up_on: null, createdAt: '2026-09-06T13:00:00Z', updatedAt: '2026-09-06T13:10:00Z', baseline: { period: r.period, comparisonPeriod: r.comparisonPeriod, metrics: [r.sources[0].metrics[3]], currency: 'EUR' }, ...extra });
const messages = page => page.evaluate(() => received.filter(m => m.method === 'ui/message').map(m => m.params.content[0].text));

try {
  const missing = await setup({ omitMeta: true });
  assert.equal(await missing.frame.locator('.source-row').count(), 5);
  await missing.frame.locator('[data-add-source="meta_ads"]').click();
  await missing.frame.locator('.source-row[data-source-key="meta_ads:account-1"][data-status="ready"]').waitFor();
  assert.equal(await missing.frame.locator('.source-row').count(), 6);
  assert.equal(await missing.page.evaluate(() => received.filter(m => m.method === 'ui/message').length), 0);
  assert.equal(await missing.page.evaluate(() => received.filter(m => m.method === 'tools/call').length), 2);
  await missing.page.waitForFunction(() => Array.from(document.querySelector('iframe').contentDocument.querySelectorAll('.source-mark img')).every(i => i.complete && i.naturalWidth > 0));
  await snapshot(missing.page, 'source-coverage-after-add.png');

  const { page, frame } = await setup({ running: true });
  await frame.locator('#progress').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'tools/call' && m.params.name === 'continue_business_review').length), 5, 'Continue exactly one pending source per tool call');
  assert.equal(await page.evaluate(() => maxCalls), 1, 'Sources are loaded sequentially');
  assert.equal(await frame.locator('.source-row').count(), 6);
  assert.deepEqual(await frame.locator('.source-row').first().locator('.metric-label').allTextContents(), ['Spend · EUR', 'Qualified leads', 'Cost per result · EUR']);
  assert.deepEqual(await frame.locator('.source-row').nth(4).locator('.metric-label').allTextContents(), ['Sessions', 'Purchases', 'Purchase revenue · EUR']);
  assert.deepEqual(await frame.locator('.source-row').nth(5).locator('.metric-label').allTextContents(), ['Organic clicks', 'Impressions', 'CTR']);
  assert.match(await frame.locator('.source-row').first().locator('.source-change').innerText(), /^Qualified leads up 21.3%, largest change on /);
  assert.equal(await frame.locator('.source-row').nth(3).getAttribute('data-status'), 'error');
  assert.match(await frame.locator('.source-row').nth(3).innerText(), /Could not load/);
  assert.equal(await frame.locator('.source-row').nth(3).locator('.metric').count(), 0, 'A failed source stays isolated on its row');
  assert.match(await frame.locator('#coverage').evaluate(n => n.textContent), /not a combined revenue or conversion total/);
  assert.equal(await frame.locator('#content').evaluate(n => (n.textContent.match(/not a combined revenue/g) || []).length), 1, 'Caveats appear once');
  assert.equal(await frame.locator('#tab-decisions').count(), 0, 'No tabs');
  const visibleText = await frame.locator('#app').innerText();
  for (const id of [review.id, review.clientId, 'meta_ads-entity', 'Revision']) assert.ok(!visibleText.includes(id), `No technical ID in view: ${id}`);

  const initialCalls = await page.evaluate(() => received.filter(m => m.method === 'tools/call').length);
  await frame.locator('.source-row').first().click();
  assert.equal(await frame.locator('#source-kpis .kpi').count(), 6);
  assert.equal(await frame.locator('.breakdown tbody tr').count(), 7);
  assert.equal(await frame.locator('.breakdown thead .sort[aria-pressed="true"]').getAttribute('data-sort'), 'spend');
  await frame.locator('.breakdown thead [data-sort="lead"]').click();
  assert.equal(await frame.locator('.breakdown tbody tr').first().getAttribute('data-entity-id'), 'meta_ads-entity-1');
  assert.equal(await frame.locator('#content img:not(.source-mark img)').count(), 0, 'Entity names never become executable markup');
  assert.ok(!(await frame.locator('#app').innerText()).includes('meta_ads-entity'), 'Row IDs stay out of the human view');
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'tools/call').length), initialCalls, 'Navigation and sorting never fetch a report');
  await page.waitForFunction(key => contexts.some(p => p.structuredContent?.source?.key === key), review.sources[0].key);
  assert.equal(await frame.locator('#discuss-review').isHidden(), true, 'One action per level');

  await frame.locator('#record-decision').click();
  await page.waitForFunction(() => received.some(m => m.method === 'ui/message'));
  assert.deepEqual(await messages(page), ['Record a decision for Meta from this review.']);
  const asked = await page.evaluate(() => contexts.filter(c => c.structuredContent?.request).at(-1).structuredContent.request);
  assert.deepEqual(asked.fields, { review_id: review.id, source_key: review.sources[0].key, page_id: null, entity_id: null, metric_key: 'lead' });
  assert.match(asked.instruction, /save_business_decision/);
  await frame.locator('#request-line[data-phase="waiting"]').waitFor();
  assert.equal(await frame.locator('#record-decision').isDisabled(), true, 'No second request while one is pending');
  await page.evaluate(d => { qaDecisions.unshift(d); }, decisionFor(review));
  await frame.locator('.decision').first().waitFor({ timeout: 9000 });
  assert.equal(await page.evaluate(() => received.find(m => m.params?.name === 'list_business_decisions').params.arguments.client_id), review.clientId);
  assert.match(await frame.locator('#notice').innerText(), /Decision recorded/);
  const card = await frame.locator('.decision').first().innerText();
  assert.match(card, /Check the prospecting mix/);assert.match(card, /Success criterion/);assert.match(card, /Qualified leads 291, previously 240/);
  assert.ok(!card.includes(review.id) && !card.includes('8a4f6c1e'), 'Decision cards carry no IDs');
  assert.equal(await frame.locator('.decision input, .decision textarea, .decision select').count(), 0, 'The journal reads; it is not a form');
  await frame.locator('[data-update]').click();
  await page.waitForFunction(() => received.filter(m => m.method === 'ui/message').length === 2);
  assert.equal((await messages(page)).at(-1), 'Update my decision “Check the prospecting mix”.');

  await frame.locator('#back').click();
  await frame.locator('.source-row').nth(3).click();
  assert.equal(await frame.locator('.notice').count(), 1);
  await frame.locator('#retry-source').click();
  await frame.locator('#source-kpis').waitFor();
  assert.equal(await page.evaluate(() => received.filter(m => m.params?.arguments?.retry_source).at(-1).params.arguments.retry_source), review.sources[3].key);
  await frame.locator('#back').click();
  await frame.locator('.source-row').nth(5).click();
  assert.equal(await frame.locator('#retry-source').innerText(), 'Retry', 'Partial sources have an explicit retry');
  await frame.locator('#back').click();

  await frame.locator('#discuss-review').click();
  await page.waitForFunction(() => received.filter(m => m.method === 'ui/message').length === 3);
  assert.equal((await messages(page)).at(-1), 'Analyze this business review, source by source.');
  assert.match(await frame.locator('#notice').innerText(), /Sent to the conversation/);

  await page.evaluate(() => deliver('ui/notifications/tool-result', { structuredContent: { ...payload(qaReview), decisions: [], review: { ...qaReview, revision: qaReview.revision + 1 } } }));
  await frame.locator('.decision').first().waitFor();
  assert.equal(await frame.locator('.decision').count(), 1);
  for (const width of [320, 390, 1100]) {
    await page.setViewportSize({ width, height: 1000 });
    await checkFit(frame, width);
    await frame.locator('#app').evaluate(n => { n.scrollTop = n.querySelector('#decisions').offsetTop - 15; });
    await snapshot(page, `business-journal-${width}-light.png`);
    await frame.locator('#app').evaluate(n => { n.scrollTop = 0; });
  }
  await frame.locator('.source-row').first().click();
  await page.waitForTimeout(350);
  await frame.locator('#back').click();
  await page.waitForFunction(() => contexts.at(-1)?.structuredContent?.source === null);
  assert.equal(await page.evaluate(() => contexts.at(-1).structuredContent.request), null, 'A finished request leaves the context');

  const paused = await setup({ running: true, failContinue: true });
  await paused.frame.locator('#notice').filter({ hasText: 'Review paused' }).waitFor();
  assert.equal(await paused.page.evaluate(() => received.filter(m => m.params?.name === 'continue_business_review').length), 1);
  await paused.frame.locator('#continue').click();
  await paused.frame.locator('#progress').waitFor({ state: 'hidden' });

  const asynchronous = await setup({ running: true, asyncPolls: 4, retryAfterSeconds: 0.08 });
  await asynchronous.frame.locator('#progress').waitFor({ state: 'hidden' });
  const polls = await asynchronous.page.evaluate(() => received.filter(m => m.params?.name === 'continue_business_review'));
  assert.equal(polls.length, 9, 'Four asynchronous pending responses do not trigger a false stalled-source error');
  assert.ok(polls[1].receivedAt - polls[0].receivedAt >= 75, 'Server retryAfterSeconds is honored');
  const bounded = await setup({ running: true, asyncPolls: 100, retryAfterSeconds: 0.002, toolDelay: 1 });
  await bounded.frame.locator('#notice').filter({ hasText: 'Review paused' }).waitFor();
  assert.equal(await bounded.page.evaluate(() => received.filter(m => m.params?.name === 'continue_business_review').length), 20, 'Automatic continuation is bounded');
  await bounded.frame.locator('.source-row').first().click();
  await bounded.frame.locator('#source-kpis').waitFor();
  assert.match(await bounded.frame.locator('#source-kpis').innerText(), /12,480/, 'Completed source evidence remains usable after a paused job');

  const race = await setup({ running: true, toolDelay: 300 });
  await race.page.waitForFunction(() => received.some(m => m.params?.name === 'continue_business_review'));
  const newer = structuredClone(review);newer.id = 'f645063f-68a3-483b-82d7-c334557fe290';newer.title = 'A different saved review';
  await race.page.evaluate(r => deliverReview(r), newer);
  await race.page.waitForTimeout(450);
  assert.equal(await race.frame.locator('#title').innerText(), newer.title);

  const limited = await setup({ running: true, caps: {} });
  assert.equal(await limited.page.evaluate(() => received.filter(m => m.method === 'tools/call').length), 0);
  await limited.frame.locator('#continue').click();
  assert.match(await limited.frame.locator('#fallback-text').inputValue(), /continue_business_review/);
  assert.equal(await limited.page.evaluate(() => contexts.length), 0);
  await limited.frame.locator('#close-fallback').click();
  await limited.frame.locator('.source-row').first().click();
  await limited.frame.locator('#record-decision').click();
  assert.match(await limited.frame.locator('#fallback-text').inputValue(), /"source_key": "meta_ads:account-1"/, 'Without messages, the full request is ready to copy');
  assert.equal(await limited.frame.locator('#request-line').count(), 0, 'Nothing pretends to be drafting');
  const declined = await setup({ declineContext: true, declineMessage: true });
  await declined.frame.locator('#app[data-context-sync="declined"]').waitFor();
  const before = await declined.page.evaluate(() => contexts.length);
  await declined.frame.locator('.source-row').first().click();
  await declined.frame.locator('.breakdown thead [data-sort="cpa"]').click();
  await declined.page.waitForTimeout(400);
  assert.equal(await declined.page.evaluate(() => contexts.length), before);
  await declined.frame.locator('#back').click();
  await declined.frame.locator('#discuss-review').click();
  await declined.frame.locator('#fallback').waitFor({ state: 'visible' });
  assert.match(await declined.frame.locator('#fallback-text').inputValue(), /"review"/, 'The copy fallback keeps the full review');
  const textHost = await setup({ caps: { serverTools: {}, message: { text: {} }, updateModelContext: { text: {} } }, jsonOnly: true });
  await textHost.page.waitForFunction(() => contexts.length > 0);
  assert.equal(await textHost.page.evaluate(() => contexts[0].structuredContent), undefined);
  assert.equal(await textHost.page.evaluate(() => JSON.parse(contexts[0].content[0].text).kind), 'business_review_context');
  await textHost.frame.locator('.source-row').nth(3).click();await textHost.frame.locator('#retry-source').click();await textHost.frame.locator('#source-kpis').waitFor();
  await textHost.frame.locator('body').evaluate(() => window.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { review: { id: 'forged' } } } }, '*'));
  assert.equal(await textHost.frame.locator('#title').innerText(), review.title, 'Messages from outside the parent bridge are ignored');

  const visual = await setup({ touch: true });
  for (const width of [320, 390, 760, 1440]) {
    await visual.page.setViewportSize({ width, height: 1000 });
    for (const dark of [false, true]) {
      await visual.page.evaluate(({ dark, variables, data }) => { deliver('ui/notifications/host-context-changed', { theme: dark ? 'dark' : 'light', styles: { variables }, displayMode: 'inline', containerDimensions: { maxHeight: 780 }, safeAreaInsets: { bottom: 72, top: 0, left: 0, right: 0 } });deliverReview(data); }, { dark, variables: tokens(dark), data: review });
      await checkFit(visual.frame, width);
      await snapshot(visual.page, `business-overview-${width}-${dark ? 'dark' : 'light'}.png`);
      if (width <= 430) { const box = await visual.frame.locator('#discuss-review').boundingBox(), title = await visual.frame.locator('#title').boundingBox(); assert.ok(Math.abs(box.x - title.x) <= 1, 'Analyze review aligns with the title at ' + width); }
      await visual.frame.locator('.source-row').first().click();
      await checkFit(visual.frame, width);
      await snapshot(visual.page, `business-source-${width}-${dark ? 'dark' : 'light'}.png`);
      await visual.frame.locator('#app').evaluate(n => { n.scrollTop = n.querySelector('.breakdown').offsetTop - 15; });
      await snapshot(visual.page, `business-breakdown-${width}-${dark ? 'dark' : 'light'}.png`);
      assert.equal(await visual.frame.locator('button:not([aria-label])').evaluateAll(nodes => nodes.filter(n => n.getBoundingClientRect().width && !n.textContent.trim()).length), 0, 'Visible buttons have accessible names');
      await visual.frame.locator('#back').click();
    }
  }
  await visual.page.setViewportSize({ width: 390, height: 1000 });
  for (let i = 0; i < platforms.length; i++) {
    await visual.frame.locator('.source-row').nth(i).click();
    if (i === 3) { await visual.frame.locator('#retry-source').click();await visual.frame.locator('#source-kpis').waitFor(); }
    await checkFit(visual.frame, 390);
    await snapshot(visual.page, `business-${platforms[i]}-390.png`);
    await visual.frame.locator('#back').click();
  }
  await visual.frame.locator('#expand').click();
  await visual.frame.locator('html[data-display="fullscreen"]').waitFor();
  assert.equal(await visual.frame.locator('body').evaluate(() => innerHeight), 920);
  await snapshot(visual.page, 'business-fullscreen-390.png');
  await textHost.page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({ jsonrpc: '2.0', id: 'teardown-qa', method: 'ui/resource-teardown', params: {} }, '*'));
  await textHost.page.waitForFunction(() => received.some(m => m.id === 'teardown-qa' && m.result));
  assert.equal(await textHost.page.evaluate(() => JSON.parse(contexts.at(-1).content[0].text).active), false, 'Teardown clears the passive source context');
  assert.deepEqual(errors, []);
  console.log(`Business review browser checks passed. Screenshots: ${output}`);
} finally {
  for (const context of pages) await context.close();
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
