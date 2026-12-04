import { afterEach, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { CREATIVE_APP_HTML } from '../src/creative-app-markup';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

const gallery = () => ({
  title: 'Demo · Videos', platform: 'google_ads', account_id: '123', displayMode: 'gallery',
  query: { platform: 'google_ads', account_id: '123', limit: 9 },
  creatives: [
    { id: '191383723771', name: 'Black Friday', nameSource: 'asset', platform: 'google_ads', kind: 'video', thumbnail: 'https://i.ytimg.com/vi/Ghi7WNcwKLo/hqdefault.jpg', embed: 'https://www.youtube.com/embed/Ghi7WNcwKLo' },
    { id: 'img_1', name: 'Banner', nameSource: 'asset', platform: 'google_ads', kind: 'image', thumbnail: 'https://tpc.googlesyndication.com/simgad/1' },
  ],
});

async function mount(grants: string[] | null, hostContext: Record<string, unknown> = {}) {
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const calls: any[] = [];
  let w: any;
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = {
    postMessage(message: any) {
      calls.push(message);
      if (message.id === undefined) return;
      if (message.method === 'ui/request-display-mode' && grants && !grants.includes(message.params.mode)) {
        queueMicrotask(() => deliver({ id: message.id, error: { code: -32602, message: 'Unsupported display mode' } }));
        return;
      }
      const result = message.method === 'ui/initialize'
        ? { protocolVersion: '2026-01-26', hostInfo: { name: 'Microsoft 365 Copilot', version: '1' }, hostCapabilities: { serverTools: {}, openLinks: {}, message: { text: {} } }, hostContext: { theme: 'light', displayMode: 'inline', platform: 'web', ...hostContext } }
        : message.method === 'ui/request-display-mode' ? { mode: message.params.mode } : {};
      queueMicrotask(() => deliver({ id: message.id, result }));
    },
  };
  const dom = new JSDOM(CREATIVE_APP_HTML, {
    runScripts: 'dangerously', url: 'https://sandbox.test', pretendToBeVisual: true, virtualConsole,
    beforeParse(window: any) {
      w = window;
      Object.defineProperty(window, 'parent', { value: host });
      window.ResizeObserver = class { observe() {} };
      window.HTMLMediaElement.prototype.play = () => Promise.resolve();
      window.HTMLMediaElement.prototype.pause = () => {};
    },
  });
  windows.push(dom);
  const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  await flush();
  deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: gallery() } });
  await flush();
  const doc = w.document as Document;
  const $ = (selector: string) => doc.querySelector(selector) as HTMLElement | null;
  const modes = () => calls.filter(c => c.method === 'ui/request-display-mode').map(c => c.params.mode);
  return { doc, $, calls, errors, flush, modes };
}

it('shows the expand button without a list of modes, goes full screen, and drops the button once the host refuses', async () => {
  const h = await mount(['fullscreen']);
  expect(h.$('#expand')!.hidden).toBe(false);
  h.$('#expand')!.click();
  await h.flush();
  expect(h.modes()).toEqual(['fullscreen']);
  expect(h.doc.documentElement.dataset.display).toBe('fullscreen');
  expect(h.$('#expand')!.hidden).toBe(false);
  h.$('#expand')!.click();
  await h.flush();
  expect(h.modes()).toEqual(['fullscreen', 'inline']);
  expect(h.$('#expand')!.hidden).toBe(true);
  expect(h.errors).toEqual([]);
});

it('drops the expand button when full screen is refused, and never asks on its own when a creative opens', async () => {
  const h = await mount([]);
  expect(h.$('#expand')!.hidden).toBe(false);
  h.$('#expand')!.click();
  await h.flush();
  expect(h.$('#expand')!.hidden).toBe(true);
  expect(h.$('#action-notice')!.textContent).toContain('Full screen is not available here.');
  const quiet = await mount(['fullscreen']);
  (quiet.doc.querySelector('.tile .card') as HTMLElement).click();
  await quiet.flush();
  expect(quiet.$('#loupe')!.hidden).toBe(false);
  expect(quiet.modes()).toEqual([]);
  for (const x of [h, quiet]) expect(x.errors).toEqual([]);
});

it('keeps a YouTube video reachable on YouTube beside its player, through the host', async () => {
  const h = await mount(['fullscreen']);
  (h.doc.querySelector('.tile .card') as HTMLElement).click();
  await h.flush();
  const out = h.$('#out')!;
  expect(out.hidden).toBe(false);
  expect(out.textContent).toBe('Watch on YouTube');
  expect(out.getAttribute('aria-label')).toBe('Watch this video on YouTube');
  expect(out.getAttribute('href')).toBe('https://www.youtube.com/watch?v=Ghi7WNcwKLo');
  out.click();
  await h.flush();
  expect(h.calls.filter(c => c.method === 'ui/open-link').map(c => c.params.url)).toEqual(['https://www.youtube.com/watch?v=Ghi7WNcwKLo']);
  expect(h.errors).toEqual([]);
});

it('keeps Claude and ChatGPT as they are: no button without fullscreen in the list, the loupe expands on its own with it', async () => {
  const none = await mount(null, { availableDisplayModes: ['inline'] });
  expect(none.$('#expand')!.hidden).toBe(true);
  const listed = await mount(null, { availableDisplayModes: ['inline', 'fullscreen'] });
  expect(listed.$('#expand')!.hidden).toBe(false);
  (listed.doc.querySelector('.tile .card') as HTMLElement).click();
  await listed.flush();
  expect(listed.modes()).toEqual(['fullscreen']);
  for (const x of [none, listed]) expect(x.errors).toEqual([]);
});
