import assert from 'node:assert/strict';
import ts from 'typescript';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const source = readFileSync(join(root, 'src/creative-app-markup.ts'), 'utf8');
const shareSource=readFileSync(join(root,'src/creative-review-share-markup.ts'),'utf8');
const shareJs=ts.transpileModule(shareSource,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {renderSharedReview}=await import('data:text/javascript;base64,'+Buffer.from(shareJs).toString('base64'));
const html = source.match(/String\.raw`([\s\S]*)`;\s*$/)[1];
const output = resolve(process.env.GALLERY_QA_OUTPUT || '/tmp/getmcpads-gallery-design-qa');
mkdirSync(output, { recursive: true });
const definitions = [
  { key: 'spend', label: 'Spend', format: 'currency' },
  { key: 'impressions', label: 'Impressions', format: 'number' },
  { key: 'ctr', label: 'CTR', format: 'percent' },
  { key: 'roas', label: 'ROAS', format: 'ratio' },
];
definitions.forEach(m => { m.category = 'Overview'; m.aggregation = ['spend','impressions'].includes(m.key) ? 'sum' : 'derived'; });
definitions.push(
  {key:'cta_conversion',label:'Conversions (CTA)',format:'number',category:'Attribution',description:'Click-through attribution conversions',attributionType:'CTA',aggregation:'sum'},
  {key:'vta_conversion',label:'Conversions (VTA)',format:'number',category:'Attribution',description:'View-through attribution conversions',attributionType:'VTA',aggregation:'sum'},
  {key:'engaged_view_through_conversions',label:'Conversions (EVTA)',format:'number',category:'Attribution',description:'Engaged view-through attribution conversions',attributionType:'EVTA',aggregation:'sum'},
  {key:'reach',label:'Reach',format:'number',category:'Delivery',description:'Unique people reached',aggregation:'single'},
  {key:'average_video_play',label:'Average video play',format:'duration',category:'Video',description:'Average playback duration in seconds',aggregation:'single'},
);
const result = {
  structuredContent: {
    title: 'TikTok creative performance', platform: 'tiktok_ads', account_id: 'account-fixture',
    period: { since: '2026-07-01', until: '2026-07-31' }, currency: 'EUR',
    metrics: ['spend', 'impressions', 'ctr'], metricDefinitions: definitions,
    query: { platform: 'tiktok_ads', account_id: 'account-fixture', since: '2026-07-01', until: '2026-07-31', metrics: ['spend', 'impressions', 'ctr'], limit: 30 },
    totals: { spend: 4212.59, impressions: 624720, ctr: 1.64 },
    coverage: { reportingAds: 6 }, warnings: ['Metrics describe ads that use the creative. Shared ads can appear on more than one card.'],
    creatives: [
      { id: 'summer-shoes', name: 'FR_Prospecting_V1.mp4 / FR_Retargeting_V2', nameSource: 'ad', assetName: 'upload_final_7.png', relatedAds: [{ id: 'ad-prospecting', name: 'FR_Prospecting_V1.mp4' }, { id: 'ad-retargeting', name: 'FR_Retargeting_V2' }], adIds: ['ad-prospecting', 'ad-retargeting'], platform: 'tiktok_ads', kind: 'image', thumbnail: 'https://fixtures.example/shoes.svg', width: 1080, height: 1350, metrics: { spend: 1954.12, impressions: 286100, ctr: 1.82 }, sharesAdWith: 1, ads: 2 },
      { id: 'weekend-bag', name: 'Weekend essentials', platform: 'tiktok_ads', kind: 'video', thumbnail: 'https://fixtures.example/bag.svg', width: 1080, height: 1920, metrics: { spend: 1187.43, impressions: 192600, ctr: 2.17 }, sharesAdWith: 0, ads: 1 },
      { id: 'linen-shirt', name: 'Light layers / linen', platform: 'tiktok_ads', kind: 'image', thumbnail: 'https://fixtures.example/linen.svg', width: 1080, height: 1350, metrics: { spend: 721.04, impressions: 146020, ctr: 0 }, sharesAdWith: 0, ads: 2 },
      { id: 'no-cover', name: 'Creative without preview', platform: 'tiktok_ads', kind: 'image', metrics: { spend: 350, impressions: null, ctr: null }, sharesAdWith: 0, ads: 1 },
    ],
  }, content: [{ type: 'text', text: 'Synthetic gallery fixture' }],
};
const reviewFixture={
  id:'9118a2ad-7f8e-4f4e-ae3b-476c31f50d36',title:'Weekly creative review',createdAt:'2026-09-06T00:00:00Z',
  platform:'tiktok_ads',account_id:'account-fixture',period:{since:'2026-07-01',until:'2026-07-31'},comparisonPeriod:{since:'2026-05-31',until:'2026-06-30'},
  primaryMetric:'ctr',direction:'higher',metrics:['spend','impressions','ctr'],metricDefinitions:definitions,currency:'EUR',brief:null,
  coverage:{partial:false,scope:'Same ad IDs in both periods; overlapping visual cards are not additive.',reviewedAssets:2,candidateAssets:4},
  warnings:[],methodology:['Changes are descriptive, not statistical significance.','Missing prior rows are unknown, not zero.'],
  items:result.structuredContent.creatives.slice(0,2).map((c,i)=>({
    creative:{id:c.id,name:c.name,kind:c.kind,platform:c.platform,relatedAds:c.relatedAds,sharesAdWith:c.sharesAdWith,ads:c.ads},
    subject:{type:'ad',ids:i?['3']:['1','2']},metrics:c.metrics,previousMetrics:{spend:1500,impressions:220000,ctr:i?2.5:1.1},
    deltas:{spend:{absolute:454.12,relativePercent:30.27,percentagePoints:null},impressions:{absolute:66100,relativePercent:30.05,percentagePoints:null},ctr:{absolute:i?-.33:.72,relativePercent:i?-13.2:65.45,percentagePoints:i?-.33:.72}},
    status:i?'declining':'improving',targetStatus:'not_set',reasons:['Same named ads were compared. A change is not proof of a winning hook.'],
    nextTest:{hypothesis:'A controlled variant may improve CTR.',action:'Inspect the creative, then change one element with comparable delivery.',successMetric:'ctr'},evidenceComplete:true,
  })),summary:{improving:1,declining:1,stable:0,insufficient_data:0},
};
const poster = (name) => {
  const styles = {
    shoes: ['#c8dddd', '#356060', 'Summer edit', 'The everyday sandal'],
    bag: ['#ead2b0', '#7a4828', 'Weekend', 'Pack a little lighter'],
    linen: ['#dad9ca', '#465743', 'Light layers', 'Made for slower days'],
  };
  const [bg, fg, title, subtitle] = styles[name] || styles.shoes;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="720" viewBox="0 0 540 720"><rect width="540" height="720" fill="${bg}"/><text x="270" y="90" text-anchor="middle" fill="${fg}" font-family="Georgia" font-size="48">${title}</text><ellipse cx="270" cy="540" rx="145" ry="28" fill="${fg}" opacity=".12"/><path d="M166 258Q270 180 374 258L394 483Q276 565 146 483Z" fill="${fg}" opacity=".78"/><path d="M210 264Q214 139 270 159Q325 139 330 264" fill="none" stroke="${fg}" stroke-width="16"/><text x="270" y="640" text-anchor="middle" fill="${fg}" font-family="Arial" font-size="22">${subtitle}</text><text x="270" y="680" text-anchor="middle" fill="${fg}" font-family="Arial" font-size="13">DEMONSTRATION CREATIVE</text></svg>`;
};
let sharedIdentityFixture = null;
const server = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if(_req.url==='/shared-identity' && sharedIdentityFixture){res.end(renderSharedReview(sharedIdentityFixture));return;}
  if(_req.url==='/shared'){res.end(renderSharedReview(reviewFixture));return;}
  res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:#ededed}iframe{display:block;width:100%;height:900px;border:0}</style><script>
    window.received=[];window.fixture=${JSON.stringify(result).replaceAll('<', '\\u003c')};window.replyMode='ok';window.savedViews=[];
    window.reviewFixture=${JSON.stringify(reviewFixture).replaceAll('<','\\u003c')};window.reviews=[];window.clientBrief=null;window.contextMode='ok';
    window.caps=window.qaCaps||{serverTools:{},message:{text:{}},openLinks:{}};
    window.deliver=function(method,params){document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method,params},'*')};
    addEventListener('message',event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;window.received.push(m);
      const reply=(data)=>event.source.postMessage({jsonrpc:'2.0',id:m.id,...data},'*');
      if(m.method==='ui/initialize')reply({result:{protocolVersion:'2026-01-26',hostInfo:{name:'Gallery QA host',version:'1'},hostCapabilities:window.caps,hostContext:{theme:'light',availableDisplayModes:['inline','fullscreen'],displayMode:'inline',containerDimensions:{maxHeight:900}}}});
      if(m.method==='ui/notifications/initialized')window.deliver('ui/notifications/tool-result',window.fixture);
      if(m.method==='ui/notifications/size-changed')document.querySelector('iframe').style.height=m.params.height+'px';
      if(m.method==='ui/request-display-mode'){reply({result:{mode:m.params.mode}});document.querySelector('iframe').style.height=m.params.mode==='fullscreen'?'900px':'900px';}
      if(m.method==='ui/message' && window.replyMode!=='silent')reply(window.replyMode==='error'?{error:{code:-32000,message:'Message declined'}}:window.replyMode==='isError'?{result:{isError:true}}:{result:{}});
      if(m.method==='ui/update-model-context'){
        if(window.contextMode==='hold')window.releaseContext=()=>reply({result:{}});
        else reply(window.contextMode==='decline'?{error:{code:-32601,message:'Unsupported context'}}:{result:{}});
      }
      if(m.method==='tools/call'){
        if(window.replyMode==='toolError'){reply({result:{isError:true,content:[{type:'text',text:'Unavailable'}]}});return;}
        const name=m.params.name,args=m.params.arguments;
        const structured=data=>reply({result:{structuredContent:data,content:[{type:'text',text:JSON.stringify(data)}]}});
        if(name==='get_creative_brief'){structured({brief:window.clientBrief,metricDefinitions:window.fixture.structuredContent.metricDefinitions});return;}
        if(name==='save_creative_brief'){window.clientBrief={...args.profile,platform:args.platform,account_id:args.account_id,revision:args.revision+1,updatedAt:new Date().toISOString()};structured({brief:window.clientBrief});return;}
        if(name==='delete_creative_brief'){window.clientBrief=null;structured({deleted:true});return;}
        if(name==='list_creative_reviews'){structured({reviews:window.reviews.map(r=>({id:r.id,title:r.title,period:r.period,createdAt:r.createdAt,primaryMetric:r.primaryMetric,itemCount:r.items.length})),limit:50});return;}
        if(name==='create_creative_review'){
          const review=JSON.parse(JSON.stringify(window.reviewFixture));review.title=args.title||review.title;review.period={since:args.since,until:args.until};review.brief=window.clientBrief;
          if(args.creative_ids)review.items=review.items.filter(i=>args.creative_ids.includes(i.creative.id));window.reviews=[review];
          const done=()=>structured({displayMode:'review',review,creatives:window.fixture.structuredContent.creatives});
          if(window.replyMode==='holdReview')window.releaseReview=done;else done();return;
        }
        if(name==='open_creative_review'){const done=()=>structured({displayMode:'review',review:window.reviews.find(r=>r.id===args.id),share:{active:false,expiresAt:null}});if(window.replyMode==='holdReview')window.releaseReview=done;else done();return;}
        if(name==='delete_creative_review'){window.reviews=window.reviews.filter(r=>r.id!==args.id);structured({deleted:true});return;}
        if(name==='share_creative_review'){const expiresAt=new Date(Date.now()+7*86400000).toISOString();structured({url:'https://mcp.example.com/reviews/'+'a'.repeat(64),expiresAt,share:{active:true,expiresAt}});return;}
        if(name==='revoke_creative_review_share'){structured({revoked:window.revokeResult!==false});return;}
        if(name==='list_creative_views'){structured({views:window.savedViews});return;}
        if(name==='save_creative_view'){
          const view={id:args.id||'60cf3c10-346f-481f-ab55-1c9f08e703c8',revision:(args.revision||0)+1,name:args.name,clientLabel:args.clientLabel||null,config:args.config,updatedAt:new Date().toISOString()};
          window.savedViews=window.savedViews.filter(v=>v.id!==view.id).concat(view);structured({view});return;
        }
        if(name==='delete_creative_view'){window.savedViews=window.savedViews.filter(v=>v.id!==args.id);structured({deleted:true,id:args.id});return;}
        if(name==='open_creative_view'){
          const savedView=window.savedViews.find(v=>v.id===args.id),config=savedView.config;
          const data=JSON.parse(JSON.stringify(window.fixture.structuredContent));data.savedView=savedView;data.fetchedAt=new Date().toISOString();data.displayMode=config.displayMode;
          data.period=config.periodSpec.type==='fixed'?{since:config.periodSpec.since,until:config.periodSpec.until}:{since:'2026-07-01',until:'2026-07-31'};
          const query={platform:config.platform,account_id:config.account_id,...data.period,limit:config.limit};
          if(config.displayMode==='gallery'){data.galleryQuery={...query,media_type:config.media_type};delete data.query;delete data.metrics;delete data.metricDefinitions;delete data.currency;data.creatives.forEach(c=>delete c.metrics);}
          else {data.query={...query,metrics:config.metrics};data.metrics=config.metrics;}
          structured(data);return;
        }
        if(name==='get_creative_trends'){
          const since=Date.parse(args.since),until=Date.parse(args.until),length=Math.round((until-since)/86400000)+1;
          const date=(base,n)=>new Date(base+n*86400000).toISOString().slice(0,10);
          const daily=Array.from({length},(_,i)=>({date:date(since,i),metrics:Object.fromEntries(args.metrics.map(k=>[k,i===2?null:k==='ctr'?1+i*.04:k==='spend'?i===0?0:20+i*2:100+i*12]))}));
          const totals=Object.fromEntries(args.metrics.map(k=>[k,k==='ctr'?1.9:k==='spend'?1954.12:286100]));
          const previous=since-length*86400000;
          const data={platform:args.platform,account_id:args.account_id,subject:args.subject,metrics:args.metrics,metricDefinitions:window.fixture.structuredContent.metricDefinitions,currency:'EUR',timezone:'Europe/Paris',period:{since:args.since,until:args.until},daily,totals,firstSeen:null,fetchedAt:new Date().toISOString(),warnings:['First delivery is unknown. Missing values are not zero.'],coverage:{partial:false,scope:'Whole-ad metrics for selected ad IDs'}};
          if(args.compare_previous)data.comparison={period:{since:date(previous,0),until:date(since,-1)},daily:daily.map((d,i)=>({...d,date:date(previous,i),metrics:Object.fromEntries(Object.entries(d.metrics).map(([k,v])=>[k,v===null?null:k==='ctr'?v-0.2:v/1.1]))})),totals,deltas:Object.fromEntries(args.metrics.map(k=>[k,{absolute:k==='ctr'?0.2:30,relativePercent:k==='ctr'?null:10,percentagePoints:k==='ctr'?0.2:null}]))};
          if(window.replyMode==='holdTrend')window.releaseTrend=()=>structured(data);else structured(data);return;
        }
        const data=JSON.parse(JSON.stringify(window.fixture));data.structuredContent.query=m.params.arguments;data.structuredContent.period={since:m.params.arguments.since,until:m.params.arguments.until};data.structuredContent.metrics=m.params.arguments.metrics;
        data.structuredContent.creatives.forEach(c=>{c.metrics=Object.fromEntries(m.params.arguments.metrics.map(k=>[k,k==='roas'?0:c.metrics[k]]))});reply({result:data});
      }
    });
  </script><iframe title="Creative gallery" sandbox="allow-scripts allow-same-origin"></iframe><script>document.querySelector('iframe').srcdoc=${JSON.stringify(html).replaceAll('<', '\\u003c')};</script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const hostTokens = (dark) => ({
    '--color-background-primary': dark ? '#30302E' : '#FFFFFF',
    '--color-background-secondary': dark ? '#262624' : '#F5F4ED',
    '--color-text-primary': dark ? '#FAF9F5' : '#141413',
    '--color-text-secondary': dark ? '#C2C0B6' : '#3D3D3A',
    '--color-border-primary': dark ? 'rgba(222,220,209,.4)' : 'rgba(31,30,29,.4)',
    '--color-border-secondary': dark ? 'rgba(222,220,209,.3)' : 'rgba(31,30,29,.3)',
    '--color-border-tertiary': dark ? 'rgba(222,220,209,.15)' : 'rgba(31,30,29,.15)',
    '--font-sans': 'system-ui, sans-serif', '--font-mono': 'ui-monospace, monospace',
    '--font-text-xs-size': '12px', '--font-text-sm-size': '14px', '--font-text-md-size': '16px',
  });
async function pickMenu(frame, id, value) {
  await frame.locator(`#${id}-menu`).click();
  await frame.locator(`#pop-list .mopt[data-value="${value}"]`).click();
  assert.equal(await frame.locator('#pop-el').count(), 0, `The ${id} menu closes after a choice`);
}
async function showDay(frame, iso) {
  for (let step = 0; step < 40; step++) {
    if (await frame.locator(`.cal-day[data-iso="${iso}"]`).count()) return;
    const first = await frame.locator('.cal-day').first().getAttribute('data-iso');
    await frame.locator(iso < first ? '#cal-prev' : '#cal-next').click();
  }
  throw new Error(`The calendar never showed ${iso}`);
}
async function pickRange(frame, toggle, { since, until, apply = true } = {}) {
  await frame.locator(toggle).click();
  await frame.locator('#pop-el[role="dialog"]').waitFor();
  if (since) { await frame.locator('#cal-since').click(); await showDay(frame, since); await frame.locator(`.cal-day[data-iso="${since}"]`).click(); }
  if (until) { await frame.locator('#cal-until').click(); await showDay(frame, until); await frame.locator(`.cal-day[data-iso="${until}"]`).click(); }
  if (apply) await frame.locator('#cal-apply').click();
}
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.GALLERY_BROWSER_CHANNEL || 'chrome' });
  const errors = [];
  if(process.env.GALLERY_QA_ONLY!=='review'){
  const page = await browser.newPage({ viewport: { width: 820, height: 1000 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://fixtures.example/**', route => new URL(route.request().url()).pathname === '/unavailable.svg' ? route.fulfill({ status: 404, body: 'Unavailable fixture preview' }) : route.fulfill({ contentType: 'image/svg+xml', body: poster(new URL(route.request().url()).pathname.slice(1, -4)) }));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const frame = page.frameLocator('iframe');
  async function assertKpiSelectorsVisible(count = 3) {
    assert.equal(await frame.locator('#query-toggle').isVisible(), true, 'The period is always in hand');
    for (let index = 0; index < count; index++) {
      assert.equal(await frame.locator(`#kpi-${index}`).isVisible(), true, `KPI ${index + 1} is always in hand`);
    }
  }
  async function settled() {
    await frame.locator('#app[data-busy="false"]').waitFor();
  }
  async function pickKpi(opener, search, label) {
    await frame.locator(opener).click();
    await frame.locator('#metric-search').fill(search);
    await frame.locator('.kpi-opt', { hasText: label }).first().click();
  }
  async function screenshot(name) {
    await page.waitForFunction(() => {
      const iframe = document.querySelector('iframe');
      const app = iframe.contentDocument.getElementById('app');
      return app && Math.abs(iframe.getBoundingClientRect().height - Math.ceil(app.getBoundingClientRect().height)) < 2;
    });
    await frame.locator('body').evaluate(async () => { await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))); });
    await page.screenshot({ path: join(output, name), fullPage: true });
  }
  await frame.locator('.row.cards').first().waitFor();
  assert.equal(await page.evaluate(() => received.find(m => m.method === 'ui/initialize').params.protocolVersion), '2026-01-26');
  assert.equal(await frame.locator('.foot .kpis').first().locator('.kpi').count(), 3);
  assert.equal(await frame.locator('#query-controls').isVisible(), false);
  assert.equal(await frame.locator('#kpi-tray').isVisible(), false);
  const firstCardTop = await frame.locator('.tile').first().evaluate(node => node.getBoundingClientRect().top);
  assert.ok(firstCardTop < 340, `The first ad starts right after the report card (${firstCardTop}px)`);
  await assertKpiSelectorsVisible();
  assert.deepEqual(await frame.locator('.score-v').allInnerTexts(), ['€4,213', '624,720', '1.64%']);
  assert.equal(await frame.locator('#pop-el').count(), 0, 'Custom dates wait in the period picker');
  assert.equal(await frame.locator('.foot .nm').first().innerText(), 'FR_Prospecting_V1.mp4');
  assert.match(await frame.locator('.runs').first().innerText(), /Metrics combined across 2 ads/);
  await frame.locator('.compare-toggle').first().click();
  const callsBeforeView = await page.evaluate(() => received.filter(m => m.method === 'tools/call').length);
  await frame.locator('#view-visuals').click();
  assert.equal(await frame.locator('#app').getAttribute('data-view'), 'gallery');
  assert.equal(await frame.locator('#query-controls').isVisible(), false);
  assert.equal(await frame.locator('#query-toggle').isVisible(), false);
  assert.equal(await frame.locator('#sheet .kpi:visible').count(), 0);
  assert.equal(await frame.locator('.row.cards').count(), 0);
  await screenshot('gallery-visual-mode.png');
  await frame.locator('.card').first().click();
  assert.equal(await frame.locator('#loupe-numbers').isVisible(), false);
  await frame.locator('#analyze-loupe').click();
  await frame.locator('#action-notice').filter({hasText:'Request prepared in the conversation'}).waitFor();
  const visualMessage = await page.evaluate(() => received.filter(m => m.method === 'ui/message').at(-1));
  assert.match(visualMessage.params.content[0].text, /visual-only request/);
  assert.doesNotMatch(visualMessage.params.content[0].text, /"metrics":/);
  assert.equal(await frame.locator('#loupe').isVisible(), false, 'Analyze returns to the gallery');
  await frame.locator('#view-performance').click();
  await assertKpiSelectorsVisible();
  assert.equal(await frame.locator('.compare-toggle[aria-pressed="true"]').count(), 1);
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'tools/call').length), callsBeforeView);
  await frame.locator('#clear-selection').click();

  await frame.locator('#search').fill('ad-retargeting');
  assert.equal(await frame.locator('.tile').count(), 1, 'All contributing ad IDs are searchable');
  await frame.locator('.card').first().click();
  await frame.locator('#loupe-identity summary').click();
  assert.equal(await frame.locator('#loupe-name').innerText(), 'FR_Prospecting_V1.mp4');
  assert.match(await frame.locator('#loupe-identity').innerText(), /FR_Prospecting_V1.mp4[\s\S]*ad-prospecting[\s\S]*FR_Retargeting_V2[\s\S]*ad-retargeting/);
  assert.doesNotMatch(await frame.locator('#loupe-identity').innerText(), /upload_final_7.png/);
  await frame.locator('#close').click();
  await frame.locator('#search').fill('');
  await page.evaluate(() => {
    window.fixture.structuredContent.metricDefinitions.push({ key: 'qualified_leads', label: 'Qualified leads', format: 'number' });
    window.fixture.structuredContent.creatives.forEach(creative => { creative.metrics.qualified_leads = 7; });
    window.deliver('ui/notifications/tool-result', window.fixture);
  });
  await frame.locator('#kpi-2').click();
  await frame.locator('.kpi-opt', { hasText: 'Qualified leads' }).waitFor();
  assert.equal(await frame.locator('#query-controls').isVisible(), false, 'Choosing a KPI never opens the dates');
  const callsBeforeSearch = await page.evaluate(() => received.filter(m => m.method === 'tools/call').length);
  await frame.locator('#metric-search').fill('attribution');
  assert.deepEqual(await frame.locator('.kpi-opt .nm').allInnerTexts(), ['Conversions (CTA)', 'Conversions (VTA)', 'Conversions (EVTA)']);
  assert.deepEqual(await frame.locator('.kpi-list .grp').allInnerTexts(), ['Attribution']);
  await frame.locator('#metric-search').fill('no matching KPI');
  assert.match(await frame.locator('.kpi-empty').innerText(), /No metric matches/);
  assert.match(await frame.locator('#catalog-count').innerText(), /^0 of /);
  await frame.locator('#metric-search').press('Enter');
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'tools/call').length), callsBeforeSearch);
  assert.deepEqual(await frame.locator('.score .lbl').allInnerTexts(), ['Spend', 'Impressions', 'CTR'], 'A search never changes the report by itself');
  await frame.locator('#metric-search').fill('');
  assert.equal(await frame.locator('#metric-limit').isVisible(), true);
  assert.match(await frame.locator('.kpi-opt', { hasText: 'Reach' }).innerText(), /†/);
  await frame.locator('#metric-search').fill('EVTA');
  assert.equal(await frame.locator('.kpi-opt', { hasText: 'Conversions (EVTA)' }).count(), 1);
  await frame.locator('#metric-search').fill('qualified');
  await frame.locator('#metric-search').press('ArrowDown');
  await frame.locator('#metric-search').press('ArrowUp');
  await frame.locator('#metric-search').press('Enter');
  assert.deepEqual(await frame.locator('.score .lbl').allInnerTexts(), ['Spend', 'Impressions', 'Qualified leads']);
  assert.match(await frame.locator('.foot .kpis').first().innerText(), /Qualified leads/);
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'tools/call').length), callsBeforeSearch);
  assert.equal(await frame.locator('#kpi-tray').isVisible(), false);
  await pickKpi('#kpi-add', 'CTA', 'Conversions (CTA)');
  await settled();
  const metricOnlyQuery = await page.evaluate(() => received.filter(message => message.method === 'tools/call').at(-1));
  assert.deepEqual(metricOnlyQuery.params.arguments.metrics, ['spend', 'impressions', 'qualified_leads', 'cta_conversion', 'ctr']);
  assert.equal(metricOnlyQuery.params.arguments.since, '2026-07-01');
  assert.equal(metricOnlyQuery.params.arguments.until, '2026-07-31');
  assert.deepEqual(await frame.locator('.score .lbl').allInnerTexts(), ['Spend', 'Impressions', 'Qualified leads', 'Conversions (CTA)']);
  await assertKpiSelectorsVisible(4);
  assert.equal(await frame.locator('#pop-el').count(), 0);
  await page.evaluate(() => window.deliver('ui/notifications/tool-result', window.fixture));
  await frame.locator('#more-btn').click();
  await frame.locator('#search').fill('without preview');
  assert.equal(await frame.locator('.tile').count(), 1);
  assert.match(await frame.locator('.tile').innerText(), /350|no image/i);
  assert.equal(await frame.locator('.v .nil').count(), 2);
  assert.equal(await frame.locator('.d.nil').count(), 1, 'A missing rate has no change against the account either');
  await frame.locator('#search').fill('');
  await screenshot('gallery-desktop-light.png');
  await frame.locator('.compare-toggle').nth(0).click();
  await frame.locator('.compare-toggle').nth(1).click();
  assert.equal(await frame.locator('.compare-card').count(), 0);
  assert.equal(await frame.locator('#selection').isVisible(), true);
  await frame.locator('.compare-toggle').nth(2).click();
  assert.equal(await frame.locator('.compare-toggle[aria-pressed="true"]').count(), 3);
  await frame.locator('#more-btn').click();
  await frame.locator('.compare-toggle').nth(3).click();
  assert.equal(await frame.locator('.compare-toggle[aria-pressed="true"]').count(), 3);
  assert.match(await frame.locator('#action-notice').innerText(), /up to three/);
  await frame.locator('.compare-toggle').nth(2).click();
  await frame.locator('#compare-open').click();
  assert.equal(await frame.locator('.compare-card').count(), 2);
  assert.equal(await frame.locator('#sheet').isVisible(), false);
  assert.equal(await frame.locator('#gallery-tools').isVisible(), false);
  assert.equal(await frame.locator('#analyze-selection').isEnabled(), true);
  assert.equal(await frame.locator('.compare-card h3').first().innerText(), 'FR_Prospecting_V1.mp4');
  await frame.locator('.compare-card .identity-details summary').first().click();
  assert.match(await frame.locator('.compare-card .identity-details').first().innerText(), /ad-retargeting/);
  assert.doesNotMatch(await frame.locator('.compare-card').first().innerText(), /upload_final_7.png/);
  await frame.locator('#analyze-selection').click();
  await frame.locator('#action-notice').filter({ hasText: 'Request prepared in the conversation. If it appears in the message box, press Send to start the analysis.' }).waitFor();
  const message = await page.evaluate(() => received.filter(m => m.method === 'ui/message').at(-1));
  assert.equal(message.params.role, 'user');
  assert.ok(Array.isArray(message.params.content));
  assert.match(message.params.content[0].text, /overlapping days/);
  assert.match(message.params.content[0].text, /show_creatives/);
  assert.match(message.params.content[0].text, /not image content/);
  assert.match(message.params.content[0].text, /week-old creative/);
  assert.match(message.params.content[0].text, /account-fixture/);
  assert.match(message.params.content[0].text, /1954.12/);
  assert.match(message.params.content[0].text, /FR_Prospecting_V1.mp4/);
  assert.match(message.params.content[0].text, /"relatedAds"/);
  assert.match(message.params.content[0].text, /ad-retargeting/);
  await screenshot('gallery-comparison.png');
  await frame.locator('#back-gallery').click();
  assert.equal(await frame.locator('#sheet').isVisible(), true);
  await frame.locator('#clear-selection').click();
  await pickKpi('#kpi-2', 'roas', 'ROAS');
  await settled();
  const kpiQuery = await page.evaluate(() => received.filter(m => m.method === 'tools/call').at(-1));
  assert.equal(kpiQuery.params.name, 'get_creative_performance');
  assert.deepEqual(kpiQuery.params.arguments.metrics, ['spend', 'impressions', 'roas', 'ctr', 'qualified_leads']);
  assert.match(await frame.locator('.foot .kpis').first().innerText(), /0\.00x/);
  await pickRange(frame, '#query-toggle', { since: '2026-07-07', until: '2026-07-14' });
  await settled();
  const query = await page.evaluate(() => received.filter(m => m.method === 'tools/call').at(-1));
  assert.equal(query.params.name, 'get_creative_performance');
  assert.deepEqual(query.params.arguments.metrics, ['spend', 'impressions', 'roas', 'ctr', 'qualified_leads']);
  assert.equal(query.params.arguments.since, '2026-07-07');
  assert.deepEqual(await frame.locator('.score .lbl').allInnerTexts(), ['Spend', 'Impressions', 'ROAS'], 'A new period keeps the KPIs as chosen');
  assert.equal(await frame.locator('#pop-el').count(), 0, 'Apply closes the period picker');
  await assertKpiSelectorsVisible();
  await pickMenu(frame, 'compare-basis', 'previous');
  await settled();
  const previous = await page.evaluate(() => received.filter(m => m.method === 'tools/call').at(-1));
  assert.deepEqual([previous.params.arguments.since, previous.params.arguments.until, previous.params.arguments.limit], ['2026-06-29', '2026-07-06', 60]);
  await frame.locator('.foot .d').first().waitFor();
  await pickMenu(frame, 'compare-basis', 'account');
  await page.evaluate(() => { window.replyMode = 'toolError'; });
  await pickRange(frame, '#query-toggle', { since: '2026-07-08' });
  await frame.locator('#notice-retry').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#action-notice').innerText(), /could not be loaded\. The report still shows the period and KPIs you had/);
  assert.equal(await frame.locator('#prompt-fallback').isVisible(), false);
  assert.match(await frame.locator('#period-label').innerText(), /7/);
  await page.evaluate(() => { window.replyMode = 'ok'; });
  await frame.locator('#notice-retry').click();
  await settled();
  assert.equal((await page.evaluate(() => received.filter(m => m.method === 'tools/call').at(-1))).params.arguments.since, '2026-07-08', 'Retry repeats the same request');
  assert.equal(await frame.locator('#action-notice').isVisible(), false);
  await page.evaluate(() => { window.replyMode = 'isError'; });
  await frame.locator('.card-actions button').first().click();
  await frame.locator('#prompt-fallback').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#action-notice').innerText(), /not confirmed/);
  await frame.locator('#dismiss-prompt').click();
  await page.evaluate(() => { window.replyMode = 'error'; });
  await frame.locator('.card-actions button').first().click();
  await frame.locator('#prompt-fallback').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#action-notice').innerText(), /not confirmed/);
  await frame.locator('#dismiss-prompt').click();
  await page.clock.install();
  await page.evaluate(() => { window.replyMode = 'silent'; });
  await frame.locator('.card-actions button').first().click();
  await page.clock.fastForward(16000);
  await frame.locator('#prompt-fallback').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#action-notice').innerText(), /not confirmed/);
  await frame.locator('#dismiss-prompt').click();
  await page.clock.resume();
  await page.evaluate(() => { window.replyMode = 'isError'; });
  await frame.locator('#query-toggle').click();
  await page.evaluate(() => window.deliver('ui/notifications/host-context-changed', { theme: 'dark' }));
  await screenshot('gallery-desktop-dark.png');
  await page.setViewportSize({ width: 390, height: 1000 });
  await frame.locator('#search').fill('summer');
  assert.equal(await frame.locator('.tile').count(), 1);
  assert.ok(await frame.locator('body').evaluate(node => node.scrollWidth <= innerWidth), 'No mobile horizontal overflow');
  await screenshot('gallery-mobile-dark.png');
  await page.evaluate(() => window.deliver('ui/notifications/host-context-changed', { theme: 'light' }));
  await screenshot('gallery-mobile-light.png');
  await frame.locator('.card').first().click();
  await frame.locator('#loupe').waitFor({ state: 'visible' });
  await frame.locator('#close').click();
  await frame.locator('body').evaluate(() => window.dispatchEvent(new MessageEvent('message', { source: window, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { title: 'SPOOFED', creatives: [] } } } })));
  assert.notEqual(await frame.locator('#title').innerText(), 'SPOOFED');
  await page.evaluate(() => window.deliver('ui/notifications/tool-result', { structuredContent: { ...window.fixture.structuredContent, creatives: [] } }));
  await frame.locator('#void').waitFor({ state: 'visible' });
  assert.equal(await frame.locator('#query-toggle').isEnabled(), true, 'An empty report keeps its period in hand');
  await assertKpiSelectorsVisible();
  await page.evaluate(() => {
    const library = JSON.parse(JSON.stringify(window.fixture));
    delete library.structuredContent.query;delete library.structuredContent.metrics;delete library.structuredContent.period;
    library.structuredContent.creatives.forEach(c=>delete c.metrics);
    window.deliver('ui/notifications/tool-result', library);
  });
  await frame.locator('#add-kpis').waitFor({ state: 'visible' });
  assert.equal(await frame.locator('.row.cards').count(), 0);
  await frame.locator('#add-kpis').click();
  await frame.locator('#prompt-fallback').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#prompt-text').inputValue(), /get_creative_performance/);
  await page.evaluate(() => window.deliver('ui/notifications/tool-result', { structuredContent: {
    title: 'Meta library', platform: 'meta_ads', account_id: 'account-fixture',
    creatives: [{ id: 'meta-1', name: 'Meta creative', platform: 'meta_ads', kind: 'image', thumbnail: 'https://fixtures.example/linen.svg' }]
  } }));
  await frame.locator('#title').filter({ hasText: 'Meta library' }).waitFor();
  assert.equal(await frame.locator('#add-kpis').isVisible(), true, 'Meta also supports period KPI cards');
  const callsBeforeGallery = await page.evaluate(() => received.filter(m => m.method === 'tools/call').length);
  await page.evaluate(() => window.deliver('ui/notifications/tool-result', {structuredContent:{
    title:'Visuals for July',displayMode:'gallery',platform:'tiktok_ads',account_id:'account-fixture',
    period:{since:'2026-07-01',until:'2026-07-31'},
    galleryQuery:{platform:'tiktok_ads',account_id:'account-fixture',since:'2026-07-01',until:'2026-07-31',media_type:'all',limit:60},
    creatives:window.fixture.structuredContent.creatives.map(({metrics,...creative})=>creative),
  }}));
  await frame.locator('#title').filter({hasText:'Visuals for July'}).waitFor();
  assert.equal(await frame.locator('#query-controls').isVisible(),false);
  assert.equal(await frame.locator('#view-switch').isVisible(),false);
  assert.equal(await frame.locator('.row.cards').count(),0);
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'tools/call').length),callsBeforeGallery);
  await frame.locator('#add-kpis').click();
  await frame.locator('#action-notice').filter({hasText:'Performance loaded'}).waitFor();
  const kpiCall = await page.evaluate(() => received.filter(m => m.method === 'tools/call').at(-1));
  assert.equal(kpiCall.params.name, 'get_creative_performance');
  assert.deepEqual(kpiCall.params.arguments, {platform:'tiktok_ads',account_id:'account-fixture',since:'2026-07-01',until:'2026-07-31',metrics:['spend','impressions','ctr'],limit:60});
  assert.equal(await frame.locator('#prompt-fallback').isVisible(), false);
  assert.ok(await frame.locator('.row.cards').count() > 0);

  await page.evaluate(() => window.deliver('ui/notifications/tool-result', { structuredContent: {
    ...window.fixture.structuredContent, platform: 'google_ads', title: 'Google PMax performance',
    creatives: [{ ...window.fixture.structuredContent.creatives[0], name: 'PMax_Prospecting / PMax_Retargeting', nameSource: 'asset_group', relatedAds: [], adIds: [], relatedAssetGroups: [{ id: 'g1', name: 'PMax_Prospecting' }, { id: 'g2', name: 'PMax_Retargeting' }], platform: 'google_ads', sharesAdWith: 0, assetGroups: 2 }]
  } }));
  await frame.locator('#title').filter({ hasText: 'Google PMax performance' }).waitFor();
  assert.match(await frame.locator('.runs').first().innerText(), /2 asset groups/i);
  await frame.locator('.card').first().click();
  assert.match(await frame.locator('#loupe-numbers').innerText(), /GROUPS/);
  await frame.locator('#loupe-identity summary').click();
  assert.match(await frame.locator('#loupe-identity').innerText(), /PMax_Prospecting[\s\S]*Asset group ID: g1[\s\S]*PMax_Retargeting/);
  await frame.locator('#analyze-loupe').click();
  await frame.locator('#prompt-fallback').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#prompt-text').inputValue(), /"assetGroups": 2/);
  await page.addInitScript(() => { window.qaCaps = {}; });
  await page.reload();
  await frame.locator('.row.cards').first().waitFor();
  await frame.locator('#query-toggle').click();
  assert.equal(await frame.locator('#cal-apply').innerText(), 'Ask in chat');
  await frame.locator('#cal-apply').press('Escape');
  assert.equal(await frame.locator('#pop-el').count(), 0);
  await frame.locator('.card').first().click();
  await frame.locator('#analyze-loupe').click();
  await frame.locator('#prompt-fallback').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#action-notice').innerText(), /does not support/);
  assert.equal(await frame.locator('#prompt-text').evaluate(node => document.activeElement === node), true);
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'ui/message').length), 0);
  await frame.locator('#dismiss-prompt').click();
  await pickRange(frame, '#query-toggle', { since: '2026-07-02' });
  await frame.locator('#prompt-fallback').waitFor({ state: 'visible' });
  assert.match(await frame.locator('#prompt-text').inputValue(), /"since": "2026-07-02"/);
  assert.equal(await page.evaluate(() => received.filter(m => m.method === 'tools/call').length), 0);

  await page.evaluate(() => window.deliver('ui/notifications/tool-result', window.fixture));
  for (const width of [820, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const dark of [false, true]) {
      await page.evaluate(({ dark, variables }) => window.deliver('ui/notifications/host-context-changed', {
        theme: dark ? 'dark' : 'light', styles: { variables }, displayMode: 'inline',
        safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 0 },
      }), { dark, variables: hostTokens(dark) });
      await frame.locator('.row.cards').first().waitFor();
      await assertKpiSelectorsVisible();
      assert.ok(await frame.locator('body').evaluate(node => node.scrollWidth <= innerWidth), `${width}px ${dark ? 'dark' : 'light'} has no horizontal overflow`);
      const edge = await frame.locator('.tile').first().evaluate(node => { const style = getComputedStyle(node); return { width: style.borderTopWidth, shadow: style.boxShadow }; });
      assert.equal(edge.width, '0px', 'Result cards carry no outline border');
      assert.match(edge.shadow, /0px 0px 0px (0\.5|1)px/, 'Result cards are edged by a hairline');
      for (const heavy of dark ? ['rgba(222, 220, 209, 0.4)', 'rgba(222, 220, 209, 0.3)'] : ['rgba(31, 30, 29, 0.4)', 'rgba(31, 30, 29, 0.3)']) {
        assert.ok(!edge.shadow.includes(heavy), 'The card edge never uses the host primary or secondary border');
      }
      const focusContrast = await frame.locator('body').evaluate(() => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d');
        const probe = document.createElement('span'); probe.style.color = 'var(--ring)'; document.body.appendChild(probe);
        const ring = getComputedStyle(probe).color; probe.remove();
        context.fillStyle = getComputedStyle(document.body).backgroundColor;
        context.fillRect(0, 0, 1, 1); const bg = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
        context.fillStyle = ring; context.fillRect(0, 0, 1, 1); const fg = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
        const luminance = color => color.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
        return (Math.max(luminance(bg), luminance(fg)) + .05) / (Math.min(luminance(bg), luminance(fg)) + .05);
      });
      assert.ok(focusContrast >= 3, `Keyboard focus contrast ${focusContrast.toFixed(2)} must be at least 3:1`);
      await frame.locator('#query-toggle').click();
      await assertKpiSelectorsVisible();
      assert.ok(await frame.locator('body').evaluate(node => node.scrollWidth <= innerWidth), `${width}px settings have no horizontal overflow`);
      await frame.locator('#query-toggle').click();
      await screenshot(`gallery-claude-${width}-${dark ? 'dark' : 'light'}.png`);
      await frame.locator('#view-visuals').click();
      assert.equal(await frame.locator('#query-controls').isVisible(), false);
      assert.equal(await frame.locator('#sheet .kpi:visible').count(), 0);
      assert.ok(await frame.locator('body').evaluate(node => node.scrollWidth <= innerWidth), 'Visual gallery has no horizontal overflow');
      await screenshot(`gallery-claude-visuals-${width}-${dark ? 'dark' : 'light'}.png`);
      await frame.locator('#view-performance').click();
      await assertKpiSelectorsVisible();
    }
  }
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.evaluate(() => window.deliver('ui/notifications/host-context-changed', { containerDimensions: { maxHeight: 560 } }));
  await page.waitForFunction(() => document.querySelector('iframe').contentDocument.documentElement.style.getPropertyValue('--host-max-height') === '560px');
  assert.ok(await frame.locator('#app').evaluate(node => node.getBoundingClientRect().height <= 560));
  const cardsBeforeMore = await frame.locator('.tile').count();
  await frame.locator('#more-btn').click();
  assert.ok(await frame.locator('.tile').count() > cardsBeforeMore, 'Show more must reveal another row on the first click');
  assert.ok(await frame.locator('#app').evaluate(node => node.getBoundingClientRect().height <= 560), 'Additional rows respect maxHeight');
  await frame.locator('#query-toggle').click();
  assert.ok(await frame.locator('#app').evaluate(node => node.getBoundingClientRect().height <= 560), 'Expanded settings respect maxHeight');
  await frame.locator('#query-toggle').click();
  await page.evaluate(() => window.deliver('ui/notifications/host-context-changed', { containerDimensions: { maxHeight: 920 } }));
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.evaluate(variables => {
    document.querySelector('iframe').style.height = '920px';
    window.deliver('ui/notifications/host-context-changed', {
      theme: 'light', styles: { variables }, displayMode: 'fullscreen',
      safeAreaInsets: { top: 8, right: 12, bottom: 72, left: 12 },
    });
    const data = JSON.parse(JSON.stringify(window.fixture));
    data.structuredContent.creatives = Array.from({ length: 12 }, (_, index) => ({
      ...data.structuredContent.creatives[index % 4], id: 'fullscreen-fixture-' + index,
    }));
    window.deliver('ui/notifications/tool-result', data);
  }, hostTokens(false));
  await frame.locator('.tile').nth(11).waitFor();
  assert.equal(await frame.locator('body').evaluate(() => innerHeight), 920, 'The host supplies the fullscreen viewport');
  const insets = await frame.locator('#app').evaluate(node => ({
    bottom: parseFloat(getComputedStyle(node).paddingBottom), left: parseFloat(getComputedStyle(node).paddingLeft),
  }));
  assert.equal(insets.bottom, 96);
  assert.equal(insets.left, 36);
  await frame.locator('#app').evaluate(async node => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    node.scrollTo({top:node.scrollHeight,behavior:"instant"});
  });
  const lastActionBottom = await frame.locator('.card-actions button').last().evaluate(node => node.getBoundingClientRect().bottom);
  const viewportBottom = await frame.locator('#app').evaluate(node => node.getBoundingClientRect().bottom);
  assert.ok(lastActionBottom <= viewportBottom - 72, `The final card action stays above the host composer (${lastActionBottom} <= ${viewportBottom - 72})`);
  await frame.locator('#app').evaluate(node => { node.scrollTop = 0; });
  await screenshot('gallery-claude-fullscreen.png');
  await frame.locator('.compare-toggle').nth(0).click();
  await frame.locator('.compare-toggle').nth(1).click();
  await frame.locator('.compare-toggle').nth(2).click();
  await frame.locator('#compare-open').click();
  assert.equal(await frame.locator('#sheet').isVisible(), false, 'Comparison must not repeat the gallery below');
  assert.equal(await frame.locator('.compare-card').count(), 3);
  await screenshot('gallery-claude-comparison-three.png');
  await page.setViewportSize({ width: 320, height: 920 });
  assert.ok(await frame.locator('body').evaluate(node => node.scrollWidth <= innerWidth), 'Three-way comparison stays within 320px');
  await screenshot('gallery-claude-comparison-mobile.png');
  await frame.locator('.compare-media').first().click();
  await frame.locator('#loupe').waitFor({ state: 'visible' });
  assert.equal(await frame.locator('#loupe').evaluate(node => parseFloat(getComputedStyle(node).paddingBottom)), 72);
  assert.ok(await frame.locator('#stage').evaluate(node => node.getBoundingClientRect().bottom <= innerHeight - 72), 'The viewer also respects the composer area');
  await frame.locator('#close').click();
  await frame.locator('#back-gallery').click();
  await page.evaluate(() => window.deliver('ui/notifications/host-context-changed', { safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 } }));
  await page.waitForFunction(() => document.querySelector('iframe').contentDocument.documentElement.style.getPropertyValue('--safe-bottom') === '0px');
  assert.equal(await frame.locator('#app').evaluate(node => parseFloat(getComputedStyle(node).paddingBottom)), 14, 'Host safe-area reset is applied');

  await page.setViewportSize({ width: 820, height: 1000 });
  await page.evaluate(() => {
    const data = JSON.parse(JSON.stringify(window.fixture));
    data.structuredContent.creatives[0].thumbnail = 'https://fixtures.example/unavailable.svg';
    window.deliver('ui/notifications/tool-result', data);
  });
  await frame.locator('.card.broken').first().waitFor();
  await frame.locator('.compare-toggle').nth(0).click();
  await frame.locator('.compare-toggle').nth(1).click();
  await frame.locator('#compare-open').click();
  await frame.locator('.compare-media .lost').filter({ hasText: 'Preview unavailable' }).waitFor();
  assert.ok(await frame.locator('body').evaluate(node => node.scrollWidth <= innerWidth));

  const mobileContext = await browser.newContext({ viewport: {width:390,height:844}, deviceScaleFactor:1, isMobile:true, hasTouch:true });
  const mobile = await mobileContext.newPage();
  mobile.on('pageerror', error => errors.push(error.message));
  await mobile.route('https://fixtures.example/**', route => route.fulfill({contentType:'image/svg+xml',body:poster('shoes').replaceAll('height="720"','height="960"').replaceAll('0 0 540 720','0 0 540 960')}));
  await mobile.goto(`http://127.0.0.1:${server.address().port}`);
  const touchFrame = mobile.frameLocator('iframe');
  await touchFrame.locator('.row.cards').first().waitFor();
  const visualFixture = {
    structuredContent: {
      displayMode:'gallery',title:'Creative gallery',platform:'tiktok_ads',account_id:'account-fixture',
      period:{since:'2026-07-01',until:'2026-07-31'},
      galleryQuery:{platform:'tiktok_ads',account_id:'account-fixture',since:'2026-07-01',until:'2026-07-31',media_type:'all',limit:24},
      creatives:Array.from({length:24},(_,index)=>({id:`touch-${index}`,name:`Business Manager ad ${index + 1}`,platform:'tiktok_ads',kind:index<14?'image':'video',thumbnail:'https://fixtures.example/shoes.svg',width:1080,height:1920})),
    },content:[]
  };
  for (const width of [390,320,430]) {
    await mobile.setViewportSize({width,height:844});
    for (const dark of [false,true]) {
      await mobile.evaluate(({data,dark,variables})=>{
        window.deliver('ui/notifications/host-context-changed',{theme:dark?'dark':'light',styles:{variables},deviceCapabilities:{touch:true},containerDimensions:{maxHeight:760}});
        window.deliver('ui/notifications/tool-result',data);
      },{data:visualFixture,dark,variables:hostTokens(dark)});
      await touchFrame.locator('#app[data-view="gallery"]').waitFor();
      await touchFrame.locator('#select-mode').waitFor();
      assert.equal(await touchFrame.locator('.compare-toggle:visible').count(),0,'Resting gallery has no overlay selection buttons');
      assert.ok(await touchFrame.locator('body').evaluate(node=>node.scrollWidth<=innerWidth),'Touch gallery has no horizontal overflow');
      await touchFrame.locator('body').evaluate(async()=>{await Promise.all(Array.from(document.images).map(img=>img.decode().catch(()=>{})));});
      await touchFrame.locator('body').evaluate(async()=>{await Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{})));});
      await mobile.screenshot({path:join(output,`gallery-touch-${width}-${dark?'dark':'light'}.png`)});
      await touchFrame.locator('#select-mode').tap();
      await touchFrame.locator('.card').nth(0).tap();
      await touchFrame.locator('.card').nth(1).tap();
      await touchFrame.locator('.card').nth(2).press('Enter');
      assert.match(await touchFrame.locator('#selection-label').innerText(),/3/);
      await touchFrame.locator('.card').nth(3).tap();
      assert.match(await touchFrame.locator('#action-notice').innerText(),/up to three/);
      await touchFrame.locator('#select-mode').tap();
      assert.equal(await touchFrame.locator('#loupe').isVisible(),false,'Selection gestures do not open the viewer');
      await mobile.screenshot({path:join(output,`gallery-touch-selected-${width}-${dark?'dark':'light'}.png`)});
      await touchFrame.locator('#compare-open').tap();
      assert.equal(await touchFrame.locator('.compare-card').count(),3);
      assert.equal(await touchFrame.locator('.compare-metric:visible').count(),0,'Visual comparison stays free of KPIs');
      await touchFrame.locator('#back-gallery').tap();
      await touchFrame.locator('#clear-selection').tap();
      await touchFrame.locator('.card').first().tap();
      await touchFrame.locator('#loupe').waitFor({state:'visible'});
      await touchFrame.locator('#close').tap();
      assert.equal(await mobile.evaluate(()=>received.filter(m=>m.method==='tools/call').length),0,'Selecting and viewing do not query reports');
    }
  }
  await mobileContext.close();

  const work = await browser.newPage({viewport:{width:1100,height:1000}});
  work.on('pageerror',error=>errors.push(error.message));
  await work.route('https://fixtures.example/**',route=>route.fulfill({contentType:'image/svg+xml',body:poster('shoes')}));
  await work.goto(`http://127.0.0.1:${server.address().port}`);
  const wf=work.frameLocator('iframe');
  await wf.locator('.row.cards').first().waitFor();
  await work.evaluate(()=>{
    const creative=window.fixture.structuredContent.creatives[0];
    creative.relatedAds.forEach((ad,i)=>{ad.name=(i?'FR_Retargeting':'FR_Prospecting')+'_video_promo_sales_UGC-Influence_Creator_recreate-the-look_summer-collection_08072026_9x16_final-version-approved.mp4';});
    creative.name=creative.relatedAds.map(ad=>ad.name).join(' / ');
    window.deliver('ui/notifications/tool-result',window.fixture);
  });
  await wf.locator('#search').fill('FR_Prospecting');
  await wf.locator('#views-toggle').click();
  await wf.locator('#view-list').getByText('No saved views yet.',{exact:false}).waitFor();
  await wf.locator('#view-save-current').click();
  await wf.locator('#view-name').fill('July creative review');
  await wf.locator('#view-client').fill('Client A');
  await wf.locator('#view-save').click();
  const row=wf.locator('.saved-row').first();
  await row.waitFor();
  const saved=await work.evaluate(()=>window.savedViews[0]);
  assert.equal(saved.config.filters.search,'FR_Prospecting');assert.equal(saved.config.displayMode,'performance');
  assert.deepEqual(saved.config.metrics,['spend','impressions','ctr']);assert.ok(!JSON.stringify(saved.config).includes('https://'));
  await wf.locator('#search').fill('');
  await row.locator('[data-action="open"]').click();
  await wf.locator('#saved-context').waitFor({state:'visible'});
  assert.equal(await wf.locator('#search').inputValue(),'FR_Prospecting','Opening a saved view restores local filters');
  assert.equal(await wf.locator('.card').count(),1);
  await wf.locator('#views-toggle').click();
  await row.locator('[data-action="edit"]').click();
  await wf.locator('#view-name').fill('Rolling review');
  await pickMenu(wf, 'view-period', 'last_7_complete_days');
  await wf.locator('#view-timezone').fill('Europe/Paris');
  await wf.locator('#view-save').click();
  await wf.locator('#views-status').getByText('saved',{exact:false}).waitFor();
  const edited=await work.evaluate(()=>window.savedViews[0]);assert.equal(edited.revision,2);assert.deepEqual(edited.config.periodSpec,{type:'relative',preset:'last_7_complete_days',timezone:'Europe/Paris'});
  assert.equal(await wf.locator('#saved-context').isVisible(),false,'Editing saved dates does not relabel the old report as the new view');
  await work.evaluate(()=>window.replyMode='toolError');
  await row.locator('[data-action="open"]').click();
  await wf.locator('#views-status').getByText('unchanged',{exact:false}).waitFor();
  assert.equal(await wf.locator('.card').count(),1);
  await work.evaluate(()=>window.replyMode='ok');
  await row.locator('[data-action="delete"]').click();
  await row.locator('[data-action="delete"]').click();
  await row.waitFor({state:'detached'});assert.equal(await work.evaluate(()=>window.savedViews.length),0);
  await wf.locator('#views-toggle').click();
  await wf.locator('#kpi-2').click();await wf.locator('#metric-search').fill('roas');await wf.locator('.kpi-opt',{hasText:'ROAS'}).first().click();
  await wf.locator('#app[data-busy="false"]').waitFor();
  await wf.locator('#views-toggle').click();
  await wf.locator('#view-save-current').click();
  assert.match(await wf.locator('#view-config-note').innerText(),/Spend, Impressions, ROAS/,'The view holds the KPIs on screen');
  await wf.locator('#view-cancel').click();
  await wf.locator('#views-toggle').click();
  const beforeSwitch=await work.evaluate(()=>received.filter(m=>m.method==='tools/call').length);
  await wf.locator('#kpi-2').click();await wf.locator('#metric-search').fill('ctr');await wf.locator('.kpi-opt',{hasText:'CTR'}).first().click();
  assert.equal(await work.evaluate(()=>received.filter(m=>m.method==='tools/call').length),beforeSwitch);
  const beforeDetails=await work.evaluate(()=>received.filter(m=>m.method==='tools/call').length);
  await wf.locator('.card').first().click();
  await wf.locator('#loupe').waitFor({state:'visible'});
  assert.equal(await work.evaluate(()=>received.filter(m=>m.method==='tools/call').length),beforeDetails,'Opening media never loads trends automatically');
  await wf.locator('#detail-trends').click();
  await wf.locator('#trend-chart svg').waitFor();
  assert.equal(await wf.locator('#trend-summary button').count(),3);
  const trendCall=await work.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='get_creative_trends').at(-1));
  assert.deepEqual(trendCall.params.arguments.subject.ids,['ad-prospecting','ad-retargeting']);
  assert.equal(trendCall.params.arguments.compare_previous,true);
  assert.ok(await wf.locator('#trend-chart path[stroke-dasharray="4 4"]').count()>0);
  const curve=await wf.locator('#trend-chart path[stroke-dasharray="none"]').getAttribute('d');
  assert.ok(curve.split('M').length>=3,'Null days break the plotted curve');
  await wf.locator('#trend-day').press('Home');
  assert.match(await wf.locator('#trend-readout').innerText(),/€0\.00/,'A reported zero remains zero');
  await wf.locator('#trend-day').press('ArrowRight');
  await wf.locator('#trend-day').press('ArrowRight');
  assert.match(await wf.locator('#trend-readout').innerText(),/n\/a/,'Unavailable daily value reads n/a, never zero');
  await wf.locator('#trend-summary [data-metric="ctr"]').click();
  assert.match(await wf.locator('#trend-summary [data-metric="ctr"]').innerText(),/0.2 pp/);
  await wf.getByText('Daily data',{exact:true}).click();
  assert.equal(await wf.locator('#trend-table tbody tr').count(),31);
  await wf.getByText('Daily data',{exact:true}).click();
  await work.evaluate(()=>window.replyMode='toolError');
  await pickRange(wf, '#trend-dates', { until: '2026-07-30' });
  await wf.locator('#load-trends').click();
  await wf.locator('#trend-status').getByText('unchanged',{exact:false}).waitFor();
  assert.match(await wf.locator('#trend-period').innerText(),/31/,'Failed refresh retains the displayed period');
  await work.evaluate(()=>window.replyMode='ok');
  await pickRange(wf, '#trend-dates', { until: '2026-07-31' });
  await wf.locator('#load-trends').click();
  await wf.locator('#trends-panel[aria-busy="false"]').waitFor();
  for(const width of [1599,1100,390,320]){
    await work.setViewportSize({width,height:1000});
    for(const dark of [false,true]){
      await work.evaluate(({dark,variables})=>window.deliver('ui/notifications/host-context-changed',{theme:dark?'dark':'light',styles:{variables},containerDimensions:{maxHeight:900}}),{dark,variables:hostTokens(dark)});
      assert.ok(await wf.locator('body').evaluate(node=>node.scrollWidth<=innerWidth),'Trends fit mobile and desktop');
      for(const selector of ['.loupe-bar','#close','#trends-panel','#trend-subject-menu','#trend-dates','#load-trends','#trend-summary','#trend-chart']){
        assert.ok(await wf.locator(selector).evaluate(node=>{
          const rect=node.getBoundingClientRect();
          return rect.left>=-1&&rect.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1;
        }),`${width}px ${selector} remains reachable with long ad names`);
      }
      await wf.locator('body').evaluate(async()=>{await Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})));});
      await work.screenshot({path:join(output,`workspace-trends-${width}-${dark?'dark':'light'}.png`)});
    }
  }
  await work.evaluate(()=>window.replyMode='holdTrend');
  await wf.locator('#load-trends').click();
  await wf.locator('#trends-panel[aria-busy="true"]').waitFor();
  await wf.locator('#close').click();
  await wf.locator('#search').fill('Weekend');
  await wf.locator('.card').first().click();
  await work.evaluate(()=>{window.releaseTrend();window.replyMode='ok';});
  await wf.locator('#detail-trends').click();
  assert.equal(await wf.locator('#trend-result').isVisible(),false,'Late result cannot leak metrics between creative details');
  await wf.locator('#close').click();
  await wf.locator('#search').fill('');
  await work.setViewportSize({width:390,height:1000});
  await wf.locator('#view-visuals').click();
  await wf.locator('#views-toggle').click();
  await wf.locator('#view-save-current').click();
  await wf.locator('#view-name').fill('Visual reference');
  await work.screenshot({path:join(output,'workspace-save-mobile.png')});
  await wf.locator('#view-save').click();
  await wf.locator('.saved-row').waitFor();
  assert.equal(await work.evaluate(()=>window.savedViews[0].config.displayMode),'gallery');
  assert.deepEqual(await work.evaluate(()=>window.savedViews[0].config.metrics),[]);
  await wf.locator('.saved-row [data-action="open"]').click();
  await wf.locator('#app[data-view="gallery"]').waitFor();
  assert.equal(await wf.locator('.kpis:visible').count(),0);
  assert.equal(await wf.locator('.compare-toggle:visible').count(),0);
  await work.addInitScript(()=>{window.qaCaps={};});
  await work.reload();
  await wf.locator('.row.cards').first().waitFor();
  await wf.locator('#views-toggle').click();
  await wf.locator('#view-save-current').click();
  await wf.locator('#view-name').fill('Conversation fallback');
  await wf.locator('#view-save').click();
  await wf.locator('#prompt-fallback').waitFor({state:'visible'});
  assert.match(await wf.locator('#prompt-text').inputValue(),/save_creative_view/);
  assert.equal(await work.evaluate(()=>received.filter(m=>m.method==='tools/call').length),0,'Unsupported hosts do not pretend a view was saved');
  await wf.locator('#views-toggle').click();
  await wf.locator('#dismiss-prompt').click();
  await wf.locator('.card').first().click();
  await wf.locator('#detail-trends').click();
  await wf.locator('#load-trends').click();
  await wf.locator('#prompt-fallback').waitFor({state:'visible'});
  assert.match(await wf.locator('#prompt-text').inputValue(),/get_creative_trends/);
  assert.equal(await work.evaluate(()=>received.filter(m=>m.method==='tools/call').length),0);
  await work.close();
  }
  const reviewPage=await browser.newPage({viewport:{width:1100,height:1000}});
  reviewPage.on('pageerror',error=>errors.push(error.message));
  await reviewPage.addInitScript(()=>{window.qaCaps={serverTools:{},message:{text:{}},openLinks:{},updateModelContext:{structuredContent:{}}};});
  await reviewPage.route('https://fixtures.example/**',route=>route.fulfill({contentType:'image/svg+xml',body:poster('shoes')}));
  await reviewPage.goto(`http://127.0.0.1:${server.address().port}`);
  const rf=reviewPage.frameLocator('iframe');
  const accepted=()=>rf.locator('#app[data-context-sync="accepted"]').waitFor();
  const currentContext=()=>reviewPage.evaluate(()=>{const p=received.filter(m=>m.method==='ui/update-model-context').at(-1).params;return p.structuredContent||JSON.parse(p.content[0].text);});
  await accepted();
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'||m.method==='ui/message').length),0,'Passive context makes no tool or message call');
  assert.equal((await currentContext()).applied.period.until,'2026-07-31');
  assert.ok(!JSON.stringify(await currentContext()).includes('https://fixtures.example'),'Passive state never forwards media URLs');
  await rf.locator('.compare-toggle').first().click();await accepted();
  assert.equal((await currentContext()).selection[0].id,'summer-shoes');
  await pickRange(rf, '#query-toggle', { until: '2026-07-30', apply: false });
  assert.deepEqual((await currentContext()).applied.metrics,['spend','impressions','ctr']);
  assert.equal((await currentContext()).applied.period.until,'2026-07-31','Dates typed but not applied never relabel model evidence');
  await rf.locator('#query-toggle').click();
  await rf.locator('#clear-selection').click();await accepted();
  assert.deepEqual((await currentContext()).selection,[]);
  await reviewPage.evaluate(()=>window.contextMode='hold');
  await rf.locator('.card').first().click();
  await reviewPage.waitForFunction(()=>typeof window.releaseContext==='function');
  await rf.locator('#close').click();
  await reviewPage.evaluate(()=>{window.contextMode='ok';window.releaseContext();});await accepted();
  assert.equal((await currentContext()).focused,null,'A queued closure replaces the old focused creative');
  await rf.locator('#views-toggle').click();
  await rf.locator('#review-list').getByText('No reviews for this account yet.',{exact:false}).waitFor();
  assert.doesNotMatch(await rf.locator('#views-panel').innerText(),/Client context/);
  assert.equal(await rf.locator('#views-panel form, #views-panel textarea').count(),0,'No review or brief form in the panel');
  const beforeNew=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').length);
  await rf.locator('#review-new').click();
  await reviewPage.waitForFunction(count=>received.filter(m=>m.method==='ui/message').length>count,beforeNew);
  const askedReview=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').at(-1).params.content);
  assert.equal(askedReview.length,1);assert.match(askedReview[0].text,/^Create a creative review of /);assert.doesNotMatch(askedReview[0].text,/[{}]|account_id/,'The chat gets a sentence, never JSON');
  assert.equal((await currentContext()).applied.account_id,'account-fixture','The account travels in the model context');
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='create_creative_review').length),0,'The card never creates a review itself');
  await reviewPage.evaluate(()=>{const review={...window.reviewFixture,title:'Weekly client review'};window.reviews=[review];window.deliver('ui/notifications/tool-result',{structuredContent:{displayMode:'review',review,creatives:window.fixture.structuredContent.creatives,share:{active:false,expiresAt:null},clientMemory:{objective:['Acquire customers with qualified traffic.'],rules:[],journal:[]}}});});
  await rf.locator('#review-report').waitFor({state:'visible'});await accepted();
  assert.equal((await currentContext()).review.title,'Weekly client review');
  assert.equal((await currentContext()).applied.displayMode,'review');
  assert.equal((await currentContext()).review.clientObjective.source,'client_fiche');
  assert.match(await rf.locator('#review-objective').innerText(),/Objective from the client fiche[\s\S]*qualified traffic/);
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='share_creative_review').length),0,'Opening a review never publishes it');
  assert.equal(await rf.locator('.review-item').count(),2);
  assert.equal(await rf.locator('.review-item .badge[data-tone="good"]').first().innerText(),'Improving');
  assert.equal(await rf.locator('.review-item .review-line .d[data-tone="good"]').count(),1);
  assert.equal(await rf.locator('.review-item .review-line .d[data-tone="bad"]').count(),1);
  assert.equal(await rf.locator('.review-item .review-next').count(),2);
  assert.doesNotMatch(await rf.locator('#review-items').innerText(),/A controlled variant may improve CTR/,'The shared hypothesis is not repeated on each card');
  assert.equal((await rf.locator('#review-methodology').textContent()).split('A controlled variant may improve CTR').length,2,'The hypothesis is said once');
  assert.doesNotMatch(await rf.locator('#review-period').innerText(),/\n/,'Dates read on one line');
  for(const width of [1599,390,320]){
    await reviewPage.setViewportSize({width,height:1000});
    for(const dark of [false,true]){
      await reviewPage.evaluate(({dark,variables})=>window.deliver('ui/notifications/host-context-changed',{theme:dark?'dark':'light',styles:{variables},containerDimensions:{maxHeight:900}}),{dark,variables:hostTokens(dark)});
      assert.ok(await rf.locator('body').evaluate(node=>node.scrollWidth<=innerWidth),'Review has no horizontal overflow');
      await rf.locator('body').evaluate(async()=>{await Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{})));});
      await reviewPage.screenshot({path:join(output,`creative-review-${width}-${dark?'dark':'light'}.png`)});
    }
  }
  await reviewPage.setViewportSize({width:1100,height:1000});
  const frozenMetrics=await rf.locator('.review-primary').first().innerText();
  await rf.locator('.review-item [data-action="trends"]').first().click();
  await rf.locator('#trend-chart svg').waitFor();await accepted();
  const fromReviewTrend=await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='get_creative_trends').at(-1).params.arguments);
  assert.deepEqual(fromReviewTrend.subject.ids,['1','2']);assert.equal(fromReviewTrend.since,'2026-07-01');
  assert.match(await rf.locator('#trend-period').innerText(),/saved review unchanged/);
  assert.equal((await currentContext()).trends.period.until,'2026-07-31');
  await reviewPage.screenshot({path:join(output,'review-item-trends-desktop.png')});
  await reviewPage.setViewportSize({width:390,height:1000});
  assert.ok(await rf.locator('body').evaluate(node=>node.scrollWidth<=innerWidth));
  await reviewPage.screenshot({path:join(output,'review-item-trends-mobile.png')});
  await rf.locator('#close').click();await accepted();
  assert.equal(await rf.locator('.review-primary').first().innerText(),frozenMetrics,'Fresh trends never mutate the saved review');
  const beforeTestPlan=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').length);
  await rf.locator('.review-item [data-action="prepare-test"]').first().click();
  await reviewPage.waitForFunction(count=>received.filter(m=>m.method==='ui/message').length>count,beforeTestPlan);
  const testPlan=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').at(-1).params.content);
  assert.equal(testPlan.length,1);assert.match(testPlan[0].text,/^Prepare a test plan for .+ from this review\.$/);assert.doesNotMatch(testPlan[0].text,/[{}]/);
  assert.ok((await currentContext()).review.focusedItem,'The creative to test travels in the model context');
  await reviewPage.setViewportSize({width:1100,height:1000});
  await rf.locator('#review-share').click();
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='share_creative_review').length),0,'Opening share disclosure does not publish');
  assert.equal(await rf.locator('#review-share-revoke').isVisible(),false,'Disable is hidden without an active link');
  await rf.locator('#review-share-create').click();await rf.locator('#review-share-url').waitFor({state:'visible'});
  assert.match(await rf.locator('#review-share-url').inputValue(),/^https:\/\/mcp.example.com\/reviews\/[a-f0-9]{64}$/);
  assert.match(await rf.locator('#share-title').innerText(),/^Link active until /);
  await accepted();assert.equal((await currentContext()).review.share.active,true);assert.equal((await currentContext()).lastAction.kind,'review_link_created');
  const sharesBefore=await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='share_creative_review').length);
  await rf.locator('#review-share-create').click();
  assert.match(await rf.locator('#review-share-expiry').innerText(),/stops working/);
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='share_creative_review').length),sharesBefore,'Replace asks before it acts');
  await rf.locator('#review-share-create').click();await rf.locator('#review-status').getByText('previous one no longer works',{exact:false}).waitFor();
  await rf.locator('#review-share-revoke').click();await rf.locator('#review-share-url').waitFor({state:'hidden'});
  await accepted();assert.equal((await currentContext()).review.share.active,false);assert.equal((await currentContext()).lastAction.kind,'review_link_disabled');
  assert.equal(await rf.locator('#review-share-revoke').isVisible(),false);
  assert.equal(await reviewPage.evaluate(()=>window.reviews.length),1,'Revocation keeps the private review');
  await rf.locator('#review-share-close').click();
  const beforeDiscuss=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').length);
  await rf.locator('#review-discuss').click();
  await reviewPage.waitForFunction(count=>received.filter(m=>m.method==='ui/message').length>count,beforeDiscuss);
  const discuss=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').at(-1));
  assert.equal(discuss.params.content.length,1);assert.match(discuss.params.content[0].text,/^Walk me through this creative review/);assert.doesNotMatch(discuss.params.content[0].text,/[{}]/);
  await rf.locator('#review-share').click();
  await reviewPage.evaluate(()=>{window.revokeResult=false;});
  await rf.locator('#review-share-create').click();await rf.locator('#review-share-url').waitFor({state:'visible'});
  await rf.locator('#review-share-revoke').click();await rf.locator('#review-status').getByText('No link was active',{exact:false}).waitFor();
  await reviewPage.evaluate(()=>{window.revokeResult=true;});await rf.locator('#review-share-close').click();
  await rf.locator('#review-back').click();await rf.locator('#views-toggle').click();
  await rf.locator('.saved-row[data-review-id]').waitFor();await rf.locator('.saved-row[data-review-id] [data-action="open"]').click();
  await rf.locator('#review-report').waitFor({state:'visible'});assert.match(await rf.locator('#review-period').innerText(),/31/);
  await rf.locator('#review-back').click();await rf.locator('#views-toggle').click();
  await rf.locator('.saved-row[data-review-id]').waitFor();
  await reviewPage.evaluate(()=>window.replyMode='holdReview');
  await rf.locator('.saved-row[data-review-id] [data-action="open"]').click();await reviewPage.waitForFunction(()=>typeof window.releaseReview==='function');
  await reviewPage.evaluate(()=>window.deliver('ui/notifications/tool-result',{structuredContent:{...window.fixture.structuredContent,account_id:'account-B',query:{...window.fixture.structuredContent.query,account_id:'account-B'},clientBrief:null,clientBriefStatus:'loaded'}}));
  await reviewPage.evaluate(()=>{window.replyMode='ok';window.releaseReview();});await accepted();
  assert.equal((await currentContext()).applied.account_id,'account-B');assert.equal((await currentContext()).review,null);assert.equal((await currentContext()).clientBrief,null);
  await reviewPage.evaluate(()=>window.deliver('ui/notifications/tool-result',{structuredContent:{displayMode:'review',review:window.reviewFixture}}));
  await rf.locator('#review-report').waitFor({state:'visible'});await accepted();
  assert.equal((await currentContext()).review.id,reviewFixture.id);
  await rf.locator('.review-item [data-action="trends"]').first().click();await rf.locator('#trend-chart svg').waitFor();
  await rf.locator('#close').click();
  const namePage=await browser.newPage();
  for(const platform of ['tiktok_ads','meta_ads','pinterest_ads','google_ads']){
    const r=structuredClone(reviewFixture),groups=platform==='google_ads';
    r.platform=platform;r.items=r.items.slice(0,1);
    const item=r.items[0];item.creative.platform=platform;
    item.creative.name='UPLOAD_ONLY.png';item.creative.assetName='UPLOAD_ONLY.png';
    item.creative.relatedAds=undefined;item.creative.relatedAssetGroups=undefined;
    item.creative[groups?'relatedAssetGroups':'relatedAds']=[{id:'1',name:'Business Manager / first ad'},{id:'2',name:'Exact business variant.mp4'},{id:'3',name:'Exact business variant.mp4'},{id:'4',name:null}];
    item.subject={type:groups?'asset_group_asset':'ad',ids:['1','2','3','4'],...(groups?{asset_id:'9'}:{})};item.creative.ads=4;
    sharedIdentityFixture=r;
    await reviewPage.evaluate(r=>window.deliver('ui/notifications/tool-result',{structuredContent:{displayMode:'review',review:r}}),r);
    await rf.locator('.review-item h2').filter({hasText:'Business Manager / first ad'}).waitFor();
    assert.equal(await rf.locator('.review-item h2').innerText(),'Business Manager / first ad');
    await rf.locator('.review-item .review-more > summary').click();
    assert.deepEqual(await rf.locator('.review-item .entity-name').allTextContents(),['Business Manager / first ad','Exact business variant.mp4','Exact business variant.mp4',(groups?'Asset group':'Ad')+' 4']);
    assert.equal(await rf.locator('.review-item [data-entity-id]').count(),4);
    if(groups)assert.match(await rf.locator('.review-item .identity-details').innerText(),/Asset ID: 9/);
    assert.doesNotMatch(await rf.locator('#review-report').innerText(),/UPLOAD_ONLY|T00:00:00/);
    for(const width of [390,320]){
      await reviewPage.setViewportSize({width,height:1000});
      assert.ok(await rf.locator('body').evaluate(node=>node.scrollWidth<=innerWidth));
      await reviewPage.screenshot({path:join(output,`business-identity-${platform}-${width}.png`)});
      await namePage.setViewportSize({width,height:1000});
      await namePage.goto(`http://127.0.0.1:${server.address().port}/shared-identity`);
      assert.equal(await namePage.locator('.creative-head h2').innerText(),'Business Manager / first ad');
      await namePage.locator('.business-identities summary').click();
      assert.equal(await namePage.locator('.business-identities [data-entity-id]').count(),4);
      if(groups)assert.match(await namePage.locator('.business-identities').innerText(),/Asset ID: 9/);
      assert.doesNotMatch(await namePage.locator('body').innerText(),/UPLOAD_ONLY|T00:00:00/);
      assert.ok(await namePage.locator('body').evaluate(node=>node.scrollWidth<=innerWidth));
    }
  }
  await namePage.close();
  if(process.env.GALLERY_QA_REVIEW_JSON){
    const real=JSON.parse(readFileSync(process.env.GALLERY_QA_REVIEW_JSON,'utf8'));
    await reviewPage.evaluate(r=>window.deliver('ui/notifications/tool-result',{structuredContent:{displayMode:'review',review:r}}),real);
    for(const width of [1100,390,320]){
      await reviewPage.setViewportSize({width,height:1000});
      for(const dark of [false,true]){
        await reviewPage.evaluate(({dark,variables})=>window.deliver('ui/notifications/host-context-changed',{theme:dark?'dark':'light',styles:{variables},containerDimensions:{maxHeight:900}}),{dark,variables:hostTokens(dark)});
        await rf.locator('#review-report').waitFor({state:'visible'});
        await rf.locator('body').evaluate(async()=>{await Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{})));});
        assert.ok(await rf.locator('body').evaluate(node=>node.scrollWidth<=innerWidth));
        await reviewPage.screenshot({path:join(output,`actual-review-${width}-${dark?'dark':'light'}.png`)});
      }
    }
  }
  await reviewPage.setViewportSize({width:1100,height:1000});
  await reviewPage.evaluate(()=>{
    const r=JSON.parse(JSON.stringify(window.reviewFixture));r.items[0].subject.ids=Array.from({length:11},(_,i)=>String(i+1));
    r.items[0].creative.relatedAds=r.items[0].subject.ids.map(id=>({id,name:'Ad '+id}));
    window.deliver('ui/notifications/tool-result',{structuredContent:{displayMode:'review',review:r}});
  });
  const beforeLarge=await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='get_creative_trends').length);
  await rf.locator('.review-item [data-action="trends"]').first().click();
  assert.match(await rf.locator('#trend-status').innerText(),/at most 10/);
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='tools/call'&&m.params.name==='get_creative_trends').length),beforeLarge);
  await pickMenu(rf, 'trend-subject', '1');await rf.locator('#load-trends').click();await rf.locator('#trend-chart svg').waitFor();await rf.locator('#close').click();
  await reviewPage.evaluate(()=>window.deliver('ui/notifications/tool-result',{structuredContent:{...window.fixture.structuredContent,displayMode:'gallery',galleryQuery:window.fixture.structuredContent.query,query:undefined,metrics:undefined,clientBrief:null,clientBriefStatus:'loaded',creatives:window.fixture.structuredContent.creatives.map(({metrics,...c})=>c)}}));
  await accepted();assert.deepEqual((await currentContext()).applied.metrics,[]);assert.equal((await currentContext()).visibleCreatives[0].metrics,undefined);assert.equal((await currentContext()).review,null);
  await reviewPage.evaluate(()=>window.contextMode='decline');await rf.locator('#search').fill('Weekend');
  await rf.locator('#app[data-context-sync="declined"]').waitFor();
  const declinedCount=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/update-model-context').length);
  await rf.locator('#search').fill('');await reviewPage.waitForTimeout(400);
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/update-model-context').length),declinedCount,'Rejected context is not retried on every interaction');
  await reviewPage.evaluate(()=>window.deliver('ui/notifications/tool-result',{structuredContent:{displayMode:'review',review:window.reviewFixture}}));
  await rf.locator('#review-report').waitFor({state:'visible'});
  const beforeFull=await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').length);
  await rf.locator('#review-discuss').click();
  await reviewPage.waitForFunction(count=>received.filter(m=>m.method==='ui/message').length>count,beforeFull);
  assert.match(await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/message').at(-1).params.content[0].text),/"period"/,'Declined context falls back to the request with its data');
  await reviewPage.addInitScript(()=>{window.qaCaps={serverTools:{},message:{text:{}},updateModelContext:{text:{}}};});
  await reviewPage.reload();await accepted();
  assert.equal((await currentContext()).kind,'creative_workspace_context');
  assert.equal(await reviewPage.evaluate(()=>received.filter(m=>m.method==='ui/update-model-context').at(-1).params.structuredContent),undefined,'Text-only context hosts use text');
  await reviewPage.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',id:'qa-teardown',method:'ui/resource-teardown',params:{}},'*'));
  await reviewPage.waitForFunction(()=>received.some(m=>m.id==='qa-teardown'&&m.result));
  assert.equal((await currentContext()).active,false,'Teardown replaces active context with an empty tombstone');
  const shared=await browser.newPage();
  shared.on('pageerror',error=>errors.push(error.message));
  for(const width of [1100,390,320]){
    await shared.setViewportSize({width,height:1000});
    for(const colorScheme of ['light','dark']){
      await shared.emulateMedia({colorScheme});await shared.goto(`http://127.0.0.1:${server.address().port}/shared`);
      assert.ok(await shared.locator('body').evaluate(node=>node.scrollWidth<=innerWidth),'Public report fits narrow widths');
      assert.equal(await shared.locator('script,img,video,iframe').count(),0,'Public report has no executable or private media');
      await shared.screenshot({path:join(output,`shared-review-${width}-${colorScheme}.png`)});
    }
  }
  await shared.close();
  await reviewPage.close();
  assert.deepEqual(errors, []);
  console.log(`Gallery browser checks passed. Screenshots: ${output}`);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
