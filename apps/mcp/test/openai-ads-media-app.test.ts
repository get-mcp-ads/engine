import { afterEach, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { CREATIVE_APP_HTML } from '../src/creative-app-markup';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));
const oldUrl = 'https://sdmntprsouthcentralus.oaiusercontent.com/files/old/raw?se=2020-01-01T00%3A00%3A00Z';
const newUrl = 'https://sdmntprsouthcentralus.oaiusercontent.com/files/new/raw?se=2030-01-01T00%3A00%3A00Z';
async function mount(options: { fail?: boolean; account?: string; mismatch?: boolean } = {}) {
  const calls: any[] = [], errors: unknown[] = [];
  let w: any;
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = { postMessage(message: any) {
    calls.push(message);
    if (message.id === undefined) return;
    let result: any = {};
    if (message.method === 'ui/initialize') result = { protocolVersion: '2026-01-26', hostInfo: { name: 'claude', version: '1' }, hostCapabilities: { serverTools: {}, openLinks: {} }, hostContext: { displayMode: 'fullscreen', availableDisplayModes: ['fullscreen', 'inline'] } };
    if (message.method === 'tools/call') result = options.fail ? { isError: true, content: [{ type: 'text', text: '{"error":"Unavailable"}' }] } : { content: [{ type: 'text', text: JSON.stringify({ id: options.mismatch ? 'ad_other' : 'ad_one', creative: { type: 'chat_card', image_url: newUrl } }) }] };
    queueMicrotask(() => deliver({ id: message.id, result }));
  } };
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', e => errors.push(e));
  const dom = new JSDOM(CREATIVE_APP_HTML, { runScripts: 'dangerously', url: 'https://sandbox.test', pretendToBeVisual: true, virtualConsole, beforeParse(window: any) { w = window; Object.defineProperty(window, 'parent', { value: host }); window.ResizeObserver = class { observe() {} }; } });
  windows.push(dom);
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 10)); };
  await settle();
  deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { platform: 'openai_ads', account_id: options.account ?? 'adacct_media', creatives: [{ id: 'ad_one', platform: 'openai_ads', name: 'Native image', kind: 'image', thumbnail: oldUrl, assetUrl: oldUrl }] } } });
  await settle();
  const doc = w.document as Document;
  const query = (selector: string) => doc.querySelector(selector) as HTMLElement;
  const mediaCalls = () => calls.filter(c => c.method === 'tools/call');
  return { w, doc, query, calls, errors, settle, mediaCalls, deliver };
}

it('refreshes an expired gallery image once, retaining the exact account and ad', async () => {
  const h = await mount();
  const img = h.query('.card img') as HTMLImageElement;
  img.dispatchEvent(new h.w.Event('error'));
  await h.settle();
  expect(h.mediaCalls().map(c => c.params)).toEqual([{ name: 'openai_ads_get_ad', arguments: { adAccountId: 'adacct_media', adId: 'ad_one' } }]);
  expect(img.src).toBe(newUrl);
  expect(h.query('.card').classList.contains('broken')).toBe(false);
  img.dispatchEvent(new h.w.Event('error'));
  await h.settle();
  expect(h.mediaCalls()).toHaveLength(1);
  expect(h.query('.card').textContent).toContain('No image');
  expect(h.errors).toEqual([]);
}, 15000);

it.each([{ fail: true }, { mismatch: true }])('leaves a failed refresh explicit and offers a user retry (%j)', async options => {
  const h = await mount(options);
  h.query('.card img').dispatchEvent(new h.w.Event('error'));
  await h.settle();
  h.query('.card').click();
  await h.settle();
  expect(h.query('#stage').textContent).toContain('Refresh image');
  expect(h.query('.card img').getAttribute('src')).toBe(oldUrl);
  expect(h.mediaCalls()).toHaveLength(1);
});

it('refreshes the native image when opening its external asset link', async () => {
  const h = await mount();
  h.query('.card').click();
  h.query('#out').click();
  await h.settle();
  expect(h.mediaCalls()).toHaveLength(1);
  expect(h.calls.find(c => c.method === 'ui/open-link')?.params).toEqual({ url: newUrl });
});

it('does not request media without its account context', async () => {
  const h = await mount({ account: '' });
  h.query('.card img').dispatchEvent(new h.w.Event('error'));
  await h.settle();
  expect(h.mediaCalls()).toHaveLength(0);
});
