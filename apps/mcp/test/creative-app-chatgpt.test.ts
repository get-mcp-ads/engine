import { afterEach, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { CREATIVE_APP_HTML } from '../src/creative-app-markup';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

const THUMB = 'https://scontent.xx.fbcdn.net/v/creative.jpg';
const OPENAI = {
  serverTools: {}, openLinks: {}, message: { text: {} },
  updateModelContext: { text: {}, structuredContent: {} },
  experimental: { 'openai/modelContext': {}, 'openai/message': {} },
};
const performance = () => ({
  title: 'Form Running · Creative performance', platform: 'meta_ads', account_id: 'act_1', currency: 'USD',
  period: { since: '2026-09-22', until: '2026-09-28' }, metrics: ['spend', 'cpa', 'roas'],
  metricDefinitions: [{ key: 'spend', label: 'Spend', format: 'currency' }, { key: 'cpa', label: 'Cost per purchase', format: 'currency' }, { key: 'roas', label: 'Purchase ROAS', format: 'ratio' }],
  query: { platform: 'meta_ads', account_id: 'act_1', since: '2026-09-22', until: '2026-09-28', metrics: ['spend', 'cpa', 'roas'], limit: 9 },
  warnings: ['Metrics describe the whole ad.'],
  creatives: [
    { id: 'ad_1', name: 'FR / Everyday pair', nameSource: 'ad', relatedAds: [{ id: 'ad_1', name: 'FR / Everyday pair' }], adIds: ['ad_1'], platform: 'meta_ads', kind: 'image', thumbnail: THUMB, metrics: { spend: 960, cpa: 20, roas: 4 }, ads: 1 },
    { id: 'ad_2', name: 'FR / City wakes', nameSource: 'ad', relatedAds: [{ id: 'ad_2', name: 'FR / City wakes' }], adIds: ['ad_2'], platform: 'meta_ads', kind: 'image', thumbnail: THUMB, metrics: { spend: 880, cpa: null, roas: 3.99 }, ads: 1 },
    { id: 'ad_3', name: 'FR / Daily 01', nameSource: 'ad', relatedAds: [{ id: 'ad_3', name: 'FR / Daily 01' }], adIds: ['ad_3'], platform: 'meta_ads', kind: 'image', thumbnail: THUMB, metrics: { spend: 840, cpa: 27.1, roas: 3.6 }, ads: 1 },
  ],
});

type Options = { capabilities?: Record<string, unknown>; hostContext?: Record<string, unknown>; payload?: any };

async function mount(options: Options = {}) {
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const calls: any[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let w: any, timerId = 0, updateId = 0;
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = {
    postMessage(message: any) {
      calls.push(message);
      if (message.id === undefined) return;
      let result: any = {};
      if (message.method === 'ui/initialize') result = { protocolVersion: '2026-01-26', hostInfo: { name: 'chatgpt', version: '1' }, hostCapabilities: options.capabilities ?? OPENAI, hostContext: { theme: 'light', displayMode: 'fullscreen', availableDisplayModes: ['inline', 'fullscreen'], platform: 'web', ...options.hostContext } };
      else if (message.method === 'ui/update-model-context') result = { _meta: { 'openai/modelContext': { updateId: `u${++updateId}` } } };
      queueMicrotask(() => deliver({ id: message.id, result }));
    },
  };
  const dom = new JSDOM(CREATIVE_APP_HTML, {
    runScripts: 'dangerously', url: 'https://sandbox.test', pretendToBeVisual: true, virtualConsole,
    beforeParse(window: any) {
      w = window;
      Object.defineProperty(window, 'parent', { value: host });
      window.setTimeout = (fn: () => void, ms = 0) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; };
      window.clearTimeout = (id: number) => { timers.delete(id); };
      window.ResizeObserver = class { observe() {} };
    },
  });
  windows.push(dom);
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  const flush = async () => {
    for (let round = 0; round < 8; round++) {
      await settle();
      const due = [...timers.entries()].filter(([, timer]) => timer.ms <= 1000);
      if (!due.length) break;
      for (const [id, timer] of due) { timers.delete(id); timer.fn(); }
    }
    await settle();
  };
  await flush();
  deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: options.payload ?? performance() } });
  await flush();
  const doc = w.document as Document;
  const $ = (selector: string) => doc.querySelector(selector) as HTMLElement | null;
  const method = (name: string) => calls.filter(c => c.method === name);
  const toggle = (index: number) => (doc.querySelectorAll('.compare-toggle')[index] as HTMLButtonElement).click();
  return { w, doc, calls, errors, deliver, flush, $, method, toggle };
}

it('shows the ads and their results with the period and KPIs in hand, never behind a button', async () => {
  const h = await mount();
  expect(h.doc.querySelectorAll('.tile').length).toBe(3);
  expect(h.doc.querySelectorAll('.foot .kpis').length).toBe(3);
  const order = [...h.doc.querySelectorAll('#app > *')].filter(el => !(el as HTMLElement).hidden).map(el => el.id || el.className);
  expect(order.indexOf('sheet')).toBeLessThan(order.indexOf('data-notes'));
  expect(order.slice(0, order.indexOf('sheet'))).toEqual(['bar', 'report', 'gallery-tools']);
  expect(h.$('#period-label')!.textContent).toBe('Sep 22 to 28, 2026');
  expect([...h.doc.querySelectorAll('.score .lbl')].map(n => n.textContent)).toEqual(['Spend', 'Cost per purchase', 'Purchase ROAS']);
  expect(h.doc.querySelectorAll('.tile')[1].querySelector('.nil')!.textContent).toBe('n/a');
  expect(h.$('.foot .identity-source')).toBeNull();
  expect(h.$('.foot .runs')!.textContent).toBe('');
  (h.$('#query-toggle') as HTMLButtonElement).click();
  expect(h.$('#pop-el')!.getAttribute('role')).toBe('dialog');
  expect(h.$('#pop #presets')).not.toBeNull();
  expect(h.$('#query-toggle')!.getAttribute('aria-expanded')).toBe('true');
  (h.$('#kpi-1') as HTMLButtonElement).click();
  expect(h.$('#pop')!.children.length).toBe(0);
  expect(h.$('#query-toggle')!.getAttribute('aria-expanded')).toBe('false');
  expect(h.$('#kpi-tray')!.hidden).toBe(false);
  expect(h.errors).toEqual([]);
});

it('analyzes a selection in a new chat, as one question plus a titled item ending with the hold', async () => {
  const h = await mount();
  h.toggle(0); h.toggle(2);
  await h.flush();
  expect(h.$('#analyze-new')!.hidden).toBe(false);
  expect(h.$('#selection-hint')!.textContent).toBe('Attached to your next message');
  (h.$('#analyze-new') as HTMLButtonElement).click();
  await h.flush();
  const params = h.method('ui/message').at(-1).params;
  expect(params._meta).toEqual({ 'openai/message': { target: 'new' } });
  const [data, ask] = params.content;
  expect(data._meta['openai/title']).toBe('2 Meta creatives');
  for (const fact of ['act_1', 'ad_1', 'ad_3', '2026-09-22', 'show_creatives']) expect(data.text).toContain(fact);
  expect(ask._meta).toBeUndefined();
  expect(ask.text).toMatch(/^Compare these 2 creatives and their results/);
  expect(ask.text.endsWith('Do not change anything yet.')).toBe(true);
  expect(ask.text + data.text).not.toMatch(/[\u2013\u2014]/);
  expect(h.$('#action-notice')!.textContent).toBe('Opened in a new chat.');

  (h.$('#analyze-selection') as HTMLButtonElement).click();
  await h.flush();
  expect(h.method('ui/message').at(-1).params._meta).toBeUndefined();
  expect(h.errors).toEqual([]);
});

it('never offers a new chat on mobile, where only the active chat is supported', async () => {
  const h = await mount({ hostContext: { platform: 'mobile' } });
  h.toggle(0);
  await h.flush();
  expect(h.$('#analyze-selection')!.hidden).toBe(false);
  expect(h.$('#analyze-new')!.hidden).toBe(true);
  expect(h.errors).toEqual([]);
});

it('sends one plain message ending with the hold when the host lacks the OpenAI message extension', async () => {
  const h = await mount({ capabilities: { serverTools: {}, message: { text: {} } } });
  (h.doc.querySelector('.card-actions button') as HTMLButtonElement).click();
  await h.flush();
  const params = h.method('ui/message').at(-1).params;
  expect(params._meta).toBeUndefined();
  expect(params.content).toHaveLength(1);
  expect(params.content[0].text).toContain('ad_1');
  expect(params.content[0].text.endsWith('Do not change anything yet.')).toBe(true);
  expect(h.$('#analyze-new')!.hidden).toBe(true);
  expect(h.errors).toEqual([]);
});

it('shares selected ads as titled chips plus one background block, without media URLs in text', async () => {
  const h = await mount();
  h.toggle(1);
  await h.flush();
  const params = h.method('ui/update-model-context').at(-1).params;
  const [chip, background] = params.content;
  expect(chip._meta).toEqual({ 'openai/title': 'FR / City wakes', 'getmcpads/key': 'ad_2', 'openai/thumbnail': { src: THUMB } });
  expect(chip.text).toContain('ad_2');
  expect(background.annotations).toEqual({ audience: ['assistant'] });
  const visible = params.content.map((block: any) => block.text).join('\n');
  expect(visible).not.toContain('fbcdn');
  expect(JSON.parse(background.text).selection.map((item: any) => item.id)).toEqual(['ad_2']);
  expect(h.errors).toEqual([]);
});

it('clears the selection when the person removes the attachment, and stays quiet until they select again', async () => {
  const h = await mount();
  h.toggle(0);
  await h.flush();
  const sent = h.method('ui/update-model-context').length;
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': null } });
  await h.flush();
  expect(h.doc.querySelectorAll('.compare-toggle[aria-pressed="true"]').length).toBe(0);
  expect(h.$('#selection')!.hidden).toBe(true);
  const search = h.$('#search') as HTMLInputElement;
  search.value = 'City'; search.dispatchEvent(new h.w.Event('input'));
  await h.flush();
  expect(h.method('ui/update-model-context').length).toBe(sent);
  search.value = ''; search.dispatchEvent(new h.w.Event('input'));
  h.toggle(2);
  await h.flush();
  expect(h.method('ui/update-model-context').length).toBe(sent + 1);
  expect(h.method('ui/update-model-context').at(-1).params.content[0]._meta['openai/title']).toBe('FR / Daily 01');
  expect(h.errors).toEqual([]);
});

it('keeps only the ads still in the composer when one chip is removed, and ignores its own echo', async () => {
  const h = await mount();
  h.toggle(0); h.toggle(1);
  await h.flush();
  const last = h.method('ui/update-model-context').at(-1).params;
  const count = h.method('ui/update-model-context').length;
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': { updateId: `u${count}`, content: [last.content[1], last.content[2]], structuredContent: last.structuredContent } } });
  await h.flush();
  expect(h.doc.querySelectorAll('.compare-toggle[aria-pressed="true"]').length).toBe(2);
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': { updateId: 'host-side', content: [last.content[1], last.content[2]], structuredContent: last.structuredContent } } });
  await h.flush();
  const pressed = [...h.doc.querySelectorAll('.compare-toggle[aria-pressed="true"]')].map(el => el.getAttribute('aria-label'));
  expect(pressed).toEqual(['Select FR / City wakes for comparison']);
  expect(JSON.parse(h.method('ui/update-model-context').at(-1).params.content.at(-1).text).selection.map((item: any) => item.id)).toEqual(['ad_2']);
  expect(h.errors).toEqual([]);
});

it('restores the selection from the background block when the gallery remounts, and keeps it on teardown', async () => {
  const snapshot = { kind: 'creative_workspace_context', active: true, selection: [{ id: 'ad_3', name: 'FR / Daily 01' }] };
  const h = await mount({ hostContext: { 'openai/modelContext': { updateId: 'earlier', content: [{ type: 'text', text: 'FR / Daily 01 · ad IDs ad_3', _meta: { 'openai/title': 'FR / Daily 01', 'getmcpads/key': 'ad_3' } }, { type: 'text', text: JSON.stringify(snapshot), annotations: { audience: ['assistant'] } }] } } });
  expect([...h.doc.querySelectorAll('.compare-toggle[aria-pressed="true"]')].map(el => el.getAttribute('aria-label'))).toEqual(['Select FR / Daily 01 for comparison']);
  const before = h.method('ui/update-model-context').length;
  h.deliver({ id: 99, method: 'ui/resource-teardown', params: {} });
  await h.flush();
  expect(h.method('ui/update-model-context').length).toBe(before);
  expect(h.calls.find(c => c.id === 99 && c.result)).toBeTruthy();
  expect(h.errors).toEqual([]);
});
