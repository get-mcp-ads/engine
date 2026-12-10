import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const html = readFileSync(new URL('../src/launcher/app-markup.ts', import.meta.url), 'utf8').match(/String\.raw`([\s\S]*)`;\s*$/)[1].replaceAll('${"script"}', 'script');
const output = resolve(process.env.OPENAI_PREVIEW_QA_OUTPUT || '/tmp/getmcpads-openai-preview-qa'); mkdirSync(output, { recursive: true });
const account = 'adacct_preview', adId = 'ad_00000000000000000000000000000002', ws = { id: 'ws_demo', name: 'Demo', permission: 'write' };
const img = name => `https://sdmntprcentralus.oaiusercontent.com/files/${name}/raw?se=2099-01-01T00%3A00%3A00Z&sig=x`;
const frameUrl = 'https://ads.openai.com/previews/adprev_abc?token=v1.synthetic';
const landing = 'https://www.getmcpads.com/?utm_source=chatgpt';
const title = 'Your campaigns in the conversation', body = 'Run Meta, Google, TikTok and your other ad platforms from Claude or ChatGPT.';
const frame = { format: 'CHATGPT_CONVERSATION', label: 'ChatGPT conversation', url: frameUrl, width: 390, height: 220, frameable: true, expiresAt: new Date(Date.now() + 864e5).toISOString() };
const crop = { x: 0.238, y: 0, width: 0.523, height: 1 };
const render = {
  single: { kind: 'chat_card', format: 'single_image', advertiser: 'Northwind Outdoor', title, body, link: landing, domain: 'getmcpads.com', learnMore: true, images: [{ url: img('wide'), fileId: 'file_1', crop }] },
  multi: { kind: 'chat_card', format: 'multi_image', advertiser: 'Northwind Outdoor', title, body, link: landing, domain: 'getmcpads.com', learnMore: true, ctaLabel: 'Discover', images: ['m1', 'm2', 'm3', 'm4', 'm5'].map(n => ({ url: img(n) })) },
  product: { kind: 'chat_card', format: 'product', advertiser: 'Northwind Outdoor', title: 'Trail running shoe, lightweight model for long distances on rough ground', body, price: '€89', link: landing, domain: 'getmcpads.com', learnMore: false, images: [{ url: img('shoe') }] },
  feed: { kind: 'chat_card', format: 'product', advertiser: 'Northwind Outdoor', learnMore: false, fromFeed: true, images: [] },
};
const preview = ({ r = render.single, previews = [frame], status = 'active', warnings = [] } = {}) => ({ source: 'openai_ads', readOnly: true, ad: { id: adId, name: 'GMA conversation, FR', status, creativeType: 'chat_card' }, adAccountId: account, ...(r ? { render: r } : {}), previews, count: previews.length, warnings, limitations: [] });
const solo = (p, status = 'active') => ({ adPreview: { platform: 'openai_ads', accountId: account, workspaceId: ws.id, ad: { id: adId, kind: 'ad', name: 'GMA conversation, FR', campaignName: 'Always-on FR', status }, previewTool: { name: 'openai_ads_get_ad_preview', arguments: { adAccountId: account, adId } }, preview: p }, workspace: ws });
const refused = { area: 'ad_preview_page', message: 'ChatGPT Ads did not return its preview: Ad previews are not available for draft ads.', suggestion: 'ChatGPT Ads previews only submitted ads; a draft must be submitted first (it can stay paused).' };
const SCENARIOS = {
  single: solo(preview()),
  multi: solo(preview({ r: render.multi })),
  product: solo(preview({ r: render.product })),
  feed: solo(preview({ r: render.feed })),
  multiFrame: solo(preview({ r: render.multi })),
  draft: solo(preview({ previews: [], status: 'draft', warnings: [refused] }), 'draft'),
  missing: solo({ source: 'openai_ads', readOnly: true, ad: { id: adId }, adAccountId: account, previews: [], count: 0, warnings: [{ area: 'ad_preview', message: 'ChatGPT Ads returned nothing to show for this ad.' }], limitations: [] }),
};
const json = x => JSON.stringify(x).replaceAll('<', '\\u003c');
const server = createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams, pick = SCENARIOS[q.get('s')], theme = q.get('theme') === 'dark' ? 'dark' : 'light';
  if (!pick) { res.statusCode = 404; res.end(); return; }
  const doc = q.get('noframes') === '1' ? html.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="frame-src \'none\'">') : html;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:${theme === 'dark' ? '#262624' : '#f5f5f5'}}iframe{width:100%;border:0;display:block;height:900px}</style><script>
window.received=[];window.saved=${json(pick)};
addEventListener('message',event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;received.push(m);const reply=result=>event.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');
if(m.method==='ui/initialize')reply({hostInfo:{name:'claude'},hostCapabilities:{serverTools:{},message:{text:{}},openLinks:{}},hostContext:{theme:'${theme}',displayMode:'inline',toolInfo:{id:'call-1',tool:{name:'open_ad_preview',inputSchema:{type:'object'}}}}});
if(m.method==='ui/notifications/initialized')document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:saved}},'*');
if(m.method==='ui/notifications/size-changed')document.querySelector('iframe').style.height=m.params.height+'px';
if(m.method==='ui/message'||m.method==='ui/update-model-context'||m.method==='ui/open-link')reply({});
if(m.method==='tools/call'&&m.params.name==='openai_ads_get_ad_preview')reply({structuredContent:{result:saved.adPreview.preview}});
});</script><iframe title="Ad preview" sandbox="allow-scripts allow-same-origin"></iframe><script>document.querySelector('iframe').srcdoc=${json(doc)};</script>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}`;
const square = (fill, text, ink = '#fff') => `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480"><rect width="480" height="480" fill="${fill}"/><text x="40" y="420" font-family="Arial" font-size="44" fill="${ink}">${text}</text></svg>`;
const wide = '<svg xmlns="http://www.w3.org/2000/svg" width="1146" height="600"><rect width="1146" height="600" fill="#e8e6df"/><rect x="273" width="600" height="600" fill="#0b0b0a"/><text x="313" y="540" font-family="Arial" font-size="52" fill="#fff">Get MCP Ads</text></svg>';
const PICS = { wide, m1: square('#0b0b0a', 'Get MCP Ads'), m2: square('#3a5bff', 'Every platform'), m3: square('#f1f0ec', 'Ask for the report', '#0b0b0a'), m4: square('#0b0b0a', 'Launch from chat'), m5: square('#e9e7ff', 'Claude or ChatGPT', '#1b2a99'), pro: square('#0b0b0a', 'Pro') };
const STUB = `<!doctype html><meta charset="utf-8"><body style="margin:0;font:14px/20px -apple-system,Arial;background:#fff"><div style="display:flex;gap:14px;padding:16px"><div style="width:112px;height:112px;border-radius:12px;background:#0b0b0a;flex:none"></div><div><b style="font-weight:500">Northwind Outdoor</b><p style="margin:4px 0">${title}</p><p style="margin:0;color:#5d5d5d">${body}</p></div></div></body>`;
const errors = [], frameHits = [];
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const open = async (s, { width = 390, theme = 'dark', frames = false, hold } = {}) => {
    const p = await browser.newPage({ viewport: { width, height: 900 } }); p.on('pageerror', e => errors.push(s + ': ' + e.message));
    await p.route(/oaiusercontent\.com/, r => { const n = new URL(r.request().url()).pathname.split('/')[2]; return r.fulfill({ contentType: 'image/svg+xml', body: PICS[n] || square('#999', n) }); });
    await p.route(/ads\.openai\.com/, async r => { frameHits.push(r.request().url()); if (hold) await hold; return r.fulfill({ contentType: 'text/html', body: STUB }); });
    await p.goto(`${url}/?s=${s}&theme=${theme}${frames ? '' : '&noframes=1'}`);
    const f = p.frameLocator('iframe'); await f.locator('#pv-title').waitFor(); await p.waitForTimeout(300); return { p, f };
  };
  const shot = (p, name) => p.waitForTimeout(300).then(() => p.screenshot({ path: resolve(output, name), fullPage: true }));
  const calls = p => p.evaluate(() => received.filter(x => x.method === 'tools/call').map(x => x.params.name));
  const links = p => p.evaluate(() => received.filter(x => x.method === 'ui/open-link').map(x => x.params.url));
  const mix = f => f.locator('#pv-mix-text').innerText().then(t => t.replace(/\s+/g, ' ').trim());

  { let release; const hold = new Promise(r => release = r);
    const { p, f } = await open('single', { width: 820, theme: 'light', frames: true, hold });
    assert.equal(await f.locator('#pv-title').innerText(), 'GMA conversation, FR');
    assert.equal((await f.locator('#pv-meta').innerText()).replace(/\s+/g, ' ').trim(), 'ChatGPT Ads · Ad · Always-on FR · ID ' + adId + 'Active');
    assert.equal(await f.locator('#pv-place').innerText(), 'ChatGPT conversation');
    assert.equal(await f.locator('.pv-sk-chat').count(), 1, 'The skeleton copies the native layout');
    const box = await f.locator('.pv-frame').boundingBox(); assert.deepEqual([box.width, box.height], [390, 220]);
    await shot(p, 'openai-frame-loading-light-820.png');
    release(); await f.locator('.pv-frame[data-loaded="true"] iframe').waitFor();
    assert.equal(await f.locator('.pv-frame iframe').getAttribute('src'), frameUrl);
    assert.equal(await f.locator('.oc').count(), 0, 'OpenAI\'s own render wins when it loads');
    assert.equal(await f.locator('#pv-foot').innerText(), 'OpenAI\'s own preview. Its link works for 24 hours.');
    assert.equal(await f.locator('#pv-out .pv-out-l').innerText(), 'Open in browser');
    assert.deepEqual(await calls(p), []);
    await shot(p, 'openai-frame-light-820.png');
    await p.close(); }

  for (const [theme, width] of [['dark', 390], ['light', 820]]) {
    const { p, f } = await open('single', { width, theme }); await f.locator('.oc .oc-pic[data-loaded]').waitFor();
    assert.equal(await f.locator('.pv-frame:not([hidden])').count(), 0);
    assert.equal(await f.locator('.oc-who b').innerText(), 'Northwind Outdoor');
    assert.equal(await f.locator('.oc-tag').innerText(), 'Ad');
    assert.equal(await f.locator('.oc-t').innerText(), title);
    assert.equal(await f.locator('.oc-d').innerText(), body);
    assert.equal(await f.locator('.oc-t').evaluate(e => e.scrollWidth > e.clientWidth), true, 'The title stays on one line');
    assert.ok(await f.locator('.oc-d').evaluate(e => e.getBoundingClientRect().height) <= 40, 'Two lines of description at most');
    assert.equal(await f.locator('.oc-more').innerText(), 'Learn more');
    assert.equal(await mix(f), 'OpenAI\'s preview cannot load inside the card here, so this is drawn from the ad\'s own image, title, description and link. The conversation above it is a placeholder.');
    assert.equal(await f.locator('#pv-out .pv-out-l').innerText(), 'Open OpenAI\'s preview');
    assert.equal(await f.locator('#pv-mix-next').isHidden(), true);
    const c = await f.locator('.oc-pic img').evaluate(i => { const b = i.parentElement.getBoundingClientRect(), r = i.getBoundingClientRect(); return [Math.round((r.left - b.left) / r.width * 1000) / 1000, Math.round(b.width / r.width * 1000) / 1000, Math.round(r.height - b.height)]; });
    assert.deepEqual(c, [-0.238, 0.523, 0], 'The square crop is shown, not the whole image');
    assert.equal(await f.locator('.oc').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(255, 255, 255)', 'The ChatGPT surface stays light');
    assert.equal(await f.locator('body').evaluate(e => e.scrollWidth <= e.clientWidth), true, 'No sideways scroll');
    if (width === 390) assert.equal(Math.round((await f.locator('.oc-pic').boundingBox()).width), 96);
    await shot(p, `openai-single-${theme}-${width}.png`);
    await f.locator('.oc-more').click(); await p.waitForFunction(() => received.some(x => x.method === 'ui/open-link'));
    assert.deepEqual(await links(p), [landing], 'Learn more opens the landing page through the host');
    await f.locator('#pv-out').click(); await p.waitForFunction(() => received.filter(x => x.method === 'ui/open-link').length === 2);
    assert.equal((await links(p))[1], frameUrl);
    assert.deepEqual(await calls(p), ['openai_ads_get_ad_preview'], 'A fresh link for Open');
    await p.close(); }

  for (const [theme, width] of [['dark', 390], ['light', 820]]) {
    const { p, f } = await open('multi', { width, theme }); await f.locator('.oc-strip .oc-pic[data-loaded]').first().waitFor();
    assert.deepEqual(await f.locator('.oc-multi > *').evaluateAll(l => l.map(e => e.className)), ['oc-who', 'oc-strip', 'oc-row'], 'Advertiser first, then images, then text');
    assert.equal(await f.locator('.oc-multi .oc-who .ico').count(), 0, 'No menu on the multi-image header');
    assert.equal(await f.locator('.oc-strip .oc-pic').count(), 5);
    assert.deepEqual(await f.locator('.oc-strip img').evaluateAll(l => l.map(i => new URL(i.src).pathname.split('/')[2])), ['m1', 'm2', 'm3', 'm4', 'm5'], 'Images in the ad\'s order');
    assert.equal(await f.locator('.oc-strip').evaluate(e => e.scrollWidth > e.clientWidth), true, 'The row scrolls sideways');
    assert.equal(await f.locator('.oc-pill').innerText(), 'Discover', 'The ad\'s own call to action');
    const [t, pill] = await Promise.all([f.locator('.oc-row .oc-body').boundingBox(), f.locator('.oc-pill').boundingBox()]);
    assert.ok(pill.x > t.x + t.width - 1, 'The pill sits right of the text');
    assert.equal(await mix(f), 'OpenAI\'s preview cannot load inside the card here, so this is drawn from the ad\'s own 5 images, title, description and link. The conversation above it is a placeholder.');
    assert.equal(await f.locator('body').evaluate(e => e.scrollWidth <= e.clientWidth), true, 'No sideways scroll on the card');
    await shot(p, `openai-multi-${theme}-${width}.png`);
    await f.locator('.oc-pill').click(); await p.waitForFunction(() => received.some(x => x.method === 'ui/open-link'));
    assert.deepEqual(await links(p), [landing], 'The pill opens the landing page through the host');
    await p.close(); }

  { const { p, f } = await open('multiFrame', { width: 820, theme: 'light', frames: true }); await f.locator('.pv-frame[data-loaded="true"] iframe').waitFor();
    assert.equal(await f.locator('.oc').count(), 0, 'Nothing is drawn when OpenAI\'s frame loads');
    assert.equal(await f.locator('#pv-mix').isHidden(), true);
    await p.close(); }

  for (const [theme, width] of [['dark', 390], ['light', 820]]) {
    const { p, f } = await open('product', { width, theme }); await f.locator('.oc .oc-pic[data-loaded]').waitFor();
    assert.deepEqual(await f.locator('.oc-product > *').evaluateAll(l => l.map(e => e.className)), ['oc-side', 'oc-pic'], 'Text on the left, image on the right');
    assert.deepEqual(await f.locator('.oc-top p').allInnerTexts(), ['Trail running shoe, lightweight model for long distances on rough ground', '€89']);
    assert.ok(await f.locator('.oc-pt').evaluate(e => e.getBoundingClientRect().height) <= 40, 'Two lines of title at most');
    assert.equal(await f.locator('.oc-product .oc-who b').innerText(), 'Northwind Outdoor');
    assert.equal(await f.locator('.oc-product .oc-who .ico').count(), 1);
    const [card, pic] = await Promise.all([f.locator('.oc-product').boundingBox(), f.locator('.oc-product > .oc-pic').boundingBox()]);
    assert.equal(Math.round(pic.height), Math.round(card.height), 'The image takes the card\'s full height');
    assert.equal(await f.locator('.oc-more, .oc-pill, .oc-d').count(), 0);
    assert.equal(await mix(f), 'OpenAI\'s preview cannot load inside the card here, so this is drawn from the ad\'s own image, title and price. The conversation above it is a placeholder.');
    await shot(p, `openai-product-${theme}-${width}.png`);
    await p.close(); }

  for (const [theme, width] of [['dark', 390], ['light', 820]]) {
    const { p, f } = await open('feed', { width, theme }); await f.locator('.oc-product[data-feed]').waitFor();
    assert.equal(await f.locator('.oc-bars span').count(), 3);
    assert.equal(await f.locator('.oc-ph').count(), 1);
    assert.equal(await f.locator('.oc-product').innerText().then(t => t.replace(/\s+/g, ' ').trim()), 'N Northwind Outdoor Ad', 'No product text is invented');
    assert.equal(await f.locator('.oc-bars span').first().evaluate(e => getComputedStyle(e).animationName), 'none', 'Static, not loading');
    assert.equal(await mix(f), 'OpenAI fills this ad with a product from your catalogue each time it shows, so there is no product to draw here. Open OpenAI\'s preview to see one. The conversation above it is a placeholder.');
    assert.equal(await f.locator('#pv-out').isVisible(), true); assert.equal(await f.locator('#pv-out').getAttribute('aria-label'), 'Open OpenAI\'s preview in browser');
    await shot(p, `openai-feed-${theme}-${width}.png`);
    await p.close(); }

  { const { p, f } = await open('draft', { width: 820, theme: 'light', frames: true }); await f.locator('.oc .oc-pic[data-loaded]').waitFor();
    assert.equal(await f.locator('#pv-meta .mark').innerText(), 'Draft');
    assert.equal(await mix(f), 'OpenAI does not preview draft ads, so this is drawn from the ad\'s own image, title, description and link. The conversation above it is a placeholder.');
    assert.equal(await f.locator('#pv-out').isHidden(), true, 'No OpenAI preview to open');
    assert.equal(await f.locator('.pv-note').count(), 0, 'No dead end');
    await shot(p, 'openai-draft-light-820.png');
    await p.close(); }

  { const { p, f } = await open('missing'); await f.locator('.pv-note').waitFor();
    assert.equal(await f.locator('.pv-note .pv-nt').innerText(), 'OpenAI could not show a preview of this ad.');
    assert.equal(await f.locator('.pv-note .pv-nb').innerText(), 'ChatGPT Ads returned nothing to show for this ad.');
    assert.equal(await f.locator('.pv-note .btn').innerText(), 'Try again');
    await shot(p, 'openai-error-dark-390.png');
    await p.close(); }

  assert.ok(frameHits.every(h => h.startsWith('https://ads.openai.com/previews/')), 'Only the stub of OpenAI\'s preview page');
  assert.deepEqual(errors, []);
  console.log(`OpenAI preview browser checks passed. Screenshots: ${output}`);
} finally { await browser?.close(); await new Promise(r => server.close(r)); }
