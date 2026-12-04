import { afterEach, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { SOURCE_HTML } from '../../src/launcher/source-app';
import { driveInventory, DRIVE_LINK } from '../fixtures/drive-inventory.mjs';

const windows: JSDOM[] = [];
afterEach(() => { windows.splice(0).forEach(w => w.window.close()); });
const thumb = { structuredContent: { name: 'thumbnail' }, content: [{ type: 'image', mimeType: 'image/png', data: 'fixture' }] };

async function mount(caps: any = { serverTools: {}, message: {}, openLinks: {} }) {
  const calls: any[] = []; let w: any;
  const deliver = (data: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host as any, data: { jsonrpc: '2.0', ...data } }));
  const host = { postMessage(m: any) {
    calls.push(m); if (!m.id || !m.method) return;
    const result = m.method === 'ui/initialize' ? { hostCapabilities: caps, hostInfo: { name: 'Claude' } }
      : m.method === 'tools/call' ? (m.params.name === 'preview_launcher_source_file' ? thumb : {}) : {};
    Promise.resolve(result).then(result => deliver({ id: m.id, result }));
  } };
  const dom = new JSDOM(SOURCE_HTML, { runScripts: 'dangerously', url: 'https://sandbox.test', beforeParse(win: any) { w = win; Object.defineProperty(win, 'parent', { value: host }); win.ResizeObserver = class { observe() {} }; } });
  windows.push(dom);
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  await settle();
  const notify = async (v: any) => { deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: v } }); for (let i = 0; i < 6; i++) await settle(); };
  const get = (id: string) => w.document.getElementById(id) as any;
  const all = (sel: string) => Array.from(w.document.querySelectorAll(sel)) as any[];
  const text = (sel: string) => all(sel).map(n => n.textContent);
  const previews = () => calls.filter(x => x.method === 'tools/call' && x.params.name === 'preview_launcher_source_file').map(x => x.params.arguments.source.fileId);
  return { w, get, all, text, calls, notify, settle, previews };
}

it('shows a Drive folder with subfolders as it is filed, one creative per name across format folders', async () => {
  const h = await mount();
  const v = driveInventory();
  await h.notify(v);
  expect(h.get('title').textContent).toBe('54 files found in Google Drive');
  expect(h.get('intro').textContent).toBe('Shown as they are filed in your Drive. Nothing is imported yet.');
  expect(h.get('source').textContent).toBe('');
  expect(h.get('brand').textContent).toContain('Demo');
  expect(h.get('inventory').hidden).toBe(false);
  expect(h.all('.inv-sum')[0].textContent).toBe('19 creativesin1:14:59:16· 2 missing a format');
  expect(h.text('.ifname')).toEqual(['LOOK LADIES', 'LOOK MEN', 'PACKSHOTS', 'GIFT IDEAS', 'MULTI-PRODUCT_FOOTWEAR', 'LADIES', 'MEN', 'MULTI-PRODUCT_LEATHER', 'PACKSHOT LOOK']);
  expect(h.text('.ifmeta')).toEqual(['4 creatives', '4 creatives', '11 creatives', '4 creatives', '3 creatives', '1 creative', '2 creatives', '2 creatives', '2 creatives']);
  expect(h.all('.it')).toHaveLength(19);
  expect(h.text('.itx')).toEqual(['1:1 only', 'No 1:1']);
  expect(h.all('.ifr.hd')).toHaveLength(2);
  expect(h.get('count').textContent).toBe('54 files · 30.8 MB');
  expect(h.get('limit').textContent).toBe('Claude matches them to your brief before anything is imported.');
  expect(h.get('match').hidden).toBe(false);
  for (const id of ['import', 'chat', 'clear', 'refresh', 'back']) expect(h.get(id).hidden).toBe(true);
  expect(h.get('paste').hidden).toBe(true);
  expect(h.get('links').children).toHaveLength(0);
  expect(h.calls.some(x => x.method === 'tools/call' && x.params.name !== 'preview_launcher_source_file')).toBe(false);
});

it('previews the 1:1 of each creative, otherwise its first format, never the other files', async () => {
  const h = await mount();
  const v = driveInventory();
  await h.notify(v);
  for (let i = 0; i < 10; i++) await h.settle();
  const asked = h.previews();
  expect(asked).toHaveLength(19);
  expect(new Set(asked).size).toBe(19);
  const byId = new Map(v.files.map((f: any) => [f.source.fileId, f]));
  const men = v.files.find((f: any) => f.name === '2_XMAS-FINAL.jpg' && f.path === 'PACKSHOTS/MULTI-PRODUCT_FOOTWEAR/MEN/4.5');
  for (const id of asked) {
    const f: any = byId.get(id);
    expect(f.path.endsWith("/1.1") || f === men, f.path + '/' + f.name).toBe(true);
  }
  expect(h.all('.itm img').length).toBe(asked.length);
});

it('hands the choice to the conversation in one sentence', async () => {
  const h = await mount();
  await h.notify(driveInventory());
  h.get('match').click();
  for (let i = 0; i < 6; i++) await h.settle();
  const sent = h.calls.find(x => x.method === 'ui/message');
  expect(sent.params.content[0].text).toBe('Match these 54 files to my brief.');
  expect(h.calls.some(x => x.method === 'tools/call' && /import/.test(x.params.name))).toBe(false);
});

it('gives copyable text when the host cannot take a message', async () => {
  const h = await mount({ serverTools: {} });
  await h.notify(driveInventory());
  h.get('match').click();
  for (let i = 0; i < 6; i++) await h.settle();
  expect(h.get('fallback').hidden).toBe(false);
  expect(h.get('fallback').value).toBe('Match these 54 files to my brief.');
});

it('says when part of the folder was not read', async () => {
  const h = await mount();
  await h.notify(driveInventory({ truncated: true }));
  expect(h.get('inventory').querySelector('.inv-note').textContent).toBe('Part of this folder was not read. Send the link of a subfolder to see the rest.');
});

it('without format folders, one tile per file and no grouping', async () => {
  const h = await mount();
  const v = driveInventory();
  const files = ['Hero.jpg', 'Hero.mp4', 'Story.mp4'].map((name, i) => ({ name, path: i < 2 ? 'Shoot' : 'Shoot/Stories', mimeType: name.endsWith('mp4') ? 'video/mp4' : 'image/jpeg', byteLength: 1_000_000, source: { ...v.files[0].source, fileId: 'drive:' + i } }));
  await h.notify({ ...v, files, inventory: [{ link: DRIVE_LINK, files: 3 }] });
  expect(h.all('.inv-sum')).toHaveLength(0);
  expect(h.text('.ifname')).toEqual(['Shoot', 'Stories']);
  expect(h.text('.ifmeta')).toEqual(['3 files', '1 file']);
  expect(h.all('.it')).toHaveLength(3);
  expect(h.all('.itx')).toHaveLength(0);
});

it('leaves the inventory when another result replaces it', async () => {
  const h = await mount();
  await h.notify(driveInventory());
  await h.notify({ workspace: { id: 'w-demo', name: 'Demo' }, files: [{ id: 'one', name: 'one.png', mimeType: 'image/png', byteLength: 100, source: { provider: 'dropbox', connectionId: 'c', fileId: 'x:1', version: 'v' } }], sourceContext: { connectionId: 'c', folder: '/' }, limits: { files: 25, batchBytes: 2_000_000_000 } });
  expect(h.get('inventory').hidden).toBe(true);
  expect(h.get('app').hasAttribute('data-inv')).toBe(false);
  expect(h.get('match').hidden).toBe(true);
  expect(h.get('brand').textContent).not.toContain('Demo');
});
