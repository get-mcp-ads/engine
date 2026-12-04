import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const output = resolve(process.env.MCP_APPS_QA_OUTPUT || '/tmp/getmcpads-source-link-qa');
mkdirSync(output, { recursive: true });
const { driveInventory, DRIVE_LINK } = await import('./fixtures/drive-inventory.mjs');
const markup = readFileSync(new URL('../src/launcher/source-app.ts', import.meta.url), 'utf8').match(/String\.raw`([\s\S]*?)`;/)[1];

const FIO = 'https://f.io/UGC-October';
const DBX = 'https://www.dropbox.com/scl/fo/k2a9/summer-shoot?rlkey=x';
const DRIVE = 'https://drive.google.com/drive/folders/1AbCdEf';
const WS = { id: 'workspace-qa', name: 'Nordlicht' };
const concepts = ['Morning-Routine', 'Gym-Bag', 'Commute'];
const names = concepts.flatMap(c => [1, 2, 3, 4].map(h => `${c}_hook${h}.mp4`));
const source = (i, provider = 'frameio') => ({ provider, connectionId: '51000000-0000-4000-8000-00000000000' + (provider === 'frameio' ? 3 : 4), fileId: 'a2000000:' + i, version: '2026-10-20T10:00:00Z' });
const imported = {
 workspace: WS, status: 'importing', import: { id: 'lot-qa', state: 'importing' },
 files: names.map((name, i) => ({ id: 'd2000000-0000-4000-8000-0000000000' + String(i).padStart(2, '0'), name, mime_type: 'video/mp4', byte_length: 24_000_000, state: 'queued', error: null, source: source(i) })),
 links: [{ link: FIO, provider: 'frameio', name: 'UGC - October', mediaFound: 12, subfolders: ['Raw'] }],
 suggestedGroups: concepts.map(c => ({ concept: c.toLowerCase().replace('-', ' '), files: names.filter(n => n.startsWith(c)) })),
 request: { links: [FIO], kind: 'video' },
};
const browse = { workspace: WS, sourceContext: { connectionId: '51000000-0000-4000-8000-000000000004', folder: '/Summer' }, limits: { files: 25, batchBytes: 2_000_000_000 },
 files: ['Beach_wide.jpg', 'Beach_tight.jpg', 'Pool_hero.jpg'].map((name, i) => ({ id: 'b' + i, name, mimeType: 'image/jpeg', byteLength: 1_800_000, source: source(20 + i, 'dropbox') })) };
const connect = { workspace: WS, status: 'action_required', links: [], request: { links: [FIO], kind: 'video' },
 blocked: [{ link: FIO, provider: 'frameio', status: 'connect_required', connectUrl: 'https://app.example.com/chatgpt/go?t=qa', reason: 'Connect Frame.io once in this workspace, then retry with the same links and a new requestId.' }] };
const mixed = { workspace: WS, status: 'importing', import: { id: 'lot-dbx' }, request: { links: [DBX, FIO, DRIVE], kind: 'all' },
 files: ['Beach_wide.jpg', 'Pool_hero.jpg'].map((name, i) => ({ id: 'e' + i, name, mime_type: 'image/jpeg', state: i ? 'ready' : 'importing', source: source(20 + i, 'dropbox') })),
 links: [{ link: DBX, provider: 'dropbox', mediaFound: 2 }],
 blocked: [{ link: FIO, provider: 'frameio', status: 'connect_required', connectUrl: 'https://app.example.com/go' }, { link: DRIVE, provider: 'google_drive', status: 'connect_required', connectUrl: 'https://app.example.com/chatgpt/go?t=drive' }],
 skipped: { count: 3 } };
const empty = { workspace: WS, status: 'no_media', request: { links: [FIO], kind: 'video' }, links: [{ link: FIO, provider: 'frameio', name: 'UGC - October', mediaFound: 0, subfolders: ['Hooks', 'Raw', 'Final cuts'] }] };
const inventory = driveInventory();
const squares = Object.fromEntries(inventory.files.map(f => [f.source.fileId, f.path.endsWith('/1.1') ? 1 : f.path.endsWith('/4.5') ? 0.8 : 0.5625]));
const HOSTS = {
 light: { '--color-background-primary': '#FFFFFF', '--color-text-primary': '#141413', '--color-border-tertiary': '#1F1E1D26' },
 dark: { '--color-background-primary': '#30302E', '--color-text-primary': '#FAF9F5', '--color-border-tertiary': '#FAF9F526' },
};

const browser = await chromium.launch({ headless: true, channel: process.env.MCP_BROWSER_CHANNEL || 'chrome' });
const errors = [];
async function mount({ first, input, width = 820, theme = 'light', progress = false, caps = { serverTools: {}, message: { text: {} }, openLinks: {} } }) {
 const page = await browser.newPage({ viewport: { width, height: 1100 } });
 page.on('pageerror', e => errors.push(e.message));
 await page.route('https://mcp-app-qa.test/app', route => route.fulfill({ contentType: 'text/html', body: markup }));
 await page.route('https://mcp-app-qa.test/host', route => route.fulfill({ contentType: 'text/html', body: '<body style="margin:0;background:#888"><iframe title="MCP app" sandbox="allow-scripts allow-same-origin" style="display:block;border:0;width:100%;height:600px"></iframe></body>' }));
 await page.goto('https://mcp-app-qa.test/host');
 await page.evaluate(({ first, input, theme, vars, progress, imported, squares, caps }) => {
  window.calls = []; let reads = 0;
  const iframe = document.querySelector('iframe');
  const palette = ['#e8b4a0', '#9cc5c0', '#c9b3e0', '#f0d48a', '#a7c4e8', '#d6a5b5'];
  const png = (i, ratio) => { const c = document.createElement('canvas'); c.width = ratio ? Math.round(320 * ratio) : 180; c.height = 320; const g = c.getContext('2d'); g.scale(c.width / 180, 1); const grad = g.createLinearGradient(0, 0, 180, 320); grad.addColorStop(0, palette[i % 6]); grad.addColorStop(1, palette[(i + 2) % 6]); g.fillStyle = grad; g.fillRect(0, 0, 180, 320); g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.arc(90, 150, 46, 0, 7); g.fill(); g.fillRect(40, 196, 100, 90); g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(20, 268, 140, 18); return c.toDataURL('image/png').split(',')[1]; };
  const deliver = (method, params) => iframe.contentWindow.postMessage({ jsonrpc: '2.0', method, params }, '*');
  window.addEventListener('message', event => {
   if (event.source !== iframe.contentWindow) return;
   const m = event.data; calls.push(m);
   const reply = r => event.source.postMessage({ jsonrpc: '2.0', id: m.id, result: r }, '*');
   if (m.method === 'ui/initialize') reply({ protocolVersion: '2026-01-26', hostInfo: { name: 'Claude' }, hostCapabilities: caps, hostContext: { theme, styles: { variables: vars }, containerDimensions: { maxHeight: 600 } } });
   if (m.method === 'ui/notifications/initialized') { if (input) deliver('ui/notifications/tool-input', { arguments: input }); if (first) setTimeout(() => deliver('ui/notifications/tool-result', { structuredContent: first }), input ? 400 : 0); }
   if (m.method === 'ui/notifications/size-changed') iframe.style.height = m.params.height + 'px';
   if (m.method === 'ui/message' || m.method === 'ui/update-model-context' || m.method === 'ui/open-link') reply({});
   if (m.method === 'tools/call') {
    const { name, arguments: args } = m.params;
    if (name === 'preview_launcher_source_file') { const i = Number(String(args.source.fileId).split(':')[1]) || 0; setTimeout(() => reply({ structuredContent: { name: 'thumbnail' }, content: [{ type: 'image', mimeType: 'image/png', data: png(i, squares[args.source.fileId]) }] }), 120 + (i % 12) * 40); return; }
    if (name === 'import_launcher_media_from_link') { reply({ structuredContent: imported }); return; }
    if (name === 'get_launcher_media_import') { reads++; const done = progress ? Math.min(12, reads * 5) : 0; reply({ structuredContent: { import: { id: args.id }, files: imported.files.map((f, i) => ({ ...f, state: i < done ? 'ready' : 'importing' })) } }); return; }
    reply({ structuredContent: {} });
   }
  });
 }, { first, input, theme, vars: HOSTS[theme], progress, imported, squares, caps });
 await page.locator('iframe').evaluate(n => n.src = 'https://mcp-app-qa.test/app');
 return { page, frame: page.frameLocator('iframe') };
}
async function shoot(page, frame, label) {
 assert.equal(await frame.locator('body').evaluate(n => n.scrollWidth <= innerWidth), true, `${label}: no horizontal overflow`);
 await page.screenshot({ path: resolve(output, `${label}.png`), fullPage: true });
}
try {
 for (const width of [320, 390, 820, 1440]) for (const theme of ['light', 'dark']) {
  const { page, frame } = await mount({ input: { links: [FIO], kind: 'video' }, first: imported, width, theme, progress: true });
  if (width === 820 && theme === 'light') {
   await frame.locator('#title', { hasText: 'Reading your link' }).waitFor();
   await shoot(page, frame, 'reading-820-light');
  }
  await frame.locator('#title', { hasText: 'Copying files' }).waitFor();
  await frame.locator('.tile-media img').nth(11).waitFor();
  assert.equal((await frame.locator('.concept-head .concept-name').allInnerTexts()).join('|'), 'Morning-Routine|Gym-Bag|Commute');
  assert.equal(await frame.locator('#paste').isHidden(), true, 'No field while files copy');
  assert.equal(await frame.locator('#chat').isDisabled(), true, 'Continue waits for the copy');
  await shoot(page, frame, `copying-${width}-${theme}`);
  await frame.locator('#title', { hasText: 'Files ready' }).waitFor({ timeout: 15000 });
  assert.equal(await frame.locator('.tile[data-state="ready"]').count(), 12);
  assert.equal(await frame.locator('#chat').isEnabled(), true);
  await shoot(page, frame, `ready-${width}-${theme}`);
  await page.close();
 }
 for (const [width, theme] of [[820, 'light'], [390, 'dark'], [320, 'light']]) {
  const { page, frame } = await mount({ first: browse, width, theme });
  await frame.locator('.card img').nth(2).waitFor();
  await frame.locator('#link').fill('Here you go ' + FIO);
  await frame.locator('#link-tag', { hasText: 'Frame.io' }).waitFor();
  assert.equal(await frame.locator('#link-go').isVisible(), true);
  await frame.locator('.card input').first().focus();
  await shoot(page, frame, `field-${width}-${theme}`);
  if (width === 820) {
   await frame.locator('#link').focus();
   await shoot(page, frame, `field-focus-${width}-${theme}`);
   await frame.locator('#link').press('Enter');
   await frame.locator('#title', { hasText: 'Copying files' }).waitFor();
   const sent = await page.evaluate(() => calls.find(m => m.params?.name === 'import_launcher_media_from_link').params.arguments);
   assert.deepEqual(sent.links, [FIO]); assert.equal(sent.workspace_id, 'workspace-qa');
  }
  await page.close();
 }
 for (const [width, theme] of [[820, 'light'], [820, 'dark'], [390, 'light'], [320, 'dark']]) {
  const { page, frame } = await mount({ input: { links: [FIO], kind: 'video' }, first: connect, width, theme });
  await frame.locator('#title', { hasText: 'Connect Frame.io' }).waitFor();
  assert.equal(await frame.locator('.tile.skel').count(), 0, 'No reading skeleton once read');
  await shoot(page, frame, `connect-${width}-${theme}`);
  if (width === 820 && theme === 'light') {
   await frame.locator('#links .btn').focus();
   await shoot(page, frame, 'connect-focus-820-light');
   await page.keyboard.press('Enter');
   await page.waitForFunction(() => calls.some(m => m.method === 'ui/open-link'));
   await frame.locator('#links .l-meta', { hasText: 'Waiting for Frame.io' }).waitFor();
   await shoot(page, frame, 'connect-waiting-820-light');
  }
  await page.close();
 }
 for (const [width, theme] of [[820, 'light'], [390, 'dark']]) {
  const { page, frame } = await mount({ input: { links: [DBX, FIO, DRIVE] }, first: mixed, width, theme });
  await frame.locator('#links .lrow').nth(2).waitFor();
  await frame.locator('#links .btn:enabled', { hasText: 'Connect Google Drive' }).waitFor();
  assert.equal(await page.evaluate(() => calls.some(m => m.method === 'tools/call' && /drive_picker/.test(m.params.name))), false, 'No Drive picker');
  await frame.locator('.tile-media img').nth(1).waitFor();
  await shoot(page, frame, `mixed-${width}-${theme}`);
  await page.close();
 }
 for (const [width, theme] of [[820, 'light'], [390, 'dark']]) {
  const { page, frame } = await mount({ input: { links: [FIO], kind: 'video' }, first: empty, width, theme });
  await frame.locator('#title', { hasText: 'No videos found' }).waitFor();
  assert.equal(await frame.locator('#paste').isVisible(), true, 'Another link can be pasted');
  assert.equal(await frame.locator('#links + #paste').count(), 1, 'The field follows the row it answers');
  assert.equal(await frame.locator('.tile.skel').count(), 0, 'No reading skeleton once read');
  await shoot(page, frame, `empty-${width}-${theme}`);
  await page.close();
 }
 for (const width of [700, 390]) for (const theme of ['light', 'dark']) {
  const { page, frame } = await mount({ input: { links: [DRIVE_LINK] }, first: inventory, width, theme });
  await frame.locator('#title', { hasText: '54 files found in Google Drive' }).waitFor();
  await frame.locator('.itm img').nth(11).waitFor();
  assert.equal(await frame.locator('.it').count(), 19);
  assert.equal((await frame.locator('.itx').allInnerTexts()).join('|'), '1:1 only|No 1:1');
  assert.equal(await frame.locator('#count').innerText(), '54 files · 30.8 MB');
  assert.equal(await frame.locator('#paste').isHidden(), true);
  const lane = await frame.locator('.itl').first().evaluate(n => n.getBoundingClientRect().width);
  if (width === 700) assert.equal(lane, 274, 'Four tiles in the lane');
  const button = await frame.locator('#match').boundingBox();
  assert.equal(Math.round(button.height), width === 390 ? 40 : 32);
  await page.evaluate(() => { const f = document.querySelector('iframe'); f.style.height = f.contentDocument.getElementById('app').scrollHeight + 'px'; });
  await frame.locator('#app').evaluate(n => { n.style.maxHeight = 'none'; });
  await frame.locator('.itm img').nth(18).waitFor();
  await shoot(page, frame, `inventory-${width}-${theme}`);
  if (width === 700 && theme === 'light') {
   await frame.locator('#match').click();
   await page.waitForFunction(() => calls.some(m => m.method === 'ui/message'));
   const text = await page.evaluate(() => calls.find(m => m.method === 'ui/message').params.content[0].text);
   assert.equal(text, 'Match these 54 files to my brief.');
   assert.equal(await page.evaluate(() => calls.some(m => m.method === 'tools/call' && /import/.test(m.params.name))), false, 'Nothing imported');
  }
  await page.close();
 }
 assert.deepEqual(errors, []);
 console.log(`Media picker link browser checks passed. Screenshots: ${output}`);
} finally { await browser.close(); }
