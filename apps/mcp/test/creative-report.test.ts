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
const DEFINITIONS = [
  { key: 'spend', label: 'Spend', format: 'currency', aggregation: 'sum', category: 'Overview' },
  { key: 'cpa', label: 'Cost per purchase', format: 'currency', aggregation: 'derived', category: 'Results', description: 'Spend divided by purchases.' },
  { key: 'roas', label: 'Purchase ROAS', format: 'ratio', aggregation: 'derived', category: 'Results' },
  { key: 'ctr', label: 'Link CTR', format: 'percent', aggregation: 'derived', category: 'Traffic' },
  { key: 'clicks', label: 'Link clicks', format: 'number', aggregation: 'sum', category: 'Traffic' },
  { key: 'reach', label: 'Reach', format: 'number', aggregation: 'single', category: 'Delivery' },
];
const WEEK: Record<string, Record<string, Record<string, number | null>>> = {
  '2026-09-22': {
    ad_1: { spend: 960, cpa: 20, roas: 4, ctr: 2.1, clicks: 1302, reach: 40000 },
    ad_2: { spend: 880, cpa: null, roas: 3.99, ctr: 2, clicks: 1140, reach: 38000 },
    ad_3: { spend: 840, cpa: 27.1, roas: 3.6, ctr: 1.8, clicks: 900, reach: 33000 },
  },
  '2026-09-15': {
    ad_1: { spend: 800, cpa: 25, roas: 3.2, ctr: 2.1, clicks: 1100, reach: 36000 },
    ad_3: { spend: 900, cpa: 24, roas: 4, ctr: 2, clicks: 950, reach: 30000 },
  },
};
const TOTALS: Record<string, Record<string, number | null>> = {
  '2026-09-22': { spend: 12020, cpa: 22.81, roas: 3.94, ctr: 2, clicks: 15000, reach: null },
  '2026-09-15': { spend: 11000, cpa: 24, roas: 3.5, ctr: 1.9, clicks: 14000, reach: null },
};
const NAMES: Record<string, string> = { ad_1: 'FR / Everyday pair', ad_2: 'FR / City wakes', ad_3: 'FR / Daily 01' };

function report(args: any = {}) {
  const since = args.since ?? '2026-09-22', until = args.until ?? '2026-09-28', metrics = args.metrics ?? ['spend', 'cpa', 'roas'];
  const week = WEEK[since] ?? WEEK['2026-09-22'], totals = TOTALS[since] ?? TOTALS['2026-09-22'];
  const pick = (values: Record<string, number | null>) => Object.fromEntries(metrics.map((key: string) => [key, values[key] ?? null]));
  return {
    title: 'Form Running · Creative performance', platform: 'meta_ads', account_id: 'act_1', currency: 'USD',
    period: { since, until }, metrics, metricDefinitions: DEFINITIONS, totals: args.noTotals ? undefined : pick(totals),
    query: { platform: 'meta_ads', account_id: 'act_1', since, until, metrics, limit: args.limit ?? 9 },
    warnings: [], coverage: { scope: 'Meta ads', partial: false },
    creatives: Object.entries(week).map(([id, values]) => ({
      id, name: NAMES[id], nameSource: 'ad', relatedAds: [{ id, name: NAMES[id] }], adIds: [id], platform: 'meta_ads', kind: 'image',
      thumbnail: THUMB, metrics: pick(values), ads: 1,
    })),
  };
}

const TODAY = Date.parse('2026-09-24T10:00:00Z');

async function mount(options: { payload?: any; capabilities?: Record<string, unknown>; hold?: boolean; reply?: (name: string, args: any) => any } = {}) {
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const calls: any[] = [];
  const held: (() => void)[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let w: any, timerId = 0;
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = {
    postMessage(message: any) {
      calls.push(message);
      if (message.id === undefined) return;
      let result: any = {};
      if (message.method === 'ui/initialize') result = { protocolVersion: '2026-01-26', hostInfo: { name: 'chatgpt', version: '1' }, hostCapabilities: options.capabilities ?? OPENAI, hostContext: { theme: 'light', displayMode: 'fullscreen', availableDisplayModes: ['inline', 'fullscreen'], platform: 'web' } };
      else if (message.method === 'tools/call' && options.reply?.(message.params.name, message.params.arguments)) result = options.reply(message.params.name, message.params.arguments);
      else if (message.method === 'tools/call' && message.params.name === 'get_creative_performance') {
        const data = report(message.params.arguments);
        result = { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
      }
      const answer = () => queueMicrotask(() => deliver({ id: message.id, result }));
      if (options.hold && message.method === 'tools/call') held.push(answer); else answer();
    },
  };
  const dom = new JSDOM(CREATIVE_APP_HTML, {
    runScripts: 'dangerously', url: 'https://sandbox.test', pretendToBeVisual: true, virtualConsole,
    beforeParse(window: any) {
      w = window;
      const Real = window.Date;
      window.Date = class extends Real {
        constructor(...a: any[]) { if (a.length) super(...(a as [])); else super(TODAY); }
        static now() { return TODAY; }
      };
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
  deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: options.payload ?? report() } });
  await flush();
  const doc = w.document as Document;
  const $ = (selector: string) => doc.querySelector(selector) as HTMLElement | null;
  const all = (selector: string) => [...doc.querySelectorAll(selector)] as HTMLElement[];
  const tools = () => calls.filter(c => c.method === 'tools/call');
  const click = async (selector: string) => { const el = $(selector) as HTMLElement; if (!el) throw new Error('missing ' + selector); el.click(); await flush(); };
  const release = async () => { held.splice(0).forEach(answer => answer()); await flush(); };
  return { w, doc, calls, errors, flush, $, all, tools, click, release };
}

const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
const card = (h: any, index: number) => h.all('.tile')[index];
const cells = (h: any, index: number) => [...card(h, index).querySelectorAll('.kpi')] as HTMLElement[];

it('keeps the period, the comparison and the KPIs in hand above the ads, with the account totals', async () => {
  const h = await mount();
  const order = h.all('#app > *').filter(el => !el.hidden).map(el => el.id || el.className);
  expect(order.slice(0, order.indexOf('sheet'))).toEqual(['bar', 'report', 'gallery-tools']);
  expect(text(h.$('#period-label'))).toBe('Sep 22 to 28, 2026');
  expect((h.$('#compare-basis') as HTMLSelectElement).value).toBe('account');
  const scores = h.all('.score');
  expect(scores.map(s => text(s.querySelector('.lbl')))).toEqual(['Spend', 'Cost per purchase', 'Purchase ROAS']);
  expect(scores.map(s => text(s.querySelector('.score-v')))).toEqual(['$12,020', '$22.81', '3.94x']);
  expect(h.$('#kpi-add')).not.toBeNull();
  expect(h.$('#kpi-0')!.getAttribute('aria-label')).toBe('Spend, KPI 1 of 3. Change this KPI');
  expect(h.tools()).toHaveLength(0);
  expect(h.errors).toEqual([]);
});

it('reads each creative against the account: unit costs better low, returns better high, spend never judged', async () => {
  const h = await mount();
  const [spend, cpa, roas] = cells(h, 0);
  expect(spend.querySelector('.d')!.textContent).toBe('');
  expect(cpa.querySelector('.d')!.getAttribute('data-tone')).toBe('good');
  expect(cpa.querySelector('.d .arrow.down')).not.toBeNull();
  expect(text(cpa.querySelector('.d'))).toMatch(/^12%, down 12% against the account, better$/);
  expect(roas.querySelector('.d')!.getAttribute('data-tone')).toBe('good');
  expect(cells(h, 2)[1].querySelector('.d')!.getAttribute('data-tone')).toBe('bad');
  const missing = cells(h, 1)[1];
  expect(text(missing.querySelector('.v'))).toBe('n/a');
  expect(text(missing.querySelector('.d'))).toBe('n/a');
  expect(h.doc.body.textContent).not.toMatch(/[\u2013\u2014]/);
});

it('compares with the previous period of equal length, once, and shows n/a for a creative that was not there', async () => {
  const h = await mount();
  const select = h.$('#compare-basis') as HTMLSelectElement;
  expect(text(select.querySelector('option[value="previous"]'))).toBe('vs Sep 15 to 21');
  select.value = 'previous';
  select.dispatchEvent(new h.w.Event('change'));
  await h.flush();
  const [call] = h.tools();
  expect(call.params.name).toBe('get_creative_performance');
  expect(call.params.arguments).toMatchObject({ platform: 'meta_ads', account_id: 'act_1', since: '2026-09-15', until: '2026-09-21', metrics: ['spend', 'cpa', 'roas'], limit: 60 });
  const [spend, cpa] = h.all('.score');
  expect(spend.querySelector('.d')!.getAttribute('data-tone')).toBe('flat');
  expect(text(spend.querySelector('.d'))).toMatch(/^9\.3%, up 9\.3% against the previous period$/);
  expect(cpa.querySelector('.d')!.getAttribute('data-tone')).toBe('good');
  expect(text(cells(h, 0)[0].querySelector('.d'))).toMatch(/^20%/);
  expect(cells(h, 2)[1].querySelector('.d')!.getAttribute('data-tone')).toBe('bad');
  expect(cells(h, 1).map(cell => text(cell.querySelector('.d')))).toEqual(['n/a', 'n/a', 'n/a']);
  select.value = 'none';
  select.dispatchEvent(new h.w.Event('change'));
  await h.flush();
  expect(h.all('.foot .kpis[data-deltas]')).toHaveLength(0);
  select.value = 'previous';
  select.dispatchEvent(new h.w.Event('change'));
  await h.flush();
  expect(h.tools()).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

it('changes a KPI in one tap from its scorecard, locally when loaded and from the platform when new', async () => {
  const h = await mount({ payload: report({ metrics: ['spend', 'cpa', 'roas', 'ctr'] }) });
  expect(h.all('.score')).toHaveLength(4);
  await h.click('#kpi-3');
  expect(h.$('#kpi-tray')!.hidden).toBe(false);
  expect(h.$('#kpi-3')!.getAttribute('aria-expanded')).toBe('true');
  expect(text(h.$('#kpi-tray-title'))).toBe('Replace Link CTR');
  expect(h.doc.activeElement!.id).toBe('metric-search');
  const search = h.$('#metric-search') as HTMLInputElement;
  search.value = 'click';
  search.dispatchEvent(new h.w.Event('input'));
  await h.flush();
  expect(h.all('.kpi-opt').map(o => text(o.querySelector('.nm')))).toEqual(['Link clicks']);
  expect(search.getAttribute('aria-activedescendant')).toBe(h.all('.kpi-opt')[0].id);
  search.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await h.flush();
  expect(h.tools()).toHaveLength(1);
  expect(h.tools()[0].params.arguments.metrics).toEqual(['spend', 'cpa', 'roas', 'clicks', 'ctr']);
  expect(h.all('.score .lbl').map(text)).toEqual(['Spend', 'Cost per purchase', 'Purchase ROAS', 'Link clicks']);
  expect(h.$('#kpi-tray')!.hidden).toBe(true);
  expect(h.doc.activeElement!.id).toBe('kpi-3');
  await h.click('#kpi-3');
  search.value = 'ctr';
  search.dispatchEvent(new h.w.Event('input'));
  await h.flush();
  (h.all('.kpi-opt')[0] as HTMLElement).click();
  await h.flush();
  expect(h.tools()).toHaveLength(1);
  expect(h.all('.score .lbl').map(text)).toEqual(['Spend', 'Cost per purchase', 'Purchase ROAS', 'Link CTR']);
  await h.click('#kpi-0');
  (h.all('.kpi-opt').find(o => text(o.querySelector('.nm')) === 'Purchase ROAS') as HTMLElement).click();
  await h.flush();
  expect(h.all('.score .lbl').map(text)).toEqual(['Purchase ROAS', 'Cost per purchase', 'Spend', 'Link CTR']);
  expect(text(cells(h, 0)[0].querySelector('.k'))).toBe('Purchase ROAS');
  await h.click('#kpi-3');
  await h.click('#kpi-remove');
  expect(h.all('.score')).toHaveLength(3);
  expect(h.tools()).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

it('adds a KPI from the plus card and closes the tray with Escape, back on the opener', async () => {
  const h = await mount();
  await h.click('#kpi-add');
  expect(text(h.$('#kpi-tray-title'))).toBe('Add a KPI');
  expect(h.all('.kpi-opt').some(o => text(o.querySelector('.nm')) === 'Reach †')).toBe(true);
  expect(h.$('#metric-limit')!.hidden).toBe(false);
  const search = h.$('#metric-search') as HTMLInputElement;
  search.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#kpi-tray')!.hidden).toBe(true);
  expect(h.doc.activeElement!.id).toBe('kpi-add');
  await h.click('#kpi-add');
  (h.all('.kpi-opt').find(o => text(o.querySelector('.nm')) === 'Link CTR') as HTMLElement).click();
  await h.flush();
  expect(h.tools().at(-1).params.arguments.metrics).toEqual(['spend', 'cpa', 'roas', 'ctr']);
  expect(h.all('.score')).toHaveLength(4);
  expect(h.all('.foot .kpis').map(k => k.getAttribute('data-n'))).toEqual(['4', '4', '4']);
  expect(h.errors).toEqual([]);
});

it('changes the period with one tap on a preset, or a custom range on Apply, never a range that ends first', async () => {
  const h = await mount();
  await h.click('#query-toggle');
  expect(h.$('#pop-el')!.getAttribute('role')).toBe('dialog');
  expect(h.$('#query-toggle')!.getAttribute('aria-expanded')).toBe('true');
  const presets = h.all('#pop [data-preset]');
  expect(presets.map(text)).toEqual(expect.arrayContaining(['Yesterday', 'Last 7 days', 'Last 14 days', 'Last 30 days', 'Last month']));
  expect(text(h.$('#cal-since'))).toBe('From' + text(h.$('#cal-since .ev')));
  const day = (offset: number) => { const d = new h.w.Date(); d.setDate(d.getDate() + offset); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  presets.find(p => text(p) === 'Last 14 days')!.click();
  await h.flush();
  expect(h.tools().at(-1).params.arguments).toMatchObject({ since: day(-14), until: day(-1), metrics: ['spend', 'cpa', 'roas'] });
  expect(h.$('#pop')!.children.length).toBe(0);
  expect(h.doc.activeElement!.id).toBe('query-toggle');
  await h.click('#query-toggle');
  const before = h.tools().length;
  await h.click('.cal-day[data-iso="2026-09-15"]');
  expect(h.$('#cal-until')!.getAttribute('aria-pressed')).toBe('true');
  await h.click('.cal-day[data-iso="2026-09-21"]');
  expect(text(h.$('#cal-sum'))).toMatch(/^7 days/);
  expect(h.tools()).toHaveLength(before);
  await h.click('#cal-apply');
  expect(h.tools().at(-1).params.arguments).toMatchObject({ since: '2026-09-15', until: '2026-09-21' });
  expect(text(h.$('#period-label'))).toBe('Sep 15 to 21, 2026');
  await h.click('#query-toggle');
  await h.click('.cal-day[data-iso="2026-09-20"]');
  await h.click('.cal-day[data-iso="2026-09-12"]');
  expect(text(h.$('#cal-since .ev'))).toMatch(/12/);
  expect(text(h.$('#cal-until .ev'))).toMatch(/21/);
  expect(text(h.$('#cal-sum'))).toMatch(/^10 days/);
  h.$('.cal-day[tabindex="0"]')!.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#pop')!.children.length).toBe(0);
  expect(h.doc.activeElement!.id).toBe('query-toggle');
  expect(h.errors).toEqual([]);
});

it('keeps the report on screen and its controls quiet while the platform answers', async () => {
  const h = await mount({ hold: true });
  await h.click('#query-toggle');
  h.all('#pop [data-preset]').find(p => text(p) === 'Last 30 days')!.click();
  await h.flush();
  expect(h.$('#app')!.dataset.busy).toBe('true');
  expect((h.$('#kpi-0') as HTMLButtonElement).disabled).toBe(true);
  expect(h.all('.tile')).toHaveLength(3);
  await h.release();
  expect(h.$('#app')!.dataset.busy).toBe('false');
  expect((h.$('#kpi-0') as HTMLButtonElement).disabled).toBe(false);
});

it('reads the same report as a table: account first, sortable headers, selection shared with the cards', async () => {
  const h = await mount();
  await h.click('#view-table');
  expect(h.$('#view-table')!.getAttribute('aria-pressed')).toBe('true');
  expect(h.all('.tile')).toHaveLength(0);
  const rows = h.all('.rtable tbody tr');
  expect(text(rows[0].querySelector('th'))).toMatch(/^All reported ads/);
  expect(rows.slice(1).map(row => row.dataset.id)).toEqual(['ad_1', 'ad_2', 'ad_3']);
  expect(h.$('.rtable th[aria-sort]')!.dataset.key).toBe('spend');
  const cpa = () => h.all('.rtable th[data-key]').find(th => th.dataset.key === 'cpa')!;
  (cpa().querySelector('button') as HTMLElement).click();
  await h.flush();
  expect(cpa().getAttribute('aria-sort')).toBe('ascending');
  expect(h.all('.rtable tbody tr').slice(1).map(row => row.dataset.id)).toEqual(['ad_1', 'ad_3', 'ad_2']);
  (cpa().querySelector('button') as HTMLElement).click();
  await h.flush();
  expect(cpa().getAttribute('aria-sort')).toBe('descending');
  expect(h.all('.rtable tbody tr').slice(1).map(row => row.dataset.id)).toEqual(['ad_3', 'ad_1', 'ad_2']);
  (h.all('.row-pick')[0] as HTMLElement).click();
  await h.flush();
  expect(h.$('#selection')!.hidden).toBe(false);
  await h.click('#view-performance');
  expect(h.all('.tile')).toHaveLength(3);
  expect(h.all('.compare-toggle[aria-pressed="true"]')).toHaveLength(1);
  expect(h.tools()).toHaveLength(0);
  expect(h.errors).toEqual([]);
});

it('sorts the cards by any KPI and turns the order round to surface the worst', async () => {
  const h = await mount();
  const names = () => h.all('.tile .foot .nm').map(text);
  expect(names()).toEqual(['FR / Everyday pair', 'FR / City wakes', 'FR / Daily 01']);
  const sort = h.$('#sort-metric') as HTMLSelectElement;
  sort.value = 'roas';
  sort.dispatchEvent(new h.w.Event('change'));
  await h.flush();
  expect(names()).toEqual(['FR / Everyday pair', 'FR / City wakes', 'FR / Daily 01']);
  expect(h.$('#sort-dir')!.getAttribute('aria-label')).toBe('Highest first. Reverse the order');
  await h.click('#sort-dir');
  expect(names()).toEqual(['FR / Daily 01', 'FR / City wakes', 'FR / Everyday pair']);
  expect(h.$('#sort-dir')!.getAttribute('aria-label')).toBe('Lowest first. Reverse the order');
});

it('shows scorecards without totals for sources that cannot total, and offers no account comparison', async () => {
  const h = await mount({ payload: report({ noTotals: true }) });
  expect(h.all('.score-v')).toHaveLength(0);
  expect(h.all('.score .lbl').map(text)).toEqual(['Spend', 'Cost per purchase', 'Purchase ROAS']);
  const select = h.$('#compare-basis') as HTMLSelectElement;
  expect(select.value).toBe('none');
  expect((select.querySelector('option[value="account"]') as HTMLOptionElement).disabled).toBe(true);
  expect(h.all('.foot .kpis[data-deltas]')).toHaveLength(0);
});

it('hands the totals and the comparison to the model context, and analysis still ends with the hold', async () => {
  const h = await mount();
  const select = h.$('#compare-basis') as HTMLSelectElement;
  select.value = 'previous';
  select.dispatchEvent(new h.w.Event('change'));
  await h.flush();
  (h.all('.card-actions .ghost')[0] as HTMLElement).click();
  await h.flush();
  const message = h.calls.filter(c => c.method === 'ui/message').at(-1);
  expect(message.params.content.at(-1).text.endsWith('Do not change anything yet.')).toBe(true);
  const contexts = h.calls.filter(c => c.method === 'ui/update-model-context');
  const snapshot = contexts.at(-1).params.structuredContent;
  expect(snapshot.applied.totals).toEqual({ spend: 12020, cpa: 22.81, roas: 3.94 });
  expect(snapshot.applied.comparison).toMatchObject({ basis: 'previous_period', period: { since: '2026-09-15', until: '2026-09-21' }, status: 'ready' });
  expect(snapshot.visibleCreatives.find((c: any) => c.id === 'ad_2').previousMetrics).toBeNull();
  expect(snapshot.visibleCreatives.find((c: any) => c.id === 'ad_1').previousMetrics).toEqual({ spend: 800, cpa: 25, roas: 3.2 });
});

const keydown = async (h: any, el: Element, key: string) => { el.dispatchEvent(new h.w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await h.flush(); };

it('never shows a native select or date field: each is the cockpit menu or period picker over a hidden value', async () => {
  const h = await mount();
  for (const select of h.all('select')) expect(select.closest('.native')).not.toBeNull();
  for (const input of h.all('input[type="date"]')) expect(input.closest('.native')).not.toBeNull();
  const menu = h.$('#compare-basis-menu')!;
  expect(menu.getAttribute('aria-haspopup')).toBe('listbox');
  expect(menu.getAttribute('aria-label')).toBe('Compare with: vs account');
  menu.focus();
  await keydown(h, menu, 'ArrowDown');
  const list = h.$('#pop-list')!;
  expect(h.doc.activeElement).toBe(list);
  expect(h.all('#pop-list [role="option"]').map(text)).toEqual(['vs account', 'vs Sep 15 to 21', 'No comparison']);
  await keydown(h, list, 'n');
  expect(list.getAttribute('aria-activedescendant')).toBe('pop-opt-2');
  await keydown(h, list, 'Enter');
  expect((h.$('#compare-basis') as HTMLSelectElement).value).toBe('none');
  expect(text(h.$('#compare-basis-menu .lbl'))).toBe('No comparison');
  expect(h.doc.activeElement!.id).toBe('compare-basis-menu');
  const sort = h.$('#sort-metric-menu')!;
  await h.click('#sort-metric-menu');
  await h.click('#pop [data-value="roas"]');
  expect(text(h.$('#sort-metric-menu .lbl'))).toBe('Purchase ROAS');
  expect(sort.isConnected || h.$('#sort-metric-menu')).toBeTruthy();
  expect(h.tools()).toHaveLength(0);
  expect(h.errors).toEqual([]);
});

it('shows every chosen KPI on every card, six at most, in rows the cards share', async () => {
  const h = await mount({ payload: report({ metrics: ['spend', 'cpa', 'roas', 'ctr', 'clicks', 'reach'] }) });
  expect(h.all('.score')).toHaveLength(6);
  expect(h.$('#kpi-add')).toBeNull();
  for (let i = 0; i < 3; i++) {
    expect(cells(h, i).map(c => text(c.querySelector('.k')))).toEqual(['Spend', 'Cost per purchase', 'Purchase ROAS', 'Link CTR', 'Link clicks', 'Reach']);
    expect(card(h, i).querySelector('.kpis')!.getAttribute('data-n')).toBe('6');
  }
  await h.click('#view-table');
  expect(h.all('.rtable thead th[data-key]')).toHaveLength(6);
  expect(h.errors).toEqual([]);
});

it('leaves out a KPI the source does not report, and says so once in its own words', async () => {
  const payload = { ...report({ metrics: ['spend', 'cpa'] }), unavailableMetrics: ['roas'], warnings: ['Not reported for this source: roas.'], metricDefinitions: DEFINITIONS.filter(d => d.key !== 'roas') };
  const h = await mount({ payload });
  expect(h.all('.score .lbl').map(text)).toEqual(['Spend', 'Cost per purchase']);
  const notes = text(h.$('#coverage-body'));
  expect(notes).toContain('Not reported for this source: ROAS.');
  expect(notes).not.toContain('roas.');
  await h.click('#kpi-add');
  expect(h.all('#kpi-list .kpi-opt').map(o => text(o.querySelector('.nm')))).not.toContain('ROAS');
  expect(h.errors).toEqual([]);
});

it("never shows a tool's raw error text: one plain sentence for what went wrong", async () => {
  const raw = (message: string, code = '') => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code, message } }) }, { type: 'text', text: 'Workspace: Demo (bb55). Use workspace_id=bb55 for follow-up calls.' }] });
  const h = await mount({ reply: (name, args) => {
    if (name === 'list_creative_views') return raw('list_creative_views needs the Pro plan. Review plans at app.example.com/dashboard/plan.', 'PLAN_REQUIRED');
    if (name === 'get_creative_performance' && args.since === '2026-09-15') return raw('Meta API error 17: User request limit reached. Use workspace_id=bb55 and retry meta_get_insights.');
    return null;
  } });
  await h.click('#views-toggle');
  const status = text(h.$('#views-status'));
  expect(status).toBe("Could not refresh saved views. This is not included in your organisation's current Get MCP Ads plan. Everything else keeps working.");
  await h.click('#compare-basis-menu');
  await h.click('#pop [data-value="previous"]');
  const shown = h.$('#app')!.textContent!;
  expect(shown).toContain('The previous period could not be loaded, so changes show n/a. The platform is limiting requests right now. Try again in a few minutes.');
  expect(shown).not.toMatch(/workspace_id|meta_get_insights|dashboard\/plan|API error 17/);
  expect(h.errors).toEqual([]);
});

it('asks for a review in the conversation in one sentence, with no form in the panel', async () => {
  const h = await mount({ reply: name => name === 'list_creative_reviews' ? { structuredContent: { reviews: [] } } : name === 'list_creative_views' ? { structuredContent: { views: [] } } : null });
  await h.click('#views-toggle');
  expect(h.$('#views-panel form, #views-panel textarea, #review-dates')).toBeNull();
  expect(text(h.$('#views-panel'))).not.toMatch(/Client context/);
  await h.click('#review-new');
  const message = h.calls.filter(c => c.method === 'ui/message').at(-1);
  expect(message.params.content[0].text).toMatch(/^Create a creative review of this account's top creatives for Sep 22 to 28, 2026\./);
  expect(h.tools().filter(c => c.params.name === 'create_creative_review')).toHaveLength(0);
  expect(h.errors).toEqual([]);
});

it('says in one sentence why a new period did not load, keeps the report, and retries the same request', async () => {
  let fail = true;
  const h = await mount({ reply: (name, args) => {
    if (name === 'get_creative_performance' && fail) return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: '', message: 'Meta API error 17: User request limit reached. Use workspace_id=bb55 and retry meta_get_insights.' } }) }] };
    return null;
  } });
  const before = h.all('.card').length;
  await h.click('#query-toggle');
  await h.click('#presets [data-preset="last_14_days"]');
  const notice = h.$('#action-notice')!;
  expect(notice.hidden).toBe(false);
  expect(text(notice.querySelector('.notice-text'))).toBe('The platform is limiting requests right now. Try again in a few minutes. The report still shows the period and KPIs you had.');
  expect(h.$('#prompt-fallback')!.hidden).toBe(true);
  expect(h.$('#app')!.textContent).not.toMatch(/workspace_id|meta_get_insights|API error 17|"since"/);
  expect(h.all('.card')).toHaveLength(before);
  const asked = h.tools().at(-1).params.arguments;
  fail = false;
  await h.click('#notice-retry');
  expect(h.tools().at(-1).params.arguments).toEqual(asked);
  expect(h.$('#action-notice')!.hidden).toBe(true);
  expect(h.errors).toEqual([]);
});

it('offers no Retry where waiting cannot help: a plan refusal reads plainly, with no upsell', async () => {
  const h = await mount({ reply: name => name === 'get_creative_performance' ? { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'PLAN_REQUIRED', message: 'get_creative_performance needs the Pro plan. Upgrade at app.example.com/dashboard/plan.' } }) }] } : null });
  await h.click('#query-toggle');
  await h.click('#presets [data-preset="last_14_days"]');
  expect(text(h.$('#action-notice'))).toBe("This is not included in your organisation's current Get MCP Ads plan. Everything else keeps working. The report still shows the period and KPIs you had.");
  expect(h.$('#notice-retry')).toBeNull();
  expect(h.$('#app')!.textContent).not.toMatch(/Upgrade|dashboard\/plan|Pro plan/);
  expect(h.errors).toEqual([]);
});
