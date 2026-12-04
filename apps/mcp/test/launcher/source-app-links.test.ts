import { afterEach, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { SOURCE_HTML } from '../../src/launcher/source-app';

const windows: JSDOM[] = [];
afterEach(() => { windows.splice(0).forEach(w => w.window.close()); vi.restoreAllMocks(); });

const FIO = 'https://f.io/AbC123';
const DBX = 'https://www.dropbox.com/scl/fo/k2/summer?rlkey=x';
const DRIVE = 'https://drive.google.com/drive/folders/1AbC';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const src = (id: string, provider = 'frameio') => ({ provider, connectionId: provider + '-c', fileId: 'acct:' + id, version: '2026-10-20' });
const video = (id: string, name: string, state = 'queued', provider = 'frameio') => ({ id, name, mime_type: 'video/mp4', byte_length: 2_000_000, state, error: null, source: src(id, provider) });
const four = (state = 'queued') => [video('m1', 'summer_hook1.mp4', state), video('m2', 'summer_hook2.mp4', state), video('m3', 'winter_hook1.mp4', state), video('m4', 'winter_hook2.mp4', state)];
const imported = (state = 'queued') => ({
  workspace: { id: 'w1', name: 'Nordlicht' }, status: 'importing', import: { id: 'lot-1', state: 'importing' }, files: four(state),
  links: [{ link: FIO, provider: 'frameio', mediaFound: 4, subfolders: ['Raw'] }],
  suggestedGroups: [{ concept: 'summer', files: ['summer_hook1.mp4', 'summer_hook2.mp4'] }, { concept: 'winter', files: ['winter_hook1.mp4', 'winter_hook2.mp4'] }],
  nextAction: 'Read get_launcher_media_import.',
});
const browse = () => ({ workspace: { id: 'w1', name: 'Nordlicht' }, files: [{ id: 'one', name: 'one.png', mimeType: 'image/png', byteLength: 100, source: src('one', 'dropbox') }], sourceContext: { connectionId: 'dropbox-c', folder: '/Shoot' }, limits: { files: 25, batchBytes: 2_000_000_000 } });
const thumb = { structuredContent: { name: 'thumbnail' }, content: [{ type: 'image', mimeType: 'image/png', data: 'fixture' }] };

type Respond = (name: string, args: any) => any;
async function mount(caps: any = { serverTools: {}, message: {}, openLinks: {} }, respond: Respond = () => ({}), init: { hostInfo?: any; initial?: any } = {}) {
  const calls: any[] = []; let w: any;
  const deliver = (data: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host as any, data: { jsonrpc: '2.0', ...data } }));
  const host = { postMessage(m: any) {
    calls.push(m); if (!m.id || !m.method) return;
    const result = m.method === 'ui/initialize' ? { hostCapabilities: caps, hostInfo: init.hostInfo ?? { name: 'Claude' } }
      : m.method === 'tools/call' ? (m.params.name === 'preview_launcher_source_file' ? thumb : respond(m.params.name, m.params.arguments)) : {};
    Promise.resolve(result).then(result => deliver({ id: m.id, result }));
  } };
  const dom = new JSDOM(SOURCE_HTML, { runScripts: 'dangerously', url: 'https://sandbox.test', beforeParse(win: any) { w = win; Object.defineProperty(win, 'parent', { value: host }); win.ResizeObserver = class { observe() {} }; } });
  windows.push(dom);
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  await settle();
  const notify = (v: any) => deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: v } });
  const input = (args: any) => deliver({ method: 'ui/notifications/tool-input', params: { arguments: args } });
  const get = (id: string) => w.document.getElementById(id) as any;
  const all = (sel: string) => Array.from(w.document.querySelectorAll(sel)) as any[];
  const click = async (target: string | any) => { (typeof target === 'string' ? get(target) : target).click(); await settle(); await settle(); };
  const type = async (text: string) => { const f = get('link'); f.value = text; f.dispatchEvent(new w.Event('input')); await settle(); };
  const enter = async () => { get('link').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle(); await settle(); };
  const tools = () => calls.filter(x => x.method === 'tools/call');
  const work = () => tools().filter(x => x.params.name !== 'preview_launcher_source_file');
  if (init.initial) { notify(init.initial); await settle(); }
  return { w, get, all, calls, click, type, enter, notify, input, deliver, settle, tools, work };
}
function clock(h: Awaited<ReturnType<typeof mount>>) {
  let now = Date.now(), id = 200000;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const set = h.w.setTimeout.bind(h.w), clear = h.w.clearTimeout.bind(h.w);
  vi.spyOn(h.w.Date, 'now').mockImplementation(() => now);
  vi.spyOn(h.w, 'setTimeout').mockImplementation(((fn: any, ms?: number) => ms === 4000 || ms === 5000 ? (timers.set(++id, { fn, ms }), id) : set(fn, ms)) as any);
  vi.spyOn(h.w, 'clearTimeout').mockImplementation((t: number) => { timers.delete(t); clear(t); });
  return {
    timers,
    async tick(ms: 4000 | 5000) {
      now += ms; const due = [...timers].filter(([, t]) => t.ms === ms); due.forEach(([k]) => timers.delete(k)); due.forEach(([, t]) => t.fn());
      for (let i = 0; i < 6; i++) await h.settle();
    },
  };
}

it('imports a pasted Frame.io link from the browse view, then shows the files copying by concept with their pictures', async () => {
  let ready = false;
  const h = await mount(undefined, name => name === 'import_launcher_media_from_link' ? { structuredContent: imported() }
    : name === 'get_launcher_media_import' ? { structuredContent: { import: { id: 'lot-1' }, files: four(ready ? 'ready' : 'importing') } } : {}, { initial: browse() });
  const c = clock(h);
  expect(h.get('paste').hidden).toBe(false);
  expect(h.get('link-go').hidden).toBe(true);
  await h.type('see ' + FIO + ' and https://wetransfer.com/x');
  expect(h.get('link-tag').textContent).toBe('Frame.io');
  expect(h.get('link-hint').textContent).toBe('Frame.io link. Imports the images and videos in it, not its subfolders. 1 other link is skipped.');
  expect(h.get('link-go').hidden).toBe(false);
  expect(h.get('link-go').classList.contains('primary')).toBe(true);
  await h.enter();
  const call = h.work().find(x => x.params.name === 'import_launcher_media_from_link').params.arguments;
  expect(call).toMatchObject({ links: [FIO], kind: 'all', workspace_id: 'w1' });
  expect(call.requestId).toMatch(UUID);
  expect(h.get('title').textContent).toBe('Copying files');
  expect(h.get('source').textContent).toBe('Nordlicht · Frame.io');
  expect(h.get('paste').hidden).toBe(true);
  expect(h.get('grid').children).toHaveLength(0);
  const row = h.all('#links .lrow');
  expect(row).toHaveLength(1);
  expect(row[0].querySelector('.l-title').textContent).toBe('f.io/AbC123');
  expect(row[0].querySelector('.l-meta').textContent).toBe('Frame.io · 1 subfolder not read');
  expect(row[0].querySelector('.l-count').textContent).toBe('4 videos');
  expect(h.all('.concept-head .concept-name').map(n => n.textContent)).toEqual(['summer', 'winter']);
  expect(h.get('imports').querySelector('.lots-note').textContent).toBe('2 concepts, grouped by file name.');
  expect(h.all('.tile[data-state="pending"]')).toHaveLength(4);
  await h.settle();
  expect(h.tools().filter(x => x.params.name === 'preview_launcher_source_file').map(x => x.params.arguments.source.fileId)).toEqual(['acct:one', 'acct:m1', 'acct:m2', 'acct:m3', 'acct:m4']);
  expect(h.all('.tile-media img')).toHaveLength(4);
  expect(h.get('chat').disabled).toBe(true);
  const firstImg = h.all('.tile-media img')[0];
  await c.tick(4000);
  expect(h.work().filter(x => x.params.name === 'get_launcher_media_import').map(x => x.params.arguments.id)).toEqual(['lot-1']);
  expect(h.all('.tile-media img')[0]).toBe(firstImg);
  ready = true; await c.tick(4000);
  expect(h.get('title').textContent).toBe('Files ready');
  expect(h.all('.tile[data-state="ready"]')).toHaveLength(4);
  expect(h.all('#links .lrow')).toHaveLength(1);
  expect(h.get('count').textContent).toBe('4 files copied');
  await h.click('chat');
  const text = h.calls.find(x => x.method === 'ui/message').params.content[0].text;
  expect(text).toContain('Use the 4 copied videos for my campaign.');
  expect(text).toContain('Media import lot-1.');
  expect(h.work().some(x => /campaign/.test(x.params.name))).toBe(false);
});

it('renders the result when the assistant called the tool itself, reading first, and connects a source in one click', async () => {
  let connected = false;
  const blocked = { workspace: { id: 'w1', name: 'Nordlicht' }, status: 'action_required', links: [], blocked: [{ link: FIO, provider: 'frameio', status: 'connect_required', connectUrl: 'https://app.example.com/chatgpt/go?t=abc', reason: 'Connect Frame.io once in this workspace, then retry with the same links and a new requestId.' }], nextAction: 'x' };
  const h = await mount({ serverTools: {}, message: {}, openLinks: {} }, (name, args) => name === 'import_launcher_media_from_link' ? { structuredContent: connected ? { ...imported(), links: [{ link: FIO, provider: 'frameio', mediaFound: 4 }], request: { links: args.links, kind: args.kind } } : blocked } : {});
  h.input({ requestId: 'model-request', links: [FIO], kind: 'video' });
  await h.settle();
  expect(h.get('title').textContent).toBe('Reading your link');
  expect(h.all('#links .lrow .l-sk')).toHaveLength(1);
  expect(h.all('.tile.skel')).toHaveLength(4);
  expect(h.get('paste').hidden).toBe(true);
  h.notify(blocked); await h.settle();
  const c = clock(h);
  expect(h.get('title').textContent).toBe('Connect Frame.io');
  expect(h.get('intro').textContent).toBe('Connect once for this workspace, then come back here. The import starts by itself.');
  const action = h.w.document.querySelector('#links .lrow .btn');
  expect(action.textContent).toBe('Connect Frame.io');
  expect(action.classList.contains('primary')).toBe(true);
  expect(h.w.document.querySelector('#links .l-meta').textContent).toBe('Frame.io is not connected in this workspace yet.');
  expect(h.get('foot').hidden).toBe(true);
  await h.click(action);
  expect(h.calls.find(x => x.method === 'ui/open-link').params.url).toBe('https://app.example.com/chatgpt/go?t=abc');
  expect(h.w.document.querySelector('#links .l-meta').textContent).toBe('Waiting for Frame.io. The import starts once it is connected.');
  expect(h.w.document.querySelector('#links .lrow .btn').textContent).toBe('Try again');
  await c.tick(5000);
  expect(h.w.document.querySelector('#links .lrow .btn').textContent).toBe('Try again');
  connected = true; await c.tick(5000);
  const retries = h.work().filter(x => x.params.name === 'import_launcher_media_from_link').map(x => x.params.arguments);
  expect(retries).toHaveLength(2);
  expect(retries.every(a => a.kind === 'video' && a.links.join() === FIO && a.workspace_id === 'w1')).toBe(true);
  expect(retries[0].requestId).toBe(retries[1].requestId);
  expect(retries[0].requestId).not.toBe('model-request');
  expect(h.get('title').textContent).toBe('Copying files');
  expect(h.all('.tile')).toHaveLength(4);
  expect([...c.timers.values()].some(t => t.ms === 5000)).toBe(false);
});

it('adds a second lot when a blocked link is connected later, follows both and hands both over', async () => {
  const mixed = { workspace: { id: 'w1' }, status: 'importing', import: { id: 'lot-1' }, files: [video('d1', 'dropbox.mp4', 'ready', 'dropbox')],
    links: [{ link: DBX, provider: 'dropbox', mediaFound: 1 }], blocked: [{ link: FIO, provider: 'frameio', status: 'connect_required', connectUrl: 'https://app.example.com/go' }] };
  const second = { workspace: { id: 'w1' }, status: 'importing', import: { id: 'lot-2' }, files: [video('f1', 'frame.mp4', 'importing')], links: [{ link: FIO, provider: 'frameio', mediaFound: 1 }] };
  let frameReady = false;
  const h = await mount({ serverTools: {}, message: {}, openLinks: {} }, (name, args) => name === 'import_launcher_media_from_link' ? { structuredContent: second }
    : name === 'get_launcher_media_import' ? { structuredContent: args.id === 'lot-2' ? { import: { id: 'lot-2' }, files: [video('f1', 'frame.mp4', frameReady ? 'ready' : 'importing')] } : { import: { id: 'lot-1' }, files: [video('d1', 'dropbox.mp4', 'ready', 'dropbox')] } } : {});
  h.input({ links: [DBX, FIO] }); h.notify(mixed); await h.settle();
  const c = clock(h);
  expect(h.get('title').textContent).toBe('Files ready');
  expect(h.all('#links .lrow')).toHaveLength(2);
  const connect = h.all('#links .lrow .btn')[0];
  expect(connect.textContent).toBe('Connect Frame.io');
  expect(connect.classList.contains('primary')).toBe(false);
  expect(h.get('chat').hidden).toBe(false);
  await h.click(connect);
  await h.click(h.all('#links .lrow .btn')[0]);
  expect(h.work().find(x => x.params.name === 'import_launcher_media_from_link').params.arguments.links).toEqual([FIO]);
  expect(h.all('.tile')).toHaveLength(2);
  expect(h.get('title').textContent).toBe('Copying files');
  expect(h.get('count').textContent).toBe('1 of 2 ready');
  frameReady = true; await c.tick(4000);
  expect(h.work().filter(x => x.params.name === 'get_launcher_media_import').map(x => x.params.arguments.id)).toEqual(['lot-2']);
  expect(h.get('title').textContent).toBe('Files ready');
  await h.click('chat');
  const text = h.calls.find(x => x.method === 'ui/message').params.content[0].text;
  expect(text).toContain('Use the 2 copied videos for my campaign.');
  expect(text).toContain('Media imports lot-1, lot-2.');
});

it('asks to connect Google Drive for a Drive link like any other source, never a picker', async () => {
  let connected = false;
  const blocked = { workspace: { id: 'w1' }, status: 'action_required', links: [], blocked: [{ link: DRIVE, provider: 'google_drive', status: 'connect_required', connectUrl: 'https://app.example.com/chatgpt/go?t=drive', reason: 'x' }] };
  const h = await mount({ serverTools: {}, message: {}, openLinks: {} }, (name, args) => name === 'import_launcher_media_from_link'
    ? { structuredContent: connected ? { workspace: { id: 'w1' }, status: 'importing', import: { id: 'lot-d' }, files: [video('h1', 'hook.mp4', 'importing', 'google_drive')], links: [{ link: DRIVE, provider: 'google_drive', mediaFound: 1 }], request: { links: args.links, kind: args.kind } } : blocked } : {});
  h.input({ links: [DRIVE] }); h.notify(blocked); await h.settle(); await h.settle();
  const c = clock(h);
  expect(h.get('title').textContent).toBe('Connect Google Drive');
  const action = h.w.document.querySelector('#links .lrow .btn');
  expect(action.textContent).toBe('Connect Google Drive');
  expect(h.w.document.querySelector('#links .l-meta').textContent).toBe('Google Drive is not connected in this workspace yet.');
  expect(h.work()).toEqual([]);
  await h.click(action);
  expect(h.calls.find(x => x.method === 'ui/open-link').params.url).toBe('https://app.example.com/chatgpt/go?t=drive');
  connected = true; await c.tick(5000);
  expect(h.work().map(x => x.params.name)).toEqual(['import_launcher_media_from_link']);
  expect(h.get('title').textContent).toBe('Copying files');
  expect(h.w.document.querySelector('#links .l-count').textContent).toBe('1 video');
  expect(h.calls.some(x => x.method === 'tools/call' && /drive_picker|drive_selection/.test(x.params.name))).toBe(false);
});

it('says what to paste when a folder holds only subfolders, and goes back to the files', async () => {
  const none = { workspace: { id: 'w1' }, status: 'no_media', links: [{ link: FIO, provider: 'frameio', mediaFound: 0, subfolders: ['Hooks', 'Raw'] }] };
  const h = await mount(undefined, () => ({ structuredContent: none }), { initial: browse() });
  h.all('.card input')[0].click(); await h.settle();
  await h.type(FIO); await h.click('link-go');
  expect(h.get('title').textContent).toBe('No images or videos found');
  expect(h.get('intro').textContent).toBe('Only files directly in the folder are read. Paste the link of one of its subfolders: Hooks and Raw.');
  expect(h.w.document.querySelector('#links .l-count').textContent).toBe('Nothing to import');
  expect(h.get('paste').hidden).toBe(false);
  expect(h.get('link').value).toBe('');
  expect(h.get('back').hidden).toBe(false);
  await h.click('back');
  expect(h.get('title').textContent).toBe('Choose media');
  expect(h.all('.card input:checked')).toHaveLength(1);
  expect(h.all('#links .lrow')).toHaveLength(0);
});

it('keeps the files and the link after a failed call, and retries with the same request', async () => {
  let attempts = 0;
  const h = await mount(undefined, name => name !== 'import_launcher_media_from_link' ? {} : ++attempts === 1 ? { isError: true, content: [{ type: 'text', text: 'Response lost. Retry.' }] } : { structuredContent: imported() }, { initial: browse() });
  await h.type(FIO); await h.enter();
  expect(h.get('notice').textContent).toBe('Response lost. Retry.');
  expect(h.all('.card')).toHaveLength(1);
  expect(h.get('link').value).toBe(FIO);
  expect(h.get('paste').hidden).toBe(false);
  await h.enter();
  const ids = h.work().filter(x => x.params.name === 'import_launcher_media_from_link').map(x => x.params.arguments.requestId);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect(h.get('title').textContent).toBe('Copying files');
});

it('hands pasted links to the conversation when the host cannot call tools, and offers them to copy when it cannot send either', async () => {
  const h = await mount({ message: {} }, undefined, { initial: browse() });
  h.get('link').dispatchEvent(Object.assign(new h.w.Event('paste', { cancelable: true }), { clipboardData: { getData: () => FIO + '\n' + DBX } }));
  await h.settle();
  expect(h.get('link').value).toBe(FIO + ' ' + DBX);
  expect(h.get('link-tag').textContent).toBe('Frame.io +1');
  await h.enter();
  expect(h.work()).toEqual([]);
  expect(h.calls.find(x => x.method === 'ui/message').params.content[0].text).toBe('Import the images and videos at these links for my campaign: ' + FIO + ' ' + DBX + ' Use workspace_id=w1.');
  expect(h.get('notice').textContent).toBe('Sent to the conversation.');
  expect(h.get('link').value).toBe('');
  const quiet = await mount({}, undefined, { initial: browse() });
  await quiet.type(FIO); await quiet.enter();
  expect(quiet.get('fallback').hidden).toBe(false);
  expect(quiet.get('fallback').value).toContain('Import the images and videos at this link for my campaign: ' + FIO);
});

it('hides the field on the web picker page, which only runs its own folders', async () => {
  const h = await mount({ serverTools: {} }, undefined, { hostInfo: { name: 'getmcpads-picker-page' }, initial: browse() });
  expect(h.get('paste').hidden).toBe(true);
  expect(h.all('.card')).toHaveLength(1);
});

it('names unsupported and unreadable links plainly, with one retry where one can help', async () => {
  const h = await mount(undefined, () => ({}));
  h.input({ links: ['https://wetransfer.com/x', FIO, DBX] });
  h.notify({ status: 'action_required', links: [], blocked: [
    { link: 'https://wetransfer.com/x', status: 'unsupported', reason: 'Use a Frame.io, Dropbox, Figma or Google Drive link, or prepare_launcher_upload for files on this device.' },
    { link: FIO, provider: 'frameio', status: 'unsupported', reason: 'Frame.io is not available in this workspace yet. Ask the person to download the files and use prepare_launcher_upload.' },
    { link: DBX, provider: 'dropbox', status: 'unreadable', code: 'SOURCE_ACCESS', reason: 'This Dropbox link is no longer shared.' },
  ] });
  await h.settle();
  expect(h.get('title').textContent).toBe('These links could not be read');
  expect(h.all('#links .l-meta').map(n => n.textContent)).toEqual([
    'Use a Frame.io, Dropbox, Figma or Google Drive link.',
    'Frame.io is not available yet. Download the files and attach them to the conversation.',
    'This Dropbox link is no longer shared.',
  ]);
  expect(h.all('#links .lrow .btn').map(b => b.textContent)).toEqual(['Try again']);
  expect(h.get('paste').hidden).toBe(false);
  expect(h.get('app').textContent).not.toMatch(/requestId|prepare_launcher_upload|Ask the person/);
  expect(SOURCE_HTML).not.toMatch(/[\u2013\u2014]/);
});

it('names Frame.io as a source and opens its folders with their browse value', async () => {
  const listing = { workspace: { id: 'w1', name: 'Nordlicht' }, sourceContext: { connectionId: 'frameio-c', folder: '' }, limits: { files: 25, batchBytes: 1e9 },
    files: [{ id: 'p1', name: 'UGC - October', folder: true, mimeType: '', byteLength: 0, version: '', browse: { folder: 'frameio:folder:acct:root' } }, { id: 'acct:v1', name: 'hook.mp4', mimeType: 'video/mp4', byteLength: 2e6, source: src('v1') }] };
  const h = await mount(undefined, name => name === 'list_launcher_source_files' ? { structuredContent: { ...listing, files: [listing.files[1]] } } : {}, { initial: listing });
  expect(h.get('source').textContent).toBe('Nordlicht · Frame.io');
  await h.click(h.w.document.querySelector('.folder'));
  expect(h.work()[0].params.arguments).toEqual({ connectionId: 'frameio-c', folder: 'frameio:folder:acct:root', workspace_id: 'w1' });
});

it('keeps the pictures already seen in the grid when the selected files start copying', async () => {
  const listing = { ...browse(), files: [{ id: 'one', name: 'one.png', mimeType: 'image/png', byteLength: 100, source: src('one', 'dropbox') }, { id: 'two', name: 'two.png', mimeType: 'image/png', byteLength: 100, source: src('two', 'dropbox') }] };
  const h = await mount(undefined, name => name === 'import_launcher_media' ? { structuredContent: { import: { id: 'lot-g' }, files: [{ id: 'a', name: 'one.png', mime_type: 'image/png', state: 'importing' }, { id: 'b', name: 'two.png', mime_type: 'image/png', state: 'ready' }] } } : {}, { initial: listing });
  await h.settle();
  const before = h.tools().filter(x => x.params.name === 'preview_launcher_source_file').length;
  expect(before).toBe(2);
  h.all('.card input').forEach(c => c.click()); await h.settle();
  await h.click('import');
  expect(h.all('.tile-media img').map(i => i.getAttribute('src'))).toEqual(['data:image/png;base64,fixture', 'data:image/png;base64,fixture']);
  expect(h.tools().filter(x => x.params.name === 'preview_launcher_source_file')).toHaveLength(before);
  expect(h.all('.tile').map(t => t.getAttribute('data-state'))).toEqual(['pending', 'ready']);
  expect(h.all('#links .lrow')).toHaveLength(0);
  expect(h.get('paste').hidden).toBe(true);
});

it('stops sharing grid ticks that a link import leaves behind', async () => {
  const h = await mount({ serverTools: {}, message: {}, updateModelContext: { structuredContent: {} } }, name => name === 'import_launcher_media_from_link' ? { structuredContent: imported('ready') } : {}, { initial: browse() });
  h.all('.card input')[0].click(); await h.settle();
  expect(h.get('link-go').classList.contains('primary')).toBe(false);
  await h.type(FIO); await h.enter();
  await new Promise(r => setTimeout(r, 350));
  const shared = h.calls.filter(x => x.method === 'ui/update-model-context').at(-1).params.structuredContent;
  expect(shared.selection).toEqual([]);
  expect(shared.import.readyMediaIds).toEqual(['m1', 'm2', 'm3', 'm4']);
  expect(shared.links).toEqual([{ link: FIO, provider: 'frameio', status: 'read', mediaFound: 4 }]);
  expect(shared.suggestedGroups.map((g: any) => g.concept)).toEqual(['summer', 'winter']);
});
