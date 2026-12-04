import { afterEach, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { CREATIVE_APP_HTML } from '../src/creative-app-markup';

const windows: JSDOM[] = [];
afterEach(() => { windows.splice(0).forEach(dom => dom.window.close()); vi.useRealTimers(); });

async function mount(dimensions: Record<string, number>) {
  vi.useFakeTimers();
  const dom = new JSDOM(CREATIVE_APP_HTML, { runScripts: 'outside-only', url: 'https://sandbox.test' });
  windows.push(dom);
  const w = dom.window, messages: any[] = [], observers: Array<() => void> = [];
  let intrinsicHeight = 80;
  w.setTimeout = setTimeout as any;
  w.clearTimeout = clearTimeout as any;
  w.requestAnimationFrame = ((fn: () => void) => setTimeout(fn, 16)) as any;
  w.cancelAnimationFrame = clearTimeout as any;
  const app = w.document.getElementById('app')!;
  app.getBoundingClientRect = () => ({ height: 80, width: 640 } as DOMRect);
  Object.defineProperty(app, 'scrollHeight', { get: () => intrinsicHeight });
  (w as any).ResizeObserver = class {
    constructor(fn: () => void) { observers.push(fn); }
    observe() {}
  };
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', {
    source: host as any, data: { jsonrpc: '2.0', ...message },
  }));
  const host = { postMessage(message: any) {
    messages.push(message);
    if (message.method === 'ui/initialize') Promise.resolve().then(() => deliver({ id: message.id, result: {
      protocolVersion: '2026-01-26', hostCapabilities: {},
      hostContext: { displayMode: 'inline', containerDimensions: dimensions },
    } }));
  } };
  Object.defineProperty(w, 'parent', { value: host });
  w.eval(CREATIVE_APP_HTML.match(/<script>([\s\S]*)<\/script>/)![1]);
  await vi.advanceTimersByTimeAsync(200);
  const sizes = () => messages.filter(m => m.method === 'ui/notifications/size-changed').map(m => m.params.height);
  return { sizes, deliver, app, w, async grow(height: number) {
    intrinsicHeight = height;
    observers.forEach(fn => fn());
    await vi.advanceTimersByTimeAsync(200);
  } };
}

it('reports late content growth even when ChatGPT still provides the initial short fixed viewport', async () => {
  const h = await mount({ width: 640, height: 80 });
  expect(h.sizes().at(-1)).toBe(80);
  await h.grow(420);
  expect(h.sizes().at(-1)).toBe(420);
  const count = h.sizes().length;
  await h.grow(420);
  expect(h.sizes()).toHaveLength(count);
});

it('keeps the rendered rows stable when the host echoes a height or emits height-only resize events', async () => {
  const h = await mount({ width: 640, height: 80 });
  h.deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: {
    title: 'QA gallery', displayMode: 'gallery', creatives: [
      { id: 'one', name: 'One', platform: 'meta_ads', kind: 'image', width: 1080, height: 1080,
        thumbnail: 'https://fixtures.example/one.jpg' },
    ],
  } } });
  await vi.advanceTimersByTimeAsync(200);
  const sheet = h.w.document.getElementById('sheet')!;
  const row = sheet.firstElementChild;
  expect(row).not.toBeNull();
  await h.grow(420);
  const count = h.sizes().length;
  for (const height of [420, 424, 420, 424, 420]) {
    h.deliver({ method: 'ui/notifications/host-context-changed', params: {
      displayMode: 'inline', containerDimensions: { width: 640, height },
    } });
    Object.defineProperty(h.w, 'innerHeight', { configurable: true, value: height });
    h.w.dispatchEvent(new h.w.Event('resize'));
    await vi.advanceTimersByTimeAsync(250);
    expect(sheet.firstElementChild === row).toBe(true);
  }
  expect(h.sizes()).toHaveLength(count);
  expect(h.w.document.documentElement.style.getPropertyValue('--host-max-height')).toBe('none');

  Object.defineProperty(h.w.document.documentElement, 'clientWidth', { configurable: true, value: 480 });
  h.w.dispatchEvent(new h.w.Event('resize'));
  await vi.advanceTimersByTimeAsync(250);
  expect(sheet.firstElementChild === row).toBe(false);
});

it('respects an explicit maximum and clears it when the host switches to unbounded sizing', async () => {
  const h = await mount({ width: 640, maxHeight: 300 });
  await h.grow(420);
  expect(h.sizes().at(-1)).toBe(300);
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { containerDimensions: { width: 640 } } });
  await vi.advanceTimersByTimeAsync(200);
  expect(h.sizes().at(-1)).toBe(420);
  expect(h.app.ownerDocument.documentElement.style.getPropertyValue('--host-max-height')).toBe('none');
});

it('leaves fullscreen sizing to the host', async () => {
  const h = await mount({ width: 640, height: 80 });
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { displayMode: 'fullscreen' } });
  const count = h.sizes().length;
  await h.grow(700);
  expect(h.sizes()).toHaveLength(count);
});
