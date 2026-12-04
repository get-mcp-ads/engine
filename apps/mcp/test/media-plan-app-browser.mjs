import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const source = readFileSync(join(root, 'src/media-plan/app-markup.ts'), 'utf8');
const html = source.match(/String\.raw`([\s\S]*)`;\s*$/)[1];
const output = resolve(process.env.MEDIA_PLAN_QA_OUTPUT || '/tmp/getmcpads-media-plan-qa');
mkdirSync(output, { recursive: true });

const fixture = (name) => JSON.parse(readFileSync(join(root, 'test/fixtures/media-plan-app', `${name}.json`), 'utf8'));
const F = Object.fromEntries(['empty', 'list', 'draft', 'validated', 'proposed', 'running', 'done', 'created'].map((n) => [n, fixture(n)]));
const clone = (v) => JSON.parse(JSON.stringify(v));
const WS = { id: 'ws_halvane', name: 'Halvane', permission: 'write' };
const withWs = (v) => ({ ...clone(v), workspace: WS });
const PLAN = F.draft.plan.id;

function matched(v, ref, rev) {
  const d = clone(v); d.plan.revision = rev;
  const a = d.accounts.find((x) => x.ref === ref); a.match = { accountId: a.candidates[0].accountId, accountName: a.candidates[0].accountName, currency: 'EUR' };
  d.questions = d.questions.filter((q) => q.id !== `q-account-${ref}`);
  for (const l of d.lines) if (l.accountRef === ref) { l.reasons = l.reasons.filter((r) => r.code !== 'ACCOUNT_UNRESOLVED'); if (!l.reasons.length && l.state === 'blocked') l.state = 'ready'; }
  return d;
}
function answered(v, qid, rev) {
  const d = clone(v); d.plan.revision = rev;
  d.questions = d.questions.filter((x) => x.id !== qid);
  for (const l of d.lines) { l.reasons = l.reasons.filter((r) => r.questionId !== qid); if (!l.reasons.length && l.state === 'blocked') l.state = 'ready'; }
  d.validation.blockers = d.validation.blockers.filter((b) => b.id !== qid); d.validation.ready = !d.validation.blockers.length;
  return d;
}
const draftMatched = matched(F.draft, 'meta-fr-hlv', 4);
const draftAnswered = answered(draftMatched, 'q-m-interests', 5);
const draftReady = (() => { let d = clone(F.draft); for (const b of F.draft.validation.blockers) d = answered(d, b.id, 7); return d; })();
const draftFx = (() => { const d = clone(draftReady); const c = { code: 'FX_MISSING', blocking: true, message: '1 line(s) have no rate to EUR.' }; d.summary.checks.push(c); d.validation = { ready: false, blockers: [{ kind: 'check', code: c.code, message: c.message }] }; return d; })();
const BLOCKING = F.draft.validation.blockers.length;
const draftMulti = (() => { const d = clone(F.draft); d.accounts.find((a) => a.ref === 'meta-fr-hlv').candidates.push({ accountId: 'act_900000000000001', accountName: 'Halvane France' }); return d; })();
const proposedPrepared = { ...clone(F.proposed), prepared: { proposals: [{ id: F.proposed.launches[0].id }], blocked: [{ campaignKey: 'fr-tt-vv-bf', lineIds: ['fr-tt-vv-bf-hlv'], reasons: ['BF Spark 9:16: a Spark post is not prepared from a plan yet.'] }] } };
const runningPublished = { ...clone(F.running), published: [{ id: F.running.launches[0].id, status: 'in_progress' }] };
const runningMore = (() => { const d = clone(F.running); const l = d.launches[0]; l.created = { campaigns: 4, adSets: 3, ads: 4 }; l.byPlatform[0].created = { campaigns: 2, adSets: 2, ads: 4 }; l.byPlatform[1].created = { campaigns: 2, adSets: 1, ads: 0 }; d.progress.created = l.created; return d; })();
const planChanged = { isError: true, structuredContent: { error: { code: 'PLAN_CHANGED', message: 'The plan changed (revision 9). Read it again, then apply the change.', revision: 9 } }, content: [{ type: 'text', text: '{"error":{"code":"PLAN_CHANGED"}}' }] };
const draftRev9 = (() => { const d = clone(F.draft); d.plan.revision = 9; return d; })();

const fileView = { kind: 'media_plan_file', file: { name: 'media-plan-template.xlsx', sha256: 'a'.repeat(64), sheets: [{ name: 'Plan', hidden: false, rows: 84, cols: 22 }, { name: 'Parameters', hidden: false, rows: 40, cols: 8 }, { name: 'Calc', hidden: true, rows: 120, cols: 30 }], warnings: ['The workbook links to external data; linked values are read as cached, never refreshed.'] }, cells: [{ sheet: 'Plan', hidden: false, merged: [], rows: ['RAW_CELL_TEXT\t60000'], truncated: false }], nextAction: 'Transcribe this plan into document, then call import_media_plan again.' };
const teammate = (lineIds) => ({ id: 'b7a1c2d3-0000-4000-8000-00000000aa01', revision: 0, approvalHash: '', title: 'Prepared by a teammate', status: 'teammate', approvedAt: null, needsContinuation: false, platforms: ['meta_ads', 'tiktok_ads'], lineIds, planned: { campaigns: 0, adSets: 0, ads: 0 }, created: { campaigns: 0, adSets: 0, ads: 0 }, failed: 0, errors: [], byPlatform: [] });
function takenBy(v, lineIds) {
  const d = clone(v), t = teammate(lineIds); d.launches = [...d.launches, t];
  for (const l of d.lines) if (lineIds.includes(l.id)) { l.state = 'proposed'; l.launch = { id: t.id, status: 'teammate' }; }
  return d;
}
const validatedTeammate = takenBy(F.validated, F.proposed.launches[0].lineIds);
const proposedTeammate = takenBy(F.proposed, ['fr-tt-vv-bf-hlv']);
const QCELL = 'q-cell-fr-meta-awa-rent-hlv-budget-amount';
const draftCell = (() => { const d = clone(draftReady); d.questions.push({ id: QCELL, kind: 'conflict', message: 'FR Meta Awareness Back to school Halvane: the file says €60,000 at Plan!K7, the transcription says 6000. Which is right?', blocking: true, entity: { kind: 'line', id: 'fr-meta-awa-rent-hlv' }, field: 'budget.amount', options: [{ value: 60000, label: '60 000 € (file)' }, { value: 6000, label: '6000 (transcription)' }] }); const l = d.lines.find((x) => x.id === 'fr-meta-awa-rent-hlv'); l.state = 'blocked'; l.reasons = [...l.reasons, { code: 'QUESTION', questionId: QCELL, message: d.questions.at(-1).message }]; d.validation = { ready: false, blockers: [{ kind: 'question', id: QCELL, message: d.questions.at(-1).message }] }; return d; })();

const usage = (over) => ({ ads: 6, monthlyLimit: 500, usedThisPeriod: 120, remaining: 380, overQuota: false, largeLaunch: false, estimatedMinutes: 3, ...over });
const proposedUnder = { ...clone(F.proposed), usage: usage() };
const proposedOver = { ...clone(F.proposed), usage: usage({ usedThisPeriod: 497, remaining: 3, overQuota: true }) };
const proposedHeld = { ...clone(F.proposed), usage: usage({ pendingAds: 4 }) };
const proposedAllHeld = { ...clone(F.proposed), usage: usage({ pendingAds: 0 }) };
const proposedOverHeld = { ...clone(F.proposed), usage: usage({ ads: 6, pendingAds: 5, usedThisPeriod: 497, remaining: 3, overQuota: true }) };
const twoDrafts = (ads) => { const d = clone(F.proposed), a = d.launches[0]; a.ads = ads; const b = { ...clone(a), id: '54c8c9db-9fd6-4ed8-8494-0643f7aa16e1', approvalHash: 'e'.repeat(64), lineIds: [], byLine: {} }; d.launches.push(b); delete d.usage; return d; };
const proposedTwoLarge = twoDrafts(300);
const proposedTwoUncounted = twoDrafts(null);
const largeRefusal = { isError: true, structuredContent: { error: { code: 'LARGE_LAUNCH_CONFIRMATION_REQUIRED', message: 'These proposals create 600 ads together. Ask the person to confirm the exact number (in the plan card or in chat), then call launch_media_plan again with confirm_ad_count_total: 600. Nothing was approved.', ads: 600 } }, content: [{ type: 'text', text: '{"error":{"code":"LARGE_LAUNCH_CONFIRMATION_REQUIRED","ads":600}}' }] };
const proposedLarge = (() => { const d = clone(F.proposed), l = d.launches[0]; l.ads = 640; l.planned.ads = 640; l.byPlatform[0].planned.ads = 400; l.byPlatform[1].planned.ads = 240; d.usage = usage({ ads: 640, monthlyLimit: 5000, usedThisPeriod: 900, remaining: 4100, largeLaunch: true, estimatedMinutes: 46 }); return d; })();

const waitAt = (ms) => new Date(Date.now() + ms).toISOString();
function waitingOn(v, at) { const d = clone(v); d.launches[0].waiting = [{ platform: 'tiktok_ads', label: 'TikTok', retryAt: at }]; return d; }
const runningWaiting = waitingOn(F.running, waitAt(45 * 60000));
const metaDone = (v) => {
  const d = clone(v), l = d.launches[0], meta = l.byPlatform.find((b) => b.platform === 'meta_ads');
  meta.created = clone(meta.planned);
  for (const id of ['fr-meta-awa-rent-hlv', 'fr-meta-awa-xmas-hlv']) { l.byLine[id].created = clone(l.byLine[id].planned); const line = d.lines.find((x) => x.id === id); line.state = 'launched'; line.progress = clone(l.byLine[id]); }
  l.created = { campaigns: 2, adSets: 2, ads: 4 }; d.progress.created = l.created;
  return d;
};
const runningWaitingAll = metaDone(runningWaiting);
const runningWaitingTomorrow = waitingOn(runningWaitingAll, waitAt(26 * 3600000));
const FILE = (creativeId, creative, name, provider, state, extra = {}) => ({ creativeId, creative, name, provider, link: `https://example.test/${creativeId}`, state, ...extra });
const files = (states) => [FILE('cr-rent15', 'RENT15_VID_916', 'RENT15_9x16_master.mp4', 'frameio', states[0]), FILE('cr-rentimg', 'RENTIMG_IMG_45', 'back-to-school_4x5.jpg', 'google_drive', states[1]), FILE('cr-rentcar', 'RENTCAR_CAR_11', 'carousel_back-to-school.zip', 'dropbox', states[2]), FILE('cr-xmas20', 'XMAS20_VID_916', 'XMAS20_9x16_v3.mov', 'frameio', states[3]), FILE('cr-xmasimg', 'XMASIMG_IMG_45', 'xmas_4x5.png', 'dropbox', states[4]), FILE('cr-bfspark', 'BFSPARK_POST_916', 'bf_spark.mp4', 'google_drive', states[5])];
function withMedia(v, list, waiting) {
  const d = clone(v), n = (st) => list.filter((f) => f.state === st).length;
  const ready = n('ready'), copying = n('copying'), needsAction = n('picker_required') + n('connect_required'), failed = list.length - ready - copying - needsAction;
  d.media = { state: copying ? 'copying' : needsAction || failed ? 'attention' : 'ready', total: list.length, ready, copying, failed, needsAction, expiresAt: null, files: list };
  for (const [id, code, message] of waiting) {
    const l = d.lines.find((x) => x.id === id), was = l.state;
    l.state = 'blocked'; l.reasons = [{ code, message }];
    if (was === 'ready') { const p = d.summary.platforms.find((x) => x.platform === l.platform); p.ready--; p.blocked++; d.summary.counts.ready--; d.summary.counts.blocked++; }
  }
  return d;
}
const XMAS = [['fr-meta-awa-xmas-hlv', 'MEDIA_COPYING', 'XMAS20_VID_916 and XMASIMG_IMG_45: copying from Frame.io and Dropbox.'], ['fr-tt-awa-xmas-hlv', 'MEDIA_COPYING', 'XMAS20_VID_916: copying from Frame.io.']];
const validatedCopying = withMedia(F.validated, files(['ready', 'ready', 'ready', 'copying', 'copying', 'copying']), XMAS);
const validatedCopyingMore = withMedia(F.validated, files(['ready', 'ready', 'ready', 'copying', 'ready', 'copying']), XMAS);
const validatedCopied = withMedia(F.validated, files(['ready', 'ready', 'ready', 'ready', 'ready', 'ready']), []);
const CONNECT_URL = 'https://app.example.com/chatgpt/go?t=xmas20';
const validatedAttention = (() => {
  const list = files(['ready', 'ready', 'ready', 'connect_required', 'not_found', 'ready']);
  Object.assign(list[3], { provider: 'google_drive', connectUrl: CONNECT_URL, reason: 'Connect Google Drive in this workspace so Get MCP Ads can copy this file.' });
  list[4].reason = 'Nothing at this Dropbox link: the file may have been moved.';
  return withMedia(F.validated, list, [['fr-meta-awa-xmas-hlv', 'MEDIA_UNAVAILABLE', 'XMAS20_VID_916: Google Drive is not connected. XMASIMG_IMG_45: nothing at this Dropbox link.'], ['fr-tt-awa-xmas-hlv', 'MEDIA_UNAVAILABLE', 'XMAS20_VID_916: Google Drive is not connected.']]);
})();
const proposedCopying = withMedia(F.proposed, files(['ready', 'ready', 'ready', 'ready', 'ready', 'copying']), [['fr-tt-vv-bf-hlv', 'MEDIA_COPYING', 'BFSPARK_POST_916: copying from Google Drive.']]);
const proposedFreed = (() => { const d = withMedia(F.proposed, files(['ready', 'ready', 'ready', 'ready', 'ready', 'ready']), []); const l = d.lines.find((x) => x.id === 'fr-tt-vv-bf-hlv'); l.state = 'ready'; l.reasons = []; return d; })();
const keptFor = (ms) => { const d = clone(validatedCopied); d.media.expiresAt = new Date(Date.now() + ms).toISOString(); return d; };
const validatedKept = keptFor(3 * 24 * 3600000), validatedKeptSoon = keptFor(5 * 3600000);
const doneFixed = (() => { const d = clone(F.proposed); d.plan.revision = 7; d.launches[0].revision = 2; return d; })();
const amended = (v) => { const d = clone(v); d.plan.revision = 7; d.launches[0].revision = 2; return d; };
const runningAmended = amended(F.running), createdAmended = amended(F.created);
const SCENARIOS = { validatedCopying, validatedAttention, proposedCopying, validatedKept, validatedKeptSoon, proposedTwoLarge, proposedTwoUncounted, proposedUnder, proposedOver, proposedLarge, proposedHeld, proposedAllHeld, proposedOverHeld, runningWaiting, runningWaitingAll, runningWaitingTomorrow, empty: F.empty, list: F.list, file: fileView, draft: F.draft, validated: F.validated, proposed: F.proposed, running: F.running, done: F.done, created: F.created, draftReady, draftMulti, draftCell, draftFx, validatedTeammate, proposedTeammate };
const STATES = ['empty', 'list', 'file', 'draft', 'validated', 'proposed', 'running', 'done', 'created', 'validatedTeammate', 'validatedCopying', 'validatedAttention', 'proposedCopying'];
const DEFAULTS = { open_media_plan: F.draft, get_media_plan: null, update_media_plan: draftMatched, prepare_media_plan_launch: proposedPrepared, launch_media_plan: runningPublished };

const claude = (dark) => ({
  '--color-background-primary': dark ? '#30302E' : '#FFFFFF', '--color-background-secondary': dark ? '#262624' : '#F5F4ED',
  '--color-text-primary': dark ? '#FAF9F5' : '#141413', '--color-text-secondary': dark ? '#C2C0B6' : '#3D3D3A',
  '--color-border-primary': dark ? 'rgba(222,220,209,.4)' : 'rgba(31,30,29,.4)', '--color-border-tertiary': dark ? 'rgba(222,220,209,.15)' : 'rgba(31,30,29,.15)',
  '--font-sans': 'system-ui, sans-serif', '--font-mono': 'ui-monospace, monospace',
});
const chatgpt = (dark) => ({
  '--color-background-primary': dark ? '#212121' : '#FFFFFF', '--color-text-primary': dark ? '#FFFFFF' : '#0D0D0D',
  '--color-border-tertiary': dark ? 'rgba(255,255,255,.1)' : 'rgba(13,13,13,.1)', '--font-sans': 'ui-sans-serif, -apple-system, system-ui, sans-serif',
});

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const name = url.searchParams.get('s') || 'draft';
  const dark = url.searchParams.get('theme') === 'dark';
  const host = url.searchParams.get('host') || 'claude';
  const capsParam = url.searchParams.get('caps') || 'full';
  const caps = capsParam === 'none' ? {} : capsParam === 'message' ? { message: { text: {} } } : capsParam === 'tools' ? { serverTools: {}, openLinks: {}, updateModelContext: { text: {}, structuredContent: {} } } : { serverTools: {}, message: { text: {} }, openLinks: {}, updateModelContext: { text: {}, structuredContent: {} } };
  const sandbox = url.searchParams.get('opaque') === '1' ? 'allow-scripts' : 'allow-scripts allow-same-origin';
  const locale = url.searchParams.get('locale') || 'en-US';
  const display = url.searchParams.get('display') || 'inline';
  const maxh = Number(url.searchParams.get('maxh') || 0);
  const ws = url.searchParams.get('ws') !== '0';
  const first = ws ? withWs(SCENARIOS[name]) : clone(SCENARIOS[name]);
  const waitIn = url.searchParams.get('waitIn');
  if (waitIn) for (const l of first.launches ?? []) for (const w of l.waiting ?? []) w.retryAt = new Date(Date.now() + Number(waitIn)).toISOString();
  const vars = host === 'chatgpt' ? chatgpt(dark) : claude(dark);
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:${dark ? (host === 'chatgpt' ? '#181818' : '#262624') : '#F5F4ED'}}iframe{display:block;width:100%;height:${display === 'fullscreen' ? '100vh' : '400px'};border:0}</style><script>
    window.received=[];window.script={};
    const DEFAULTS=${JSON.stringify(DEFAULTS)};const first=${JSON.stringify(first)};const WS=${JSON.stringify(ws ? WS : null)};
    window.deliver=(method,params)=>{if(params&&params.structuredContent&&params.structuredContent.kind==='media_plan')window.last=params.structuredContent;document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');};
    window.ask=(method,id,params)=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',id,method,params},'*');
    addEventListener('message',event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;window.received.push(m);
      const reply=data=>event.source.postMessage({jsonrpc:'2.0',id:m.id,...data},'*');
      if(m.method==='ui/initialize')reply({result:{protocolVersion:'2026-01-26',hostInfo:{name:'${host === 'chatgpt' ? 'ChatGPT' : 'Claude'}',version:'1'},hostCapabilities:${JSON.stringify(caps)},hostContext:{theme:'${dark ? 'dark' : 'light'}',styles:{variables:${JSON.stringify(vars)}},displayMode:'${display}',availableDisplayModes:['inline','fullscreen'],locale:'${locale}',timeZone:'Europe/Paris',containerDimensions:${maxh ? `{maxHeight:${maxh}}` : '{}'},safeAreaInsets:{top:0,right:0,bottom:${display === 'fullscreen' ? 24 : 0},left:0}}}});
      if(m.method==='ui/notifications/initialized'){window.deliver('ui/notifications/tool-input',{arguments:{}});window.deliver('ui/notifications/tool-result',{structuredContent:first,content:[{type:'text',text:'Synthetic media plan'}]});}
      if(m.method==='ui/notifications/size-changed'&&'${display}'!=='fullscreen')document.querySelector('iframe').style.height=m.params.height+'px';
      if(m.method==='ui/request-display-mode')reply({result:{mode:m.params.mode}});
      if(m.method==='ui/message'||m.method==='ui/update-model-context'||m.method==='ui/resource-teardown'||m.method==='ui/open-link')reply({result:{}});
      if(m.method==='tools/call'){
        const name=m.params.name,queue=window.script[name];
        let data=queue&&queue.length?queue.shift():DEFAULTS[name];
        if(data===null)data=window.last||first;
        if(data&&data.isError){reply({result:data});return;}
        if(data&&data.kind==='media_plan')window.last=data;
        const sc=WS?{...data,workspace:WS}:data;
        reply({result:{structuredContent:sc,content:[{type:'text',text:'ok'}]}});
      }
    });
  </script><iframe title="Media plan" sandbox="${sandbox}"></iframe><script>document.querySelector('iframe').srcdoc=${JSON.stringify(html).replaceAll('<', '\\u003c')};</script>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let browser;
const shots = [];
try {
  browser = await chromium.launch({ headless: true, channel: process.env.MEDIA_PLAN_BROWSER_CHANNEL || 'chrome' });
  const errors = [];
  async function open(params, viewport, extra = {}) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2, ...extra });
    page.on('pageerror', (e) => errors.push(`${params.s}: ${e.message}`));
    await page.goto(`${base}/?${new URLSearchParams(params)}`);
    const frame = page.frameLocator('iframe');
    await frame.locator('#content:not([hidden])').waitFor();
    return { page, frame };
  }
  async function shot(page, name) {
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(output, name), fullPage: true });
    shots.push(join(output, name));
  }
  const calls = (page, name) => page.evaluate((n) => window.received.filter((m) => m.method === 'tools/call' && (!n || m.params.name === n)).map((m) => m.params), name);
  async function lastCall(page, name, min = 1) {
    await page.waitForFunction(([n, k]) => window.received.filter((m) => m.method === 'tools/call' && m.params.name === n).length >= k, [name, min]);
    return (await calls(page, name)).at(-1);
  }
  async function sent(page, method, min = 1) {
    await page.waitForFunction(([m, n]) => window.received.filter((x) => x.method === m).length >= n, [method, min]);
    return page.evaluate((m) => window.received.filter((x) => x.method === m).map((x) => x.params), method);
  }
  const queue = (page, name, items) => page.evaluate(([n, xs]) => { window.script[n] = xs; }, [name, items]);
  const settled = (page) => lastCall(page, 'get_media_plan', 1);
  const messages = (page) => page.evaluate(() => window.received.filter((m) => m.method === 'ui/message').map((m) => m.params.content[0].text));
  async function noOverflow(frame, label) {
    const over = await frame.locator('body').evaluate(() => {
      const w = document.documentElement.clientWidth;
      const scroll = document.documentElement.scrollWidth > w + 1 || document.getElementById('app').scrollWidth > document.getElementById('app').clientWidth + 1;
      const spill = [...document.querySelectorAll('#app *')].filter((el) => {
        if (el.closest('.sr,svg') || el.classList.contains('sr') || el.closest('[hidden]')) return false;
        const r = el.getBoundingClientRect();
        return r.width && r.height && (r.right > w + 1 || r.left < -1);
      }).map((el) => `${el.tagName.toLowerCase()}.${el.className}`).slice(0, 5);
      return scroll ? ['horizontal scroll', ...spill] : spill;
    });
    assert.deepEqual(over, [], `${label}: nothing spills past the frame`);
  }
  const text = (frame, sel) => frame.locator(sel).innerText();

  for (const host of ['claude', 'chatgpt']) {
    for (const theme of ['light', 'dark']) {
      for (const s of STATES) {
        for (const width of [320, 390, 820, 1440]) {
          const { page, frame } = await open({ s, theme, host }, { width, height: 900 });
          await noOverflow(frame, `${s} ${host} ${theme} ${width}`);
          if (s !== 'empty') assert.match(await text(frame, '.k-eyebrow'), /Get MCP Ads\s*\/\s*Media plan\s*\/\s*Halvane/);
          if (host === 'claude' && width === 390) await shot(page, `${s}-${theme}-390.png`);
          if (host === 'chatgpt' && width === 390 && (s === 'draft' || s === 'done')) await shot(page, `${s}-${theme}-390-chatgpt.png`);
          await page.close();
        }
      }
    }
  }
  for (const theme of ['light', 'dark']) for (const s of STATES) {
    const { page } = await open({ s, theme }, { width: 1100, height: 900 });
    await shot(page, `${s}-${theme}-1100.png`);
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'empty' }, { width: 390, height: 700 });
    assert.match(await text(frame, '#body'), /Drop the media plan file in the conversation/);
    assert.equal(await frame.locator('#dock').isHidden(), true, 'No dock without a plan');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'file' }, { width: 390, height: 900 });
    const body = await text(frame, '#body');
    assert.match(body, /Reading the media plan/);
    assert.match(body, /plan-media-templatePlan\.xlsx\s*·\s*3 sheets, 1 hidden/);
    assert.match(body, /Claude is writing it into the plan/);
    assert.match(body, /linked values are read as cached/);
    assert.equal(await frame.locator('.sheets .mark', { hasText: 'Hidden' }).count(), 1);
    assert.doesNotMatch(await frame.locator('body').innerText(), /RAW_CELL_TEXT/, 'Cells are for the assistant only');
    assert.equal(await frame.locator('.phases li[data-s="running"] .pl').innerText(), 'Import');
    assert.equal(await frame.locator('#dock').isHidden(), true);
    await page.evaluate((v) => window.deliver('ui/notifications/tool-result', { structuredContent: v, content: [] }), F.draft);
    await frame.locator('h1', { hasText: 'Halvane FA27' }).waitFor();
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draftFx' }, { width: 390, height: 900 });
    assert.match(await text(frame, '#sum'), /1 point to settle before validation/);
    assert.equal(await frame.locator('#acts [data-act="validate"]').isDisabled(), true);
    await frame.locator('#acts [data-act="next"]').click();
    assert.match(await text(frame, '.items>li[data-open="true"]'), /no rate to EUR[\s\S]*Blocks validation|Blocks validation[\s\S]*no rate to EUR/);
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draftCell' }, { width: 390, height: 900 });
    assert.match(await text(frame, '#sum'), /1 question to answer before validation/);
    await frame.locator(`[data-item="q:${QCELL}"] .ihead`).click();
    assert.match(await text(frame, `[data-item="q:${QCELL}"]`), /The file and the transcription differ/);
    await queue(page, 'update_media_plan', [answered(draftCell, QCELL, 8)]);
    await frame.locator(`[data-item="q:${QCELL}"] .opt`).first().click();
    const c = await lastCall(page, 'update_media_plan');
    assert.deepEqual(c.arguments.operations, [{ op: 'answer', question_id: QCELL, value: 60000 }]);
    await frame.locator('#sum', { hasText: 'Ready to validate' }).waitFor();
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'validatedTeammate' }, { width: 390, height: 900 });
    assert.equal(await frame.locator('#acts [data-act="launch"]').count(), 0);
    assert.equal(await frame.locator('[data-state="teammate"]').count(), 4);
    assert.match(await text(frame, '#body'), /A teammate prepared 4 lines of this plan for launch\. Only they can launch them/);
    assert.equal(await frame.locator('#acts .primary').count(), 0, 'Nothing to prepare or launch here');
    assert.match(await text(frame, '#sum'), /A teammate prepared 4 lines\. Only they can launch them\./);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedTeammate' }, { width: 820, height: 900 });
    await frame.locator('#acts [data-act="launch"]').click();
    const c = await lastCall(page, 'launch_media_plan');
    assert.deepEqual(c.arguments.launches.map((l) => l.id), [F.proposed.launches[0].id], 'Only the proposal shown for approval');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'list' }, { width: 390, height: 800 });
    assert.equal(await frame.locator('.prow').count(), 2);
    await frame.locator('.prow').first().click();
    const c = await lastCall(page, 'open_media_plan');
    assert.deepEqual(c.arguments, { plan_id: PLAN, workspace_id: WS.id });
    await frame.locator('h1', { hasText: 'Halvane FA27' }).waitFor();
    assert.equal(await frame.locator('[data-act="list"]').count(), 1, 'Back to all plans');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draft' }, { width: 820, height: 900 });
    assert.match(await text(frame, '#sum'), new RegExp(`${BLOCKING} questions to answer before validation`));
    assert.equal(await frame.locator('#acts [data-act="validate"]').isDisabled(), true, 'Validate waits for the blocking questions');
    assert.equal(await text(frame, '#acts [data-act="validate"]'), 'Validate plan');
    assert.equal(await frame.locator('[data-item="accounts"]').getAttribute('data-open'), 'true', 'The next item is open');
    assert.match(await text(frame, '.ledger'), /Lines and reserve exceed the stated budget by €15,000/);
    await frame.locator('[data-platform="meta_ads"] .phead').click();
    const codes = Object.keys(Object.fromEntries(F.draft.lines.flatMap((l) => l.reasons.map((r) => [r.code, 1]))));
    const shown = await frame.locator('body').innerText();
    for (const code of codes) assert.ok(!shown.includes(code), `No raw code is shown (${code})`);
    await frame.locator('[data-platform="meta_ads"] .phead').click();
    await queue(page, 'update_media_plan', [draftMatched]);
    await frame.locator('[data-item="accounts"] [data-ref="meta-fr-hlv"] [data-act="account"]').click();
    let c = await lastCall(page, 'update_media_plan');
    assert.deepEqual(c.arguments, { plan_id: PLAN, revision: 3, operations: [{ op: 'set_account', account_ref: 'meta-fr-hlv', account_id: 'act_990000000000001' }], workspace_id: WS.id });
    await frame.locator('[data-ref="meta-fr-hlv"] .on').waitFor();
    const focused = await frame.locator(':focus').getAttribute('data-act');
    assert.ok(['accounts', 'account', 'choose'].includes(focused), 'Focus stays on the accounts left to match');
    await frame.locator('[data-item="q:q-m-interests"] .ihead').click();
    assert.equal(await frame.locator('[data-item="q:q-m-interests"]').getAttribute('data-open'), 'true');
    await queue(page, 'update_media_plan', [draftAnswered]);
    await frame.locator('[data-item="q:q-m-interests"] .opt').first().click();
    c = await lastCall(page, 'update_media_plan', 2);
    assert.deepEqual(c.arguments.operations, [{ op: 'answer', question_id: 'q-m-interests', value: 'broad' }]);
    assert.equal(c.arguments.revision, 4, 'The revision of the latest view');
    await frame.locator('[data-item="q:q-m-interests"]').waitFor({ state: 'detached' });
    assert.match(await text(frame, '#sum'), new RegExp(`${BLOCKING - 1} questions to answer`));
    await frame.locator('[data-item="q:q-m-memory-cpa"] .ihead').click();
    await queue(page, 'update_media_plan', [answered(draftAnswered, 'q-m-memory-cpa', 6)]);
    await frame.locator('[data-item="q:q-m-memory-cpa"] [data-act="dismiss"]').click();
    c = await lastCall(page, 'update_media_plan', 3);
    assert.deepEqual(c.arguments.operations, [{ op: 'answer', question_id: 'q-m-memory-cpa', dismiss: true }]);
    assert.equal(c.arguments.revision, 5);
    await frame.locator('[data-item="q:q-m-creative-nl"] .ihead').click();
    await frame.locator('[data-item="q:q-m-creative-nl"] [data-act="chat"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1);
    assert.match(msg.content[0].text, /in Dutch/);
    assert.match(msg.content[0].text, /Halvane FA27/);
    await frame.locator('[data-platform="meta_ads"] .phead').click();
    const wait = frame.locator('[data-platform="meta_ads"] .why [data-act="goto"]', { hasText: 'Waiting on an answer' }).first();
    await wait.click();
    assert.equal(await frame.locator('.items>li[data-open="true"]').count(), 1);
    await frame.locator('#acts [data-act="next"]').click();
    assert.equal(await frame.locator('.items>li[data-open="true"]').getAttribute('data-type'), 'question');
    const head = frame.locator('[data-item="q:q-m-regions"] .ihead');
    await head.focus();
    await page.keyboard.press('Enter');
    assert.equal(await frame.locator('[data-item="q:q-m-regions"] .ihead').getAttribute('aria-expanded'), 'true');
    assert.equal(await frame.locator('[data-item="q:q-m-regions"] .ihead').evaluate((el) => getComputedStyle(el).outlineStyle), 'solid');
    await shot(page, 'draft-light-820-working.png');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draft' }, { width: 390, height: 900 });
    const all = frame.locator('[data-act="accounts"][data-for="meta_ads"]');
    assert.equal(await all.innerText(), 'Use it for all 6');
    assert.match(await text(frame, '[data-item="accounts"]'), /Northpeak Media is the only Meta account in this workspace/);
    let after = clone(F.draft); after.plan.revision = 4;
    for (const a of F.draft.accounts.filter((x) => x.platform === 'meta_ads' && x.used)) after = matched(after, a.ref, 4);
    await queue(page, 'update_media_plan', [after]);
    await all.click();
    const c = await lastCall(page, 'update_media_plan');
    const refs = F.draft.accounts.filter((x) => x.platform === 'meta_ads' && x.used).map((x) => x.ref);
    assert.deepEqual(c.arguments.operations, refs.map((ref) => ({ op: 'set_account', account_ref: ref, account_id: 'act_990000000000001' })));
    assert.equal(c.arguments.revision, 3);
    await frame.locator('[data-act="accounts"][data-for="meta_ads"]').waitFor({ state: 'detached' });
    assert.equal(await frame.locator('[data-item="accounts"] .acc .on').count(), 6, 'The six read where they run');
    assert.equal(await frame.locator(':focus').getAttribute('data-for'), 'tiktok_ads', 'Focus moves to the next platform');
    await shot(page, 'draft-light-390-accounts-matched.png');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draft' }, { width: 390, height: 900 });
    await settled(page);
    await queue(page, 'update_media_plan', [planChanged]);
    await queue(page, 'get_media_plan', [draftRev9]);
    await frame.locator('[data-item="accounts"] [data-ref="meta-fr-hlv"] [data-act="account"]').click();
    await frame.locator('#notice:not([hidden])').waitFor();
    assert.match(await text(frame, '#notice'), /changed since this card loaded.*revision 9/s);
    const g = await lastCall(page, 'get_media_plan', 2);
    assert.deepEqual(g.arguments, { plan_id: PLAN, workspace_id: WS.id });
    await queue(page, 'update_media_plan', [matched(draftRev9, 'meta-fr-hlv', 10)]);
    await frame.locator('[data-item="accounts"] [data-ref="meta-fr-hlv"] [data-act="account"]').click();
    assert.equal((await lastCall(page, 'update_media_plan', 2)).arguments.revision, 9, 'The next try uses the fresh revision');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draftMulti', theme: 'dark' }, { width: 390, height: 900 });
    await frame.locator('[data-ref="meta-fr-hlv"] [data-act="choose"]').click();
    await frame.locator('[role="listbox"]').waitFor();
    assert.equal(await frame.locator('[role="option"]').count(), 2);
    await shot(page, 'draft-dark-390-menu.png');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const c = await lastCall(page, 'update_media_plan');
    assert.deepEqual(c.arguments.operations, [{ op: 'set_account', account_ref: 'meta-fr-hlv', account_id: 'act_900000000000001' }]);
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draftReady' }, { width: 820, height: 900 });
    await settled(page);
    const validate = frame.locator('#acts [data-act="validate"]');
    assert.equal(await validate.isDisabled(), false);
    assert.match(await text(frame, '#sum'), /Ready to validate/);
    await queue(page, 'update_media_plan', [F.validated]);
    await validate.click();
    let c = await lastCall(page, 'update_media_plan');
    assert.deepEqual(c.arguments, { plan_id: PLAN, revision: 7, operations: [{ op: 'validate' }], workspace_id: WS.id });
    const prepare = frame.locator('#acts [data-act="prepare"]');
    await prepare.waitFor();
    assert.equal(await prepare.innerText(), 'Prepare 4 lines');
    assert.match(await text(frame, '#sum'), /4 lines ready: 4 campaigns, 4 ad sets, 6 ads/);
    assert.match(await text(frame, '#body'), /Black Friday creator Spark Ads: no file for TikTok account 7990000000000000001/, 'The server says why, in words');
    await prepare.click();
    c = await lastCall(page, 'prepare_media_plan_launch');
    assert.deepEqual(c.arguments, { plan_id: PLAN, workspace_id: WS.id });
    const launch = frame.locator('#acts [data-act="launch"]');
    await launch.waitFor();
    assert.equal(await launch.innerText(), 'Launch 4 campaigns');
    assert.match(await text(frame, '#sum'), /4 campaigns, 4 ad sets, 6 ads/);
    assert.match(await text(frame, '#sum'), /€50 a day\. Everything is created paused\./);
    assert.match(await text(frame, '#notice'), /1 line was left out/);
    assert.equal(await frame.locator('[data-state="proposed"]').count(), 4, 'Four campaigns to create');
    assert.equal(await frame.locator('.kid[data-depth="2"]:visible').count(), 6, 'Their six ads, by name');
    await queue(page, 'get_media_plan', [runningMore, F.done]);
    const before = (await calls(page, 'get_media_plan')).length;
    await launch.click();
    c = await lastCall(page, 'launch_media_plan');
    const l = F.proposed.launches[0];
    assert.deepEqual(c.arguments, { plan_id: PLAN, launches: [{ id: l.id, revision: l.revision, approval_hash: l.approvalHash }], confirm: true, workspace_id: WS.id });
    await frame.locator('.prog').first().waitFor();
    assert.match(await text(frame, '#sum'), /Creating: 5 of 14/);
    assert.match(await text(frame, '[data-platform="meta_ads"] .prog'), /Campaigns\s*2\s*of 2/);
    assert.equal(await frame.locator('[data-campaign="FR_HLV_AWA_RENT_META_202708"]').getAttribute('data-state'), 'launched', 'A line whose objects exist reads created while others run');
    assert.match(await frame.locator('[data-campaign="FR_HLV_AWA_XMAS_META_202712"]').innerText(), /Creating\s*1 of 4/);
    await lastCall(page, 'get_media_plan', before + 1);
    await frame.locator('#sum', { hasText: 'Creating: 11 of 14' }).waitFor({ timeout: 8000 });
    await frame.locator('#acts [data-act="fix"]').waitFor({ timeout: 10000 });
    const polls = (await calls(page, 'get_media_plan')).length;
    assert.equal(polls - before, 2, 'Two reads while creating: a step further, then done');
    for (const p of await calls(page, 'get_media_plan')) assert.deepEqual(p.arguments, { plan_id: PLAN, workspace_id: WS.id });
    await sent(page, 'ui/message');
    await page.waitForTimeout(6500);
    assert.ok((await calls(page, 'get_media_plan')).length - polls <= 1, 'No run-paced reads once nothing runs');
    assert.equal((await messages(page)).length, 1);
    const live = await frame.locator('#live').innerText();
    assert.match(live, /Creation finished\. 1 step to fix/);
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'done' }, { width: 390, height: 900 });
    await settled(page);
    assert.match(await text(frame, '.errs'), /1 ad in FR_BRD1854_REACH_TT_FR/);
    assert.match(await text(frame, '.errs'), /cover image ratio must match the video/);
    assert.equal(await text(frame, '#acts .primary'), 'Fix in chat');
    assert.equal(await frame.locator('[data-platform="meta_ads"] [data-state="launched"]').count(), 2, 'Meta lines read created');
    assert.equal(await frame.locator('[data-campaign="FR_HLV_AWA_RENT_TT_202708"]').getAttribute('data-state'), 'launched', 'Only the line whose step failed needs a look');
    const att = frame.locator('[data-campaign="FR_HLV_AWA_XMAS_TT_202712"]');
    assert.equal(await att.getAttribute('data-state'), 'attention');
    assert.match(await att.innerText(), /Needs a look\s*2 of 3/);
    assert.match(await att.locator('.why').innerText(), /1 ad in FR_BRD1854_REACH_TT_FR: TikTok refused the ad/);
    assert.match(await text(frame, '.errs'), /TikTok: FR_HLV_AWA_XMAS_TT_202712/);
    await frame.locator('#acts [data-act="fix"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1);
    assert.match(msg.content[0].text, /TikTok “1 ad in FR_BRD1854_REACH_TT_FR” in FR_HLV_AWA_XMAS_TT_202712/);
    assert.match(msg.content[0].text, /Keep what was already created/);
    assert.deepEqual((await calls(page)).map((c) => c.name), ['get_media_plan'], 'Nothing but the read just after it opened: no write by itself');
    await page.close();
  }

  {
    const { page } = await open({ s: 'running' }, { width: 390, height: 900 });
    await lastCall(page, 'get_media_plan', 1);
    await page.evaluate(() => window.ask('ui/resource-teardown', 9001, {}));
    await page.waitForFunction(() => window.received.some((m) => m.id === 9001 && !m.method));
    const n = (await calls(page, 'get_media_plan')).length;
    await page.waitForTimeout(5000);
    assert.equal((await calls(page, 'get_media_plan')).length, n, 'No polling after teardown');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'draftReady', caps: 'none' }, { width: 390, height: 900 });
    await frame.locator('#acts [data-act="validate"]').click();
    await frame.locator('#fallback:not([hidden])').waitFor();
    assert.match(await frame.locator('#fallback').inputValue(), /update_media_plan op validate/);
    assert.equal((await calls(page)).length, 0);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposed', caps: 'message', ws: '0' }, { width: 390, height: 900 });
    await frame.locator('#acts [data-act="launch"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1);
    assert.match(msg.content[0].text, /launch_media_plan with confirm=true/);
    assert.match(msg.content[0].text, new RegExp(F.proposed.launches[0].approvalHash));
    assert.equal((await calls(page)).length, 0);
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'proposed', maxh: '560' }, { width: 390, height: 700 });
    await page.waitForTimeout(300);
    const dock = await frame.locator('#dock').evaluate((el) => { const r = el.getBoundingClientRect(); return { bottom: Math.round(r.bottom), vh: document.documentElement.clientHeight, floating: el.getAttribute('data-floating') }; });
    assert.equal(dock.floating, 'true');
    assert.ok(Math.abs(dock.bottom - dock.vh) <= 1, `Dock on the bottom edge (${dock.bottom} of ${dock.vh})`);
    await shot(page, 'proposed-light-390-inline-560.png');
    await page.close();
  }

  for (const s of ['draft', 'proposed', 'done']) {
    const { page, frame } = await open({ s, display: 'fullscreen', theme: 'dark' }, { width: 1440, height: 900 });
    await noOverflow(frame, `${s} fullscreen`);
    assert.equal(await frame.locator('[data-act="expand"]').getAttribute('aria-label'), 'Exit full screen');
    await shot(page, `${s}-dark-1440-fullscreen.png`);
    await page.close();
  }

  for (const theme of ['light', 'dark']) for (const width of [320, 390, 820, 1440]) {
    for (const s of ['proposedUnder', 'proposedOver', 'proposedLarge']) {
      const { page, frame } = await open({ s, theme }, { width, height: 900 });
      if (s === 'proposedLarge') { await frame.locator('#acts [data-act="launch"]').click(); await frame.locator('#confirm-count').waitFor(); await frame.locator('#confirm-count').fill('64'); }
      await noOverflow(frame, `${s} ${theme} ${width}`);
      if (width === 390 || width === 820) await shot(page, `${s}-${theme}-${width}.png`);
      await page.close();
    }
  }
  {
    const { page, frame } = await open({ s: 'proposedUnder' }, { width: 820, height: 900 });
    assert.equal(await text(frame, '#sum .quota'), 'Uses 6 of the 380 ads left this month · About 3 minutes to create');
    assert.equal(await text(frame, '#acts .primary'), 'Launch 4 campaigns');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedOver' }, { width: 390, height: 900 });
    assert.equal(await text(frame, '#sum .quota'), "Only 3 of this month's 500 ads are left. Launch 3 fewer to fit.");
    assert.equal(await frame.locator('#acts [data-act="launch"]').count(), 0, 'No Launch the quota would refuse');
    await frame.locator('#acts [data-act="fit"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1);
    assert.match(msg.content[0].text, /need 6 of this month's ads and only 3 are left\. Help me choose which lines to launch now so they fit\. Do not launch anything yet\./);
    assert.equal((await calls(page, 'launch_media_plan')).length, 0);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedLarge' }, { width: 820, height: 900 });
    const launch = frame.locator('#acts [data-act="launch"]');
    assert.equal(await launch.innerText(), 'Launch 4 campaigns');
    await launch.click();
    await frame.locator('#confirm-count').waitFor();
    assert.equal(await frame.locator('#confirm-count').evaluate((e) => document.activeElement === e), true, 'The field takes the focus');
    assert.equal(await text(frame, '.confirm label'), 'Type 640 to confirm the number of ads');
    assert.equal(await launch.innerText(), 'Launch 640 ads');
    assert.equal(await launch.isDisabled(), true);
    assert.equal((await calls(page, 'launch_media_plan')).length, 0, 'The first press only asks');
    await frame.locator('#confirm-count').fill('604');
    assert.equal(await launch.isDisabled(), true);
    await page.keyboard.press('Escape');
    await frame.locator('#confirm-count').waitFor({ state: 'detached' });
    assert.equal(await launch.innerText(), 'Launch 4 campaigns');
    await launch.click(); await frame.locator('#confirm-count').fill('640');
    assert.equal(await launch.isDisabled(), false);
    await shot(page, 'proposedLarge-light-820-typed.png');
    await page.keyboard.press('Enter');
    const c = await lastCall(page, 'launch_media_plan');
    const l = proposedLarge.launches[0];
    assert.deepEqual(c.arguments, { plan_id: PLAN, launches: [{ id: l.id, revision: l.revision, approval_hash: l.approvalHash }], confirm_ad_count_total: 640, confirm: true, workspace_id: WS.id }, 'Only the typed total, never a count per proposal');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'proposedHeld' }, { width: 390, height: 900 });
    assert.equal(await text(frame, '#sum .quota'), 'Uses 4 of the 380 ads left this month · 2 already counted · About 3 minutes to create');
    await noOverflow(frame, 'proposedHeld 390');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedAllHeld' }, { width: 390, height: 900 });
    assert.equal(await text(frame, '#sum .quota'), 'About 3 minutes to create', 'Nothing taken from the month: no "Uses"');
    assert.equal(await text(frame, '#acts .primary'), 'Launch 4 campaigns');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedOverHeld' }, { width: 390, height: 900 });
    assert.equal(await text(frame, '#sum .quota'), "Only 3 of this month's 500 ads are left. Launch 2 fewer to fit.");
    await frame.locator('#acts [data-act="fit"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1);
    assert.match(msg.content[0].text, /need 5 of this month's ads and only 3 are left\. Help me choose which lines to launch now so they fit\. Do not launch anything yet\./, 'The chat names the ads the month takes, not those already held');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedLarge', caps: 'message', ws: '0' }, { width: 390, height: 900 });
    await frame.locator('#acts [data-act="launch"]').click();
    await frame.locator('#confirm-count').fill('640');
    await frame.locator('#acts [data-act="launch"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1).content[0].text;
    assert.match(msg, /confirm_ad_count_total=640 \(the total I typed in the card\)/);
    assert.doesNotMatch(msg, /"confirm_ad_count"/);
    await page.close();
  }

  const CLOCK = '(?:[A-Z][a-z]{2}\\s\\d{1,2},\\s)?\\d{1,2}:\\d{2}(?:\\s[AP]M)?';
  for (const theme of ['light', 'dark']) for (const width of [320, 390, 820, 1440]) for (const s of ['runningWaiting', 'runningWaitingAll', 'runningWaitingTomorrow']) {
    const { page, frame } = await open({ s, theme }, { width, height: 900 });
    await noOverflow(frame, `${s} ${theme} ${width}`);
    if ((width === 390 || width === 820) && s !== 'runningWaitingTomorrow') await shot(page, `${s}-${theme}-${width}.png`);
    if (width === 320 && s === 'runningWaitingTomorrow') await shot(page, `${s}-${theme}-${width}.png`);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'runningWaiting' }, { width: 820, height: 900 });
    assert.equal(await text(frame, '#sum .total'), 'Creating: 5 of 14');
    assert.match(await text(frame, '#sum .said.wait'), new RegExp(`^Waiting for TikTok: resumes at ${CLOCK}\\. TikTok sets the pace; Meta continues\\.$`));
    assert.equal(await frame.locator('#sum .said.wait .dot').getAttribute('data-level'), 'waiting');
    assert.equal(await frame.locator('#sum .said:not(.wait) .dot').getAttribute('data-level'), 'running');
    assert.match(await text(frame, '[data-platform="tiktok_ads"] .pfig small'), new RegExp(`^Waiting, resumes at ${CLOCK}$`));
    assert.equal(await text(frame, '[data-platform="meta_ads"] .pfig small'), 'created so far');
    const tt = frame.locator('[data-campaign="FR_HLV_AWA_RENT_TT_202708"]');
    assert.equal(await tt.getAttribute('data-state'), 'waiting');
    assert.match(await tt.locator('.st').innerText(), /^Waiting for TikTok\s*0 of 3$/);
    assert.equal(await tt.locator('.st .dot').getAttribute('data-level'), 'waiting');
    assert.equal(await tt.locator('.st .dot').evaluate((e) => getComputedStyle(e).animationName), 'none', 'A wait does not pulse');
    assert.match(await frame.locator('[data-campaign="FR_HLV_AWA_XMAS_META_202712"]').innerText(), /Creating\s*1 of 4/, 'Meta still reads creating');
    assert.equal(await frame.locator('.why[data-level="danger"]').count(), 0, 'A wait is never a refusal');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'runningWaitingAll' }, { width: 390, height: 900 });
    assert.equal(await text(frame, '#sum .total'), 'Waiting for TikTok: 8 of 14 created');
    assert.match(await text(frame, '#sum .said'), new RegExp(`^Resumes at ${CLOCK}\\. TikTok sets the pace; creation continues if this card is closed\\.$`));
    assert.equal(await frame.locator('#sum .said .dot').getAttribute('data-level'), 'waiting');
    assert.equal(await frame.locator('#sum .said.wait').count(), 0, 'One sentence when nothing else creates');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'runningWaitingTomorrow' }, { width: 390, height: 900 });
    assert.match(await text(frame, '#sum .said'), /^Resumes at [A-Z][a-z]{2}\s\d{1,2},\s\d{1,2}:\d{2}\s[AP]M\./);
    assert.match(await text(frame, '[data-platform="tiktok_ads"] .pfig small'), /^Waiting, resumes at [A-Z][a-z]{2}\s\d{1,2},\s/);
    await shot(page, 'runningWaitingTomorrow-light-390.png');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'runningWaitingAll', caps: 'message', waitIn: '2500' }, { width: 390, height: 900 });
    assert.match(await text(frame, '#sum .total'), /^Waiting for TikTok/);
    await frame.locator('#sum .total', { hasText: 'Creating: 8 of 14' }).waitFor({ timeout: 6000 });
    assert.equal(await frame.locator('[data-state="waiting"]').count(), 0);
    assert.doesNotMatch(await frame.locator('#app').innerText(), /Resumes at|resumes at/);
    await page.close();
  }

  const focused = (frame) => frame.locator('body').evaluate(() => document.activeElement === document.body ? 'body' : document.activeElement.id || document.activeElement.getAttribute('data-key') || document.activeElement.tagName);
  const twoApprovals = proposedTwoLarge.launches.map((l) => ({ id: l.id, revision: l.revision, approval_hash: l.approvalHash }));
  {
    const { page, frame } = await open({ s: 'proposedTwoLarge' }, { width: 820, height: 900 });
    await frame.locator('#acts [data-act="launch"]').click();
    await frame.locator('#confirm-count').waitFor();
    assert.equal(await text(frame, '.confirm label'), 'Type 600 to confirm the number of ads', 'Two proposals of 300 ads are 600 together');
    assert.equal(await focused(frame), 'confirm-count');
    assert.equal((await calls(page, 'launch_media_plan')).length, 0, 'The first press only asks');
    await frame.locator('#confirm-count').fill('600');
    await page.keyboard.press('Enter');
    assert.notEqual(await focused(frame), 'body', 'Enter keeps the focus on the card while the launch is sent');
    const c = await lastCall(page, 'launch_media_plan');
    assert.deepEqual(c.arguments, { plan_id: PLAN, launches: twoApprovals, confirm: true, confirm_ad_count_total: 600, workspace_id: WS.id });
    await frame.locator('#sum .total', { hasText: 'Creating:' }).waitFor();
    assert.equal(await focused(frame), 'sum', 'Then on the summary of the running launch');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedTwoUncounted' }, { width: 390, height: 900 });
    await queue(page, 'launch_media_plan', [largeRefusal]);
    await frame.locator('#acts [data-act="launch"]').click();
    let c = await lastCall(page, 'launch_media_plan');
    assert.equal(c.arguments.confirm_ad_count_total, undefined, 'The card could not count: it asks the server');
    await frame.locator('#confirm-count').waitFor();
    assert.equal(await text(frame, '.confirm label'), 'Type 600 to confirm the number of ads', 'The server\'s total');
    assert.equal(await frame.locator('#notice').isHidden(), true, 'The refusal is the question, not an error');
    assert.equal(await focused(frame), 'confirm-count');
    assert.equal(await frame.locator('#confirm-count').inputValue(), '');
    assert.equal(await frame.locator('#acts [data-act="launch"]').isDisabled(), true);
    await shot(page, 'proposedTwoUncounted-light-390-asked.png');
    await frame.locator('#confirm-count').fill('600');
    await frame.locator('#acts [data-act="launch"]').click();
    c = await lastCall(page, 'launch_media_plan', 2);
    assert.deepEqual(c.arguments, { plan_id: PLAN, launches: twoApprovals, confirm: true, confirm_ad_count_total: 600, workspace_id: WS.id });
    await frame.locator('#sum .total', { hasText: 'Creating:' }).waitFor();
    assert.equal(await focused(frame), 'sum');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'done' }, { width: 820, height: 900 });
    await settled(page);
    const fix = frame.locator('#acts [data-act="fix"]');
    await fix.click();
    await sent(page, 'ui/message');
    await frame.locator('#acts [data-act="fix"][data-sent="true"]').waitFor();
    assert.equal(await fix.innerText(), 'Added to chat');
    assert.equal(await fix.getAttribute('aria-disabled'), 'true');
    assert.match(await text(frame, '#notice'), /^Added to the conversation at .+\. This card updates on its own when the plan changes\.$/);
    await fix.dispatchEvent('click');
    await page.waitForTimeout(300);
    assert.equal((await messages(page)).length, 1, 'The same request is not sent twice while nothing changed');
    await shot(page, 'done-light-820-sent.png');
    await queue(page, 'get_media_plan', [doneFixed]);
    await frame.locator('#acts [data-act="launch"]').waitFor({ timeout: 9000 });
    assert.equal(await frame.locator('.errs').count(), 0, 'A refusal fixed since is never shown as current');
    assert.equal(await frame.locator('.why[data-level="danger"], [data-state="attention"]').count(), 0);
    assert.match(await text(frame, '#notice'), /^Updated with the latest changes at /);
    assert.equal(await frame.locator('[data-sent="true"]').count(), 0, 'A request sent about an older plan rests no longer');
    for (const c of await calls(page, 'get_media_plan')) assert.deepEqual(c.arguments, { plan_id: PLAN, workspace_id: WS.id });
    await shot(page, 'done-light-820-fixed-from-chat.png');
    await page.close();
  }
  {
    const a = await open({ s: 'done' }, { width: 390, height: 900 });
    const b = await open({ s: 'done' }, { width: 390, height: 900 });
    await settled(a.page); await settled(b.page);
    await a.page.waitForTimeout(16000);
    await queue(a.page, 'get_media_plan', [doneFixed]);
    await a.frame.locator('#acts [data-act="fix"]').click();
    await a.frame.locator('#acts [data-act="launch"]').waitFor();
    assert.equal((await messages(a.page)).length, 0, 'Nothing is asked about a refusal fixed since');
    assert.match(await text(a.frame, '#notice'), /The plan changed since this card last read it/);
    await queue(b.page, 'get_media_plan', [doneFixed]);
    const n = (await calls(b.page, 'get_media_plan')).length;
    await b.page.evaluate(() => document.querySelector('iframe').contentWindow.dispatchEvent(new Event('focus')));
    await b.frame.locator('#acts [data-act="launch"]').waitFor({ timeout: 3000 });
    assert.equal((await calls(b.page, 'get_media_plan')).length, n + 1);
    assert.match(await text(b.frame, '#notice'), /^Updated with the latest changes at /);
    await a.page.close(); await b.page.close();
  }

  const TOLD_EN = 'The creation of media plan “Halvane FA27” is done: 4 campaigns, 4 ad sets and 6 ads on 2 platforms, all paused. Give me a short recap.';
  const REFUSED_EN = 'The creation of media plan “Halvane FA27” is done, with 1 step refused on TikTok. Help me fix it and keep what was already created.';
  const TOLD_NOTE = /^Creation finished\. Added to the conversation at \d{1,2}:\d{2}(?:\s[AP]M)?\.$/;
  const untilMessages = (page, n) => page.waitForFunction((k) => window.received.filter((m) => m.method === 'ui/message').length >= k, n, { timeout: 15000 });
  for (const [locale, said, extra] of [['en-US', TOLD_EN, {}], ['fr-FR', TOLD_EN, { theme: 'dark' }], ['fr-FR', TOLD_EN, { opaque: '1' }]]) {
    const { page, frame } = await open({ s: 'running', locale, ...extra }, { width: 820, height: 900 });
    await settled(page);
    await queue(page, 'get_media_plan', [runningMore, F.created]);
    await frame.locator('#sum .total', { hasText: 'Created paused' }).waitFor({ timeout: 12000 });
    await untilMessages(page, 1);
    assert.deepEqual(await messages(page), [said], `${locale}: one message, in English`);
    for (const ch of ['—', '–']) assert.ok(!said.includes(ch), 'No em or en dash');
    const order = await page.evaluate(() => window.received.filter((m) => m.method === 'ui/update-model-context' || m.method === 'ui/message').map((m) => m.method === 'ui/message' ? 'message' : m.params.structuredContent.phase));
    assert.equal(order[order.indexOf('message') - 1], 'done', 'The model context shows the ended creation before the message goes');
    await frame.locator('#notice:not([hidden])').waitFor();
    assert.match(await text(frame, '#notice'), TOLD_NOTE);
    if (!extra.opaque) await shot(page, `created-${extra.theme || 'light'}-820-told${locale === 'fr-FR' ? '-fr' : ''}.png`);
    const n = (await calls(page, 'get_media_plan')).length;
    await frame.locator('.head [data-act="refresh"]').click();
    await lastCall(page, 'get_media_plan', n + 1);
    await frame.locator('.head [data-act="refresh"]').click();
    await lastCall(page, 'get_media_plan', n + 2);
    await page.evaluate(() => window.deliver('ui/notifications/host-context-changed', { theme: 'dark' }));
    await page.waitForTimeout(800);
    assert.equal((await messages(page)).length, 1, `${locale}: once, whatever is read or drawn after the end`);
    if (locale === 'en-US') {
      await page.reload();
      await frame.locator('#content:not([hidden])').waitFor();
      await queue(page, 'get_media_plan', [F.running, F.created]);
      await frame.locator('#sum .total', { hasText: 'Created paused' }).waitFor({ timeout: 12000 });
      await page.waitForTimeout(800);
      assert.equal((await messages(page)).length, 0, 'A run already told is not told again by another card');
      assert.equal(await frame.locator('#notice').isHidden(), true);
    }
    await page.close();
  }
  for (const [s, first] of [['created', null], ['done', null], ['running', F.created]]) {
    const { page, frame } = await open({ s }, { width: 390, height: 900 });
    if (first) await queue(page, 'get_media_plan', [first]);
    await settled(page);
    await frame.locator('#sum .total', { hasText: /Created paused|to fix/ }).waitFor({ timeout: 6000 });
    await page.waitForTimeout(1500);
    assert.equal((await messages(page)).length, 0, `${s}${first ? ' replayed' : ''}: opened after the end, nothing goes`);
    assert.equal(await frame.locator('#notice').isHidden(), true);
    await page.close();
  }
  for (const locale of ['en-US', 'fr-FR']) {
    const { page, frame } = await open({ s: 'running', locale }, { width: 390, height: 900 });
    await settled(page);
    await queue(page, 'get_media_plan', [F.done]);
    await frame.locator('#acts [data-act="fix"][data-sent="true"]').waitFor({ timeout: 8000 });
    await untilMessages(page, 1);
    assert.deepEqual(await messages(page), [REFUSED_EN]);
    assert.equal(await text(frame, '#acts [data-act="fix"]'), 'Added to chat');
    await frame.locator('#notice:not([hidden])').waitFor();
    assert.match(await text(frame, '#notice'), /^Creation finished\. Added to the conversation at .+\. This card updates on its own when the plan changes\.$/);
    await frame.locator('#acts [data-act="fix"]').dispatchEvent('click');
    await page.waitForTimeout(300);
    assert.equal((await messages(page)).length, 1, 'Fix in chat is the request already sent');
    if (locale === 'fr-FR') { await page.close(); continue; }
    await shot(page, 'done-light-390-told.png');
    await queue(page, 'get_media_plan', [doneFixed]);
    await frame.locator('#acts [data-act="launch"]').waitFor({ timeout: 9000 });
    await queue(page, 'launch_media_plan', [runningAmended]);
    await queue(page, 'get_media_plan', [createdAmended]);
    await frame.locator('#acts [data-act="launch"]').click();
    assert.equal((await lastCall(page, 'launch_media_plan')).arguments.launches[0].revision, 2);
    await frame.locator('#sum .total', { hasText: 'Created paused' }).waitFor({ timeout: 10000 });
    await untilMessages(page, 2);
    assert.deepEqual(await messages(page), [REFUSED_EN, TOLD_EN], 'The amended run, ended, is told once more');
    await page.waitForTimeout(2500);
    assert.equal((await messages(page)).length, 2);
    await page.close();
  }
  {
    const { page } = await open({ s: 'proposed' }, { width: 820, height: 900 });
    await settled(page);
    await queue(page, 'launch_media_plan', [F.created]);
    await page.frameLocator('iframe').locator('#acts [data-act="launch"]').click();
    await untilMessages(page, 1);
    assert.deepEqual(await messages(page), [TOLD_EN]);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'running', caps: 'tools' }, { width: 390, height: 900 });
    await settled(page);
    await queue(page, 'get_media_plan', [F.created]);
    await frame.locator('#sum .total', { hasText: 'Created paused' }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(1200);
    assert.equal((await messages(page)).length, 0);
    assert.equal(await frame.locator('#fallback').isHidden(), true, 'No copy box unasked');
    assert.equal(await frame.locator('#notice').isHidden(), true);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'running' }, { width: 390, height: 700 });
    await settled(page);
    await page.evaluate(() => { const d = document.createElement('div'); d.style.height = '5000px'; document.body.appendChild(d); window.scrollTo(0, document.body.scrollHeight); });
    const setHidden = (h) => frame.locator('body').evaluate((_, hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    }, h);
    await page.waitForTimeout(400);
    await setHidden(true);
    await queue(page, 'get_media_plan', [F.created]);
    const n = (await calls(page, 'get_media_plan')).length;
    await page.waitForTimeout(20000);
    assert.equal((await calls(page, 'get_media_plan')).length, n, 'Away, a run is read slowly, not every few seconds');
    await untilMessages(page, 1);
    assert.deepEqual(await messages(page), [TOLD_EN], 'Read and told while hidden');
    assert.equal((await calls(page, 'get_media_plan')).length, n + 1);
    await setHidden(false);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(1500);
    assert.equal((await messages(page)).length, 1);
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'done', locale: 'fr-FR' }, { width: 390, height: 900 });
    assert.equal(await text(frame, '#acts .primary'), 'Fix in chat');
    await frame.locator('#acts [data-act="fix"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1).content[0].text;
    assert.match(msg, /^Help me fix what was refused in the launch of media plan “Halvane FA27”: TikTok “1 ad in FR_BRD1854_REACH_TT_FR” in FR_HLV_AWA_XMAS_TT_202712 \(/);
    assert.match(msg, /Keep what was already created\./);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'draft', locale: 'fr-FR' }, { width: 820, height: 900 });
    await frame.locator('[data-item="q:q-m-creative-nl"] .ihead').click();
    await frame.locator('[data-item="q:q-m-creative-nl"] [data-act="chat"]').click();
    const msg = (await sent(page, 'ui/message')).at(-1).content[0].text;
    assert.match(msg, /^Let's answer this question of media plan “Halvane FA27”: “/);
    assert.equal(await frame.locator('[data-item="q:q-m-creative-nl"] [data-act="chat"]').innerText(), 'Added to chat');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'draftReady', caps: 'none', locale: 'fr-CA' }, { width: 390, height: 900 });
    await frame.locator('#acts [data-act="validate"]').click();
    await frame.locator('#fallback:not([hidden])').waitFor();
    assert.match(await frame.locator('#fallback').inputValue(), /^Validate media plan 7d1f2a4e-[^ ]+ \(revision 7\) with update_media_plan op validate\. Use workspace_id=ws_halvane\.$/);
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'validatedCopying' }, { width: 820, height: 900 });
    await settled(page);
    const sec = frame.locator('[data-files]');
    assert.equal(await sec.getAttribute('data-files'), 'copying');
    assert.match(await text(frame, '[data-files] .sec-h'), /Creative files\s*3 of 6 copied/);
    assert.match(await text(frame, '[data-files] .sec-h'), /Copied by Get MCP Ads from the plan's Frame\.io, Google Drive and Dropbox links/);
    assert.match(await text(frame, '[data-files] .pready'), /3 copying\s*2 lines waiting for their files/);
    assert.equal(await frame.locator('[data-files] .meter').getAttribute('data-done'), null, 'Cobalt while it copies');
    assert.equal(await frame.locator('[data-state="copying"]').count(), 2);
    for (const st of await frame.locator('[data-state="copying"] .st').all()) assert.match(await st.innerText(), /^Waiting for files$/);
    assert.equal(await frame.locator('[data-state="copying"] .st .dot').first().getAttribute('data-level'), 'waiting');
    assert.match(await text(frame, '[data-campaign="FR_HLV_AWA_XMAS_TT_202712"] .why[data-level="waiting"]'), /copying from Frame\.io/);
    assert.equal(await frame.locator('[data-level="danger"]').count(), 0, 'Nothing red');
    assert.equal(await frame.locator('[data-item="r:MEDIA_COPYING"]').count(), 0, 'A copy is not a point to settle');
    assert.match(await text(frame, '.sec-h:has(#plat-h) .aside'), /2 ready, 2 waiting for files, 2 blocked/);
    assert.equal(await frame.locator('#acts .primary').count(), 0, 'Prepare waits while files copy');
    assert.equal(await text(frame, '#acts [data-act="prepare"]'), 'Prepare the 2 ready now');
    assert.match(await text(frame, '#sum'), /Copying creative files: 3 of 6[\s\S]*2 lines ready, 2 waiting for their files\. Prepare once they are copied, and the whole plan launches in one approval\./);
    await frame.locator('[data-act="row"][data-id="files"]').click();
    assert.equal(await frame.locator('#files-list li').count(), 6);
    await shot(page, 'validatedCopying-light-820-files.png');
    await queue(page, 'get_media_plan', [validatedCopyingMore, validatedCopied]);
    await frame.locator('[data-files]', { hasText: '4 of 6 copied' }).waitFor({ timeout: 8000 });
    await frame.locator('#acts .primary[data-act="prepare"]').waitFor({ timeout: 10000 });
    assert.equal(await text(frame, '#acts .primary'), 'Prepare 4 lines');
    assert.equal(await frame.locator('[data-files]').count(), 0);
    assert.match(await text(frame, '.files-done'), /6 creative files copied from Frame\.io, Google Drive and Dropbox\./);
    assert.equal(await frame.locator('[data-state="copying"]').count(), 0);
    assert.match(await frame.locator('#live').innerText(), /All 6 creative files copied\. 4 lines ready to prepare\./);
    const n = (await calls(page, 'get_media_plan')).length;
    await page.waitForTimeout(5000);
    assert.equal((await calls(page, 'get_media_plan')).length, n, 'No copy polling once the files are copied');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'validatedKept' }, { width: 390, height: 900 });
    assert.match(await text(frame, '.files-done'), /^6 creative files copied from Frame\.io, Google Drive and Dropbox\. Copies kept until [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}\s[AP]M\.$/);
    assert.equal(await frame.locator('.files-done .kept[data-level]').count(), 0, 'Days ahead: quiet');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'validatedKeptSoon' }, { width: 390, height: 900 });
    assert.match(await text(frame, '.files-done .kept[data-level="warning"]'), /^The copies expire at .+: launch before then\.$/);
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'validatedCopying' }, { width: 390, height: 900 });
    await frame.locator('#acts [data-act="prepare"]').click();
    assert.deepEqual((await lastCall(page, 'prepare_media_plan_launch')).arguments, { plan_id: PLAN, workspace_id: WS.id });
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'validatedAttention' }, { width: 390, height: 900 });
    assert.equal(await frame.locator('[data-files]').getAttribute('data-files'), 'attention');
    assert.equal(await frame.locator('[data-level="danger"]').count(), 0, 'Nothing red');
    assert.match(await text(frame, '[data-files] .flist[aria-label]'), /XMAS20_VID_916[\s\S]*Connect Google Drive in this workspace[\s\S]*XMASIMG_IMG_45[\s\S]*Nothing at this Dropbox link/);
    assert.match(await text(frame, '[data-item="r:MEDIA_UNAVAILABLE"]'), /A creative file could not be copied[\s\S]*Blocks 2 lines/);
    const pick = frame.locator('[data-act="link"]');
    assert.equal(await pick.innerText(), 'Connect Google Drive');
    assert.equal(await frame.locator('body').evaluate((b) => b.innerHTML.includes('chatgpt/go')), false, 'The personal link stays out of the page');
    await pick.click();
    const link = (await sent(page, 'ui/open-link')).at(-1);
    assert.deepEqual(link, { url: CONNECT_URL });
    assert.match(await text(frame, '#notice'), /Finish in the page that opened/);
    await shot(page, 'validatedAttention-light-390-connect.png');
    await page.close();
  }
  {
    const { page, frame } = await open({ s: 'proposedCopying' }, { width: 820, height: 900 });
    await settled(page);
    assert.equal(await frame.locator('#acts .primary').count(), 0, 'Launch waits while a line waits for its files');
    assert.equal(await text(frame, '#acts [data-act="launch"]'), 'Launch 4 campaigns now');
    assert.match(await text(frame, '#sum .said.wait'), /^1 more line waits for its files \(5 of 6 copied\)\. Launch once it is prepared too, in one approval\.$/);
    await queue(page, 'get_media_plan', [proposedFreed]);
    await frame.locator('#acts .primary[data-act="prepare"]').waitFor({ timeout: 8000 });
    assert.equal(await text(frame, '#acts .primary'), 'Prepare 1 more line');
    assert.equal(await text(frame, '#acts .ghost[data-act="launch"]'), 'Launch without it');
    await shot(page, 'proposedFreed-light-820.png');
    await page.close();
  }

  {
    const { page, frame } = await open({ s: 'running' }, { width: 390, height: 900 }, { reducedMotion: 'reduce' });
    assert.equal(await frame.locator('.dot[data-level="running"]').first().evaluate((el) => getComputedStyle(el).animationName), 'none');
    await page.close();
  }

  assert.deepEqual(errors, []);
  console.log(`Media plan app passed its browser checks. ${shots.length} screenshots in ${output}`);
} finally {
  await browser?.close();
  server.close();
}
