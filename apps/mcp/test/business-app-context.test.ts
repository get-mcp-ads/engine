import { afterEach, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { businessAppContents } from '../src/business-app';

const BUSINESS_APP_HTML = businessAppContents(undefined, { APP_BASE_URL: 'https://app.example.com' }).contents[0].text;

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

const metric = (key: string, label: string, format: string, current: number | null, previous: number | null) => ({ key, label, format, current, previous,
  absolute: current === null || previous === null ? null : current - previous, relativePercent: current === null || previous === null || !previous ? null : (current - previous) / previous * 100,
  direction: 'neutral', definition: label + ' as reported by this source.' });
function review(id = '9d2f5c1e-6a1b-4e0e-9b7a-0b2d3c4e5f60') {
  const source = (platform: string, i: number, names: string[]) => {
    const metrics = [metric('spend', 'Spend', 'currency', 18420, 15880), metric('purchases', 'Purchases', 'number', 612, 540)];
    return { key: platform + ':acct-' + i, source: { platform, account_id: 'acct-' + i, label: 'Form Running US' }, status: 'ready', currency: 'USD', timezone: 'America/New_York', fetchedAt: '2026-09-30T13:02:00Z', metrics,
      breakdown: { dimension: 'campaign', limit: 30, partial: false, rows: names.map((name, j) => ({ id: platform + '-' + j, name, current: { spend: 1000 * (j + 1), purchases: j === 1 ? null : 10 * (j + 1) }, previous: { spend: 900 * (j + 1), purchases: 8 * (j + 1) } })) },
      warnings: [], attribution: 'Native platform attribution.', findings: [], error: null };
  };
  return { schemaVersion: 1, id, clientId: 'c1', clientRevision: 1, clientName: 'Form Running', objective: 'Grow first purchases.', title: 'September acquisition review', createdAt: '2026-09-30T13:00:00Z',
    period: { since: '2026-09-01', until: '2026-09-28' }, comparisonPeriod: { since: '2026-08-04', until: '2026-08-31' }, status: 'completed', revision: 3, methodology: [],
    sources: [source('meta_ads', 0, ['FR26 / Everyday pair', 'FR26 / City wakes', 'FR26 / Retargeting']), source('tiktok_ads', 1, ['FR26 / First step'])] };
}
const CHATGPT = { serverTools: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} }, experimental: { 'openai/modelContext': {}, 'openai/message': {} } };

it('labels ChatGPT Ads business evidence and shares exact native IDs with compared metrics', async () => {
  const data = review();
  data.sources = [{ ...data.sources[0], key: 'openai_ads:adacct_synthetic', source: { platform: 'openai_ads', account_id: 'adacct_synthetic', label: 'Gift shop' }, breakdown: { dimension: 'Campaign', limit: 30, partial: false, rows: [{ id: 'cmpn_synthetic', name: 'Gift cards', current: { spend: 100, purchases: 10 }, previous: { spend: 50, purchases: 5 } }] } }];
  const h = await mount({ first: data });
  expect(h.doc().body.textContent).toContain('ChatGPT Ads');
  expect(h.doc().querySelector('.source-mark img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/);
  await h.openSource(); await h.tick(0); await h.wait(350);
  const params = h.contexts().at(-1).params;
  expect(params.structuredContent.selection[0]).toMatchObject({ id: 'cmpn_synthetic', sourceKey: 'openai_ads:adacct_synthetic', platform: 'openai_ads' });
  expect(params.content[0]._meta['openai/thumbnail'].src).toBe('https://app.example.com/home/assets/chatgpt.svg');
  expect(params.content[0].text).toContain('previous');
  expect(h.tools()).toEqual([]);
});

async function mount(opts: { caps?: any; hostContext?: any; first?: any } = {}) {
  const calls: any[] = []; let w: any;
  const deliver = (data: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host as any, data: { jsonrpc: '2.0', ...data } }));
  const host = { postMessage(m: any) {
    calls.push(m); if (m.id === undefined || !m.method) return;
    const result = m.method === 'ui/initialize' ? { protocolVersion: '2026-01-26', hostInfo: { name: 'ChatGPT' }, hostCapabilities: opts.caps ?? CHATGPT, hostContext: { theme: 'light', locale: 'en-US', platform: 'web', ...(opts.hostContext ?? {}) } }
      : m.method === 'ui/update-model-context' ? { _meta: { 'openai/modelContext': { updateId: 'u' + calls.length } } } : {};
    queueMicrotask(() => deliver({ id: m.id, result }));
  } };
  const dom = new JSDOM(BUSINESS_APP_HTML, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://sandbox.test', beforeParse(win: any) { w = win; Object.defineProperty(win, 'parent', { value: host }); win.ResizeObserver = class { observe() {} }; } });
  windows.push(dom);
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  await wait(0);
  const notify = (r = review()) => deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: { displayMode: 'business_review', review: r, decisions: [], progress: { completed: 2, total: 2, failed: 0 } } } });
  notify(opts.first ?? review()); await wait(0);
  const doc = () => w.document as Document;
  const get = (id: string) => doc().getElementById(id) as any;
  const contexts = () => calls.filter(c => c.method === 'ui/update-model-context');
  const tick = async (i: number) => { const box = doc().querySelectorAll<HTMLInputElement>('.breakdown tbody input')[i]; box.checked = !box.checked; box.dispatchEvent(new w.Event('change')); await wait(0); };
  const openSource = async (i = 0) => { (doc().querySelectorAll('.source-row')[i] as HTMLElement).click(); await wait(0); };
  return { calls, deliver, notify, doc, get, contexts, tick, openSource, wait, tools: () => calls.filter(c => c.method === 'tools/call'), messages: () => calls.filter(c => c.method === 'ui/message') };
}

it('shares ticked breakdown rows as titled ChatGPT attachments next to the review state, without calling tools', async () => {
  const h = await mount();
  await h.openSource(0); await h.wait(350);
  const passive = h.contexts().length;
  expect(h.contexts().at(-1).params.content).toHaveLength(1);
  expect(h.contexts().at(-1).params.content[0].annotations).toEqual({ audience: ['assistant'] });
  await h.tick(0); await h.tick(2); await h.wait(350);
  expect(h.contexts().length).toBe(passive + 1);
  const params = h.contexts().at(-1).params;
  const titles = params.content.filter((b: any) => b._meta).map((b: any) => b._meta['openai/title']);
  expect(titles).toEqual(['FR26 / Retargeting', 'FR26 / Everyday pair']);
  expect(params.content[0]._meta['openai/thumbnail']).toEqual({ src: 'https://app.example.com/home/assets/meta.svg', mimeType: 'image/svg+xml' });
  expect(params.content[0].text).toContain('Spend $3,000.00 (previous $2,700.00)');
  const json = JSON.parse(params.content.at(-1).text);
  expect(json).toEqual(params.structuredContent);
  expect(json.kind).toBe('business_review_context');
  expect(json.selection.map((s: any) => s.id)).toEqual(['meta_ads-2', 'meta_ads-0']);
  expect(json.selection[0]).toMatchObject({ sourceKey: 'meta_ads:acct-0', currency: 'USD', account: 'Form Running US' });
  expect(h.get('selbar').hidden).toBe(false);
  expect(h.get('selbar').textContent).toContain('2 selected');
  expect(h.get('selbar').textContent).toContain('Attached to your next message to ChatGPT');
  expect(h.tools()).toEqual([]);
});

it('analyzes the ticked rows with one short sentence here, and with the full rows in a new chat', async () => {
  const h = await mount();
  await h.openSource(0); await h.tick(1);
  h.get('sel-analyze').click(); await h.wait(0);
  expect(h.messages()[0].params.content[0].text).toBe('Analyze the selected campaign from this review.');
  expect(h.messages()[0].params._meta).toBeUndefined();
  h.get('sel-new').click(); await h.wait(0);
  const text = h.messages()[1].params.content[0].text;
  expect(text).toContain('“FR26 / City wakes” (ID meta_ads-1)');
  expect(text).toContain('Purchases n/a (previous 16)');
  expect(text).toContain('never add figures across sources or currencies');
  expect(text.trim().endsWith('Do not change anything in my ad accounts unless I explicitly asked for that change.')).toBe(true);
  expect(h.messages()[1].params._meta).toEqual({ 'openai/message': { target: 'new' } });
  expect(h.get('notice').textContent).toBe('Opened in a new chat.');
  expect(h.tools()).toEqual([]);
});

it('offers no new chat on mobile and never shows a missing value as zero or with a dash', async () => {
  const h = await mount({ hostContext: { platform: 'mobile' } });
  await h.openSource(0); await h.tick(0);
  expect(h.get('sel-analyze')).not.toBeNull();
  expect(h.get('sel-new')).toBeNull();
  const cells = [...h.doc().querySelectorAll('.breakdown tbody tr')].map((r: any) => r.textContent);
  expect(h.doc().body.textContent).not.toMatch(/[\u2013\u2014]/);
  h.doc().querySelector<HTMLButtonElement>('[data-sort="purchases"]')!.click(); await h.wait(0);
  expect([...h.doc().querySelectorAll('.breakdown tbody tr')].some((r: any) => r.textContent.includes('n/a'))).toBe(true);
  expect(cells.length).toBe(3);
});

it('clears the ticks when the person removes the attachment, then stays silent until the next tick', async () => {
  const h = await mount();
  await h.openSource(0); await h.tick(0); await h.tick(1); await h.wait(350);
  const sent = h.contexts().at(-1).params.content;
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': { updateId: 'host-1', content: [sent[1], sent[2]] } } }); await h.wait(0);
  expect([...h.doc().querySelectorAll<HTMLInputElement>('.breakdown tbody input')].map(b => b.checked)).toEqual([false, true, false]);
  await h.wait(350);
  expect(JSON.parse(h.contexts().at(-1).params.content.at(-1).text).selection.map((s: any) => s.id)).toEqual(['meta_ads-1']);
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': null } }); await h.wait(0);
  expect(h.doc().querySelectorAll('.breakdown tbody input:checked')).toHaveLength(0);
  expect(h.get('selbar').hidden).toBe(true);
  expect(h.get('notice').textContent).toContain('Selection removed');
  const count = h.contexts().length;
  h.doc().querySelector<HTMLButtonElement>('[data-sort="purchases"]')!.click(); await h.wait(350);
  expect(h.contexts().length).toBe(count);
  await h.tick(2); await h.wait(350);
  expect(h.contexts().length).toBe(count + 1);
});

it('restores the rows ChatGPT still holds when the same review remounts', async () => {
  const first = await mount();
  await first.openSource(0); await first.tick(2); await first.wait(350);
  const held = first.contexts().at(-1).params;
  const h = await mount({ hostContext: { 'openai/modelContext': { updateId: 'kept', ...held } } });
  await h.openSource(0);
  expect([...h.doc().querySelectorAll<HTMLInputElement>('.breakdown tbody input')].map(b => b.checked)).toEqual([false, false, true]);
  expect(h.get('selbar').textContent).toContain('1 selected');
  const other = await mount({ hostContext: { 'openai/modelContext': { updateId: 'kept', ...held } }, first: review('2b7b688a-1d80-4fc9-a307-bc1fa49b9c18') });
  await other.openSource(0);
  expect(other.doc().querySelectorAll('.breakdown tbody input:checked')).toHaveLength(0);
  expect(h.tools()).toEqual([]);
});
