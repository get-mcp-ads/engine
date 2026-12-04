import { afterEach, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { DAILY_TRENDS_APP_HTML } from '../src/daily-trends-app-markup';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

const THUMB = 'https://scontent.xx.fbcdn.net/v/t45/runner.jpg';
const DEFS = [
  { key: 'spend', label: 'Spend', format: 'currency', aggregation: 'sum' },
  { key: 'purchase_roas', label: 'Purchase ROAS', format: 'ratio', aggregation: 'derived' },
  { key: 'inline_link_click_ctr', label: 'Link CTR', format: 'percent', aggregation: 'derived' },
  { key: 'cost_per_inline_link_click', label: 'Cost per link click', format: 'currency', aggregation: 'derived' },
];
const KEYS = DEFS.map(d => d.key);
const DAYS = ['2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28', '2026-08-29', '2026-08-30'];
const PREV_DAYS = ['2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21', '2026-08-22', '2026-08-23'];
const SERIES: Record<string, (number | null)[]> = {
  spend: [120, 125, 130, null, 155, 150, 140],
  purchase_roas: [3.1, 3.5, 3.3, null, 4.6, 4.8, 4.5],
  inline_link_click_ctr: [1.7, 1.9, 1.8, null, 2.4, 2.3, 2.4],
  cost_per_inline_link_click: [0.7, 0.68, 0.66, null, 0.6, 0.61, 0.62],
};
const TOTALS = { spend: 820, purchase_roas: 4, inline_link_click_ctr: 2.1, cost_per_inline_link_click: 0.63 };
const PREV_TOTALS = { spend: 730, purchase_roas: 3.7, inline_link_click_ctr: 2.31, cost_per_inline_link_click: 0.71 };
const deltas = (keys: string[]) => Object.fromEntries(keys.map(k => {
  const a = (TOTALS as any)[k], b = (PREV_TOTALS as any)[k];
  return [k, { absolute: a - b, relativePercent: (a - b) / b * 100, percentagePoints: k === 'inline_link_click_ctr' ? a - b : null }];
}));
const DISPLAY = {
  title: 'Running / Prospecting / Morning stride 4:5', ads: [{ id: '120211223344556', name: 'Running / Prospecting / Morning stride 4:5' }],
  thumbnail: THUMB, kind: 'image', platformLabel: 'Meta', account: { id: 'act_1048', name: 'Motion' },
};
const CUR = new Date().getUTCFullYear() === 2026;
const yr = (s: string) => (CUR ? s : s + ', 2026');
const utcDay = (offset: number) => { const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + offset); return t.toISOString().slice(0, 10); };
const span = (since: string, until: string) => Math.round((Date.parse(until) - Date.parse(since)) / 86400000) + 1;
const shift = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);

function trends(o: { metrics?: string[]; compare?: boolean; since?: string; until?: string; scale?: number } = {}) {
  const metrics = o.metrics ?? KEYS, compare = o.compare ?? true;
  const since = o.since ?? DAYS[0], until = o.until ?? DAYS[DAYS.length - 1], n = span(since, until);
  const days = Array.from({ length: n }, (_, i) => shift(since, i)), fixed = since === DAYS[0] && n === 7;
  const pick = (k: string, i: number) => fixed ? SERIES[k][i] : Math.round((SERIES[k][i % 7] ?? 1) * (o.scale ?? 1) * 100) / 100;
  const data: any = {
    platform: 'meta_ads', account_id: 'act_1048', subject: { type: 'ad', ids: ['120211223344556'] }, metrics,
    metricDefinitions: DEFS.filter(d => metrics.includes(d.key)), currency: 'USD', timezone: 'America/New_York',
    period: { since, until }, daily: days.map((date, i) => ({ date, metrics: Object.fromEntries(metrics.map(k => [k, pick(k, i)])) })),
    totals: Object.fromEntries(metrics.map(k => [k, Math.round((TOTALS as any)[k] * (o.scale ?? 1) * 100) / 100])),
    coverage: { partial: false, scope: 'Whole-ad metrics for the selected ad IDs' },
    warnings: ['A day with no returned row is unavailable, not an invented zero.'], firstSeen: null, fetchedAt: '2026-08-31T09:42:00Z',
  };
  if (compare) data.comparison = {
    period: { since: shift(since, -n), until: shift(since, -1) },
    daily: Array.from({ length: n }, (_, i) => ({ date: shift(since, i - n), metrics: Object.fromEntries(metrics.map(k => [k, (SERIES[k][i % 7] ?? SERIES[k][2]!) * 0.9])) })),
    totals: Object.fromEntries(metrics.map(k => [k, (PREV_TOTALS as any)[k]])), deltas: deltas(metrics),
  };
  return data;
}
const dashboard = (o: Parameters<typeof trends>[0] = {}, extra: Record<string, unknown> = {}) => ({ displayMode: 'daily_trends', ...trends(o), display: DISPLAY, workspace: { id: 'ws_motion', name: 'Motion Group', permission: 'read' }, ...extra });
const ARGS = { platform: 'meta_ads', account_id: 'act_1048', since: DAYS[0], until: DAYS[6], metrics: KEYS, subject: { type: 'ad', ids: ['120211223344556'] }, compare_previous: true };

const CLAUDE = { serverTools: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} } };
const CHATGPT = { serverTools: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} }, experimental: { 'openai/modelContext': {}, 'openai/message': {} } };

type Options = {
  payload?: any; args?: any; capabilities?: Record<string, unknown>; hostContext?: Record<string, unknown>; host?: string;
  replies?: Record<string, (args: any) => any>; message?: 'ok' | 'refuse'; context?: 'ok' | 'refuse';
};

async function mount(options: Options = {}) {
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const calls: any[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const held: (() => void)[] = [];
  let w: any, timerId = 0;
  const base = (a: any) => ({ structuredContent: trends({ metrics: a.metrics, compare: a.compare_previous, since: a.since, until: a.until, scale: 1.1 }) });
  const replies: Record<string, (args: any) => any> = { get_creative_trends: base, ...options.replies };
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = {
    postMessage(message: any) {
      calls.push(message);
      if (message.id === undefined) return;
      let result: any;
      if (message.method === 'ui/initialize') result = { protocolVersion: '2026-01-26', hostInfo: { name: options.host ?? 'Claude', version: '1' }, hostCapabilities: options.capabilities ?? CLAUDE, hostContext: { theme: 'light', locale: 'en-US', displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'], ...options.hostContext } };
      else if (message.method === 'tools/call') {
        const reply = replies[message.params.name]; if (!reply) return;
        let out = reply(message.params.arguments);
        if (out === 'hold') { held.push(() => deliver({ id: message.id, result: base(message.params.arguments) })); return; }
        if (out === undefined) out = base(message.params.arguments);
        if (out instanceof Error) { queueMicrotask(() => deliver({ id: message.id, error: { code: -32000, message: out.message } })); return; }
        result = out;
      }
      else if (message.method === 'ui/message' && options.message === 'refuse') { queueMicrotask(() => deliver({ id: message.id, error: { code: -32000, message: 'Declined' } })); return; }
      else if (message.method === 'ui/update-model-context' && options.context === 'refuse') { queueMicrotask(() => deliver({ id: message.id, error: { code: -32601, message: 'Unsupported' } })); return; }
      else if (message.method === 'ui/request-display-mode') result = { mode: message.params.mode };
      else result = {};
      queueMicrotask(() => deliver({ id: message.id, result }));
    },
  };
  const dom = new JSDOM(DAILY_TRENDS_APP_HTML, {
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
      const due = [...timers.entries()].filter(([, timer]) => timer.ms < 1000);
      if (!due.length) break;
      for (const [id, timer] of due) { timers.delete(id); timer.fn(); }
    }
    await settle();
  };
  const fire = async (ms: number) => { for (const [id, timer] of [...timers.entries()]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } await flush(); };
  await settle();
  if (options.args !== null) deliver({ method: 'ui/notifications/tool-input', params: { arguments: options.args ?? ARGS } });
  if (options.payload !== null) deliver({ method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text: 'Daily trends opened.' }], structuredContent: options.payload ?? dashboard() } });
  await flush();
  const doc = w.document as Document;
  const $ = (selector: string) => doc.querySelector(selector) as HTMLElement | null;
  const $$ = (selector: string) => [...doc.querySelectorAll(selector)] as HTMLElement[];
  const method = (name: string) => calls.filter(c => c.method === name);
  const tools = (name?: string) => method('tools/call').filter(c => !name || c.params.name === name);
  const click = async (selector: string) => { const el = $(selector); if (!el) throw new Error(`missing ${selector}`); el.click(); await flush(); };
  const key = async (selector: string, k: string, extra: Record<string, unknown> = {}) => { $(selector)!.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, ...extra })); await flush(); };
  const preset = async (k: string) => { await click('#period'); await click(`#pop [data-preset="${k}"]`); };
  const fireWaits = async () => { for (const [id, timer] of [...timers.entries()]) if (timer.ms > 1000 && timer.ms <= 70000) { timers.delete(id); timer.fn(); } await flush(); };
  return { w, doc, calls, errors, held, deliver, flush, fire, fireWaits, $, $$, method, tools, click, key, preset, timers };
}

it('completes the ui/initialize handshake before anything else', async () => {
  const h = await mount();
  expect(h.calls[0].method).toBe('ui/initialize');
  expect(h.calls[0].params).toMatchObject({ protocolVersion: '2026-01-26', appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] } });
  const initialized = h.calls.findIndex(c => c.method === 'ui/notifications/initialized');
  expect(initialized).toBeGreaterThan(0);
  expect(h.calls.slice(0, initialized).every(c => c.method === 'ui/initialize')).toBe(true);
  expect(h.tools()).toEqual([]);
  expect(h.errors).toEqual([]);
});

it('names the ad exactly, with its client, platform, account, ID and visual', async () => {
  const h = await mount();
  expect(h.$('h1')!.textContent).toBe(DISPLAY.title);
  expect(h.$$('.crumb > span').map(s => s.textContent)).toEqual(['Motion Group', 'Meta', 'Motion (act_1048)', 'Ad 120211223344556']);
  expect(h.$('.thumb img')!.getAttribute('src')).toBe(THUMB);
  expect(h.$('#period .lbl')!.textContent).toBe(yr('Aug 24 to Aug 30'));
  expect(h.$('#period')!.getAttribute('aria-haspopup')).toBe('dialog');
  expect(h.$('#range')!.textContent).toBe('7 days');
  expect(h.$('#range')!.getAttribute('title')).toBe(yr('Aug 24 to Aug 30'));
  expect(h.$('[data-preset]')).toBeNull();
});

it('refuses a thumbnail that is not https and falls back to a neutral tile', async () => {
  const h = await mount({ payload: dashboard({}, { display: { ...DISPLAY, thumbnail: 'http://insecure.example.com/x.jpg', kind: 'video' } }) });
  expect(h.$('.thumb img')).toBeNull();
  expect(h.$('.thumb .ph')).not.toBeNull();
  expect(h.$('.thumb .play')).not.toBeNull();
});

it('shows three headline totals, with better and worse rather than up and down, and points for rates', async () => {
  const h = await mount();
  expect(h.$$('.kpi .lbl').map(e => e.textContent)).toEqual(['Spend', 'Purchase ROAS', 'Link CTR']);
  expect(h.$$('.kpi .fig').map(e => e.textContent)).toEqual(['$820.00', '4.00×', '2.10%']);
  const deltas = h.$$('.kpi .d');
  expect(deltas.map(d => d.getAttribute('data-tone'))).toEqual([null, 'good', 'bad']);
  expect(deltas[0].textContent).toContain('12.3%');
  expect(deltas[2].textContent).toContain('0.21 pp');
  expect(deltas[2].querySelector('.arrow.down')).not.toBeNull();
  expect(deltas[2].textContent).toContain('down, worse');
  expect(h.$$('.kpi .vs').map(e => e.textContent)).toEqual(['vs $730.00', 'vs 3.70×', 'vs 2.31%']);
  await h.click('[data-fk="view-table"]');
  const row = h.$('thead tr.tot')!;
  const cpc = [...row.querySelectorAll('td')][3].querySelector('.d')!;
  expect(cpc.getAttribute('data-tone')).toBe('good');
  expect(cpc.querySelector('.arrow.down')).not.toBeNull();
});

it('announces a zero comparison base once, without inventing a percentage', async () => {
  const payload = dashboard();
  payload.comparison.totals.spend = 0;
  payload.comparison.totals.purchase_roas = 0;
  const h = await mount({ payload });
  const changes = h.$$('.kpi .d');
  expect(changes[0].textContent).toBe('From zero');
  expect(changes[1].textContent).toBe('From zero, better');
});

it('draws a missing day as a gap and n/a, never as zero', async () => {
  const h = await mount();
  expect(h.$$('.gapband').map(e => e.getAttribute('data-day'))).toEqual(['2026-08-27']);
  expect(h.$$('path.line[data-series="current"]')).toHaveLength(2);
  expect(h.$$('path.line.prev')).toHaveLength(1);
  const plot = h.$('#plot')!;
  expect(plot.getAttribute('role')).toBe('slider');
  expect(plot.getAttribute('aria-valuenow')).toBe('7');
  await h.key('#plot', 'Home');
  for (let i = 0; i < 3; i++) await h.key('#plot', 'ArrowRight');
  expect(plot.getAttribute('aria-valuenow')).toBe('4');
  expect(h.$('#ro-value')!.textContent).toBe('No data for this day');
  expect(plot.getAttribute('aria-valuetext')).toContain('Thu, Aug 27, 2026: no data');
  await h.key('#plot', 'ArrowRight');
  expect(h.$('#ro-value')!.textContent).toBe('$155.00');
  expect(plot.getAttribute('aria-valuetext')).toContain(yr('Previous period, Fri, Aug 21'));
  await h.click('[data-fk="view-table"]');
  const missing = h.$('tr[data-day="2026-08-27"]')!;
  expect([...missing.querySelectorAll('td')].every(td => td.classList.contains('na'))).toBe(true);
  expect(h.$('thead tr.tot td .tv')!.textContent).toBe('$820.00');
  expect(h.errors).toEqual([]);
});

it('switches the charted KPI with tabs, by click and by arrow keys', async () => {
  const h = await mount();
  expect(h.$$('.tab').map(t => t.textContent)).toEqual(['Spend', 'Purchase ROAS', 'Link CTR', 'Cost per link click']);
  await h.click('.tab[data-key="purchase_roas"]');
  expect(h.$('.tab[aria-selected="true"]')!.getAttribute('data-key')).toBe('purchase_roas');
  expect(h.$('#ro-value')!.textContent).toBe('4.50×');
  await h.key('.tab[aria-selected="true"]', 'ArrowRight');
  expect(h.$('.tab[aria-selected="true"]')!.getAttribute('data-key')).toBe('inline_link_click_ctr');
  expect(h.$('#ro-value')!.textContent).toBe('2.40%');
  const labels = () => h.$$('#plot text.axis').map(t => t.textContent).filter(t => /[%$]/.test(t!));
  expect(labels()).not.toContain('0%');
  expect(new Set(labels()).size).toBe(labels().length);
  await h.click('.tab[data-key="spend"]');
  expect(labels()).toContain('$0');
  expect(h.tools()).toEqual([]);
});

it('loads a preset with exactly get_creative_trends arguments, keeps the figures while it loads and ignores a late answer', async () => {
  let hold = true;
  const h = await mount({ replies: { get_creative_trends: () => (hold ? 'hold' : undefined) } as any });
  await h.preset('last_14_days');
  expect(h.$('#pop').textContent).toBe('');
  expect(h.$('#app')!.getAttribute('data-busy')).toBe('true');
  expect(h.$$('.kpi .fig').map(e => e.textContent)).toEqual(['$820.00', '4.00×', '2.10%']);
  expect(h.$('#status')!.textContent).toContain('The figures below stay until it arrives');
  expect(h.$('#period .lbl')!.textContent).toBe('Last 14 days');
  await h.preset('last_30_days');
  expect(h.tools('get_creative_trends').map(c => c.params.arguments)).toEqual([
    { workspace_id: 'ws_motion', platform: 'meta_ads', account_id: 'act_1048', since: utcDay(-14), until: utcDay(-1), metrics: KEYS, subject: { type: 'ad', ids: ['120211223344556'] }, compare_previous: true },
    { workspace_id: 'ws_motion', platform: 'meta_ads', account_id: 'act_1048', since: utcDay(-30), until: utcDay(-1), metrics: KEYS, subject: { type: 'ad', ids: ['120211223344556'] }, compare_previous: true },
  ]);
  hold = false;
  h.held[1](); await h.flush();
  expect(h.$('#range')!.textContent).toMatch(/to/);
  expect(h.$('#period .lbl')!.textContent).toBe('Last 30 days');
  const shown = h.$$('.kpi .fig').map(e => e.textContent);
  h.held[0](); await h.flush();
  expect(h.$('#period .lbl')!.textContent).toBe('Last 30 days');
  expect(h.$$('.kpi .fig').map(e => e.textContent)).toEqual(shown);
  expect(h.$('#app')!.getAttribute('data-busy')).toBe('false');
  expect(h.$('h1')!.textContent).toBe(DISPLAY.title);
  expect(h.$('.thumb img')!.getAttribute('src')).toBe(THUMB);
});

it('keeps the previous result when a refresh fails, in one plain sentence', async () => {
  const h = await mount({ replies: { get_creative_trends: () => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'meta_get_insights: rate limit reached, use workspace_id=ws_motion' } }) }] }) } });
  await h.preset('last_7_days');
  expect(h.$('#status .err')!.textContent).toBe('Could not update. The figures shown are unchanged. Meta is limiting requests right now. Try again in a few minutes.');
  expect(h.$('#period .lbl')!.textContent).toBe(yr('Aug 24 to Aug 30'));
  expect(h.tools('get_creative_trends')).toHaveLength(1);
  await h.fireWaits();
  expect(h.tools('get_creative_trends')).toHaveLength(1);
  await h.click('#try-again');
  expect(h.tools('get_creative_trends')).toHaveLength(2);
  expect(h.$$('.kpi .fig').map(e => e.textContent)).toEqual(['$820.00', '4.00×', '2.10%']);
  expect(h.$('#status')!.textContent).not.toMatch(/workspace_id|meta_get_insights/);
});

it("counts days in the account's timezone: presets end on its yesterday, and its today cannot be picked", async () => {
  const tz = 'Pacific/Kiritimati';
  const tzDay = (offset: number) => { const d = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + offset); return t.toISOString().slice(0, 10); };
  const h = await mount({ payload: { ...trends({ since: tzDay(-7), until: tzDay(-1) }), timezone: tz } });
  expect(h.$('#period .lbl')!.textContent).toBe('Last 7 days');
  await h.click('#period');
  const day = (iso: string) => h.$(`#pop .cal-day[data-iso="${iso}"]`) as HTMLButtonElement;
  expect(day(tzDay(-1)).disabled).toBe(false);
  if (tzDay(0).slice(8) !== '01') { expect(day(tzDay(0)).disabled).toBe(true); expect(day(tzDay(0)).classList.contains('today')).toBe(true); }
  await h.click('#pop [data-preset="yesterday"]');
  expect(h.tools('get_creative_trends').at(-1).params.arguments).toMatchObject({ since: tzDay(-1), until: tzDay(-1) });
  expect(h.errors).toEqual([]);
});

it("chooses a range in the cockpit's calendar, within 90 days, with the previous period named", async () => {
  const h = await mount();
  await h.click('#period');
  const pop = h.$('#pop-el')!;
  expect(pop.getAttribute('role')).toBe('dialog');
  expect(h.$('#period')!.getAttribute('aria-expanded')).toBe('true');
  expect(h.$('#cal-since .v')!.textContent).toBe('Aug 24, 2026');
  expect(h.$('#cal-until .v')!.textContent).toBe('Aug 30, 2026');
  expect(h.$$('#pop .cal-pre .ml').map(e => e.textContent)).toEqual(['Yesterday', 'Last 7 days', 'Last 14 days', 'Last 30 days', 'Last 90 days', 'This month', 'Last month']);
  expect(h.$('#cal-sum')!.textContent).toBe(yr('7 days · compared with Aug 17 to Aug 23'));
  expect(h.$$('#pop .cal-month')).toHaveLength(2);
  const future = h.$$('#pop .cal-day').find(b => b.getAttribute('data-iso')! >= utcDay(0));
  if (future) expect((future as HTMLButtonElement).disabled).toBe(true);
  await h.click('#pop .cal-day[data-iso="2026-08-03"]');
  expect(h.$('#cal-sum')!.textContent).toBe(yr('28 days · compared with Jul 6 to Aug 2'));
  expect(h.$('#cal-until')!.getAttribute('aria-pressed')).toBe('true');
  await h.click('#pop .cal-day[data-iso="2026-08-16"]');
  expect(h.$('#cal-sum')!.textContent).toBe(yr('14 days · compared with Jul 20 to Aug 2'));
  expect(h.$('#pop td[data-day="2026-08-10"]')!.classList.contains('r-in')).toBe(true);
  expect(h.tools()).toEqual([]);
  await h.click('#cal-apply');
  expect(h.$('#pop').textContent).toBe('');
  expect(h.tools('get_creative_trends')[0].params.arguments).toMatchObject({ since: '2026-08-03', until: '2026-08-16', compare_previous: true });
  await h.click('#period');
  await h.click('#cal-since');
  for (let i = 0; i < 4; i++) await h.click('#cal-prev');
  await h.click('#pop .cal-month .cal-day[data-iso="2026-04-01"]');
  for (let i = 0; i < 4; i++) await h.click('#cal-next');
  await h.click('#pop .cal-day[data-iso="2026-08-16"]');
  expect(h.$('#cal-sum')!.textContent).toBe('138 days · up to 90 days');
  expect(h.$('#cal-sum')!.classList.contains('over')).toBe(true);
  expect((h.$('#cal-apply') as HTMLButtonElement).disabled).toBe(true);
  await h.click('[data-fk="cal-cancel"]');
  expect(h.$('#pop').textContent).toBe('');
  expect(h.tools('get_creative_trends')).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

it('works the calendar by keyboard like the cockpit: arrows, weeks, months, Escape back to the button', async () => {
  const h = await mount();
  await h.key('#period', 'ArrowDown');
  const focused = () => h.doc.activeElement!.getAttribute('data-iso');
  expect(focused()).toBe('2026-08-30');
  await h.key('#pop .cal-day[tabindex="0"]', 'ArrowLeft');
  expect(focused()).toBe('2026-08-29');
  await h.key('#pop .cal-day[tabindex="0"]', 'ArrowUp');
  expect(focused()).toBe('2026-08-22');
  await h.key('#pop .cal-day[tabindex="0"]', 'PageUp');
  expect(focused()).toBe('2026-07-22');
  await h.key('#pop .cal-day[tabindex="0"]', 'Escape');
  expect(h.$('#pop').textContent).toBe('');
  expect(h.doc.activeElement!.id).toBe('period');
  expect(h.method('ui/request-display-mode')).toEqual([]);
});

it('offers Amazon no preset longer than its 31 days', async () => {
  const h = await mount({ payload: dashboard({}, { platform: 'amazon_ads' }) });
  await h.click('#period');
  expect(h.$('#pop [data-preset="last_90_days"]')).toBeNull();
  expect(h.$$('#pop .cal-pre').map(b => b.getAttribute('data-preset'))).toEqual(['yesterday', 'last_7_days', 'last_14_days', 'last_30_days', 'this_month', 'last_month']);
});

it('hides the previous period locally and loads it only when it was not read', async () => {
  const h = await mount();
  const sw = h.$('#compare') as HTMLInputElement;
  sw.checked = false; sw.dispatchEvent(new h.w.Event('change')); await h.flush();
  expect(h.$$('path.line.prev')).toHaveLength(0);
  expect(h.$$('.kpi .d')).toHaveLength(0);
  expect(h.tools()).toEqual([]);
  await h.preset('last_7_days');
  expect(h.tools('get_creative_trends')[0].params.arguments.compare_previous).toBe(false);
  const again = h.$('#compare') as HTMLInputElement;
  again.checked = true; again.dispatchEvent(new h.w.Event('change')); await h.flush();
  expect(h.tools('get_creative_trends')[1].params.arguments.compare_previous).toBe(true);
  expect(h.$$('path.line.prev').length).toBeGreaterThan(0);
});

it('removes and puts back KPIs, keeping at least one, at most eight, and the first three as headline', async () => {
  const h = await mount();
  await h.click('#kpis-toggle');
  expect(h.$$('#kpi-list .opt .tag').map(t => t.textContent)).toEqual(['Headline', 'Headline', 'Headline']);
  expect(h.$('#kpi-apply')!.hasAttribute('disabled')).toBe(true);
  const box = (k: string) => h.$(`#kpi-list input[data-key="${k}"]`) as HTMLInputElement;
  const toggle = async (k: string) => { const b = box(k); b.checked = !b.checked; b.dispatchEvent(new h.w.Event('change')); await h.flush(); };
  await toggle('spend');
  expect(h.$('#kpi-count')!.textContent).toBe('3 of 8');
  await h.click('#kpi-apply');
  expect(h.tools('get_creative_trends')[0].params.arguments.metrics).toEqual(['purchase_roas', 'inline_link_click_ctr', 'cost_per_inline_link_click']);
  await h.click('#kpis-toggle');
  expect(box('spend').checked).toBe(false);
  await toggle('spend');
  expect(h.$('#kpi-note')!.textContent).toContain('Ask in the conversation for a KPI that is not listed.');
  await h.click('#kpi-apply');
  expect(h.tools('get_creative_trends')[1].params.arguments.metrics).toEqual(['purchase_roas', 'inline_link_click_ctr', 'cost_per_inline_link_click', 'spend']);
  const one = await mount({ payload: dashboard({ metrics: ['spend'] }) });
  await one.click('#kpis-toggle');
  expect((one.$('#kpi-list input[data-key="spend"]') as HTMLInputElement).disabled).toBe(true);
});

it('offers every KPI of the platform when the dashboard carries its catalog', async () => {
  const catalog = [...DEFS, { key: 'impressions', label: 'Impressions', format: 'number', aggregation: 'sum', category: 'Delivery' }, ...Array.from({ length: 8 }, (_, i) => ({ key: `extra_${i}`, label: `Extra ${i}`, format: 'number', aggregation: 'sum', category: 'Delivery' }))];
  const h = await mount({ payload: dashboard({}, { display: { ...DISPLAY, metricCatalog: catalog } }) });
  await h.click('#kpis-toggle');
  expect(h.$('#kpi-search')).not.toBeNull();
  expect(h.$('#kpi-note')!.textContent).toBe('The first three are the headline totals.');
  const search = h.$('#kpi-search') as HTMLInputElement;
  search.value = 'impr'; search.dispatchEvent(new h.w.Event('input')); await h.flush();
  expect(h.$$('#kpi-list .opt .nm').map(e => e.textContent)).toEqual(['Impressions']);
  const b = h.$('#kpi-list input[data-key="impressions"]') as HTMLInputElement;
  b.checked = true; b.dispatchEvent(new h.w.Event('change')); await h.flush();
  await h.click('#kpi-apply');
  expect(h.tools('get_creative_trends')[0].params.arguments.metrics).toEqual([...KEYS, 'impressions']);
});

it('waits calmly for an Amazon report and resumes it as the server says', async () => {
  const amazonArgs = { platform: 'amazon_ads', account_id: '3366', since: '2026-08-24', until: '2026-08-30', metrics: ['spend'], subject: { type: 'ad', ids: ['998877'] }, compare_previous: true, adProduct: 'SP', attributionDays: '14' };
  const pending = { status: 'PENDING', reportPending: true, message: 'Amazon is preparing the requested reports.', reportJobs: { a: 'tok' }, nextAction: { tool: 'open_daily_trends', args: { ...amazonArgs, reportJobs: { a: 'tok' } }, retryAfterSeconds: 30 } };
  const done = { ...dashboard({ metrics: ['spend'] }), platform: 'amazon_ads', account_id: '3366', subject: amazonArgs.subject, display: { ...DISPLAY, title: 'Ad 998877', thumbnail: null, platformLabel: 'Amazon Ads', account: { id: '3366', name: null } }, workspace: undefined };
  let ready = false;
  const h = await mount({ args: amazonArgs, payload: pending, replies: { open_daily_trends: () => ({ structuredContent: ready ? done : pending }), get_creative_trends: a => ({ structuredContent: { ...trends({ metrics: a.metrics, since: a.since, until: a.until }), platform: 'amazon_ads', account_id: '3366', subject: a.subject } }) } });
  expect(h.$('.calm h2')!.textContent).toBe('Amazon report in preparation');
  expect(h.$('#plot')).toBeNull();
  expect(h.$('#wait')!.textContent).toBe('Next check in 30 s');
  expect(h.$('h1')!.textContent).toBe('Ad 998877');
  expect(h.$('.crumb')!.textContent).toContain('Amazon Ads');
  await h.fire(30000);
  expect(h.tools('open_daily_trends')[0].params.arguments).toEqual({ ...amazonArgs, reportJobs: { a: 'tok' } });
  expect(h.$('.calm')).not.toBeNull();
  ready = true;
  await h.fire(30000);
  expect(h.$('.calm')).toBeNull();
  expect(h.$$('.kpi .fig').map(e => e.textContent)).toEqual(['$820.00']);
  await h.click('#period');
  expect(h.$('#pop [data-preset="last_90_days"]')).toBeNull();
  await h.click('#pop [data-preset="last_14_days"]');
  expect(h.tools('get_creative_trends')[0].params.arguments).toMatchObject({ platform: 'amazon_ads', adProduct: 'SP', attributionDays: '14', since: utcDay(-14) });
  expect(h.tools('get_creative_trends')[0].params.arguments.reportJobs).toBeUndefined();
});

it('keeps the figures while Amazon prepares a refreshed report, and a newer choice cancels the wait', async () => {
  const pending = (a: any) => ({ structuredContent: { status: 'PENDING', reportPending: true, nextAction: { tool: 'get_creative_trends', args: { ...a, reportJobs: { a: 't' } }, retryAfterSeconds: 30 } } });
  let mode: 'pending' | 'ok' = 'pending';
  const h = await mount({ replies: { get_creative_trends: a => (mode === 'pending' && !a.reportJobs ? pending(a) : { structuredContent: trends({ metrics: a.metrics, since: a.since, until: a.until, scale: 2 }) }) } });
  await h.preset('last_14_days');
  expect(h.$('#status')!.textContent).toContain('Amazon is preparing the report. The figures shown stay until it is complete.');
  expect(h.$$('.kpi .fig').map(e => e.textContent)).toEqual(['$820.00', '4.00×', '2.10%']);
  mode = 'ok';
  await h.preset('last_30_days');
  await h.fire(30000);
  expect(h.tools('get_creative_trends').filter(c => c.params.arguments.reportJobs)).toEqual([]);
  expect(h.$('#period .lbl')!.textContent).toBe('Last 30 days');
});

it("names a platform's own throttling, keeps the figures, waits for nothing and offers Try again", async () => {
  let refused = true;
  const limited = { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'PLATFORM_ERROR', message: 'Meta API error 80004: There have been too many calls to this ad-account. Wait a bit and try again.' } }) }] };
  const h = await mount({ replies: { get_creative_trends: () => (refused ? limited : undefined) } });
  await h.preset('last_14_days');
  expect(h.$('#status .err')!.textContent).toBe('Could not update. The figures shown are unchanged. Meta is limiting requests right now. Try again in a few minutes.');
  expect(h.$$('.kpi .fig').map(e => e.textContent)).toEqual(['$820.00', '4.00×', '2.10%']);
  await h.fireWaits();
  expect(h.tools('get_creative_trends')).toHaveLength(1);
  refused = false;
  await h.click('#try-again');
  expect(h.tools('get_creative_trends')).toHaveLength(2);
  expect(h.tools('get_creative_trends')[1].params.arguments).toEqual(h.tools('get_creative_trends')[0].params.arguments);
  expect(h.$('#period .lbl')!.textContent).toBe('Last 14 days');
  expect(h.$('#status .err')).toBeNull();
});

it('discusses the trends in one short question when the figures are already attached, and asks for no causes', async () => {
  const h = await mount();
  await h.flush();
  expect(h.$('#app')!.getAttribute('data-context-sync')).toBe('attached');
  const ctx = h.method('ui/update-model-context').at(-1).params.structuredContent;
  expect(ctx.daily.keys).toEqual(KEYS);
  expect(ctx.daily.rows).toContainEqual(['2026-08-27', null, null, null, null]);
  await h.click('#discuss');
  const [msg] = h.method('ui/message');
  expect(msg.params.role).toBe('user');
  expect(msg.params.content).toHaveLength(1);
  const short = msg.params.content[0].text as string;
  expect(short).toMatch(/^Describe how the daily trends of “.+” moved from Aug 24 to Aug 30, compared with the previous period, using the figures attached from the card, and what to check next\. /);
  expect(short).toContain(DISPLAY.title);
  expect(short).toContain('Do not attribute changes to causes or to creative fatigue');
  expect(short).not.toMatch(/2026-08-2\d|820\.00|\{/);
  expect(short.length).toBeLessThan(400);
});

it('discusses the trends with exact figures, IDs and dates when no context reached the model', async () => {
  const h = await mount({ capabilities: { serverTools: {}, message: { text: {} } } });
  await h.click('#discuss');
  const [msg] = h.method('ui/message');
  expect(msg.params.role).toBe('user');
  const text = msg.params.content[0].text as string;
  expect(msg.params.content).toHaveLength(1);
  for (const needle of ['120211223344556', 'act_1048', 'Motion Group', '2026-08-24 to 2026-08-30', '2026-08-17 to 2026-08-23', 'Spend (spend): 820.00 USD, previous 730.00 USD, up 12.3%', 'Link CTR (inline_link_click_ctr): 2.1%, previous 2.31%, down 0.21 pp, worse', '2026-08-27, n/a, n/a, n/a, n/a', 'America/New_York']) expect(text).toContain(needle);
  expect(text).toContain('Do not attribute changes to causes or to creative fatigue');
  expect(h.$('#status')!.textContent).toContain('press Send');
  const g = await mount({ host: 'chatgpt', capabilities: CHATGPT, context: 'refuse' });
  await g.click('#discuss');
  const content = g.method('ui/message')[0].params.content;
  expect(content).toHaveLength(2);
  expect(content[0]._meta).toEqual({ 'openai/title': `Daily trends · ${DISPLAY.title}` });
  expect(content[1].text).toMatch(/^Describe how these daily figures moved/);
  expect(g.$('#status')!.textContent).toBe('Sent to ChatGPT.');
});

it('falls back to copyable text when the host cannot send or refuses', async () => {
  const refused = await mount({ message: 'refuse' });
  await refused.click('#discuss');
  expect(refused.$('#fallback')!.hidden).toBe(false);
  expect((refused.$('#fallback-text') as HTMLTextAreaElement).value).toContain('120211223344556');
  const none = await mount({ capabilities: { serverTools: {} } });
  await none.click('#discuss');
  expect(none.method('ui/message')).toEqual([]);
  expect(none.$('#fallback')!.hidden).toBe(false);
});

it('prepares the refresh in the conversation when the host has no server tools', async () => {
  const h = await mount({ capabilities: { message: { text: {} } } });
  await h.preset('last_14_days');
  expect(h.tools()).toEqual([]);
  const text = h.method('ui/message')[0].params.content[0].text as string;
  expect(text).toContain('open_daily_trends');
  expect(JSON.parse(text.slice(text.indexOf('{')))).toEqual({ workspace_id: 'ws_motion', platform: 'meta_ads', account_id: 'act_1048', since: utcDay(-14), until: utcDay(-1), metrics: KEYS, subject: { type: 'ad', ids: ['120211223344556'] }, compare_previous: true });
});

it('shares the applied view as passive model context, and stops when the host declines', async () => {
  const h = await mount();
  const [ctx] = h.method('ui/update-model-context');
  expect(ctx.params.structuredContent).toMatchObject({
    kind: 'getmcpads_daily_trends_context', active: true, title: DISPLAY.title, platform: 'meta_ads', account: { id: 'act_1048', name: 'Motion' },
    workspace: { id: 'ws_motion', name: 'Motion Group' }, subject: { type: 'ad', ids: ['120211223344556'] },
    period: { since: '2026-08-24', until: '2026-08-30' }, comparison: { since: '2026-08-17', until: '2026-08-23' }, currency: 'USD', view: 'chart',
    chart: { key: 'spend' }, inspectedDay: { date: '2026-08-30', value: 140 }, missingDaysAreNotZero: true,
  });
  expect(ctx.params.structuredContent.chart.daily[3]).toEqual(['2026-08-27', null]);
  expect(ctx.params.structuredContent.totals[2]).toEqual({ key: 'inline_link_click_ctr', label: 'Link CTR', format: 'percent', value: 2.1, previous: 2.31, headline: true });
  expect(JSON.stringify(ctx.params)).not.toContain(THUMB);
  await h.click('.tab[data-key="purchase_roas"]');
  expect(h.method('ui/update-model-context').at(-1).params.structuredContent.chart.key).toBe('purchase_roas');
  const g = await mount({ host: 'chatgpt', capabilities: CHATGPT });
  const params = g.method('ui/update-model-context')[0].params;
  expect(params.content).toHaveLength(1);
  expect(params.content[0].annotations).toEqual({ audience: ['assistant'] });
  expect(params.content[0]._meta).toBeUndefined();
  const d = await mount({ context: 'refuse' });
  expect(d.method('ui/update-model-context')).toHaveLength(1);
  await d.click('.tab[data-key="purchase_roas"]');
  expect(d.method('ui/update-model-context')).toHaveLength(1);
  expect(d.$('#app')!.getAttribute('data-context-sync')).toBe('declined');
});

it('offers full screen only when the host does, and asks for it', async () => {
  const h = await mount();
  await h.click('#fullscreen');
  expect(h.method('ui/request-display-mode')[0].params).toEqual({ mode: 'fullscreen' });
  expect(h.doc.documentElement.getAttribute('data-display')).toBe('fullscreen');
  expect(h.$('#fullscreen')!.getAttribute('aria-label')).toBe('Exit full screen');
  const inline = await mount({ hostContext: { availableDisplayModes: ['inline'] } });
  expect(inline.$('#fullscreen')).toBeNull();
});

it('lists the names and IDs of several ads on demand, without inventing a missing name', async () => {
  const ids = ['111', '222', '333'];
  const h = await mount({ payload: dashboard({}, { subject: { type: 'ad', ids }, display: { ...DISPLAY, title: '3 ads', ads: [{ id: '111', name: 'FR_Prospection_V1.mp4' }, { id: '222', name: 'FR_Retargeting_V2' }, { id: '333', name: null }] } }) });
  expect(h.$('h1')!.textContent).toBe('3 ads');
  expect(h.$('#ads')!.hidden).toBe(true);
  await h.click('#ads-toggle');
  expect(h.$('#ads-toggle')!.getAttribute('aria-expanded')).toBe('true');
  expect(h.$$('#ads li').map(li => li.textContent)).toEqual(['FR_Prospection_V1.mp4111', 'FR_Retargeting_V2222', 'Name unavailable333']);
  await h.key('#ads-toggle', 'Escape');
  expect(h.$('#ads')!.hidden).toBe(true);
});

it('shows partial coverage and notes quietly', async () => {
  const h = await mount({ payload: dashboard({}, { coverage: { partial: true, scope: 'Whole-ad metrics for the selected ad IDs' }, warnings: ['The report is truncated; narrow the selected IDs or period before relying on totals.'] }) });
  expect(h.$('#partial')!.hidden).toBe(false);
  expect(h.$('#partial')!.textContent).toContain('Partial report');
  expect(h.$('#notes summary')!.textContent).toBe('Notes (2)');
  expect(h.$('#notes')!.textContent).toContain('The report is truncated');
});

it('says what failed in one sentence when the first result is an error, and never shows an empty chart', async () => {
  const plan = await mount({ payload: null });
  plan.deliver({ method: 'ui/notifications/tool-result', params: { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'PLAN_REQUIRED', message: 'open_daily_trends requires the Team plan.' } }) }] } });
  await plan.flush();
  expect(plan.$('.calm p')!.textContent).toBe("Daily trends are not included in your organisation's current Get MCP Ads plan. Everything else keeps working.");
  expect(plan.$('#plot')).toBeNull();
  const bad = await mount({ payload: null });
  bad.deliver({ method: 'ui/notifications/tool-result', params: { isError: true, content: [{ type: 'text', text: 'Choose 1–90 days for daily trends, or at most 31 days for Amazon.' }] } });
  await bad.flush();
  expect(bad.$('.calm p')!.textContent).toBe('Choose 1 to 90 days for daily trends, or at most 31 days for Amazon.');
  await bad.click('#retry');
  expect(bad.tools('open_daily_trends')[0].params.arguments).toEqual(ARGS);
});

it('ignores messages that do not come from the host', async () => {
  const h = await mount({ payload: null });
  h.w.dispatchEvent(new h.w.MessageEvent('message', { source: null, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: dashboard() } } }));
  await h.flush();
  expect(h.$('.kpi .fig')).toBeNull();
  expect(h.$('#app')!.getAttribute('data-phase')).toBe('waiting');
});

it('ships without dashes, remote code or remote styles, and with one inline script', () => {
  expect(DAILY_TRENDS_APP_HTML).not.toMatch(/[\u2013\u2014]/);
  expect(DAILY_TRENDS_APP_HTML).not.toMatch(/<script[^>]+src=|<link[^>]+href=|@import|url\(\s*["']?https?:|@font-face/i);
  expect(DAILY_TRENDS_APP_HTML).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\(/);
  expect(DAILY_TRENDS_APP_HTML.match(/<script>/g)).toHaveLength(1);
  expect([...DAILY_TRENDS_APP_HTML.matchAll(/https?:\/\/[^\s"')]+/g)].map(m => m[0])).toEqual(['http://www.w3.org/2000/svg']);
});

it('keeps its copy descriptive: no causal claims, no fatigue verdicts, no rhetorical questions', () => {
  const code = DAILY_TRENDS_APP_HTML.replace(/\/\*[\s\S]*?\*\//g, '');
  const strings = [...code.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"/g)].map(m => m[1]).filter(s => /[a-z] [a-z]/i.test(s));
  for (const s of strings) {
    expect(s, s).not.toMatch(/\b(because|caused|due to|driven by|led to|fatigued|is fatiguing|wearing out)\b/i);
    expect(s, s).not.toMatch(/\?\s*$/);
  }
  expect(strings.filter(s => /fatigue/i.test(s))).toEqual(['Do not attribute changes to causes or to creative fatigue: these figures cannot establish either.']);
});
