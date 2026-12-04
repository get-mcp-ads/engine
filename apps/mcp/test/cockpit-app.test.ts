import { afterEach, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { COCKPIT_APP_HTML } from '../src/cockpit-app-markup';
import { COCKPIT_ICON_SVG, PANEL_ICON_SVG } from '../src/cockpit-icons';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

const LOGO = 'https://app.example.com/home/assets/meta.svg';
const THUMB = 'https://scontent.xx.fbcdn.net/v/t45/creative-1.jpg';

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'getmcpads_cockpit', version: 1, mode: 'cockpit', generatedAt: '2026-09-29T08:00:00Z', route: 'overview',
    plan: { id: 'team', label: 'Team', writes: true, alerts: true },
    settings: { default_workspace: 'Acme Group', default_period: 'Last 7 days', kpi_focus: 'Performance: spend, results, CPA', compare_previous: true, kpiMetrics: ['spend', 'conversions', 'cpa'], comparePrevious: true },
    period: { key: 'last_7_days', label: 'Last 7 days', since: '2026-09-22', until: '2026-09-28', previous: { since: '2026-09-15', until: '2026-09-21' } },
    periods: [{ key: 'last_7_days', label: 'Last 7 days' }, { key: 'last_30_days', label: 'Last 30 days' }],
    workspaces: [
      { id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [
        { platform: 'meta_ads', platformLabel: 'Meta', logoUrl: LOGO, accountId: 'act_1', name: 'Acme FR', currency: 'EUR', snapshot: true },
        { platform: 'snapchat_ads', platformLabel: 'Snapchat', logoUrl: 'https://app.example.com/home/assets/snapchat.svg', accountId: 'snap_9', name: 'Acme Snap', currency: 'EUR', snapshot: false },
      ] },
      { id: 'ws_globex', name: 'Globex', permission: 'read', isDefault: false, accounts: [
        { platform: 'tiktok_ads', platformLabel: 'TikTok', logoUrl: 'https://app.example.com/home/assets/tiktok.svg', accountId: '7001', name: 'Globex US', currency: 'USD', snapshot: true },
      ] },
    ],
    selectedWorkspaceId: 'ws_acme',
    alerts: { entitled: true, active: 3, limit: 25, recent: [
      { id: 'inc_2', alertId: 'rule_cpa', name: 'CPA guard', kind: 'triggered', state: 'active', workspaceId: 'ws_acme', platform: 'meta_ads', platformLabel: 'Meta', accountId: 'act_1', metric: 'cpa', condition: 'CPA above 40 · last 7 complete days · account act_1', value: 47.2, threshold: 40, currency: 'EUR', at: '2026-09-29T06:00:00Z', url: 'https://app.example.com/dashboard/alerts/rule_cpa/open' },
      { id: 'inc_1', alertId: 'rule_cpa', name: 'CPA guard', kind: 'resolved', state: 'active', workspaceId: 'ws_acme', platform: 'meta_ads', platformLabel: 'Meta', accountId: 'act_1', metric: 'cpa', condition: 'CPA above 40', value: 38, threshold: 40, currency: 'EUR', at: '2026-09-27T06:00:00Z', url: 'https://app.example.com/dashboard/alerts/rule_cpa/open' },
    ] },
    automations: [{ id: 'sub_1', event: 'alert.triggered', arguments: { alert_id: 'rule_cpa' }, createdAt: '2026-09-20T10:00:00Z', refreshBefore: '2026-10-04T10:00:00Z', active: true, lastDeliveryAt: '2026-09-29T06:01:00Z', lastError: null }],
    launches: [{ id: 'launch_1', title: 'Autumn launch', status: 'needs_attention', workspaceId: 'ws_acme', platforms: ['meta_ads'], succeededSteps: 7, totalSteps: 9, updatedAt: '2026-09-28T18:00:00Z' }],
    exports: [{ id: 'exp_1', title: 'Weekly ROAS', state: 'active', lastRun: 'failed', lastRunAt: '2026-09-29T05:00:00Z', nextRunAt: '2026-09-29T09:00:00Z', error: 'Spreadsheet not found', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/abc', workspaceId: 'ws_acme' }],
    reviews: [{ id: 'rev_1', type: 'business', title: 'September review', period: { since: '2026-09-01', until: '2026-09-28' }, workspaceId: 'ws_acme', createdAt: '2026-09-28T12:00:00Z', openTool: 'open_business_review' }],
    links: { dashboard: 'https://app.example.com/dashboard', sources: 'https://app.example.com/dashboard/sources', alerts: 'https://app.example.com/dashboard/alerts' },
    ...overrides,
  };
}

const PRICING_LEAK = { pricingUrl: 'https://www.example.com/pricing', links: { ...snapshot().links, plan: 'https://app.example.com/dashboard/plan' } };

const metric = (key: string, label: string, format: string, current: number | null, previous: number | null) => ({
  key, label, format, definition: `${label} as reported by Meta.`, current, previous,
  relativePercent: current === null || previous === null || previous === 0 ? null : (current - previous) / Math.abs(previous) * 100,
});
const accountSnapshot = () => ({
  supported: true, platform: 'meta_ads', platformLabel: 'Meta', logoUrl: LOGO, accountId: 'act_1', accountName: 'Acme FR', workspaceId: 'ws_acme',
  status: 'ready', currency: 'EUR', timezone: 'Europe/Paris',
  period: { since: '2026-09-22', until: '2026-09-28' }, previous: { since: '2026-09-15', until: '2026-09-21' },
  metrics: [metric('spend', 'Spend', 'currency', 1240.5, 1100), metric('impressions', 'Impressions', 'number', 90000, 85000), metric('clicks', 'Clicks', 'number', 2100, 2300),
    metric('conversions', 'Conversions', 'number', 45, 50), metric('ctr', 'CTR', 'percent', 2.33, 2.7), metric('cpa', 'CPA', 'currency', 27.57, 22)],
  breakdown: { dimension: 'Campaign', partial: false, rows: [
    { id: 'c_brand', name: 'Brand FR', budget: { amount: 80, period: 'daily', from: 'self' }, current: { spend: 512.3, conversions: 12, cpa: 42.69, impressions: 30000, clicks: 700, ctr: 2.33 }, previous: { spend: 474, conversions: 15, cpa: 31.6, impressions: 29000, clicks: 800, ctr: 2.76 } },
    { id: 'c_prosp', name: 'Prospecting', budget: { amount: 120, period: 'daily', from: 'self' }, current: { spend: 600, conversions: 30, cpa: 20, impressions: 50000, clicks: 1200, ctr: 2.4 }, previous: { spend: 500, conversions: 30, cpa: 16.67, impressions: 48000, clicks: 1300, ctr: 2.7 } },
    { id: 'c_retarg', name: 'Retargeting', budget: null, current: { spend: 128.2, conversions: 3, cpa: null, impressions: 10000, clicks: 200, ctr: 2 }, previous: null },
  ] },
  findings: [{ title: 'CPA rose 25%', detail: 'Conversions fell while spend rose.' }], warnings: ['Meta attribution: 7-day click, 1-day view.'], attribution: 'Native Meta attribution.', error: null,
});
const gallery = () => ({
  displayMode: 'gallery', platform: 'meta_ads', account_id: 'act_1', count: 2,
  creatives: [
    { id: 'cr_1', platform: 'meta_ads', kind: 'image', name: 'Summer UGC', thumbnail: THUMB, relatedAds: [{ id: 'ad_11', name: 'Summer UGC A' }] },
    { id: 'cr_2', platform: 'meta_ads', kind: 'video', name: 'Unboxing 15s', thumbnail: 'http://insecure.example.com/cover.jpg', relatedAds: [{ id: 'ad_12', name: null }] },
  ],
});

const ENTITY_METRICS = [['spend', 'Spend', 'currency'], ['impressions', 'Impressions', 'number'], ['clicks', 'Clicks', 'number'], ['conversions', 'Conversions', 'number'], ['ctr', 'CTR', 'percent'], ['cpa', 'CPA', 'currency'], ['roas', 'ROAS', 'ratio']].map(([key, label, format]) => ({ key, label, format }));
const nulls = () => Object.fromEntries(ENTITY_METRICS.map(m => [m.key, null]));
const vals = (spend: number, conversions: number) => ({ spend, impressions: spend * 60, clicks: spend * 1.5, conversions, ctr: 2.5, cpa: conversions ? spend / conversions : null, roas: 2.1 });
const ENTITY_ROWS: Record<string, any[]> = {
  adset: [
    { id: 's_1', name: 'Brand FR / Broad', campaignId: 'c_brand', campaignName: 'Brand FR', adsetId: null, adsetName: null, budget: { amount: 50, period: 'daily', from: 'self' }, current: vals(300, 8), previous: vals(280, 9) },
    { id: 's_2', name: 'Brand FR / Retargeting', campaignId: 'c_brand', campaignName: 'Brand FR', adsetId: null, adsetName: null, budget: { amount: 30, period: 'daily', from: 'self' }, current: vals(212.3, 4), previous: nulls() },
    { id: 's_3', name: 'Prospecting / Lookalike', campaignId: 'c_prosp', campaignName: 'Prospecting', adsetId: null, adsetName: null, budget: { amount: 120, period: 'daily', from: 'campaign' }, current: vals(600, 30), previous: vals(500, 30) },
  ],
  ad: [
    { id: 'ad_11', name: 'Summer UGC A', campaignId: 'c_brand', campaignName: 'Brand FR', adsetId: 's_1', adsetName: 'Brand FR / Broad', current: vals(200, 5), previous: vals(190, 6) },
    { id: 'ad_12', name: 'Unboxing 15s', campaignId: 'c_brand', campaignName: 'Brand FR', adsetId: 's_1', adsetName: 'Brand FR / Broad', current: vals(100, 3), previous: vals(90, 3) },
    { id: 'ad_31', name: 'Lookalike static', campaignId: 'c_prosp', campaignName: 'Prospecting', adsetId: 's_3', adsetName: 'Prospecting / Lookalike', current: vals(600, 30), previous: vals(500, 30) },
  ],
};
const entities = (args: any, o: Record<string, unknown> = {}) => {
  const rows = (ENTITY_ROWS[args.level] ?? []).filter(r => (!args.campaign_ids || args.campaign_ids.includes(r.campaignId)) && (!args.adset_ids || args.adset_ids.includes(r.adsetId)));
  return { supported: true, platform: args.platform, platformLabel: 'Meta', accountId: args.account_id, level: args.level, levelLabel: { campaign: 'Campaigns', adset: 'Ad sets', ad: 'Ads' }[args.level as string],
    labels: { campaign: 'Campaigns', adset: 'Ad sets', ad: 'Ads' }, period: { since: '2026-09-22', until: '2026-09-28' }, previous: { since: '2026-09-15', until: '2026-09-21' },
    metrics: ENTITY_METRICS, rows, total: rows.length, partial: false, warnings: [], workspaceId: 'ws_acme', ...o };
};
const DEFINITIONS = [...ENTITY_METRICS.map(m => ({ ...m, aggregation: ['spend', 'impressions', 'clicks', 'conversions'].includes(m.key) ? 'sum' : 'derived', category: 'Overview' })),
  { key: 'cpc', label: 'CPC', format: 'currency', aggregation: 'derived', category: 'Overview' }, { key: 'cpm', label: 'CPM', format: 'currency', aggregation: 'derived', category: 'Overview' },
  { key: 'hookRate', label: 'Hook rate', format: 'percent', aggregation: 'derived', category: 'Video', description: '3-second views per impression.' }];
const CREATIVES = [
  { id: 'cr_1', platform: 'meta_ads', kind: 'image', name: 'Summer UGC', thumbnail: THUMB, adIds: ['ad_11'], relatedAds: [{ id: 'ad_11', name: 'Summer UGC A' }], metrics: { spend: 400, conversions: 10, cpa: 40, ctr: 2, roas: 1.8, impressions: 20000, clicks: 400, cpc: 1, cpm: 20, hookRate: 30 } },
  { id: 'cr_2', platform: 'meta_ads', kind: 'video', name: 'Unboxing 15s', thumbnail: 'http://insecure.example.com/cover.jpg', videoId: 'v_12', adIds: ['ad_12'], relatedAds: [{ id: 'ad_12', name: null }], metrics: { spend: 300, conversions: 12, cpa: 25, ctr: 3, roas: 2.6, impressions: 15000, clicks: 450, cpc: 0.67, cpm: 20, hookRate: 25 } },
  ...Array.from({ length: 32 }, (_, i) => ({ id: `cr_f${i}`, platform: 'meta_ads', kind: 'image', name: `Filler ${i}`, thumbnail: `https://scontent.xx.fbcdn.net/v/f${i}.jpg`, adIds: [`ad_f${i}`], relatedAds: [{ id: `ad_f${i}`, name: `Filler ad ${i}` }], metrics: { spend: 100 - i, conversions: 2, cpa: (100 - i) / 2, ctr: 1.5, roas: 1.2, impressions: 5000, clicks: 75, cpc: 1.3, cpm: 20, hookRate: 20 } })),
];
const performance = (args: any) => {
  const offset = args.offset ?? 0, limit = args.limit ?? 24, page = CREATIVES.slice(offset, offset + limit), next = offset + limit < CREATIVES.length ? offset + limit : null;
  const pick = (m: any) => Object.fromEntries((args.metrics as string[]).map(k => [k, typeof m[k] === 'number' ? m[k] : null]));
  return { displayMode: 'performance', platform: args.platform, account_id: args.account_id, currency: 'EUR', period: { since: args.since, until: args.until }, metrics: args.metrics, metricDefinitions: DEFINITIONS,
    totals: pick({ spend: 5000, conversions: 180, cpa: 27.78, ctr: 2.2, roas: 1.9, impressions: 300000, clicks: 6600, cpc: 0.76, cpm: 16.7, hookRate: 26 }),
    creatives: page.map(c => ({ ...c, metrics: pick(c.metrics) })), page: { offset, limit, returned: page.length, nextOffset: next, hasMore: next !== null }, warnings: [], coverage: { partial: false } };
};
const utcDay = (offset: number) => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + offset)).toISOString().slice(0, 10); };

type Options = {
  payload?: any;
  capabilities?: Record<string, unknown>;
  hostContext?: Record<string, unknown>;
  replies?: Record<string, (args: any) => any>;
  hostName?: string;
  grants?: string[];
};
const OPENAI_HOST = {
  serverTools: {}, openLinks: {}, message: { text: {} },
  updateModelContext: { text: {}, image: {}, resourceLink: {}, resource: {}, structuredContent: {} },
  experimental: { 'openai/modelContext': {}, 'openai/message': {} },
};

const current = (x: any) => x.$('.bar-link[aria-current="page"]')?.getAttribute('data-route') ?? 'overview';
const page = (x: any) => x.$('#page-title')?.textContent === 'Alerts and Sheets exports' ? 'runs' : current(x);
const cardTitles = (x: any) => [...x.doc.querySelectorAll('#main .att-card .att-title')].map((el: any) => el.lastChild.textContent);

async function mount(options: Options = {}) {
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const calls: any[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let w: any, timerId = 0, updateId = 0;
  const replies: Record<string, (args: any) => any> = {
    get_account_snapshot: () => ({ structuredContent: accountSnapshot() }),
    get_creative_gallery: () => ({ structuredContent: gallery() }),
    get_account_entities: args => ({ structuredContent: entities(args) }),
    get_creative_performance: args => ({ structuredContent: performance(args) }),
    open_ads_cockpit: args => ({ structuredContent: snapshot({ period: { key: args.period, label: 'Last 30 days', since: '2026-08-30', until: '2026-09-28', previous: { since: '2026-07-31', until: '2026-08-29' } } }) }),
    open_ads_panel: args => ({ structuredContent: snapshot({ mode: 'panel', focus: { platform: args.platform, accountId: args.account_id }, period: { key: args.period, label: 'Last 30 days', since: '2026-08-30', until: '2026-09-28', previous: { since: '2026-07-31', until: '2026-08-29' } } }) }),
    update_plugin_settings: () => ({ structuredContent: { values: {} } }),
    ...options.replies,
  };
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = {
    postMessage(message: any) {
      calls.push(message);
      if (message.id === undefined) return;
      let result: any;
      if (message.method === 'ui/initialize') result = { protocolVersion: '2026-01-26', hostInfo: { name: options.hostName ?? 'chatgpt', version: '1' }, hostCapabilities: options.capabilities ?? OPENAI_HOST, hostContext: { theme: 'light', locale: 'en-US', displayMode: 'fullscreen', availableDisplayModes: ['inline', 'fullscreen'], ...options.hostContext } };
      else if (message.method === 'tools/call') {
        const reply = replies[message.params.name]; if (!reply) return;
        try { result = reply(message.params.arguments); } catch (error) { queueMicrotask(() => deliver({ id: message.id, error: { code: -32000, message: (error as Error).message } })); return; }
      }
      else if (message.method === 'ui/update-model-context') result = { _meta: { 'openai/modelContext': { updateId: `u${++updateId}` } } };
      else if (message.method === 'ui/request-display-mode') {
        if (options.grants && !options.grants.includes(message.params.mode)) { queueMicrotask(() => deliver({ id: message.id, error: { code: -32602, message: 'Unsupported display mode' } })); return; }
        result = { mode: message.params.mode };
      }
      else result = {};
      queueMicrotask(() => deliver({ id: message.id, result }));
    },
  };
  const dom = new JSDOM(COCKPIT_APP_HTML, {
    runScripts: 'dangerously', url: 'https://sandbox.test', pretendToBeVisual: true, virtualConsole,
    beforeParse(window: any) {
      w = window;
      Object.defineProperty(window, 'parent', { value: host });
      window.setTimeout = (fn: () => void, ms = 0) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; };
      window.clearTimeout = (id: number) => { timers.delete(id); };
      window.ResizeObserver = class { observe() {} };
      window.HTMLMediaElement.prototype.play = () => Promise.resolve();
      window.HTMLMediaElement.prototype.pause = () => {};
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
  await settle();
  const notify = (payload: any) => deliver({ method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text: 'Ads cockpit opened.' }], structuredContent: payload } });
  if (options.payload !== null) notify(options.payload ?? snapshot());
  await flush();
  const doc = w.document as Document;
  const $ = (selector: string) => doc.querySelector(selector) as HTMLElement | null;
  const byKey = (key: string) => [...doc.querySelectorAll<HTMLInputElement>('input[data-sel-key]')].find(el => el.dataset.selKey === key)!;
  const method = (name: string) => calls.filter(c => c.method === name);
  const tools = (name?: string) => method('tools/call').filter(c => !name || c.params.name === name);
  const lastContext = () => method('ui/update-model-context').at(-1)?.params;
  const expire = async () => { for (const [id, timer] of [...timers.entries()]) { timers.delete(id); timer.fn(); } await flush(); };
  const fire = async (ms: number) => { for (const [id, timer] of [...timers.entries()]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } await flush(); };
  const pending = (ms: number) => [...timers.values()].filter(timer => timer.ms === ms).length;
  const click = async (selector: string) => { const el = $(selector); if (!el) throw new Error(`missing ${selector}`); el.click(); await flush(); };
  const tab = (name: string) => click(`[data-tab="${name}"]`);
  return { tab, w, doc, calls, errors, deliver, notify, settle, flush, expire, fire, pending, click, $, byKey, method, tools, lastContext, replies };
}

it('completes the ui/initialize handshake before anything else', async () => {
  const h = await mount();
  expect(h.calls[0].method).toBe('ui/initialize');
  expect(h.calls[0].params).toMatchObject({ protocolVersion: '2026-01-26', appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] } });
  const initialized = h.calls.findIndex(c => c.method === 'ui/notifications/initialized');
  expect(initialized).toBeGreaterThan(0);
  expect(h.calls.slice(0, initialized).every(c => c.method === 'ui/initialize')).toBe(true);
  expect(h.errors).toEqual([]);
});

it('renders the first snapshot from the tool result without calling the cockpit tool again', async () => {
  const h = await mount();
  expect(h.tools('open_ads_cockpit')).toEqual([]);
  expect(h.$('#main')!.getAttribute('aria-busy')).toBe('false');
  expect(cardTitles(h)).toEqual(['Weekly ROAS', 'CPA guard', 'Autumn launch']);
  expect([...h.doc.querySelectorAll('nav button')]).toHaveLength(0);
  expect([...h.doc.querySelectorAll('.bar-link')].map(b => b.getAttribute('data-route'))).toEqual(['activity', 'memory']);
  expect(h.$('#home')!.getAttribute('aria-label')).toBe('Home');
  expect(h.$('.cell, .annun')).toBeNull();
  expect(h.$('.calm-line')).toBeNull();
  expect(h.$('#client')!.getAttribute('aria-label')).toBe('Workspace: Acme Group');
  expect(h.doc.querySelector('select')).toBeNull();
  expect(h.$('.picker-label')!.textContent).toBe('Acme Group');
  expect(h.$('#main')!.textContent).toContain('Acme FR');
  expect(h.$('#main')!.textContent).not.toContain('Globex US');
  expect(h.tools('get_account_snapshot').map(c => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', period: 'last_7_days' }]);
  expect(h.$('[data-snap="acct:ws_acme:meta_ads:act_1"]')!.textContent).toContain('€1,241');
  expect(h.$('[data-snap="acct:ws_acme:meta_ads:act_1"]')!.textContent).toContain('€27.57 per conversion');
  expect(h.errors).toEqual([]);
});

it('routes deep links from the host context, including later changes and unknown paths', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?period=last_7_days' } } });
  expect(h.$('#page-title')!.textContent).toBe('Acme FR');
  expect(h.tools('get_account_snapshot')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', period: 'last_7_days' });
  expect(h.tools('get_creative_gallery')).toEqual([]);
  expect(h.tools('get_creative_performance')).toEqual([]);
  expect(h.tools('get_account_entities')).toEqual([]);
  expect(h.$('.src-head .hfigs')!.textContent).toContain('Spend');
  expect(h.doc.querySelectorAll('tr[data-row-key]').length).toBe(3);

  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=adsets' } } });
  await h.flush();
  expect(h.$('[role="tab"][aria-selected="true"]')!.getAttribute('data-tab')).toBe('adset');
  expect(h.tools('get_account_entities').map(c => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'adset', period: 'last_7_days' }]);

  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { url: '/alerts/rule_cpa' } } });
  await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('CPA guard');
  expect(h.$('.bar-link[aria-current="page"]')).toBeNull();

  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { path: ['launches'], query: [] } } });
  await h.flush();
  expect(current(h)).toBe('activity');
  expect(h.$('#group-journal')).not.toBeNull();

  for (const [url, route, group] of [['/exports', 'runs', 'exports'], ['/automations', 'runs', 'automations'], ['/reviews', 'activity', 'reviews'], ['/alerts', 'runs', 'alerts'], ['/changes', 'activity', 'journal'], ['/accounts', 'overview', null], ['/activity', 'activity', null]] as const) {
    h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { url } } });
    await h.flush();
    expect(page(h), url).toBe(route);
    if (group) expect(h.$(`#group-${group}`), url).not.toBeNull();
  }

  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { url: '/no/such/page' } } });
  await h.flush();
  expect(current(h)).toBe('overview');

  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { url: '/accounts/meta_ads/act_unknown' } } });
  await h.flush();
  expect(current(h)).toBe('overview');
  expect(h.$('#status')!.textContent).toContain('not selected');
  expect(h.errors).toEqual([]);
});

it('shares a selection as titled attachments plus one background block, without media URLs in text', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.tab('creatives');
  h.byKey('crea:meta_ads:act_1:cr_1').click();
  h.byKey('crea:meta_ads:act_1:cr_2').click();
  expect(h.$('#selbar')!.hidden).toBe(false);
  expect(h.$('#selbar')!.textContent).toContain('3 selected');
  await h.flush();
  expect(h.$('#sel-hint')!.textContent).toBe('Attached to your next message to ChatGPT');

  const params = h.lastContext();
  expect(params.content).toHaveLength(4);
  const [campaign, creative, insecure, background] = params.content;
  expect(campaign).toMatchObject({ type: 'text', _meta: { 'openai/title': 'Brand FR', 'openai/thumbnail': { src: LOGO } } });
  expect(campaign.text).toContain('c_brand');
  expect(campaign.text).toContain('act_1');
  expect(campaign.text).toContain('Spend 512.30 EUR (+8.1%)');
  expect(creative._meta).toMatchObject({ 'openai/title': 'Summer UGC A', 'openai/thumbnail': { src: THUMB } });
  expect(insecure._meta['openai/thumbnail']).toBeUndefined();
  expect(background.annotations).toEqual({ audience: ['assistant'] });
  expect(background._meta).toBeUndefined();

  const json = JSON.parse(background.text);
  expect(json).toMatchObject({
    kind: 'getmcpads_cockpit_context', workspace: { id: 'ws_acme', name: 'Acme Group' },
    period: { key: 'last_7_days', since: '2026-09-22', until: '2026-09-28', previous: { since: '2026-09-15', until: '2026-09-21' } },
    view: { route: 'account', platform: 'meta_ads', accountId: 'act_1', currency: 'EUR' },
  });
  expect(json.selection.map((item: any) => [item.type, item.id])).toEqual([['campaign', 'c_brand'], ['creative', 'cr_1'], ['creative', 'cr_2']]);
  expect(json.selection[0]).toMatchObject({ platform: 'meta_ads', accountId: 'act_1', workspaceId: 'ws_acme', currency: 'EUR' });
  expect(json.selection[0].metrics.find((m: any) => m.key === 'spend')).toEqual({ key: 'spend', label: 'Spend', format: 'currency', current: 512.3, previous: 474 });
  expect(json.selection[1].ads).toEqual([{ id: 'ad_11', name: 'Summer UGC A' }]);
  expect(json.selection[1]).toMatchObject({ since: utcDay(-7), until: utcDay(-1), currency: 'EUR' });
  expect(json.selection[1].metrics.find((m: any) => m.key === 'cpa')).toMatchObject({ current: 40, previous: null });
  expect(json.view).toMatchObject({ tab: 'creatives', creativeReport: { since: utcDay(-7), until: utcDay(-1), kpis: ['spend', 'conversions', 'cpa'], comparison: 'account' } });
  expect(json.displayed.creatives.slice(0, 2).map((c: any) => c.id)).toEqual(['cr_1', 'cr_2']);
  expect(json.displayed.creatives[0]).toMatchObject({ adIds: ['ad_11'], metrics: { spend: 400, conversions: 10, cpa: 40 } });
  expect(params.structuredContent).toEqual(json);

  const modelVisible = params.content.map((block: any) => block.text).join('\n') + JSON.stringify(params.structuredContent);
  expect(modelVisible).not.toContain('fbcdn');
  expect(modelVisible).not.toContain('insecure.example.com');
  expect(h.errors).toEqual([]);
});

it('restores the selection attached in the host context when the panel remounts', async () => {
  const attached = {
    kind: 'getmcpads_cockpit_context', version: 1, surface: 'panel', workspace: null, period: { key: 'last_7_days' },
    view: { route: 'account', workspaceId: 'ws_acme', platform: 'meta_ads', accountId: 'act_1' },
    selection: [{ type: 'campaign', dimension: 'campaign', key: 'row:meta_ads:act_1:c_prosp', id: 'c_prosp', name: 'Prospecting', platform: 'meta_ads', platformLabel: 'Meta', accountId: 'act_1', accountName: 'Acme FR', workspaceId: 'ws_acme', workspaceName: 'Acme Group', currency: 'EUR', metrics: [] }],
  };
  const h = await mount({
    payload: snapshot({ mode: 'panel', focus: null, selectedWorkspaceId: null }),
    hostContext: { 'openai/modelContext': { updateId: 'earlier', content: [{ type: 'text', text: 'Meta campaign c_prosp', _meta: { 'openai/title': 'Prospecting', 'getmcpads/key': 'row:meta_ads:act_1:c_prosp' } }], structuredContent: attached } },
  });
  expect(h.$('#account')!.getAttribute('aria-label')).toBe('Account: Acme FR');
  expect(h.byKey('row:meta_ads:act_1:c_prosp').checked).toBe(true);
  expect(h.byKey('row:meta_ads:act_1:c_brand').checked).toBe(false);
  expect(h.$('#selbar')!.textContent).toContain('1 campaign selected');
  expect(h.errors).toEqual([]);
});

it('clears the selection when the host reports the attachment was removed, and stays quiet', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  const sent = h.method('ui/update-model-context').length;
  expect(h.lastContext().content).toHaveLength(2);

  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': null } });
  await h.flush();
  expect(h.$('#selbar')!.hidden).toBe(true);
  expect(h.byKey('row:meta_ads:act_1:c_brand').checked).toBe(false);
  expect(h.doc.querySelectorAll('tr.is-selected').length).toBe(0);
  (h.$('button.sort[data-fk$=":spend"]') as HTMLButtonElement).click();
  await h.flush();
  expect(h.method('ui/update-model-context').length).toBe(sent);

  h.byKey('row:meta_ads:act_1:c_prosp').click();
  await h.flush();
  expect(h.method('ui/update-model-context').length).toBe(sent + 1);
  expect(h.lastContext().content[0]._meta['openai/title']).toBe('Prospecting');
  expect(h.errors).toEqual([]);
});

it('keeps only the attachments still in the composer when one is removed', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  h.byKey('row:meta_ads:act_1:c_brand').click();
  h.byKey('row:meta_ads:act_1:c_prosp').click();
  await h.flush();
  const [, second, background] = h.lastContext().content;
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': { updateId: 'host-side', content: [second, background], structuredContent: h.lastContext().structuredContent } } });
  await h.flush();
  expect(h.byKey('row:meta_ads:act_1:c_brand').checked).toBe(false);
  expect(h.byKey('row:meta_ads:act_1:c_prosp').checked).toBe(true);
  expect(JSON.parse(h.lastContext().content.at(-1).text).selection.map((item: any) => item.id)).toEqual(['c_prosp']);
  expect(h.errors).toEqual([]);
});

it('investigates an alert in a new chat with every ID the model needs', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/alerts/rule_cpa' } } });
  (h.$('#alert-investigate') as HTMLButtonElement).click();
  await h.flush();
  const [message] = h.method('ui/message');
  expect(message.params._meta).toEqual({ 'openai/message': { target: 'new' } });
  expect(message.params.role).toBe('user');
  const [refs, ask] = message.params.content;
  expect(refs._meta).toEqual({ 'openai/title': 'CPA guard' });
  expect(ask._meta).toBeUndefined();
  expect(ask.text).toMatch(/^Investigate this alert/);
  expect(ask.text.endsWith('Do not change anything yet.')).toBe(true);
  const text = refs.text as string;
  for (const fact of ['rule_cpa', 'inc_2', 'act_1', 'ws_acme', 'Acme Group', 'CPA above 40']) expect(text).toContain(fact);
  expect(text + ask.text).not.toMatch(/[\u2013\u2014]/);

  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  await h.flush();
  h.byKey('row:meta_ads:act_1:c_brand').click();
  (h.$('#sel-new') as HTMLButtonElement).click();
  await h.flush();
  const selection = h.method('ui/message').at(-1).params;
  expect(selection._meta).toEqual({ 'openai/message': { target: 'new' } });
  expect(selection.content[0]._meta['openai/title']).toBe('Brand FR');
  const all = selection.content.map((block: any) => block.text).join('\n');
  for (const fact of ['c_brand', 'act_1', 'ws_acme', '2026-09-22', '2026-09-28']) expect(all).toContain(fact);
  expect(selection.content.at(-1).text.endsWith('Do not change anything yet.')).toBe(true);

  (h.$('#sel-analyze') as HTMLButtonElement).click();
  await h.flush();
  expect(h.method('ui/message').at(-1).params._meta).toBeUndefined();
  expect(h.errors).toEqual([]);
});

it('degrades gracefully when the host has no tools, messages or model context', async () => {
  const h = await mount({ capabilities: {}, hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  expect(h.$('#page-title')!.textContent).toBe('Acme FR');
  expect(h.tools()).toEqual([]);
  expect(h.$('#main')!.textContent).toContain('cannot load figures');
  expect(h.$('#period')).toBeNull();
  expect(h.$('#refresh')).toBeNull();
  expect(h.$('#account-new')).toBeNull();

  (h.$('#account-analyze') as HTMLButtonElement).click();
  await h.flush();
  expect(h.method('ui/message')).toEqual([]);
  expect(h.$('#fallback')!.hidden).toBe(false);
  const request = (h.$('#fallback-text') as HTMLTextAreaElement).value;
  for (const fact of ['act_1', 'ws_acme', 'Acme FR', '2026-09-22']) expect(request).toContain(fact);

  expect(request.endsWith('Do not change anything yet.')).toBe(true);

  (h.$('#home') as HTMLButtonElement).click();
  await h.flush();
  h.byKey('acct:ws_acme:meta_ads:act_1').click();
  await h.flush();
  expect(h.$('#selbar')!.hidden).toBe(false);
  expect(h.$('#sel-new')).toBeNull();
  (h.$('#sel-analyze') as HTMLButtonElement).click();
  await h.flush();
  expect((h.$('#fallback-text') as HTMLTextAreaElement).value).toContain('act_1');
  expect(h.method('ui/update-model-context')).toEqual([]);
  expect(h.method('ui/message')).toEqual([]);
  expect(h.errors).toEqual([]);
});

it('falls back to a single structured context when the host lacks the OpenAI extension', async () => {
  const h = await mount({ capabilities: { serverTools: {}, message: { text: {} }, updateModelContext: { structuredContent: {} } }, hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  const params = h.lastContext();
  expect(params.content).toBeUndefined();
  expect(params.structuredContent.selection.map((item: any) => item.id)).toEqual(['c_brand']);
  expect(h.$('#sel-new')).toBeNull();
  expect(h.errors).toEqual([]);
});

it('opens the conversation panel on the focused account with KPIs, rows and creatives', async () => {
  const h = await mount({ payload: snapshot({ mode: 'panel', focus: { platform: 'meta_ads', accountId: 'act_1' } }) });
  expect(h.$('nav')!.hidden).toBe(true);
  expect(h.doc.documentElement.dataset.mode).toBe('panel');
  expect(h.$('.picker-label')!.textContent).toBe('Acme FR');
  expect(h.doc.querySelectorAll('.kpis .kpi').length).toBe(6);
  expect(h.doc.querySelectorAll('[data-row-key^="row:"]').length).toBe(3);
  expect([...h.doc.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-tab'))).toEqual(['campaign', 'adset', 'ad', 'creatives']);
  expect(h.doc.querySelectorAll('.crea').length).toBe(0);
  await h.tab('creatives');
  expect(h.doc.querySelectorAll('.crea').length).toBe(32);
  expect(h.$('#period')).toBeNull();
  await h.tab('campaign');
  await h.click('#period');
  await h.click('[data-preset="last_30_days"]');
  expect(h.tools('open_ads_panel')).toEqual([]);
  expect(h.tools('get_account_snapshot').at(-1).params.arguments.period).toBe('last_30_days');
  expect(h.errors).toEqual([]);
});

it('without a list of display modes (Microsoft 365 Copilot), stays compact, opens full screen, and opens in place when refused', async () => {
  const copilot = { displayMode: 'inline', availableDisplayModes: undefined };
  const h = await mount({ hostName: 'Microsoft 365 Copilot', hostContext: copilot, grants: ['fullscreen'] });
  expect(h.doc.documentElement.dataset.compact).toBe('true');
  h.$('#open-cockpit')!.click();
  await h.flush();
  expect(h.method('ui/request-display-mode').at(-1).params).toEqual({ mode: 'fullscreen' });
  expect(h.doc.documentElement.dataset.compact).toBe('false');
  expect(h.doc.documentElement.dataset.display).toBe('fullscreen');
  h.$('#collapse')!.click();
  await h.flush();
  expect(h.$('#collapse')).toBeNull();
  expect(h.doc.documentElement.dataset.display).toBe('fullscreen');

  const refused = await mount({ hostContext: copilot, grants: [] });
  expect(refused.doc.documentElement.dataset.compact).toBe('true');
  refused.$('#open-cockpit')!.click();
  await refused.flush();
  expect(refused.method('ui/request-display-mode')).toHaveLength(1);
  expect(refused.doc.documentElement.dataset.compact).toBe('false');
  expect(refused.doc.documentElement.dataset.display).toBe('inline');
  for (const x of [h, refused]) expect(x.errors).toEqual([]);
});

it('renders a compact inline card that expands to full screen at the chosen route', async () => {
  const h = await mount({ hostContext: { displayMode: 'inline' } });
  expect(h.doc.documentElement.dataset.compact).toBe('true');
  expect(h.$('nav')!.hidden).toBe(true);
  expect(h.tools('get_account_snapshot').map(c => c.params.arguments.account_id)).toEqual(['act_1']);
  expect(h.$('.crow-figs[data-snap="acct:ws_acme:meta_ads:act_1"]')!.textContent).toContain('€27.57 per conversion');
  expect(h.$('#main')!.textContent).not.toContain('Acme Snap');
  expect(h.$('.compact-foot')!.textContent).toContain('1 more source');
  expect(h.method('ui/update-model-context')).toEqual([]);
  expect(h.$('#period')).toBeNull();
  expect([...h.doc.querySelectorAll('.scope-meta > .num')].map(e => e.textContent)).toEqual(['2 sources', 'Last 7 days']);
  expect(h.$('.cell, .annun')).toBeNull();
  expect([...h.doc.querySelectorAll('#main .btn.primary')].map(b => b.id)).toEqual(['open-cockpit']);
  expect(h.$('.card-att .att-n')!.textContent).toBe('3');
  expect([...h.doc.querySelectorAll('.att-row .nm')].map(e => e.textContent)).toEqual(['Weekly ROAS', 'CPA guard', 'Autumn launch']);
  expect(h.$('.att-row')!.textContent).toContain('The last run failed: Spreadsheet not found.');
  const alert = [...h.doc.querySelectorAll<HTMLButtonElement>('#main .att-row')].find(b => b.textContent!.includes('CPA guard'))!;
  expect(alert.textContent).toContain('€47.20 on Sep 29, above the €40.00 threshold.');
  alert.click();
  await h.flush();
  expect(h.method('ui/request-display-mode').at(-1).params).toEqual({ mode: 'fullscreen' });
  expect(h.doc.documentElement.dataset.compact).toBe('false');
  expect(h.$('#page-title')!.textContent).toBe('CPA guard');
  expect(h.$('.bar-link[aria-current="page"]')).toBeNull();
  expect(h.$('#collapse')).not.toBeNull();
  expect(h.errors).toEqual([]);
});

it("leaves the default client to the host's native settings", async () => {
  const h = await mount({ payload: snapshot({ selectedWorkspaceId: 'ws_globex' }) });
  expect(h.$('#make-default')).toBeNull();
  expect(h.$('#top')!.textContent).not.toContain('Default workspace');
  expect(h.$('#main')!.textContent).not.toContain('Default workspace');
  expect(h.tools('update_plugin_settings')).toEqual([]);
  expect(h.errors).toEqual([]);
});

it('shows a late export run as due, never as a run in the past', async () => {
  const late = snapshot({ exports: [{ id: 'exp_2', title: 'Hourly spend', state: 'active', lastRun: 'succeeded', lastRunAt: '2020-01-01T05:00:00Z', nextRunAt: '2020-01-01T06:00:00Z', error: null, spreadsheetUrl: null, workspaceId: 'ws_acme' }] });
  const h = await mount({ payload: late, hostContext: { 'openai/deepLink': { url: '/exports' } } });
  expect(h.$('#group-exports')!.textContent).toContain('Next run due');
  expect(h.$('#group-exports')!.textContent).not.toMatch(/Next run .*ago/);
  expect(h.errors).toEqual([]);
});

it('stays in English when the host locale is French, formatting numbers for that locale', async () => {
  const h = await mount({ hostContext: { locale: 'fr-FR' } });
  expect(h.doc.documentElement.lang).toBe('en');
  expect(h.$('#home')!.getAttribute('aria-label')).toBe('Home');
  expect([...h.doc.querySelectorAll('.bar-link')].map(b => b.textContent).join(' ')).toBe('Activity Memory');
  expect(h.$('.home-title')!.textContent).toBe('Three things need you in Acme Group.');
  expect(h.$('[data-snap="acct:ws_acme:meta_ads:act_1"]')!.textContent).toMatch(/1\s241\s€/);
  expect(h.errors).toEqual([]);
});

it('gathers what runs on its own on one page, alerts then Sheets exports, with one action per row at most', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/alerts' } } });
  expect(h.$('#page-title')!.textContent).toBe('Alerts and Sheets exports');
  expect(h.$('#back-home')!.textContent).toBe('Home');
  expect([...h.doc.querySelectorAll('[data-group]')].map(el => el.getAttribute('data-group'))).toEqual(['alerts', 'exports', 'automations']);
  for (const row of h.doc.querySelectorAll('[data-group] li')) expect(row.querySelectorAll('.row-acts .btn').length).toBeLessThanOrEqual(1);
  expect(h.doc.querySelectorAll('#group-alerts li').length).toBe(1);
  const exportRow = h.$('#group-exports li')!;
  expect(exportRow.textContent).toContain('Spreadsheet not found');
  expect(exportRow.querySelector('.row-acts .btn')!.textContent).toBe('Fix in chat');
  (exportRow.querySelector('.row-acts .btn') as HTMLButtonElement).click();
  await h.flush();
  const sent = h.method('ui/message').at(-1).params;
  expect(sent._meta).toBeUndefined();
  expect(sent.content[0]._meta['openai/title']).toBe('Weekly ROAS');
  expect(sent.content[0].text).toContain('exp_1');
  expect(sent.content[1].text).toBe('This Google Sheets export failed. Diagnose it and tell me how to fix it. Do not change anything yet.');
  const claude = await mount({ hostName: 'Claude', hostContext: { 'openai/deepLink': { url: '/alerts' } } });
  expect([...claude.doc.querySelectorAll('[data-group]')].map(el => el.getAttribute('data-group'))).toEqual(['alerts', 'exports']);
  await h.click('#go-activity');
  expect(h.$('#group-reviews')).not.toBeNull();
  expect(h.$('#group-alerts')).toBeNull();
  for (const x of [h, claude]) expect(x.errors).toEqual([]);
});

it('never says nothing needs attention when a record could not be read, and offers one retry', async () => {
  const calm = { alerts: { entitled: true, active: 3, limit: 25, recent: [] }, launches: [], exports: [], automations: [] };
  const h = await mount({ payload: snapshot({ ...calm, unavailable: ['alerts'] }) });
  expect(h.$('.calm-line .txt')!.textContent).toBe('Alerts could not be read. Nothing else needs your attention.');
  expect(h.$('#main')!.textContent).not.toContain('Nothing needs your attention.');
  expect(h.$('#unread-retry')!.textContent).toBe('Try again');
  const before = h.tools('open_ads_cockpit').length;
  await h.click('#unread-retry');
  expect(h.tools('open_ads_cockpit').length).toBe(before + 1);
  const some = await mount({ payload: snapshot({ unavailable: ['launches', 'exports', 'not_a_list'] }) });
  expect(some.$('.calm-line .txt')!.textContent).toBe('Launches and Sheets exports could not be read.');
  expect(some.$('.att-grid + .calm-line')).not.toBeNull();
  const frLocale = await mount({ payload: snapshot({ ...calm, unavailable: ['alerts', 'automations'] }), hostContext: { locale: 'fr-FR' } });
  expect(frLocale.$('.calm-line .txt')!.textContent).toBe('Alerts and automations could not be read. Nothing else needs your attention.');
  const compact = await mount({ payload: snapshot({ ...calm, unavailable: ['reviews'] }), hostContext: { displayMode: 'inline' } });
  expect(compact.$('.calm-line .txt')!.textContent).toBe('Creative reviews could not be read. Nothing else needs your attention.');
  for (const x of [h, some, frLocale, compact]) expect(x.errors).toEqual([]);
});

it("counts a client's failing automations on its row, as its own list does", async () => {
  const payload = snapshot({ selectedWorkspaceId: null, alerts: { entitled: true, active: 3, limit: 25, recent: [] }, launches: [], exports: [],
    automations: [{ id: 'sub_9', event: 'alert.triggered', arguments: { alert_id: 'rule_roas', workspace_id: 'ws_globex' }, createdAt: '2026-09-20T10:00:00Z', active: true, lastDeliveryAt: '2026-09-29T06:01:00Z', lastError: 'Webhook answered 500' }] });
  const h = await mount({ payload });
  expect(h.$('[data-fk="client:ws_globex"] .att')!.textContent).toContain('1');
  expect(h.$('[data-fk="client:ws_acme"] .att')).toBeNull();
  await h.click('[data-fk="client:ws_globex"]');
  expect(h.$('#main')!.textContent).toContain('Webhook answered 500');
  expect(h.errors).toEqual([]);
});

it('shows the period only where something on screen is read by it', async () => {
  for (const url of ['/activity', '/memory', '/sources', '/clients', '/launches/launch_1']) {
    const x = await mount({ hostContext: { 'openai/deepLink': { url } }, replies: { get_sources: () => ({ structuredContent: sources() }) } });
    expect(x.$('#period'), url).toBeNull();
    expect(x.$('#top')!.textContent, url).not.toMatch(/Sep \d+ to|Last 7 days/);
  }
  const home = await mount();
  expect(home.doc.querySelectorAll('#period')).toHaveLength(1);
  expect(home.$('#period')!.textContent).toBe('Last 7 days');
  expect(home.$('#period')!.getAttribute('aria-label')).toBe('Period: Last 7 days, Sep 22 to Sep 28');
  const all = await mount({ payload: snapshot({ selectedWorkspaceId: null }) });
  expect(all.$('#period')).toBeNull();
  expect(all.$('#top')!.textContent).not.toMatch(/Last 7 days|Sep \d+/);
  const empty = await mount({ payload: snapshot({ ...OWNER, workspaces: [...snapshot().workspaces, { id: 'ws_lumen', name: 'Lumen', permission: 'write', isDefault: false, accounts: [] }], selectedWorkspaceId: 'ws_lumen' }), replies: { get_sources: () => ({ structuredContent: sources() }) } });
  expect(empty.$('#period')).toBeNull();
  for (const x of [home, all, empty]) expect(x.errors).toEqual([]);
});

it("names the creative report's scope when its totals differ from the account's for the same days", async () => {
  const same = { period: { since: utcDay(-7), until: utcDay(-1) } };
  const open = (spend: number, reportedAds?: number) => mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: { ...accountSnapshot(), ...same } }),
    get_creative_performance: (args: any) => { const d: any = performance(args); d.totals = { ...d.totals, spend }; if (reportedAds !== undefined) d.coverage = { partial: false, reportedAds }; return { structuredContent: d }; },
  } });
  const narrow = await open(5000, 32);
  expect(narrow.$('#cr-scope')!.textContent).toBe('Totals of the 32 ads in this report');
  expect(narrow.$('.kpis.scores')!.getAttribute('aria-label')).toBe('Totals of the 32 ads in this report');
  const unknown = await open(5000);
  expect(unknown.$('#cr-scope')!.textContent).toBe('Totals of the ads in this report');
  const equal = await open(1240.5, 32);
  expect(equal.$('#cr-scope')).toBeNull();
  expect(equal.$('.kpis.scores')!.getAttribute('aria-label')).toBe('Account total');
  for (const x of [narrow, unknown, equal]) expect(x.errors).toEqual([]);
});

it('says so in one line when nothing needs attention', async () => {
  const calm = snapshot({ alerts: { entitled: true, active: 3, limit: 25, recent: [] }, launches: [], exports: [], automations: [] });
  const h = await mount({ payload: calm });
  expect(h.$('.home-title')!.textContent).toBe('Nothing needs your attention.');
  expect(h.$('.att-card')).toBeNull();
  expect(h.$('#main')!.textContent).toContain('Acme FR');
  expect(h.errors).toEqual([]);
});

it('keeps the alerts page honest when nothing runs yet and alerts are not on the plan, with nothing to click toward a plan', async () => {
  const empty = snapshot({ alerts: { entitled: false, active: 0, limit: null, recent: [] }, launches: [], exports: [], automations: [], reviews: [], ...PRICING_LEAK });
  const h = await mount({ payload: empty, hostContext: { 'openai/deepLink': { url: '/alerts' } } });
  const groups = [...h.doc.querySelectorAll('[data-group]')];
  expect(groups.map(g => g.getAttribute('data-group'))).toEqual(['alerts', 'exports']);
  expect(groups[1].textContent).toContain('Nothing here yet.');
  expect(h.$('#alerts-locked')!.textContent).toBe("Alerts are not included in your organisation's current Get MCP Ads planEverything else keeps working.");
  expect(groups[0].querySelectorAll('button, a, .btn')).toHaveLength(0);
  expect(groups[0].textContent).not.toMatch(/Team|Enterprise|upgrade|trial|pricing|€|\$/i);
  expect(h.method('ui/open-link')).toHaveLength(0);
  expect(h.errors).toEqual([]);

  const frLocale = await mount({ payload: empty, hostContext: { locale: 'fr-FR', 'openai/deepLink': { url: '/alerts' } } });
  expect(frLocale.$('#page-title')!.textContent).toBe('Alerts and Sheets exports');
  expect(frLocale.$('#alerts-locked')!.textContent).toBe("Alerts are not included in your organisation's current Get MCP Ads planEverything else keeps working.");
  expect(frLocale.$('[data-group="alerts"]')!.querySelectorAll('button, a, .btn')).toHaveLength(0);
  expect(frLocale.errors).toEqual([]);
});

it('opens on the group a model asked for with a former view name', async () => {
  const h = await mount({ payload: snapshot({ route: 'exports' }) });
  expect(page(h)).toBe('runs');
  expect(h.doc.activeElement!.textContent).toBe('Sheets exports');
  expect(h.errors).toEqual([]);
});

it('sends one plain message ending with the hold when the host lacks the OpenAI message extension', async () => {
  const h = await mount({ capabilities: { serverTools: {}, message: { text: {} } }, hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  expect(h.$('#account-new')).toBeNull();
  (h.$('#account-analyze') as HTMLButtonElement).click();
  await h.flush();
  const params = h.method('ui/message').at(-1).params;
  expect(params._meta).toBeUndefined();
  expect(params.content).toHaveLength(1);
  expect(params.content[0]._meta).toBeUndefined();
  for (const fact of ['act_1', 'ws_acme', 'Acme FR', '2026-09-22']) expect(params.content[0].text).toContain(fact);
  expect(params.content[0].text.endsWith('Do not change anything yet.')).toBe(true);
  expect(h.errors).toEqual([]);
});

it('never offers a new chat on mobile, where only the active chat is supported', async () => {
  const h = await mount({ hostContext: { platform: 'mobile', 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  expect(h.$('#account-new')).toBeNull();
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  expect(h.$('#sel-new')).toBeNull();
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/deepLink': { url: '/alerts/rule_cpa' } } });
  await h.flush();
  expect(h.$('#alert-investigate')).toBeNull();
  (h.$('#alert-analyze') as HTMLButtonElement).click();
  await h.flush();
  expect(h.method('ui/message').at(-1).params._meta).toBeUndefined();
  expect(h.errors).toEqual([]);
});

it('ships without dashes, remote code or template breaks, and with conformant icons', () => {
  expect(COCKPIT_APP_HTML).not.toMatch(/[\u2013\u2014]/);
  expect(COCKPIT_APP_HTML).not.toMatch(/<script[^>]+src=|<link[^>]+href=|@import|url\(\s*["']?https?:/i);
  expect(COCKPIT_APP_HTML.match(/<script>/g)).toHaveLength(1);
  for (const svg of [COCKPIT_ICON_SVG, PANEL_ICON_SVG]) {
    expect(svg).toContain('viewBox="0 0 20 20"');
    expect(svg).toContain('stroke="currentColor"');
    expect(svg).toContain('stroke-width="1.33"');
    expect(svg).not.toMatch(/fill="(?!none)[^"]+"|#[0-9a-f]{3,6}/i);
  }
  expect(COCKPIT_ICON_SVG).not.toBe(PANEL_ICON_SVG);
});

it('links nowhere commercial: no pricing, plan, billing, trial or upgrade path anywhere in the markup', () => {
  const code = COCKPIT_APP_HTML.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
  expect(code.length).toBeGreaterThan(COCKPIT_APP_HTML.length / 2);
  for (const banned of [/example\.com\/pricing/i, /dashboard\/plan/i, /launcher\/billing/i, /trial/i, /upgrade/i, /pricingUrl/]) expect(code).not.toMatch(banned);
});

it('opens a creative in the viewer from the tile, while its corner checkbox only selects', async () => {
  const video = { id: 'cr_3', platform: 'meta_ads', kind: 'video', name: 'Morning run 9:16', thumbnail: THUMB, videoId: 'v_77', pageId: 'page_5', relatedAds: [{ id: 'ad_13', name: 'Morning run' }], metrics: { spend: 10 } };
  const h = await mount({
    hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } },
    replies: {
      get_creative_performance: (args: any) => { const d = performance(args); d.creatives = [d.creatives[0], d.creatives[1], { ...video, metrics: { spend: 10, conversions: 1, cpa: 10 } }]; d.page = { offset: 0, limit: 32, returned: 3, nextOffset: null, hasMore: false } as any; return { structuredContent: d }; },
      meta_get_video_sources: () => ({ structuredContent: { videos: [{ id: 'v_77', source: 'https://video.xx.fbcdn.net/v/run.mp4' }] } }),
    },
  });
  h.byKey('crea:meta_ads:act_1:cr_1').click();
  await h.flush();
  expect(h.$('#selbar')!.textContent).toContain('1 creative selected');
  expect(h.$('#viewer')!.hidden).toBe(true);

  (h.$('[data-fk="view:crea:meta_ads:act_1:cr_1"]') as HTMLButtonElement).click();
  await h.flush();
  expect(h.$('#viewer')!.hidden).toBe(false);
  expect(h.$('#viewer-title')!.textContent).toBe('Summer UGC A');
  expect(h.$('#viewer .viewer-media')!.getAttribute('src')).toBe(THUMB);
  expect((h.$('#viewer input[data-sel-key]') as HTMLInputElement).checked).toBe(true);
  expect(h.$('#app')!.hasAttribute('inert')).toBe(true);
  expect(h.doc.activeElement!.id).toBe('viewer-close');

  h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  await h.flush();
  expect(h.$('#viewer-title')!.textContent).toBe('Morning run');
  (h.$('#viewer .viewer-play') as HTMLButtonElement).click();
  await h.flush();
  expect(h.tools('meta_get_video_sources').map(c => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', adAccountId: 'act_1', videoIds: ['v_77'], pageId: 'page_5' }]);
  expect(h.$('#viewer video')!.getAttribute('src')).toBe('https://video.xx.fbcdn.net/v/run.mp4');

  h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#viewer')!.hidden).toBe(true);
  expect(h.$('#app')!.hasAttribute('inert')).toBe(false);
  expect(h.doc.activeElement!.getAttribute('data-fk')).toBe('view:crea:meta_ads:act_1:cr_3');
  expect(h.$('#selbar')!.textContent).toContain('1 creative selected');
  expect(h.errors).toEqual([]);
});

it('retries through run_tool when the host refuses a tool outside its trusted scope', async () => {
  const scope = (name: string) => { throw new Error(`MCP app cannot call tool outside its trusted tool scope: ${name}`); };
  const h = await mount({
    hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } },
    replies: {
      get_account_snapshot: () => scope('get_account_snapshot'),
      get_account_entities: () => ({ isError: true, content: [{ type: 'text', text: 'MCP app cannot call tool outside its trusted tool scope: get_account_entities' }] }),
      run_tool: (args: any) => args.name === 'get_account_snapshot' ? { structuredContent: accountSnapshot() } : { structuredContent: entities(args.arguments) },
    },
  });
  expect(h.tools('run_tool').map(c => c.params.arguments)).toEqual([
    { name: 'get_account_snapshot', arguments: { workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', period: 'last_7_days' } },
  ]);
  expect(h.$('.hfigs')!.textContent).toContain('Spend');
  await h.tab('adset');
  expect(h.tools('run_tool').at(-1).params.arguments).toEqual({ name: 'get_account_entities', arguments: { workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'adset', period: 'last_7_days' } });
  expect(h.doc.querySelectorAll('tr[data-row-key^="adset:"]').length).toBe(3);
  await h.tab('campaign');

  const direct = h.tools('get_account_snapshot').length;
  (h.$('#refresh') as HTMLButtonElement).click();
  await h.flush();
  expect(h.tools('get_account_snapshot').length).toBe(direct);
  expect(h.$('.hfigs')!.textContent).toContain('Spend');
  expect(h.errors).toEqual([]);
});

it('says in plain words when neither the tool nor the router is allowed', async () => {
  const h = await mount({
    hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } },
    replies: {
      get_account_snapshot: () => { throw new Error('MCP app cannot call tool outside its trusted tool scope: get_account_snapshot'); },
      run_tool: () => ({ isError: true, content: [{ type: 'text', text: 'run_tool is not available on this endpoint: every operation is listed as its own tool. Call the tool directly.' }] }),
    },
  });
  const text = h.$('#main')!.textContent!;
  expect(text).toContain('Figures could not load');
  expect(text).toContain('ChatGPT has an older list of Get MCP Ads tools. Refresh the plugin in ChatGPT settings, then try again.');
  expect(text).not.toContain('trusted tool scope');
  expect(h.$('#main .note .btn')!.textContent).toBe('Try again');
  expect(h.errors).toEqual([]);
});

it('bounds every wait: an unanswered call ends on Try again, and a failed refresh reloads the page', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: { get_account_snapshot: null as any, get_creative_gallery: null as any } });
  expect(h.$('#main [aria-busy="true"] .sk')).not.toBeNull();
  await h.expire();
  expect(h.$('#main')!.textContent).toContain('Figures could not load. No answer came back in time. Try again.');
  expect(h.$('#main .sk')).toBeNull();

  h.replies.get_account_snapshot = () => ({ structuredContent: accountSnapshot() });
  (h.$('#main .note .btn') as HTMLButtonElement).click();
  await h.flush();
  expect(h.$('.hfigs')!.textContent).toContain('Spend');

  h.replies.open_ads_cockpit = () => { throw new Error('MCP app cannot call tool outside its trusted tool scope: open_ads_cockpit'); };
  h.replies.run_tool = () => ({ isError: true, content: [{ type: 'text', text: 'run_tool is not available on this endpoint.' }] });
  const before = h.tools('get_account_snapshot').length;
  (h.$('#refresh') as HTMLButtonElement).click();
  await h.flush();
  expect(h.tools('get_account_snapshot').length).toBe(before + 1);
  expect(h.$('.hfigs')!.textContent).toContain('Spend');
  expect(h.$('#status')!.textContent).toContain('ChatGPT has an older list of Get MCP Ads tools.');
  expect(h.errors).toEqual([]);
});

const OWNER = { access: { role: 'owner', canManageSources: true, writes: true }, usage: { calls: 1240, limit: 5000, resetsOn: '2026-10-01' } };
const withRules = (o: Record<string, unknown> = {}) => snapshot({
  ...OWNER,
  alerts: { entitled: true, active: 3, limit: 25, recent: (snapshot().alerts as any).recent.map((a: any) => ({ ...a, ruleRevision: 4, ruleState: 'active' })) },
  exports: [{ ...(snapshot().exports as any[])[0], revision: 7 }],
  ...o,
});
const nothingSelected = (o: Record<string, unknown> = {}) => snapshot({
  ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [] }],
  alerts: { entitled: true, active: 0, limit: 25, recent: [] }, launches: [], exports: [], automations: [], reviews: [], ...o,
});
const account = (id: string, name: string, selected = false, manager = false) => ({ id, name, currency: manager ? null : 'EUR', selected, manager });
const platform = (id: string, label: string, status: string, accounts: any[] = [], connectable = true, connections?: any[]) => ({ platform: id, label, logoUrl: `https://app.example.com/home/assets/${id.replace('_ads', '')}.svg`, status, connectable, ...(connections ? { connections } : {}), accounts, selectedCount: accounts.filter(a => a.selected).length });
const login = (id: string, label: string, status = 'active', accounts = 1) => ({ id, label, status, accounts });
const sources = (o: Record<string, unknown> = {}) => ({
  canManage: true, plan: { id: 'team', label: 'Team' }, accounts: { used: 2, limit: 12 },
  platforms: [platform('meta_ads', 'Meta', 'not_connected'), platform('google_ads', 'Google Ads', 'not_connected'), platform('rtb_house', 'RTB House', 'not_connected', [], false)],
  ...o,
});
const metaConnected = (selected = false) => sources({ platforms: [
  platform('meta_ads', 'Meta', 'connected', [account('act_1', 'Acme FR', selected), account('act_2', 'Acme BE'), account('bm_9', 'Acme Business Manager', false, true)]),
  platform('google_ads', 'Google Ads', 'not_connected'), platform('rtb_house', 'RTB House', 'not_connected', [], false),
] });
const text = (h: Awaited<ReturnType<typeof mount>>) => h.$('#app')!.textContent!;

it('starts on a short guided setup when nothing is selected, and connects a platform without showing its link', async () => {
  let state: any = sources();
  const h = await mount({ payload: nothingSelected(), replies: {
    get_sources: () => ({ structuredContent: state }),
    connect_source: (args: any) => ({ structuredContent: { url: 'https://app.example.com/chatgpt/go/one-time-secret', platform: args.platform, label: 'Meta', expiresAt: '2026-09-29T09:00:00Z' } }),
    open_ads_cockpit: () => ({ structuredContent: snapshot(OWNER) }),
  } });
  expect(h.$('#setup-title')!.textContent).toBe('Bring in your ad accounts');
  expect(h.$('.step[aria-current="step"]')!.textContent).toContain('Connect a platform');
  expect([...h.doc.querySelectorAll('.tile')].map(el => el.getAttribute('data-platform'))).toEqual(['meta_ads', 'google_ads']);
  expect(text(h)).toContain('RTB House connects with credentials');
  expect(h.tools('get_sources')).toHaveLength(1);
  expect(h.$('.start')).toBeNull();

  await h.click('.tile[data-platform="meta_ads"]');
  expect(h.tools('connect_source').map(c => c.params.arguments)).toEqual([{ platform: 'meta_ads' }]);
  expect(h.method('ui/open-link').at(-1).params).toEqual({ url: 'https://app.example.com/chatgpt/go/one-time-secret' });
  expect(h.$('.waiting')!.getAttribute('data-state')).toBe('waiting');
  expect(h.$('#wait-title')!.textContent).toBe('Finish in the Meta tab');
  expect(h.doc.body.innerHTML).not.toContain('one-time-secret');
  expect(h.pending(5000)).toBe(1);

  await h.fire(5000);
  expect(h.tools('get_sources')).toHaveLength(2);
  expect(h.$('.waiting')).not.toBeNull();

  state = metaConnected();
  h.w.dispatchEvent(new h.w.Event('focus'));
  await h.flush();
  expect(h.tools('get_sources')).toHaveLength(3);
  expect(h.$('.waiting')).toBeNull();
  expect(h.$('#status')!.textContent).toBe('Meta is connected.');
  expect(h.$('.step[aria-current="step"]')!.textContent).toContain('Choose ad accounts');
  expect(h.doc.activeElement!.id).toBe('pc-meta_ads');
  const picks = [...h.doc.querySelectorAll<HTMLInputElement>('#pick-meta_ads input[data-pick]')];
  expect(picks.map(el => [el.dataset.pick, el.disabled])).toEqual([['act_1', false], ['act_2', false], ['bm_9', true]]);
  expect(h.pending(5000)).toBe(0);
  expect(h.tools('open_ads_cockpit')).toEqual([]);
  expect(h.errors).toEqual([]);
});

it('shows a ticked single account at once, and says plainly when only owners and admins can set up', async () => {
  let state: any = sources();
  const h = await mount({ payload: nothingSelected(), replies: {
    get_sources: () => ({ structuredContent: state }),
    connect_source: () => ({ structuredContent: { url: 'https://app.example.com/chatgpt/go/x', platform: 'meta_ads', label: 'Meta', expiresAt: '' } }),
    open_ads_cockpit: () => ({ structuredContent: snapshot(OWNER) }),
  } });
  await h.click('.tile[data-platform="meta_ads"]');
  state = metaConnected(true);
  h.doc.dispatchEvent(new h.w.Event('visibilitychange'));
  await h.flush();
  expect(h.tools('open_ads_cockpit')).toHaveLength(1);
  expect(h.$('#setup-title')).toBeNull();
  expect(text(h)).toContain('Acme FR');

  const member = await mount({ payload: nothingSelected({ access: { role: 'member', canManageSources: false, writes: false } }) });
  expect(member.$('#setup-title')).not.toBeNull();
  expect(text(member)).toContain('Your access cannot connect platforms or choose ad accounts here.');
  expect(member.$('.tile')).toBeNull();
  expect(member.$('.steps')).toBeNull();
  expect(member.tools('get_sources')).toEqual([]);
  expect(h.errors).toEqual([]);
  expect(member.errors).toEqual([]);
});

it('stops checking after 3 minutes and lets the person check again or start over', async () => {
  const h = await mount({ payload: nothingSelected(), replies: {
    get_sources: () => ({ structuredContent: sources() }),
    connect_source: () => ({ structuredContent: { url: 'https://app.example.com/chatgpt/go/x', platform: 'meta_ads', label: 'Meta', expiresAt: '' } }),
  } });
  await h.click('.tile[data-platform="meta_ads"]');
  const start = h.w.Date.now();
  h.w.Date.now = () => start + 181_000;
  await h.fire(5000);
  expect(h.$('.waiting')!.getAttribute('data-state')).toBe('timeout');
  expect(h.$('#wait-title')!.textContent).toBe('Meta is not connected yet');
  expect(h.pending(5000)).toBe(0);
  const before = h.tools('get_sources').length;
  await h.click('#wait-check');
  expect(h.tools('get_sources')).toHaveLength(before + 1);
  expect(h.$('.waiting')!.getAttribute('data-state')).toBe('waiting');
  expect(h.pending(5000)).toBe(1);
  await h.click('#wait-cancel');
  expect(h.$('.waiting')).toBeNull();
  expect(h.pending(5000)).toBe(0);
  expect(h.errors).toEqual([]);
});

it('manages sources one click from home: ticks, save, refusal as is, reconnect', async () => {
  let refuse: 'limit' | 'plan' | null = 'limit';
  const state = sources({ pricingUrl: PRICING_LEAK.pricingUrl, platforms: [
    platform('meta_ads', 'Meta', 'connected', [account('act_1', 'Acme FR', true), account('act_2', 'Acme BE'), account('bm_9', 'Acme Business Manager', false, true)]),
    platform('tiktok_ads', 'TikTok', 'needs_reconnect', [account('7001', 'Globex US', true)]),
    platform('google_ads', 'Google Ads', 'not_connected'),
  ] });
  const h = await mount({ payload: snapshot({ ...OWNER, ...PRICING_LEAK }), replies: {
    get_sources: () => ({ structuredContent: state }),
    select_ad_accounts: (args: any) => refuse === 'limit'
      ? { isError: true, content: [{ type: 'text', text: 'Your Team plan covers 2 ad accounts and this selection would make 3. Untick 1 account, then save again.' }] }
      : refuse === 'plan'
        ? { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'PLAN_REQUIRED', message: "This feature is not included in this organisation's current Get MCP Ads plan. Everything else keeps working." } }) }] }
        : { structuredContent: { ok: true, platform: args.platform, selected: args.account_ids, total: 3, limit: 12 } },
    connect_source: () => ({ structuredContent: { url: 'https://app.example.com/chatgpt/go/r', platform: 'tiktok_ads', label: 'TikTok', expiresAt: '' } }),
  } });
  expect(h.$('#usage')!.textContent).toBe('1,240 of 5,000 calls this month·Resets Oct 1');
  await h.click('#open-sources');
  expect(h.$('#page-title')!.textContent).toBe('Sources');
  expect([...h.doc.querySelectorAll('.kpis .kpi')].map(el => el.textContent)).toEqual(['PlanTeam', 'Ad accounts2 of 12', 'Calls this month1,240 of 5,000Resets Oct 1']);
  expect(h.$('#src-meta_ads')!.textContent).toContain('Connected · 1 of 2 selected');
  expect(h.$('#src-tiktok_ads')!.textContent).toContain('Needs reconnecting');

  await h.click('#src-meta_ads');
  expect(h.$('#src-meta_ads')!.getAttribute('aria-expanded')).toBe('true');
  expect(h.$('.src-save')).toBeNull();
  (h.$('[data-pick="act_2"]') as HTMLInputElement).click();
  await h.flush();
  expect(h.$('#pick-meta_ads .count')!.textContent).toBe('2 of 2 selected');
  await h.click('.src-save');
  expect(h.tools('select_ad_accounts').at(-1).params.arguments).toEqual({ platform: 'meta_ads', account_ids: ['act_1', 'act_2'] });
  expect(h.$('#src-note')!.textContent).toContain('Your Team plan covers 2 ad accounts and this selection would make 3.');
  expect(h.$('#src-note')!.querySelectorAll('button, a, .btn')).toHaveLength(0);
  expect(text(h)).not.toMatch(/upgrade|trial|€\d|\$\d|per month/i);
  expect((h.$('[data-pick="act_2"]') as HTMLInputElement).checked).toBe(true);
  refuse = 'plan';
  await h.click('.src-save');
  expect(h.$('#src-note')!.textContent).toBe("This is not included in your organisation's current Get MCP Ads plan. Everything else keeps working.");
  expect(h.$('#src-note')!.querySelectorAll('button, a, .btn')).toHaveLength(0);
  expect(h.method('ui/open-link')).toHaveLength(0);

  refuse = null;
  await h.click('.src-save');
  expect(h.$('#src-note')).toBeNull();
  expect(h.$('#status')!.textContent).toBe('Saved. The cockpit shows these accounts now.');
  expect(h.tools('open_ads_cockpit')).toHaveLength(1);
  expect(h.$('.src-save')).toBeNull();

  await h.click('[data-fk="reconnect:tiktok_ads"]');
  expect(h.tools('connect_source').at(-1).params.arguments).toEqual({ platform: 'tiktok_ads', reconnect: true });
  expect(h.$('#wait-title')!.textContent).toBe('Finish in the TikTok tab');
  expect(h.errors).toEqual([]);
});

it('adds another login to a connected source, then repairs the one that expired, without leaving the cockpit', async () => {
  const meta = (logins: any[]) => platform('meta_ads', 'Meta', 'connected', [account('act_1', 'Acme FR', true), account('act_2', 'Acme BE')], true, logins);
  let state: any = sources({ platforms: [meta([login('c_acme', 'Acme Business Manager'), login('c_globex', 'Globex Business Manager', 'needs_reconnect')]), platform('google_ads', 'Google Ads', 'not_connected', [], true, [])] });
  const h = await mount({ payload: snapshot(OWNER), replies: {
    get_sources: () => ({ structuredContent: state }),
    connect_source: (args: any) => ({ structuredContent: { url: 'https://app.example.com/chatgpt/go?t=one-time-secret', platform: args.platform, label: 'Meta', expiresAt: '' } }),
  } });
  await h.click('#open-sources');
  expect(h.$('#src-meta_ads')!.textContent).toContain('Connected · 1 of 2 selected');
  expect(h.$('#src-meta_ads')!.textContent).toContain('1 connection needs reconnecting');
  await h.click('#src-meta_ads');
  const logins = () => [...h.doc.querySelectorAll('#src-body-meta_ads .login')].map(el => [el.querySelector('.nm')!.textContent, el.getAttribute('data-state')]);
  expect(logins()).toEqual([['Acme Business Manager', 'active'], ['Globex Business Manager', 'needs_reconnect']]);
  expect(h.$('#logins-meta_ads')!.textContent).toBe('Connections2');
  expect(h.$('[data-connection="c_acme"] .sub')!.textContent).toBe('1 account selected');
  expect(h.$('[data-connection="c_globex"] .sub')!.textContent).toBe('Needs reconnecting · 1 account selected');
  expect(h.$('[data-fk="reconnect-login:c_acme"]')).toBeNull();
  expect(h.$('[data-fk="reconnect:meta_ads"]')).toBeNull();

  const add = h.$('[data-fk="add-login:meta_ads"]')!;
  expect(add.textContent).toBe('Add another account');
  expect(add.getAttribute('aria-label')).toBe('Add another account for Meta');
  await h.click('[data-fk="add-login:meta_ads"]');
  expect(h.tools('connect_source').map(c => c.params.arguments)).toEqual([{ platform: 'meta_ads' }]);
  expect(h.method('ui/open-link').at(-1).params).toEqual({ url: 'https://app.example.com/chatgpt/go?t=one-time-secret' });
  expect(h.doc.body.innerHTML).not.toContain('one-time-secret');
  expect(h.$('#wait-title')!.textContent).toBe('Finish in the Meta tab');
  expect(h.$('.waiting')!.textContent).toContain('Sign in with the other account');
  await h.fire(5000);
  expect(h.$('.waiting')!.getAttribute('data-state')).toBe('waiting');
  const start = h.w.Date.now();
  h.w.Date.now = () => start + 181_000;
  await h.fire(5000);
  expect(h.$('#wait-title')!.textContent).toBe('The other Meta account is not connected yet');
  state = sources({ platforms: [meta([login('c_acme', 'Acme Business Manager'), login('c_globex', 'Globex Business Manager', 'needs_reconnect'), login('c_initech', 'Initech Business Manager', 'active', 0)])] });
  await h.click('#wait-check');
  expect(h.$('.waiting')).toBeNull();
  expect(h.$('#status')!.textContent).toBe('Another Meta account is connected.');
  expect(logins().map(l => l[0])).toEqual(['Acme Business Manager', 'Globex Business Manager', 'Initech Business Manager']);
  expect(h.$('[data-connection="c_initech"] .sub')!.textContent).toBe('No account selected');

  await h.click('[data-fk="reconnect-login:c_globex"]');
  expect(h.tools('connect_source').at(-1).params.arguments).toEqual({ platform: 'meta_ads', connection_id: 'c_globex' });
  expect(h.$('#wait-title')!.textContent).toBe('Finish in the Meta tab');
  await h.fire(5000);
  expect(h.$('.waiting')).not.toBeNull();
  state = sources({ platforms: [meta([login('c_acme', 'Acme Business Manager'), login('c_globex', 'Globex Business Manager'), login('c_initech', 'Initech Business Manager', 'active', 0)])] });
  h.w.dispatchEvent(new h.w.Event('focus'));
  await h.flush();
  expect(h.$('.waiting')).toBeNull();
  expect(h.$('#status')!.textContent).toBe('Globex Business Manager is reconnected.');
  expect(h.$('#src-meta_ads')!.textContent).not.toContain('needs reconnecting');
  expect(h.doc.querySelectorAll('#src-body-meta_ads [data-fk^="reconnect-login:"]')).toHaveLength(0);
  expect(h.tools('connect_source')).toHaveLength(2);
  expect(text(h)).not.toMatch(/upgrade|trial|pricing|billing/i);
  expect(h.errors).toEqual([]);
});

it('shows members no logins and nothing to add, even if connections reach the app', async () => {
  const logins = [login('c_acme', 'Acme Business Manager'), login('c_globex', 'Globex Business Manager', 'needs_reconnect')];
  const h = await mount({ payload: snapshot({ access: { role: 'member', canManageSources: false, writes: false } }), replies: {
    get_sources: () => ({ structuredContent: { ...sources({ platforms: [platform('meta_ads', 'Meta', 'connected', [account('act_1', 'Acme FR', true)], false, logins)] }), canManage: false } }),
  } });
  await h.click('#open-sources');
  expect(h.$('#src-meta_ads')!.textContent).toBe('MetaConnected · 1 of 1 selected');
  await h.click('#src-meta_ads');
  expect(h.$('#pick-meta_ads')).not.toBeNull();
  expect(h.$('#src-body-meta_ads .login')).toBeNull();
  expect(h.$('[data-fk^="add-login:"]')).toBeNull();
  expect(h.$('[data-fk^="reconnect-login:"]')).toBeNull();
  expect(text(h)).not.toContain('Connections');
  expect(text(h)).not.toContain('Add another account');
  expect(h.tools('connect_source')).toEqual([]);
  expect(h.errors).toEqual([]);
});

it('previews a campaign change in a sheet and applies it only on Confirm', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    change_campaigns: (args: any) => args.confirm_token
      ? { structuredContent: { applied: true, platform: 'meta_ads', action: args.action, level: 'campaign', results: [{ id: 'c_brand', ok: true, error: null }, { id: 'c_prosp', ok: false, error: 'Meta refused: this campaign is managed by an automated rule.' }] } }
      : { structuredContent: { preview: true, platform: 'meta_ads', platformLabel: 'Meta', accountId: 'act_1', action: args.action, level: 'campaign', currency: 'EUR', items: args.ids.map((id: string) => ({ id, name: args.names[id], before: null, after: { status: args.action === 'pause' ? 'paused' : 'active' } })), warnings: ['Paused campaigns stop delivering within minutes.'], confirmToken: 'tok_1', expiresAt: '2026-09-29T09:00:00Z', nextAction: null } },
  } });
  h.byKey('row:meta_ads:act_1:c_brand').click();
  h.byKey('row:meta_ads:act_1:c_prosp').click();
  await h.flush();
  expect(h.$('#sel-slot #selbar')).not.toBeNull();
  expect(h.$('#selbar .count')!.textContent).toBe('2 campaigns selected');
  expect([...h.doc.querySelectorAll('#selbar .act .btn')].map(b => b.id)).toEqual(['act-drill', 'act-activate', 'act-budget', 'act-pause']);
  expect(h.$('#act-pause')!.textContent).toBe('Pause 2 campaigns');
  expect(h.$('#act-pause')!.classList.contains('primary')).toBe(true);
  expect(h.$('#act-activate')!.textContent).toBe('Reactivate 2 campaigns');
  expect(h.$('#sel-analyze')!.classList.contains('primary')).toBe(false);
  expect(h.$('#act-drill')!.textContent).toBe('See ad sets');

  const snaps = h.tools('get_account_snapshot').length;
  await h.click('#act-pause');
  const [preview] = h.tools('change_campaigns');
  expect(preview.params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'campaign', ids: ['c_brand', 'c_prosp'], action: 'pause', names: { c_brand: 'Brand FR', c_prosp: 'Prospecting' } });
  expect(preview.params.arguments.confirm_token).toBeUndefined();
  expect(h.$('#sheet')!.hidden).toBe(false);
  expect(h.$('#sheet-title')!.textContent).toBe('Pause 2 campaigns');
  expect(h.$('.sheet-head .eyebrow')!.textContent).toBe('Meta · Acme FR');
  expect(h.$('#sheet-hold')!.textContent).toBe('Nothing changes in Meta until you confirm.');
  expect([...h.doc.querySelectorAll('.diff li')].map(li => li.textContent)).toEqual(['Brand FRc_brandNew value: Paused', 'Prospectingc_prospNew value: Paused']);
  expect(h.$('.warns')!.textContent).toContain('Paused campaigns stop delivering within minutes.');
  expect(h.$('#app')!.hasAttribute('inert')).toBe(true);
  expect(h.doc.activeElement!.id).toBe('sheet-cancel');
  expect(h.tools('change_campaigns')).toHaveLength(1);

  await h.click('#sheet-confirm');
  const apply = h.tools('change_campaigns').at(-1).params.arguments;
  expect(apply).toMatchObject({ action: 'pause', ids: ['c_brand', 'c_prosp'], confirm_token: 'tok_1' });
  expect(h.$('#sheet')!.hidden).toBe(true);
  expect(h.$('#selbar')!.hidden).toBe(false);
  expect(h.$('#sel-result')!.textContent).toBe('1 of 2 campaigns paused');
  expect(h.doc.activeElement!.id).toBe('sel-result');
  expect(h.byKey('row:meta_ads:act_1:c_brand').checked).toBe(false);
  expect(h.$('tr[data-row-key="row:meta_ads:act_1:c_brand"]')!.classList.contains('is-changed')).toBe(true);
  expect(h.$('tr[data-row-key="row:meta_ads:act_1:c_prosp"]')!.classList.contains('is-changed')).toBe(false);
  expect(h.$('tr[data-row-key="row:meta_ads:act_1:c_prosp"] .fail')!.textContent).toBe('Not pausedMeta refused: this campaign is managed by an automated rule.');
  expect(h.tools('get_account_snapshot').length).toBe(snaps + 1);
  const told = h.method('ui/update-model-context').at(-1).params.structuredContent;
  expect(told.changes).toEqual([{ action: 'pause', level: 'campaign', platform: 'meta_ads', accountId: 'act_1', workspaceId: 'ws_acme', ids: ['c_brand'], failedIds: ['c_prosp'], at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) }]);
  expect(h.method('ui/message')).toEqual([]);
  expect(h.$('#app')!.hasAttribute('inert')).toBe(false);

  expect(h.$('#res-undo')!.textContent).toBe('Reactivate 1 campaign');
  await h.click('#res-undo');
  expect(h.tools('change_campaigns').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'campaign', ids: ['c_brand'], action: 'activate', names: { c_brand: 'Brand FR' } });
  expect(h.$('#sheet-title')!.textContent).toBe('Reactivate 1 campaign');
  expect(h.$('.diff li .chg')!.textContent).toBe('Paused, Active');
  await h.click('#sheet-cancel');
  expect(h.$('#sel-result')).not.toBeNull();
  await h.click('#res-close');
  expect(h.$('#selbar')!.hidden).toBe(true);
  expect(h.$('tr.is-changed')).toBeNull();

  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  await h.click('#act-activate');
  const count = h.tools('change_campaigns').length;
  h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#sheet')!.hidden).toBe(true);
  expect(h.tools('change_campaigns')).toHaveLength(count);
  expect(h.$('#selbar')!.hidden).toBe(false);
  expect(h.errors).toEqual([]);
});

const budgetPreview = (args: any) => ({ structuredContent: { preview: true, platform: args.platform, action: args.action, level: args.level, currency: 'EUR', items: args.ids.map((id: string) => ({ id, name: args.names[id] ?? null, before: null, after: { dailyBudget: args.daily_budget } })), warnings: [], confirmToken: 'tok_b', expiresAt: '' } });
const typeBudget = async (h: any, value: string) => {
  const input = h.$('#bud-amount') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new h.w.Event('input'));
  await h.flush();
};
const cellOf = (h: any, key: string) => h.$(`tr[data-row-key="${key}"] td.c-bud`);
const budgetHost = (rows: (args: any) => any = entities) => {
  const applied: Record<string, number> = {};
  const set = (r: any) => applied[r.id] !== undefined && r.budget?.from === 'self' ? { ...r, budget: { ...r.budget, amount: applied[r.id] } }
    : applied[r.campaignId] !== undefined && r.budget?.from === 'campaign' ? { ...r, budget: { ...r.budget, amount: applied[r.campaignId] } } : r;
  return {
    change_campaigns: (args: any) => {
      if (!args.confirm_token) return budgetPreview(args);
      args.ids.forEach((id: string) => { applied[id] = args.daily_budget ?? args.lifetime_budget; });
      return { structuredContent: { applied: true, platform: 'meta_ads', action: args.action, level: args.level, results: args.ids.map((id: string) => ({ id, ok: true, error: null })) } };
    },
    get_account_entities: (args: any) => { const e = rows(args); return { structuredContent: { ...e, rows: e.rows.map(set) } }; },
    get_account_snapshot: () => { const a = accountSnapshot(); return { structuredContent: { ...a, breakdown: { ...a.breakdown, rows: a.breakdown.rows.map(set) } } }; },
  };
};

it('shows each campaign and ad set its daily budget, quiet when it is not its own, and never 0 for one not read', async () => {
  const adsets = (args: any) => {
    const base = entities(args);
    if (args.level !== 'adset') return base;
    const more = [
      { id: 's_life', name: 'Lifetime set', campaignId: 'c_brand', campaignName: 'Brand FR', budget: { amount: 500, period: 'lifetime', from: 'self' } },
      { id: 's_none', name: 'Unread set', campaignId: 'c_brand', campaignName: 'Brand FR', budget: null },
      { id: 's_cents', name: 'Exact set', campaignId: 'c_brand', campaignName: 'Brand FR', budget: { amount: 1234.5, period: 'daily', from: 'self' } },
    ].map(r => ({ ...r, adsetId: null, adsetName: null, current: vals(10, 1), previous: vals(10, 1) }));
    return { ...base, rows: [...base.rows, ...more], total: base.rows.length + more.length };
  };
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: { get_account_entities: (args: any) => ({ structuredContent: adsets(args) }) } });
  const heads = [...h.doc.querySelectorAll('.tbl thead th')].map(th => th.textContent);
  expect(heads.slice(1, 3)).toEqual(['Name', 'Daily budget']);
  expect(cellOf(h, 'row:meta_ads:act_1:c_brand')!.textContent).toBe('€80');
  expect(cellOf(h, 'row:meta_ads:act_1:c_prosp')!.textContent).toBe('€120');
  expect(cellOf(h, 'row:meta_ads:act_1:c_retarg')!.textContent).toBe('Budget not read');
  expect(cellOf(h, 'row:meta_ads:act_1:c_retarg')!.querySelector('.sr')).not.toBeNull();
  await h.tab('adset');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_1')!.textContent).toBe('€50');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_3')!.textContent).toBe('Campaign €120');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_3')!.querySelector('.bud.quiet')).not.toBeNull();
  expect(cellOf(h, 'adset:meta_ads:act_1:s_life')!.textContent).toBe('€500 lifetime');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_none')!.textContent).toBe('Budget not read');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_cents')!.textContent).toBe('€1,234.50');
  for (const td of h.doc.querySelectorAll('td.c-bud')) expect(td.textContent).not.toMatch(/€0\b/);
  await h.tab('ad');
  expect([...h.doc.querySelectorAll('.tbl thead th')].map(th => th.textContent)).not.toContain('Daily budget');
  expect(h.$('td.c-bud')).toBeNull();
  expect(h.errors).toEqual([]);
});

it('reads TikTok without a limit and Google shared budgets, and offers each the budget it can take', async () => {
  const tiktok = { platform: 'tiktok_ads', platformLabel: 'TikTok', logoUrl: 'https://app.example.com/home/assets/tiktok.svg', accountId: '7002', name: 'Acme TT', currency: 'EUR', snapshot: true };
  const payload = snapshot({ ...OWNER, workspaces: [{ ...snapshot().workspaces[0], accounts: [GOOGLE, tiktok] }] });
  const snap = (args: any) => args.platform === 'google_ads'
    ? { ...googleSnapshot(), breakdown: { ...googleSnapshot().breakdown, rows: googleSnapshot().breakdown.rows.map((r: any) => ({ ...r, status: 'active', statusRaw: 'ENABLED', budget: r.id === 'c_pmax' ? { amount: 90, period: 'daily', from: 'self', shared: true } : { amount: 45, period: 'daily', from: 'self' } })) } }
    : { ...accountSnapshot(), platform: 'tiktok_ads', platformLabel: 'TikTok', accountId: '7002', breakdown: { dimension: 'Campaign', partial: false, rows: [
      { id: 't_open', name: 'Always on', status: 'active', statusRaw: 'ENABLE', budget: { amount: 0, period: 'unlimited', from: 'self' }, current: { spend: 300 }, previous: { spend: 200 } },
      { id: 't_day', name: 'Spark', status: 'active', statusRaw: 'ENABLE', budget: { amount: 250, period: 'daily', from: 'self' }, current: { spend: 200 }, previous: { spend: 100 } },
    ] } };
  const g = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/4817' } }, replies: { get_account_snapshot: (args: any) => ({ structuredContent: snap(args) }), get_account_entities: (args: any) => ({ structuredContent: googleEntities(args) }) } });
  expect(cellOf(g, 'row:google_ads:4817:c_pmax')!.textContent).toBe('Shared €90');
  expect(cellOf(g, 'row:google_ads:4817:c_search')!.textContent).toBe('€45');
  g.byKey('row:google_ads:4817:c_search').click(); await g.flush();
  expect(g.$('#act-budget')!.textContent).toBe('Daily budget');
  expect(g.$('#act-budget-why')).toBeNull();
  expect(g.$('#act-pause')).not.toBeNull();

  const t = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/tiktok_ads/7002' } }, replies: { get_account_snapshot: (args: any) => ({ structuredContent: snap(args) }) } });
  expect(cellOf(t, 'row:tiktok_ads:7002:t_open')!.textContent).toBe('No limit');
  expect(cellOf(t, 'row:tiktok_ads:7002:t_day')!.textContent).toBe('€250');
  t.byKey('row:tiktok_ads:7002:t_open').click(); await t.flush();
  expect(t.$('#act-budget')).toBeNull();
  expect(t.$('#act-budget-why')).toBeNull();
  expect(t.$('#act-kids')!.textContent).toBe('Set ad group budgets');
  t.byKey('row:tiktok_ads:7002:t_open').click(); t.byKey('row:tiktok_ads:7002:t_day').click(); await t.flush();
  expect(t.$('#act-budget')).not.toBeNull();
  expect(t.$('#act-budget-why')).toBeNull();
  expect(g.errors).toEqual([]); expect(t.errors).toEqual([]);
});

it('offers the budget where it lives, and asks for rows of one kind when they differ', async () => {
  const lifetime = (args: any) => { const base = entities(args); return args.level !== 'adset' ? base : { ...base, rows: base.rows.map((r: any) => r.id === 's_2' ? { ...r, budget: { amount: 900, period: 'lifetime', from: 'self' } } : r) }; };
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: { get_account_entities: (args: any) => ({ structuredContent: lifetime(args) }) } });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  expect(h.$('#act-budget')).not.toBeNull();
  expect(h.$('#act-budget-why')).toBeNull();
  expect(h.$('#act-budget')!.textContent).toBe('Daily budget');
  h.byKey('adset:meta_ads:act_1:s_3').click(); await h.flush();
  expect(h.$('#act-budget')).toBeNull();
  expect(h.$('#act-budget-why')!.textContent).toBe('Select ad sets with the same kind of budget.');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  expect(h.$('#act-budget')!.textContent).toBe('Campaign budget');
  h.byKey('adset:meta_ads:act_1:s_3').click(); h.byKey('adset:meta_ads:act_1:s_2').click(); await h.flush();
  expect(h.$('#act-budget')!.textContent).toBe('Lifetime budget');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  expect(h.$('#act-budget')).toBeNull();
  expect(h.$('#act-budget-why')!.textContent).toBe('Select ad sets with the same kind of budget.');
  h.byKey('adset:meta_ads:act_1:s_1').click(); h.byKey('adset:meta_ads:act_1:s_2').click(); await h.flush();
  const snap: any = withStates(); snap.breakdown.rows[0].budget = null;
  const abo = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: { get_account_snapshot: () => ({ structuredContent: snap }) } });
  expect(cellOf(abo, 'row:meta_ads:act_1:c_brand')!.textContent).toBe('On ad sets');
  abo.byKey('row:meta_ads:act_1:c_brand').click(); await abo.flush();
  expect(abo.$('#act-budget')).toBeNull();
  expect(abo.$('#act-budget-why')).toBeNull();
  expect(abo.$('#act-kids')!.textContent).toBe('Set ad set budgets');
  expect(abo.$('#act-drill')).toBeNull();
  expect(h.errors).toEqual([]); expect(abo.errors).toEqual([]);
});

it('takes the amount in the selection bar, and only the preview with Confirm changes a budget', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: budgetHost() });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  await h.click('#act-budget');
  expect(h.$('#sel-slot #selbar.budget')).not.toBeNull();
  expect(h.$('#sheet')!.hidden).toBe(true);
  expect(h.doc.activeElement!.id).toBe('bud-amount');
  expect(h.$('#bud-amount')!.getAttribute('aria-label')).toBe('Daily budget for each ad set, EUR');
  expect([...h.doc.querySelectorAll('#selbar .acts .btn')].map(b => b.id)).toEqual(['bud-cancel', 'bud-preview']);
  expect(h.$('#bud-preview')!.textContent).toBe('Set budget');
  expect(h.tools('change_campaigns')).toEqual([]);
  for (const bad of ['', '0', '-20', 'abc', '12abc', '1.2.3']) {
    await typeBudget(h, bad);
    await h.click('#bud-preview');
    expect(h.$('#bud-bad')!.textContent).toBe('Enter an amount above zero.');
    expect(h.$('#bud-amount')!.getAttribute('aria-invalid')).toBe('true');
  }
  expect(h.tools('change_campaigns')).toEqual([]);
  await typeBudget(h, '3,500');
  expect(h.$('#bud-preview')!.textContent).toBe('Set €3,500 a day');
  expect(h.tools('change_campaigns')).toEqual([]);
  h.$('#bud-amount')!.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await h.flush();
  const [preview] = h.tools('change_campaigns');
  expect(preview.params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'adset', ids: ['s_1'], action: 'set_daily_budget', names: { s_1: 'Brand FR / Broad' }, daily_budget: 3500, currency: 'EUR' });
  expect(preview.params.arguments.confirm_token).toBeUndefined();
  expect(h.$('.sheet-head .eyebrow')!.textContent).toBe('Meta · Acme FR');
  expect(h.$('#sheet-title')!.textContent).toBe('Set €3,500 a day on 1 ad set');
  expect(h.$('.diff li .chg')!.textContent).toBe('€50, €3,500');
  expect(h.$('.sheet-sum')!.textContent).toBe('A new budget applies from now and can change spend today.Nothing changes in Meta until you confirm.');
  expect(h.$('#sheet-confirm')!.textContent).toBe('Confirm: €3,500 a day');
  expect(h.tools('change_campaigns')).toHaveLength(1);
  await h.click('#sheet-cancel');
  expect(h.doc.activeElement!.id).toBe('bud-amount');
  expect((h.$('#bud-amount') as HTMLInputElement).value).toBe('3,500');
  expect(h.tools('change_campaigns')).toHaveLength(1);
  await h.click('#bud-preview');
  const reads = h.tools('get_account_entities').length;
  await h.click('#sheet-confirm');
  expect(h.tools('change_campaigns').at(-1).params.arguments).toMatchObject({ action: 'set_daily_budget', daily_budget: 3500, ids: ['s_1'], confirm_token: 'tok_b' });
  expect(h.$('#sel-result')!.textContent).toBe('Budget set on 1 ad set');
  expect(h.$('#bud-amount')).toBeNull();
  expect(cellOf(h, 'adset:meta_ads:act_1:s_1')!.textContent).toBe('€3,500');
  expect(h.tools('get_account_entities').length).toBeGreaterThan(reads);
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'adset' });
  expect(h.lastContext().structuredContent.changes.at(-1)).toMatchObject({ action: 'set_daily_budget', level: 'adset', ids: ['s_1'], dailyBudget: 3500, currency: 'EUR' });
  expect(h.errors).toEqual([]);
});

it('leaves the budget field on Escape without clearing the ticks, and ends it when the ticks no longer allow one', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  await h.click('#act-budget');
  await typeBudget(h, '120');
  h.$('#bud-amount')!.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#bud-amount')).toBeNull();
  expect(h.byKey('adset:meta_ads:act_1:s_1').checked).toBe(true);
  expect(h.doc.activeElement!.id).toBe('act-budget');
  await h.click('#act-budget');
  h.byKey('adset:meta_ads:act_1:s_3').click(); await h.flush();
  expect(h.$('#bud-amount')).toBeNull();
  expect(h.$('#act-budget-why')).not.toBeNull();
  expect(h.tools('change_campaigns')).toEqual([]);
  expect(h.errors).toEqual([]);
});

it("shows a client rule's refusal as the server wrote it, with no retry and no way around it", async () => {
  const rule = 'This change conflicts with the client rule "Raise a budget by 30% at most in a day" (+7,000% in 24 h). Nothing was changed.';
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    change_campaigns: () => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'CLIENT_RULE', message: rule, recoverable: false, next_action: 'Only if they explicitly approve an exception, call the same tool again with override_rules=["r1"].' } }) }, { type: 'text', text: 'Workspace: Acme Group (ws_acme). Use workspace_id=ws_acme for follow-up calls.' }] }),
  } });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  await h.click('#act-budget');
  await typeBudget(h, '3500');
  await h.click('#bud-preview');
  expect(h.$('#sheet-error')!.textContent).toBe(rule);
  expect(h.$('#sheet-error')!.getAttribute('data-level')).toBe('rule');
  expect(h.$('#sheet-retry')).toBeNull();
  expect(h.$('#sheet-confirm')).toBeNull();
  expect(h.tools('change_campaigns')).toHaveLength(1);
  expect(h.tools('change_campaigns')[0].params.arguments.override_rules).toBeUndefined();
  await h.click('#sheet-cancel');
  expect(h.doc.activeElement!.id).toBe('bud-amount');
  expect((h.$('#bud-amount') as HTMLInputElement).value).toBe('3500');
  expect(h.tools('change_campaigns')).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

it("reads a campaign's new budget again, and its ad sets' with it", async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: budgetHost() });
  await h.tab('adset');
  await h.tab('campaign');
  h.byKey('row:meta_ads:act_1:c_prosp').click(); await h.flush();
  await h.click('#act-budget');
  await typeBudget(h, '150');
  await h.click('#bud-preview');
  expect(h.$('.diff li .chg')!.textContent).toBe('€120, €150');
  const snaps = h.tools('get_account_snapshot').length, ents = h.tools('get_account_entities').length;
  await h.click('#sheet-confirm');
  expect(h.$('#sel-result')!.textContent).toBe('Budget set on 1 campaign');
  expect(cellOf(h, 'row:meta_ads:act_1:c_prosp')!.textContent).toBe('€150');
  expect(h.tools('get_account_snapshot').length).toBe(snaps + 1);
  expect(h.tools('get_account_entities').slice(ents).map((c: any) => c.params.arguments.level)).toContain('adset');
  await h.tab('adset');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_3')!.textContent).toBe('Campaign €150');
  expect(h.errors).toEqual([]);
});

it('reads amounts the way they are typed in French', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { locale: 'fr-FR', 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: { change_campaigns: (args: any) => budgetPreview(args) } });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  await h.click('#act-budget');
  await typeBudget(h, '75,5');
  await h.click('#bud-preview');
  expect(h.tools('change_campaigns')[0].params.arguments.daily_budget).toBe(75.5);
  await h.click('#sheet-cancel');
  await typeBudget(h, '3 500');
  await h.click('#bud-preview');
  expect(h.tools('change_campaigns')[1].params.arguments.daily_budget).toBe(3500);
  expect(h.errors).toEqual([]);
});

const confirmed = (args: any) => ({ structuredContent: { applied: true, platform: args.platform, action: args.action, level: args.level, results: args.ids.map((id: string) => ({ id, ok: true, error: null })) } });
const pickMenu = async (h: any, label: string) => {
  await h.click('#ent-change');
  const item = [...h.doc.querySelectorAll('#pop [role="menuitem"]')].find((o: any) => o.textContent === label) as HTMLElement;
  expect(item).toBeTruthy();
  item.click(); await h.flush();
};

it('sets a lifetime budget in total wording, sends set_lifetime_budget and shows before and after', async () => {
  const life = (args: any) => { const base = entities(args); return args.level !== 'adset' ? base : { ...base, rows: base.rows.map((r: any) => r.id === 's_2' ? { ...r, budget: { amount: 1600, period: 'lifetime', from: 'self' } } : r) }; };
  const host = budgetHost(life);
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    get_account_entities: host.get_account_entities,
    change_campaigns: (args: any) => args.confirm_token ? host.change_campaigns(args) : { structuredContent: { preview: true, platform: 'meta_ads', action: args.action, level: args.level, currency: 'EUR',
      items: args.ids.map((id: string) => ({ id, name: args.names[id], before: { lifetimeBudget: 1600 }, after: { lifetimeBudget: args.lifetime_budget } })),
      warnings: ['A new lifetime budget changes how fast the rest of it is spent, from now.'], confirmToken: 'tok_l', expiresAt: '' } },
  } });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_2').click(); await h.flush();
  expect(h.$('#act-budget')!.textContent).toBe('Lifetime budget');
  await h.click('#act-budget');
  expect(h.$('#bud-amount')!.getAttribute('aria-label')).toBe('Lifetime budget for each ad set, EUR');
  expect(h.$('#selbar .bud-field .per')!.textContent).toBe('total');
  await typeBudget(h, '2000');
  expect(h.$('#bud-preview')!.textContent).toBe('Set €2,000 total');
  expect(h.tools('change_campaigns')).toEqual([]);
  await h.click('#bud-preview');
  const [preview] = h.tools('change_campaigns');
  expect(preview.params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'adset', ids: ['s_2'], action: 'set_lifetime_budget', names: { s_2: 'Brand FR / Retargeting' }, lifetime_budget: 2000, currency: 'EUR' });
  expect(h.$('#sheet-title')!.textContent).toBe('Set €2,000 total on 1 ad set');
  expect(h.$('.diff li .chg')!.textContent).toBe('€1,600, €2,000 total');
  expect(h.$('.sheet-body .warns')).toBeNull();
  expect(h.$('.sheet-sum')!.textContent).toContain('A new lifetime budget changes how fast the rest of it is spent, from now.');
  expect(h.$('#sheet-confirm')!.textContent).toBe('Confirm: €2,000 total');
  await h.click('#sheet-confirm');
  expect(h.tools('change_campaigns').at(-1).params.arguments).toMatchObject({ action: 'set_lifetime_budget', lifetime_budget: 2000, confirm_token: 'tok_l' });
  expect(h.$('#sel-result')!.textContent).toBe('Budget set on 1 ad set');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_2')!.textContent).toBe('€2,000 lifetime');
  expect(h.lastContext().structuredContent.changes.at(-1)).toMatchObject({ action: 'set_lifetime_budget', ids: ['s_2'], lifetimeBudget: 2000 });
  expect(h.errors).toEqual([]);
});

it("changes the campaign's budget from ad sets that run on it: parent IDs once, level campaign, and both levels read again", async () => {
  const cbo = (args: any) => {
    const base = entities(args); if (args.level !== 'adset') return base;
    const more = [
      { id: 's_4', name: 'Prospecting / Interests', campaignId: 'c_prosp', campaignName: 'Prospecting', budget: { amount: 120, period: 'daily', from: 'campaign' } },
      { id: 's_5', name: 'Retargeting / Visitors', campaignId: 'c_retarg', campaignName: 'Retargeting', budget: { amount: 40, period: 'daily', from: 'campaign' } },
    ].map(r => ({ ...r, adsetId: null, adsetName: null, current: vals(50, 2), previous: vals(40, 2) })).filter(r => !args.campaign_ids || args.campaign_ids.includes(r.campaignId));
    return { ...base, rows: [...base.rows, ...more], total: base.rows.length + more.length };
  };
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: budgetHost(cbo) });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_3').click(); h.byKey('adset:meta_ads:act_1:s_4').click(); await h.flush();
  expect(h.$('#act-budget')!.textContent).toBe('Campaign budget');
  await h.click('#act-budget');
  expect(h.$('#selbar .count')!.textContent).toBe('Campaign Prospecting');
  expect(h.$('#bud-note')!.textContent).toBe('Shared by its 2 ad sets');
  expect(h.$('#bud-amount')!.getAttribute('aria-label')).toBe('Daily budget of campaign Prospecting, EUR');
  await typeBudget(h, '1900');
  expect(h.$('#bud-preview')!.textContent).toBe('Set €1,900 a day');
  await h.click('#bud-preview');
  expect(h.tools('change_campaigns')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'campaign', ids: ['c_prosp'], action: 'set_daily_budget', names: { c_prosp: 'Prospecting' }, daily_budget: 1900, currency: 'EUR' });
  expect(h.$('#sheet-title')!.textContent).toBe('Set €1,900 a day on campaign Prospecting');
  expect(h.$('#sheet-covers')!.textContent).toBe('Shared by its 2 ad sets.');
  expect(h.$('.diff li .chg')!.textContent).toBe('€120, €1,900');
  const snaps = h.tools('get_account_snapshot').length, ents = h.tools('get_account_entities').length;
  await h.click('#sheet-confirm');
  expect(h.$('#sel-result')!.textContent).toBe('Budget set on 1 campaign');
  expect(h.tools('get_account_snapshot').length).toBe(snaps + 1);
  expect(h.tools('get_account_entities').slice(ents).map((c: any) => c.params.arguments.level)).toContain('adset');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_3')!.textContent).toBe('Campaign €1,900');
  expect(cellOf(h, 'adset:meta_ads:act_1:s_4')!.textContent).toBe('Campaign €1,900');
  h.byKey('adset:meta_ads:act_1:s_3').click(); h.byKey('adset:meta_ads:act_1:s_5').click(); h.byKey('adset:meta_ads:act_1:s_4').click(); await h.flush();
  await h.click('#act-budget');
  expect(h.$('#selbar .count')!.textContent).toBe('2 campaigns');
  expect(h.$('#bud-note')!.textContent).toBe('Each covers every ad set in it');
  await typeBudget(h, '200');
  await h.click('#bud-preview');
  expect(h.tools('change_campaigns').at(-1).params.arguments).toMatchObject({ level: 'campaign', ids: ['c_prosp', 'c_retarg'], names: { c_prosp: 'Prospecting', c_retarg: 'Retargeting' }, daily_budget: 200 });
  expect(h.$('#sheet-title')!.textContent).toBe('Set €200 a day on 2 campaigns');
  expect(h.errors).toEqual([]);
});

it('gives Google campaigns their budget, lists every campaign of a shared one before Confirm, and sends ad groups to their campaign', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [{ ...snapshot().workspaces[0], accounts: [GOOGLE] }] });
  const snap = () => ({ ...googleSnapshot(), breakdown: { ...googleSnapshot().breakdown, rows: googleSnapshot().breakdown.rows.map((r: any) => ({ ...r, status: 'active', statusRaw: 'ENABLED', budget: r.id === 'c_pmax' ? { amount: 90, period: 'daily', from: 'self', shared: true } : { amount: 45, period: 'daily', from: 'self' } })) } });
  const shared = [{ id: 'c_pmax', name: 'PMax / Catalog' }, { id: 'c_gen', name: 'Generic / FR' }, { id: 'c_comp', name: 'Shopping / All' }];
  const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/4817' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: snap() }),
    get_account_entities: (args: any) => ({ structuredContent: googleEntities(args) }),
    change_campaigns: (args: any) => args.confirm_token ? confirmed(args) : { structuredContent: { preview: true, platform: 'google_ads', action: args.action, level: args.level, currency: 'EUR',
      items: args.ids.map((id: string) => ({ id, name: args.names[id], before: { dailyBudget: id === 'c_pmax' ? 90 : 45 }, after: { dailyBudget: args.daily_budget }, ...(id === 'c_pmax' ? { sharedWith: shared } : {}) })),
      warnings: ['A new budget applies from now and can change spend today.', ...(args.ids.includes('c_pmax') ? ['PMax / Catalog uses a shared budget: the new amount applies to 3 campaigns (PMax / Catalog, Generic / FR, Shopping / All).'] : [])], confirmToken: 'tok_g', expiresAt: '' } },
  } });
  h.byKey('row:google_ads:4817:c_pmax').click(); await h.flush();
  expect(h.$('#act-budget')!.textContent).toBe('Daily budget');
  await h.click('#act-budget');
  expect(h.$('#bud-note')!.textContent).toBe('Shared with other campaigns');
  await typeBudget(h, '120');
  await h.click('#bud-preview');
  expect(h.tools('change_campaigns')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'google_ads', account_id: '4817', level: 'campaign', ids: ['c_pmax'], action: 'set_daily_budget', names: { c_pmax: 'PMax / Catalog' }, daily_budget: 120, currency: 'EUR' });
  expect(h.$('#sheet-title')!.textContent).toBe('Set €120 a day on 3 campaigns');
  expect(h.$('#sheet-shared h3')!.textContent).toBe('Shared budget: the new amount applies to these 3 campaigns');
  expect([...h.doc.querySelectorAll('#sheet-shared .shared-list .nm')].map(el => el.textContent)).toEqual(['PMax / Catalog', 'Generic / FR', 'Shopping / All']);
  expect(h.doc.querySelectorAll('.sheet-body .warns').length).toBe(1);
  const order = [...h.doc.querySelectorAll('.sheet-body > *')].map(el => el.id || el.className);
  expect(order.indexOf('sheet-shared')).toBeLessThan(order.indexOf('sheet-sum'));
  expect(h.$('.diff li .chg')!.textContent).toBe('€90, €120');
  await h.click('#sheet-cancel'); await h.click('#bud-cancel');
  h.byKey('row:google_ads:4817:c_pmax').click(); await h.flush();
  await h.tab('adset');
  expect(cellOf(h, 'adset:google_ads:4817:g_1')!.textContent).toBe('Campaign €45');
  h.byKey('adset:google_ads:4817:g_1').click(); await h.flush();
  expect(h.$('#act-budget')!.textContent).toBe('Campaign budget');
  await h.click('#act-budget');
  expect(h.$('#selbar .count')!.textContent).toBe('Campaign Search / Brand');
  await typeBudget(h, '60');
  await h.click('#bud-preview');
  expect(h.tools('change_campaigns').at(-1).params.arguments).toMatchObject({ platform: 'google_ads', level: 'campaign', ids: ['c_search'], action: 'set_daily_budget', daily_budget: 60 });
  expect(h.$('#sheet-shared')).toBeNull();
  expect(h.errors).toEqual([]);
});

it('leads from a campaign that keeps no budget to its ad sets, filtered to it', async () => {
  const snap: any = withStates(); snap.breakdown.rows[0].budget = null;
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: { get_account_snapshot: () => ({ structuredContent: snap }) } });
  h.byKey('row:meta_ads:act_1:c_brand').click(); await h.flush();
  await h.click('#act-kids');
  expect(h.$('#tab-adset')!.getAttribute('aria-selected')).toBe('true');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'adset', campaign_ids: ['c_brand'] });
  expect(h.byKey('adset:meta_ads:act_1:s_3')).toBeFalsy();
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  expect(h.$('#act-budget')!.textContent).toBe('Daily budget');
  expect(h.tools('change_campaigns')).toEqual([]);
  expect(h.errors).toEqual([]);
});

it("offers the same budgets on the entity page: the campaign's from an ad set, the ad sets' from a campaign that keeps none", async () => {
  const snap: any = withStates(); snap.breakdown.rows[0].budget = null;
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: { ...budgetHost(), get_account_snapshot: () => ({ structuredContent: snap }) } });
  await h.tab('adset');
  h.$('[data-enter="adset:meta_ads:act_1:s_3"]')!.click(); await h.flush();
  await pickMenu(h, 'Campaign budget');
  expect(h.$('#sheet-title')!.textContent).toBe("Set the campaign's budget");
  expect(h.$('label[for="budget-amount"]')!.textContent).toBe('Daily budget of campaign Prospecting');
  expect(h.$('#budget-covers')!.textContent).toBe('Used by its one ad set');
  expect(h.tools('change_campaigns')).toEqual([]);
  const input = h.$('#budget-amount') as HTMLInputElement; input.value = '0'; input.dispatchEvent(new h.w.Event('input'));
  await h.click('#sheet-preview');
  expect(h.$('#budget-bad')).not.toBeNull();
  expect(h.tools('change_campaigns')).toEqual([]);
  input.value = '150'; input.dispatchEvent(new h.w.Event('input'));
  await h.click('#sheet-preview');
  expect(h.tools('change_campaigns')[0].params.arguments).toMatchObject({ level: 'campaign', ids: ['c_prosp'], action: 'set_daily_budget', daily_budget: 150 });
  expect(h.$('#sheet-title')!.textContent).toBe('Set €150 a day on campaign Prospecting');
  await h.click('#sheet-confirm');
  expect(h.tools('change_campaigns').at(-1).params.arguments.confirm_token).toBe('tok_b');
  await h.click('#sheet-done');
  h.$('#crumb-back')!.click(); await h.flush();
  await h.tab('campaign');
  h.$('[data-enter="row:meta_ads:act_1:c_brand"]')!.click(); await h.flush();
  await h.click('#ent-change');
  const labels = [...h.doc.querySelectorAll('#pop [role="menuitem"]')].map(o => o.textContent);
  expect(labels).toContain('Set ad set budgets');
  expect(labels).not.toContain('Daily budget');
  h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await h.flush();
  await pickMenu(h, 'Set ad set budgets');
  expect(h.$('#tab-adset')!.getAttribute('aria-selected')).toBe('true');
  expect(h.errors).toEqual([]);
});

it("shows the server's refusal of a budget that does not fit as it wrote it, with no retry", async () => {
  const refusal = 'FR_Prospecting_2026 has a lifetime budget: set its lifetime budget instead. Nothing was changed.';
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    change_campaigns: () => ({ isError: true, content: [{ type: 'text', text: refusal }] }),
  } });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_1').click(); await h.flush();
  await h.click('#act-budget');
  await typeBudget(h, '80');
  await h.click('#bud-preview');
  expect(h.$('#sheet-error')!.textContent).toBe(refusal);
  expect(h.$('#sheet-retry')).toBeNull();
  expect(h.$('#sheet-confirm')).toBeNull();
  expect(h.tools('change_campaigns')).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

it('explains when the plan, the role or the client cannot change campaigns, and gives Google campaigns their budget', async () => {
  const noPlan = await mount({ payload: snapshot({ ...OWNER, access: { role: 'admin', canManageSources: true, writes: false } }), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  noPlan.byKey('row:meta_ads:act_1:c_brand').click();
  await noPlan.flush();
  expect(noPlan.$('#act-locked')!.textContent).toBe('Your current plan or role cannot change campaigns.');
  expect(noPlan.$('#act-pause')).toBeNull();
  expect(noPlan.$('#sel-analyze')).not.toBeNull();

  const readOnly = await mount({ payload: snapshot({ ...OWNER, selectedWorkspaceId: 'ws_globex' }), hostContext: { 'openai/deepLink': { url: '/accounts/tiktok_ads/7001' } }, replies: { get_account_snapshot: () => ({ structuredContent: { ...accountSnapshot(), platform: 'tiktok_ads', accountId: '7001', workspaceId: 'ws_globex', currency: 'USD' } }) } });
  readOnly.byKey('row:tiktok_ads:7001:c_brand').click();
  await readOnly.flush();
  expect(readOnly.$('#act-locked')).not.toBeNull();

  const google = await mount({ payload: snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [{ platform: 'google_ads', platformLabel: 'Google Ads', logoUrl: LOGO, accountId: '123', name: 'Acme Search', currency: 'EUR', snapshot: true }] }] }), hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/123' } } });
  google.byKey('row:google_ads:123:c_brand').click();
  await google.flush();
  expect([...google.doc.querySelectorAll('#selbar .act .btn:not(.drill)')].map(b => b.id)).toEqual(['act-activate', 'act-budget', 'act-pause']);
  for (const h of [noPlan, readOnly, google]) expect(h.errors).toEqual([]);
});

it('pauses, checks and archives an alert from its page, with the revision and a fresh request ID', async () => {
  const h = await mount({ payload: withRules(), hostContext: { 'openai/deepLink': { url: '/alerts' } }, replies: {
    manage_alert: () => ({ structuredContent: { ok: true } }),
    open_ads_cockpit: () => ({ structuredContent: withRules() }),
  } });
  const toggle = h.$('[data-fk="manage:alert:rule_cpa"]')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.getAttribute('aria-label')).toBe('Manage CPA guard');
  await h.click('[data-fk="manage:alert:rule_cpa"]');
  expect([...h.doc.querySelectorAll('#manage-alert\\:rule_cpa .btn')].map(b => b.getAttribute('data-act'))).toEqual(['pause', 'run_once', 'archive']);

  await h.click('[data-fk="m:pause:alert:rule_cpa"]');
  const [call] = h.tools('manage_alert');
  expect(call.params.arguments).toMatchObject({ id: 'rule_cpa', revision: 4, action: 'pause' });
  expect(call.params.arguments.request_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(h.tools('open_ads_cockpit')).toHaveLength(1);
  expect(h.$('#status')!.textContent).toBe('Paused CPA guard.');

  await h.click('[data-fk="m:run_once:alert:rule_cpa"]');
  expect(h.tools('manage_alert').at(-1).params.arguments.action).toBe('run_once');
  expect(h.tools('manage_alert').at(-1).params.arguments.request_id).not.toBe(call.params.arguments.request_id);

  await h.click('[data-fk="m:archive:alert:rule_cpa"]');
  expect(h.$('#manage-alert\\:rule_cpa .q')!.textContent).toBe('Archive “CPA guard”? It stops checking and leaves this list.');
  expect(h.doc.activeElement!.getAttribute('data-fk')).toBe('keep:alert:rule_cpa');
  await h.click('[data-fk="keep:alert:rule_cpa"]');
  expect(h.tools('manage_alert')).toHaveLength(2);
  await h.click('[data-fk="m:archive:alert:rule_cpa"]');
  await h.click('[data-fk="archive-yes:alert:rule_cpa"]');
  expect(h.tools('manage_alert').at(-1).params.arguments).toMatchObject({ id: 'rule_cpa', revision: 4, action: 'archive' });
  expect(h.errors).toEqual([]);
});

it('runs, pauses and archives a Sheets export from its page, and shows a refusal in place', async () => {
  let refuse = false;
  const h = await mount({ payload: withRules(), hostContext: { 'openai/deepLink': { url: '/exports' } }, replies: {
    manage_sheet_export: () => refuse ? { isError: true, content: [{ type: 'text', text: 'This export changed since it was read. Refresh and try again.' }] } : { structuredContent: { ok: true } },
    open_ads_cockpit: () => ({ structuredContent: withRules() }),
  } });
  await h.click('[data-fk="manage:export:exp_1"]');
  expect([...h.doc.querySelectorAll('#manage-export\\:exp_1 .btn')].map(b => b.getAttribute('data-act'))).toEqual(['pause', 'run', 'archive']);
  await h.click('[data-fk="m:run:export:exp_1"]');
  expect(h.tools('manage_sheet_export').at(-1).params.arguments).toMatchObject({ id: 'exp_1', revision: 7, action: 'run' });
  expect(h.tools('open_ads_cockpit')).toHaveLength(1);
  refuse = true;
  await h.click('[data-fk="m:pause:export:exp_1"]');
  expect(h.$('#manage-export\\:exp_1 .err')!.textContent).toBe('This export changed since it was read. Refresh and try again.');
  expect(h.$('#group-exports .row-acts .btn')!.textContent).toBe('Fix in chat');
  expect(h.errors).toEqual([]);
});

it('offers up to four requests chosen from what the cockpit knows, sent as plain questions', async () => {
  const starts = (x: any) => [...x.doc.querySelectorAll('.start')].map((el: any) => el.getAttribute('data-start'));
  const h = await mount({ payload: snapshot(OWNER) });
  expect(cardTitles(h)).toEqual(expect.arrayContaining(['CPA guard', 'Autumn launch']));
  expect(starts(h)).toEqual([]);
  expect(h.tools('get_sources')).toEqual([]);
  const nothing = { alerts: { entitled: true, active: 3, limit: 25, recent: [] }, exports: [] };
  const paused = await mount({ payload: snapshot({ ...OWNER, ...nothing, launches: [{ id: 'launch_2', title: 'Winter drop', status: 'created_paused', workspaceId: 'ws_acme', platforms: ['meta_ads'], succeededSteps: 9, totalSteps: 9, updatedAt: '2026-09-28T18:00:00Z' }] }) });
  expect(starts(paused)).toEqual(['launch', 'weekly', 'report', 'studio']);
  expect(paused.$('[data-start="launch"]')!.textContent).toContain('Pick up Winter drop');
  const quiet = await mount({ payload: snapshot({ ...OWNER, ...nothing, launches: [] }) });
  expect(starts(quiet)).toEqual(['weekly', 'report', 'studio', 'waste']);
  await quiet.click('[data-start="weekly"]');
  const weekly = quiet.method('ui/message').at(-1).params;
  expect(weekly.content[0]._meta['openai/title']).toBe('Weekly review · Acme Group');
  expect(weekly.content[0].text).toContain('ws_acme');
  expect(weekly.content[1].text).toMatch(/^Give me a weekly review of Acme Group/);
  expect(weekly.content[1].text.endsWith('Do not change anything yet.')).toBe(true);
  await quiet.click('[data-start="studio"]');
  const studio = quiet.method('ui/message').at(-1).params.content.map((b: any) => b.text).join('\n');
  expect(studio).toContain('Create three new visuals from my best Meta ad');
  expect(studio).toContain('act_1');
  expect(studio.endsWith('Publish nothing before I approve the proposal.')).toBe(true);

  const calm = await mount({ payload: snapshot({ ...OWNER, access: { role: 'member', canManageSources: false, writes: false }, alerts: { entitled: true, active: 0, limit: 25, recent: [] }, launches: [], exports: [], automations: [] }) });
  expect(starts(calm)).toEqual(['weekly', 'report', 'waste', 'alert']);
  await calm.click('[data-start="alert"]');
  expect(calm.method('ui/message').at(-1).params.content.at(-1).text.endsWith('Create nothing before I confirm.')).toBe(true);
  const plain = await mount({ payload: snapshot({ ...OWNER, access: { role: 'member', canManageSources: false, writes: false }, alerts: { entitled: false, active: 0, limit: 0, recent: [] }, launches: [], exports: [], automations: [] }) });
  expect(starts(plain)).toEqual(['weekly', 'report', 'waste', 'compare']);
  await plain.click('[data-start="compare"]');
  expect(plain.method('ui/message').at(-1).params.content.at(-1).text).toContain('Never add figures across platforms.');
  const agency = await mount({ payload: snapshot({ ...OWNER, selectedWorkspaceId: null }) });
  expect(agency.$('.start')).toBeNull();
  expect(agency.$('#main')!.textContent).toContain('Workspaces');
  const all = [quiet, calm, plain].flatMap(x => x.method('ui/message')).map((m: any) => JSON.stringify(m.params));
  for (const m of all) expect(m).not.toMatch(/[\u2013\u2014]/);
  for (const x of [h, paused, quiet, calm, plain]) expect(x.errors).toEqual([]);
});

it('opens the creative report inside the cockpit, from home and from the account tabs, never through the conversation', async () => {
  const h = await mount({ payload: snapshot({ ...OWNER, alerts: { entitled: true, active: 3, limit: 25, recent: [] }, launches: [], exports: [] }) });
  const report = h.$('[data-start="report"]')!;
  expect(report.textContent).toContain('Creative report for Acme FR');
  await h.click('[data-start="report"]');
  expect(h.method('ui/message')).toEqual([]);
  expect(h.$('#page-title')!.textContent).toBe('Acme FR');
  expect(h.$('[role="tab"][aria-selected="true"]')!.getAttribute('data-tab')).toBe('creatives');
  const [call] = h.tools('get_creative_performance');
  expect(call.params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', since: utcDay(-7), until: utcDay(-1), metrics: ['spend', 'conversions', 'cpa', 'roas', 'ctr', 'impressions', 'cpc', 'cpm'], limit: 32 });
  expect(h.tools('get_creative_gallery')).toEqual([]);
  expect(h.$('#period')).toBeNull();
  expect(h.$('#cr-period .lbl')!.textContent).toBe('Last 7 days');
  await h.click('#cr-period');
  expect([...h.doc.querySelectorAll('#pop [data-preset]')].map(o => o.getAttribute('data-preset'))).toEqual(['yesterday', 'last_7_days', 'last_14_days', 'last_30_days', 'this_month', 'last_month']);
  expect(h.$('#pop [data-preset="last_7_days"]')!.getAttribute('aria-pressed')).toBe('true');
  h.w.document.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#pop')!.children.length).toBe(0);
  expect([...h.doc.querySelectorAll('.scores .kpick .lbl')].map(e => e.textContent)).toEqual(['Spend', 'Conversions', 'CPA']);
  expect(h.$('.scores')!.textContent).toContain('€5,000');
  expect(h.doc.querySelectorAll('.ccard').length).toBe(32);
  const cpa = (key: string) => [...h.doc.querySelectorAll(`[data-row-key="crea:meta_ads:act_1:${key}"] .cfig`)].find(f => f.querySelector('.k')!.textContent === 'CPA')!.querySelector('.d')!;
  expect(cpa('cr_1').getAttribute('data-tone')).toBe('bad');
  expect(cpa('cr_2').getAttribute('data-tone')).toBe('good');
  expect(cpa('cr_1').textContent).toContain('above the account, worse');
  expect(h.$('[data-row-key="crea:meta_ads:act_1:cr_1"] .cfig .d[data-tone]:not(.dslot)')).not.toBeNull();

  expect(h.$('#cr-more')!.textContent).toBe('Load 32 more');
  await h.click('#cr-more');
  expect(h.tools('get_creative_performance').at(-1).params.arguments).toMatchObject({ offset: 32, limit: 32, since: utcDay(-7) });
  expect(h.doc.querySelectorAll('.ccard').length).toBe(34);
  expect(h.$('#cr-more')).toBeNull();

  const calls = h.tools('get_creative_performance').length;
  await h.click('#cr-view-table');
  expect(h.tools('get_creative_performance').length).toBe(calls);
  expect(h.$('.tbl tr.total')!.textContent).toContain('All reported ads');
  expect(h.doc.querySelectorAll('.tbl tbody tr[data-row-key]').length).toBe(34);
  for (const x of [h]) expect(x.errors).toEqual([]);
});

it('swaps KPIs already read for free, reads again for a new one, and compares with the days just before', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } } });
  expect(h.tools('get_creative_performance')).toHaveLength(1);
  await h.click('#kpi-2');
  expect(h.$('#kpi-tray')).not.toBeNull();
  expect(h.doc.activeElement!.id).toBe('kpi-search');
  const search = h.$('#kpi-search') as HTMLInputElement;
  search.value = 'roas'; search.dispatchEvent(new h.w.Event('input'));
  expect([...h.doc.querySelectorAll('#kpi-list [role="option"]')].map(o => o.getAttribute('data-key'))).toEqual(['roas']);
  search.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await h.flush();
  expect(h.tools('get_creative_performance')).toHaveLength(1);
  expect([...h.doc.querySelectorAll('.scores .kpick .lbl')].map(e => e.textContent)).toEqual(['Spend', 'Conversions', 'ROAS']);
  expect(h.doc.activeElement!.id).toBe('kpi-2');
  await h.click('#kpi-1');
  (h.$('#kpi-1') as HTMLElement).focus();
  h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#kpi-tray')).toBeNull();
  expect(h.$('#page-title')!.textContent).toBe('Acme FR');
  expect(h.doc.activeElement!.id).toBe('kpi-1');
  await h.click('#kpi-add');
  const again = h.$('#kpi-search') as HTMLInputElement;
  again.value = 'hook'; again.dispatchEvent(new h.w.Event('input'));
  (h.$('#kpi-list [data-key="hookRate"]') as HTMLElement).click();
  await h.flush();
  expect(h.tools('get_creative_performance')).toHaveLength(2);
  expect(h.tools('get_creative_performance').at(-1).params.arguments.metrics.slice(0, 4)).toEqual(['spend', 'conversions', 'roas', 'hookRate']);
  expect([...h.doc.querySelectorAll('.scores .kpick .lbl')].map(e => e.textContent)).toEqual(['Spend', 'Conversions', 'ROAS', 'Hook rate']);

  await h.click('#cr-compare');
  await h.click('#pop [data-value="previous"]');
  const prev = h.tools('get_creative_performance').at(-1).params.arguments;
  expect(prev).toMatchObject({ since: utcDay(-14), until: utcDay(-8), limit: 60 });
  expect(prev.offset).toBeUndefined();
  const spendTile = h.$('.scores .kpi')!;
  expect(spendTile.querySelector('.d')!.getAttribute('data-tone')).toBeNull();
  await h.click('#cr-period');
  await h.click('#pop [data-preset="last_30_days"]');
  expect(h.tools('get_creative_performance').filter(c => c.params.arguments.since === utcDay(-30))[0].params.arguments).toMatchObject({ until: utcDay(-1), limit: 32 });
  expect(h.errors).toEqual([]);
});

it('drills down in place: a campaign opens onto its ad sets, an ad set onto its ads, one level per call', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  expect([...h.doc.querySelectorAll('[role="tab"]')].map(t => t.textContent)).toEqual(['Campaigns3', 'Ad sets', 'Ads', 'Creatives']);
  expect(h.tools('get_account_entities')).toEqual([]);
  const open = h.$('[data-fk="xp:row:meta_ads:act_1:c_brand"]') as HTMLButtonElement;
  expect(open.getAttribute('aria-expanded')).toBe('false');
  expect(open.getAttribute('aria-label')).toBe('Show the ad sets of Brand FR');
  await h.click('[data-fk="xp:row:meta_ads:act_1:c_brand"]');
  expect(h.tools('get_account_entities').map(c => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'adset', period: 'last_7_days', campaign_ids: ['c_brand'] }]);
  const kids = [...h.doc.querySelectorAll('tr.child[data-row-key^="adset:"]')];
  expect(kids.map(r => r.getAttribute('data-row-key'))).toEqual(['adset:meta_ads:act_1:s_1', 'adset:meta_ads:act_1:s_2']);
  expect((kids[0] as HTMLElement).style.getPropertyValue('--depth')).toBe('1');
  expect([...kids[1].querySelectorAll('.d')].map(d => d.firstChild!.textContent)).toEqual(['New']);
  expect(kids[1].querySelector('td:not(.c-sel):not(.c-bud)')!.querySelector('[data-new]')).not.toBeNull();
  expect(h.doc.activeElement!.getAttribute('data-fk')).toBe('xp:row:meta_ads:act_1:c_brand');
  await h.click('[data-fk="xp:adset:meta_ads:act_1:s_1"]');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'ad', adset_ids: ['s_1'] });
  expect([...h.doc.querySelectorAll('tr.child[data-row-key^="ad:"]')].map(r => (r as HTMLElement).style.getPropertyValue('--depth'))).toEqual(['2', '2']);
  const before = h.tools('get_account_entities').length;
  await h.click('[data-fk="xp:row:meta_ads:act_1:c_brand"]');
  expect(h.doc.querySelectorAll('tr.child').length).toBe(0);
  await h.click('[data-fk="xp:row:meta_ads:act_1:c_brand"]');
  expect(h.tools('get_account_entities').length).toBe(before);

  await h.tab('adset');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'adset', period: 'last_7_days' });
  expect(h.$('tr[data-row-key="adset:meta_ads:act_1:s_3"] .id')!.textContent).toBe('Prospecting · s_3');
  await h.tab('campaign');
  const n = h.tools('get_account_entities').length;
  await h.click('[data-fk="xp:row:meta_ads:act_1:c_prosp"]');
  expect(h.tools('get_account_entities').length).toBe(n);
  expect(h.$('tr.child[data-row-key="adset:meta_ads:act_1:s_3"]')).not.toBeNull();
  const strip = h.$('[role="tablist"]')!;
  (h.$('#tab-campaign') as HTMLElement).focus();
  strip.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  expect(h.doc.activeElement!.id).toBe('tab-adset');
  expect(h.$('[role="tab"][aria-selected="true"]')!.id).toBe('tab-campaign');
  expect(h.errors).toEqual([]);
});

it('narrows the levels below to the ticked parents, says so in one chip, and acts on one level at a time', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    change_campaigns: (args: any) => ({ structuredContent: { preview: true, platform: 'meta_ads', action: args.action, level: args.level, currency: 'EUR', items: args.ids.map((id: string) => ({ id, name: args.names[id], before: null, after: { status: 'paused' } })), warnings: [], confirmToken: 'tok', expiresAt: '' } }),
  } });
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  await h.click('#act-drill');
  expect(h.$('[role="tab"][aria-selected="true"]')!.getAttribute('data-tab')).toBe('adset');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'adset', campaign_ids: ['c_brand'] });
  expect(h.$('#lv-filter')!.textContent).toBe('In “Brand FR”');
  expect(h.doc.querySelectorAll('tr[data-row-key^="adset:"]:not(.child)').length).toBe(2);
  h.byKey('adset:meta_ads:act_1:s_1').click();
  await h.flush();
  expect(h.$('#selbar .count')!.textContent).toBe('2 selected');
  expect(h.$('#act-pause')!.textContent).toBe('Pause 1 ad set');
  expect([...h.doc.querySelectorAll('#selbar .act .btn:not(.drill)')].map(b => b.id)).toEqual(['act-activate', 'act-budget', 'act-pause']);
  await h.click('#act-pause');
  expect(h.tools('change_campaigns')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'adset', ids: ['s_1'], action: 'pause', names: { s_1: 'Brand FR / Broad' } });
  expect(h.$('#sheet-title')!.textContent).toBe('Pause 1 ad set');
  h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  await h.click('#act-drill');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'ad', adset_ids: ['s_1'] });
  expect(h.$('#lv-filter')!.textContent).toBe('In “Brand FR / Broad”');
  h.byKey('ad:meta_ads:act_1:ad_12').click();
  await h.flush();
  expect(h.$('#act-pause')!.textContent).toBe('Pause 1 ad');
  expect([...h.doc.querySelectorAll('#selbar .act .btn:not(.drill)')].map(b => b.id)).toEqual(['act-activate', 'act-pause']);
  const json = h.lastContext().structuredContent;
  expect(json.selection.map((i: any) => i.type)).toEqual(['campaign', 'adset', 'ad']);
  expect(json.selection[2]).toMatchObject({ id: 'ad_12', campaignId: 'c_brand', adsetId: 's_1', adsetName: 'Brand FR / Broad' });
  expect(json.view).toMatchObject({ tab: 'ad', narrowedTo: { campaignIds: [], adsetIds: ['s_1'] } });
  expect(h.lastContext().content.find((b: any) => b._meta && b._meta['getmcpads/key'] === 'ad:meta_ads:act_1:ad_12').text).toContain('Meta ad ad_12 · campaign “Brand FR” c_brand, ad set “Brand FR / Broad” s_1');
  await h.click('#lv-filter');
  expect(h.byKey('ad:meta_ads:act_1:ad_12').checked).toBe(true);
  expect(h.$('#lv-filter')!.textContent).toBe('In “Brand FR”');
  await h.click('#lv-filter');
  expect(h.$('#lv-filter')).toBeNull();
  expect(h.tools('get_account_entities').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'ad', period: 'last_7_days' });
  expect(h.errors).toEqual([]);
});

it('pauses the ads behind ticked creatives, and keeps Google ads to their ad group', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } }, replies: {
    change_campaigns: (args: any) => ({ structuredContent: { preview: true, platform: 'meta_ads', action: args.action, level: args.level, currency: 'EUR', items: args.ids.map((id: string) => ({ id, name: args.names[id], before: null, after: { status: 'paused' } })), warnings: [], confirmToken: 'tok', expiresAt: '' } }),
  } });
  h.byKey('crea:meta_ads:act_1:cr_1').click();
  h.byKey('crea:meta_ads:act_1:cr_2').click();
  await h.flush();
  expect(h.$('#selbar .count')!.textContent).toBe('2 creatives selected');
  expect(h.$('#act-pause')!.textContent).toBe('Pause 2 ads');
  await h.click('#act-pause');
  expect(h.tools('change_campaigns')[0].params.arguments).toMatchObject({ level: 'ad', ids: ['ad_11', 'ad_12'], names: { ad_11: 'Summer UGC A', ad_12: 'Ad ad_12' } });

  const google = await mount({ payload: snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [{ platform: 'google_ads', platformLabel: 'Google Ads', logoUrl: LOGO, accountId: '123', name: 'Acme Search', currency: 'EUR', snapshot: true }] }] }), hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/123?tab=ads' } } });
  expect([...google.doc.querySelectorAll('[role="tab"]')].map(t => t.textContent!.replace(/\d+$/, ''))).toEqual(['Campaigns', 'Ad groups', 'Ads', 'Products', 'Creatives']);
  google.byKey('ad:google_ads:123:ad_11').click();
  await google.flush();
  expect(google.$('#act-none')!.textContent).toBe('Google Ads cannot pause a single ad from here. Select its ad group instead.');
  expect(google.$('#act-pause')).toBeNull();
  for (const x of [h, google]) expect(x.errors).toEqual([]);
});

it('keeps sources without a drill-down to what they can show, and says when a level is partial', async () => {
  const base = snapshot(OWNER) as any;
  base.workspaces[0].accounts.push(
    { platform: 'pinterest_ads', platformLabel: 'Pinterest', logoUrl: 'https://app.example.com/home/assets/pinterest.svg', accountId: 'pin_1', name: 'Acme Pins', currency: 'EUR', snapshot: true },
    { platform: 'ga4', platformLabel: 'Google Analytics', logoUrl: 'https://app.example.com/home/assets/ga4.svg', accountId: 'p_1', name: 'Acme site', currency: 'EUR', snapshot: true },
    { platform: 'linkedin_ads', platformLabel: 'LinkedIn', logoUrl: 'https://app.example.com/home/assets/linkedin.svg', accountId: 'li_1', name: 'Acme LinkedIn', currency: 'EUR', snapshot: false });
  const pins = await mount({ payload: base, hostContext: { 'openai/deepLink': { url: '/accounts/pinterest_ads/pin_1' } } });
  expect([...pins.doc.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-tab'))).toEqual(['breakdown', 'creatives']);
  expect(pins.$('.xp')).toBeNull();
  const site = await mount({ payload: base, hostContext: { 'openai/deepLink': { url: '/accounts/ga4/p_1' } } });
  expect(site.$('[role="tablist"]')).toBeNull();
  expect(site.$('.lv-bar h2')!.textContent).toBe('Campaigns');
  const snap = await mount({ payload: base, hostContext: { 'openai/deepLink': { url: '/accounts/snapchat_ads/snap_9' } } });
  expect(snap.$('[role="tablist"]')).toBeNull();
  expect(snap.tools('get_creative_performance')[0].params.arguments).toMatchObject({ platform: 'snapchat_ads', limit: 32 });
  const linkedin = await mount({ payload: base, hostContext: { 'openai/deepLink': { url: '/accounts/linkedin_ads/li_1' } } });
  expect(linkedin.tools('get_creative_gallery')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'linkedin_ads', account_id: 'li_1', limit: 32 });
  expect(linkedin.tools('get_creative_performance')).toEqual([]);
  expect(linkedin.$('#cr-period')).toBeNull();
  for (const x of [pins, site, snap, linkedin]) expect(x.tools('get_account_entities')).toEqual([]);

  const partial = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=adsets' } }, replies: {
    get_account_entities: (args: any) => ({ structuredContent: { ...entities(args, { partial: true, warnings: ['The report reached its 1000-row limit; lower-spend rows may be missing.'], previous: null }), rows: entities(args).rows.map((r: any) => ({ ...r, previous: null })) } }),
  } });
  expect(partial.$('#main .lv .fine')!.textContent).toBe('The 3 highest-spending rows are shown.');
  expect(partial.$('details.notes')!.textContent).toContain('1000-row limit');
  expect(partial.$('tr[data-row-key^="adset:"] .d')).toBeNull();
  expect(partial.$('.new')).toBeNull();
  const failing = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=ads' } }, replies: { get_account_entities: () => { throw new Error('Meta is rate limiting this account.'); } } });
  expect(failing.$('#main')!.textContent).toContain('Ads could not load. Meta is limiting requests right now. Try again in a few minutes.');
  expect(failing.$('[data-fk="lv-retry"]')).not.toBeNull();
  for (const x of [partial, failing]) expect(x.errors).toEqual([]);
});

it('colours a change by better or worse for its metric, never by up or down', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  const tone = (label: string) => [...h.doc.querySelectorAll('.hfig')].find(k => k.querySelector('dt')!.textContent === label)!.querySelector('.d')!;
  expect([...h.doc.querySelectorAll('.hfig dt')].map(x => x.textContent)).toEqual(['Spend', 'Conversions', 'CPA', 'Impressions']);
  expect(tone('Spend').getAttribute('data-tone')).toBeNull();
  expect(tone('Impressions').getAttribute('data-tone')).toBeNull();
  expect(tone('Conversions').getAttribute('data-tone')).toBe('bad');
  expect(tone('CPA').getAttribute('data-tone')).toBe('bad');
  expect(tone('CPA').firstChild!.textContent).toBe('+25%');
  expect(tone('CPA').querySelector('.sr')!.textContent).toBe(' up versus the previous period, worse');
  const ctr = [...h.doc.querySelectorAll('tr[data-row-key="row:meta_ads:act_1:c_brand"] td')].map(td => td.querySelector('.d')).filter(Boolean);
  expect(ctr.length).toBeGreaterThan(0);
  expect(h.errors).toEqual([]);
});

it('lists the team and confirms an invitation on its summary before sending it', async () => {
  const team = { canInvite: true, role: 'owner', members: [{ name: 'Ana Ruiz', email: 'ana@acme.test', role: 'owner' }, { name: null, email: 'lea@acme.test', role: 'member' }], invitations: [{ email: 'jo@acme.test', role: 'member', expiresAt: '2026-10-06T10:00:00Z' }] };
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/team' } }, replies: {
    get_sources: () => ({ structuredContent: metaConnected(true) }),
    get_team: () => ({ structuredContent: team }),
    invite_teammate: (args: any) => ({ structuredContent: { ok: true, email: args.email, role: args.role, emailed: false, inviteUrl: 'https://app.example.com/invite/abc' } }),
  } });
  expect(h.$('#page-title')!.textContent).toBe('Sources');
  expect([...h.doc.querySelectorAll('.team-list li')].map(li => li.textContent)).toEqual(['ARAna Ruizana@acme.testOwner', 'LAlea@acme.testMember', 'jo@acme.testInvited · Member · expires Oct 6']);

  await h.click('#invite-open');
  expect(h.doc.activeElement!.id).toBe('invite-email');
  await h.click('#invite-review');
  expect(h.$('#invite-bad')!.textContent).toBe('Enter a valid email address.');
  const email = h.$('#invite-email') as HTMLInputElement;
  email.value = 'sam@acme.test';
  email.dispatchEvent(new h.w.Event('input'));
  await h.click('#invite-client');
  await h.click('#pop [data-value="ws_acme"]');
  await h.click('#invite-review');
  expect(h.$('#invite-q')!.textContent).toBe('Invite sam@acme.test as a member with read access to Acme Group?');
  expect(h.tools('invite_teammate')).toEqual([]);
  await h.click('#invite-send');
  expect(h.tools('invite_teammate')[0].params.arguments).toEqual({ email: 'sam@acme.test', role: 'member', workspace_ids: ['ws_acme'], permission: 'read' });
  expect(h.$('#invite-done-msg')!.textContent).toContain('Copy the invitation link and send it to sam@acme.test yourself.');
  expect(h.$('#invite-copy')).not.toBeNull();
  expect(h.tools('get_team')).toHaveLength(2);

  const member = await mount({ payload: snapshot({ ...OWNER, access: { role: 'member', canManageSources: false, writes: false } }), hostContext: { 'openai/deepLink': { url: '/team' } }, replies: {
    get_sources: () => ({ structuredContent: { ...metaConnected(true), canManage: false } }),
    get_team: () => ({ structuredContent: { ...team, canInvite: false } }),
  } });
  expect(member.$('#invite-open')).toBeNull();
  expect(member.$('#group-team')!.textContent).toContain('Only owners and admins can invite teammates.');
  expect(member.$('.tile')).toBeNull();
  expect(text(member)).toContain('Your access cannot connect platforms or choose ad accounts here.');
  expect(h.errors).toEqual([]);
  expect(member.errors).toEqual([]);
});

const key = (h: any, el: Element, k: string, o: Record<string, unknown> = {}) => { el.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o })); return h.flush(); };

it('replaces every native select with its own menu: arrows, letters, Enter and Escape', async () => {
  const h = await mount({ payload: snapshot({ ...OWNER, selectedWorkspaceId: null }) });
  expect(h.doc.querySelector('select')).toBeNull();
  const client = h.$('#client')!;
  expect(client.getAttribute('aria-haspopup')).toBe('listbox');
  expect(client.getAttribute('aria-expanded')).toBe('false');
  client.focus();
  await key(h, client, 'ArrowDown');
  const list = h.$('#pop-list')!;
  expect(client.getAttribute('aria-expanded')).toBe('true');
  expect(h.doc.activeElement).toBe(list);
  expect([...list.querySelectorAll('[role="option"] .ml')].map(o => o.textContent)).toEqual(['All workspaces', 'Acme Group', 'Globex', 'Manage workspaces']);
  expect(list.getAttribute('aria-activedescendant')).toBe('pop-opt-0');
  await key(h, list, 'g');
  expect(list.getAttribute('aria-activedescendant')).toBe('pop-opt-2');
  await key(h, list, 'Enter');
  expect(h.$('#pop')!.children.length).toBe(0);
  expect(h.$('#client .picker-label')!.textContent).toBe('Globex');
  expect(h.$('#main')!.textContent).toContain('Globex US');
  expect(h.doc.activeElement!.id).toBe('client');
  await key(h, h.$('#client')!, 'ArrowDown');
  await key(h, h.$('#pop-list')!, 'ArrowUp');
  await key(h, h.$('#pop-list')!, 'Escape');
  expect(h.$('#pop')!.children.length).toBe(0);
  expect(h.$('#client .picker-label')!.textContent).toBe('Globex');
  expect(h.errors).toEqual([]);
});

it('picks a period: a preset at once, a custom range on Apply, never today by default', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  const first = h.tools('get_account_snapshot').length;
  await h.click('#period');
  const pop = h.$('#pop-el')!;
  expect(pop.getAttribute('role')).toBe('dialog');
  expect(h.$('#cal-since')!.textContent).toBe('FromSep 22, 2026');
  expect(h.$('#cal-until')!.textContent).toBe('ToSep 28, 2026');
  expect(h.$('td[data-day="2026-09-25"]')!.getAttribute('aria-selected')).toBe('true');
  expect(h.$('td[data-day="2026-09-29"]')!.getAttribute('aria-selected')).toBe('false');
  expect((h.doc.activeElement as HTMLElement).getAttribute('data-iso')).toBe('2026-09-28');
  await key(h, h.doc.activeElement!, 'ArrowLeft');
  expect((h.doc.activeElement as HTMLElement).getAttribute('data-iso')).toBe('2026-09-27');
  await h.click('.cal-day[data-iso="2026-09-10"]');
  expect(h.$('#cal-until')!.getAttribute('aria-pressed')).toBe('true');
  await h.click('.cal-day[data-iso="2026-09-20"]');
  expect(h.$('#cal-sum')!.textContent).toContain('11 days');
  expect(h.tools('get_account_snapshot').length).toBe(first);
  await h.click('#cal-apply');
  expect(h.tools('get_account_snapshot').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', since: '2026-09-10', until: '2026-09-20' });
  expect(h.$('#period .lbl')!.textContent).toContain(' to ');
  expect(h.doc.activeElement!.id).toBe('period');
  await h.click('#period');
  await h.click('#cal-next');
  const future = h.$(`.cal-day[data-iso="${utcDay(1)}"]`) as HTMLButtonElement | null;
  if (future) expect(future.disabled).toBe(true);
  await h.click('[data-preset="last_14_days"]');
  expect(h.$('#pop')!.children.length).toBe(0);
  expect(h.tools('get_account_snapshot').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', period: 'last_14_days' });
  expect(h.$('#period .lbl')!.textContent).toBe('Last 14 days');
  await h.click('#period');
  await key(h, h.doc.activeElement!, 'Escape');
  expect(h.$('#pop')!.children.length).toBe(0);
  expect(h.doc.activeElement!.id).toBe('period');
  expect(h.errors).toEqual([]);
});

it('shows every KPI the person chose on every card, six at most', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } } });
  const card = () => h.doc.querySelector('.ccard')!;
  expect(card().querySelectorAll('.cfig').length).toBe(3);
  expect(card().querySelector('.cfigs')!.classList.contains('grid')).toBe(false);
  for (const k of ['roas', 'ctr', 'cpm']) {
    await h.click('#kpi-add');
    const input = h.$('#kpi-search') as HTMLInputElement; input.value = k; input.dispatchEvent(new h.w.Event('input'));
    await key(h, input, 'Enter');
  }
  expect([...h.doc.querySelectorAll('.scores .kpick .lbl')].map(e => e.textContent)).toEqual(['Spend', 'Conversions', 'CPA', 'ROAS', 'CTR', 'CPM']);
  expect(h.$('#kpi-add')).toBeNull();
  expect([...card().querySelectorAll('.cfig .k')].map(e => e.textContent)).toEqual(['Spend', 'Conversions', 'CPA', 'ROAS', 'CTR', 'CPM']);
  expect(card().querySelector('.cfigs')!.classList.contains('grid')).toBe(true);
  await h.click('#cr-view-table');
  expect(h.doc.querySelectorAll('.tbl thead th').length).toBe(8);
  expect(h.$('.tbl-wrap')!.classList.contains('wide')).toBe(true);
  expect(h.errors).toEqual([]);
});

it('enters a campaign, its ad set and an ad, each with a breadcrumb, its figures, its creatives and its changes', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  const link = h.$('[data-enter="row:meta_ads:act_1:c_brand"]')!;
  expect(link.tagName).toBe('BUTTON');
  link.click(); await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('Brand FR');
  expect(h.$('.page-sub')!.textContent).toContain('Campaign');
  expect([...h.doc.querySelectorAll('.crumbs .crumb')].map(c => c.textContent)).toEqual(['Acme FR', 'Brand FR']);
  expect(h.$('.crumbs [aria-current="page"]')!.textContent).toBe('Brand FR');
  expect(h.doc.querySelectorAll('tr.is-selected').length).toBe(0);
  expect(h.doc.querySelectorAll('.tabpanel > .kpis .kpi').length).toBe(6);
  expect(h.$('.tabpanel > .kpis')!.textContent).toContain('€512');
  expect(h.$('.tabpanel > .kpis .d')).not.toBeNull();
  expect([...h.doc.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-tab'))).toEqual(['adset', 'ad', 'creatives']);
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'adset', campaign_ids: ['c_brand'] });
  expect(h.doc.querySelectorAll('tr[data-row-key^="adset:"]').length).toBe(2);
  await h.tab('creatives');
  expect(h.tools('get_creative_performance').at(-1).params.arguments).toMatchObject({ campaign_ids: ['c_brand'] });
  expect(h.$('.scores')!.getAttribute('aria-label')).toBe('Campaign total');
  expect(h.$('#cr-compare .lbl')!.textContent).toBe('vs campaign');
  await h.click('#ent-change');
  expect([...h.doc.querySelectorAll('#pop [role="menuitem"]')].map(o => o.textContent)).toEqual(['Pause', 'Reactivate', 'Daily budget']);
  await h.click('#pop [data-value="pause"]');
  expect(h.tools('change_campaigns')[0].params.arguments).toMatchObject({ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'campaign', ids: ['c_brand'], action: 'pause' });
  expect(h.tools('change_campaigns')[0].params.arguments.confirm_token).toBeUndefined();
  expect(h.$('#sheet')!.hidden).toBe(false);
  (h.$('#sheet-cancel') as HTMLButtonElement).click(); await h.flush();
  await h.tab('adset');
  h.$('[data-enter="adset:meta_ads:act_1:s_1"]')!.click(); await h.flush();
  expect([...h.doc.querySelectorAll('.crumbs .crumb')].map(c => c.textContent)).toEqual(['Acme FR', 'Brand FR', 'Brand FR / Broad']);
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'ad', adset_ids: ['s_1'] });
  h.$('[data-enter="ad:meta_ads:act_1:ad_11"]')!.click(); await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('Summer UGC A');
  expect(h.tools('get_creative_performance').at(-1).params.arguments).toMatchObject({ ad_ids: ['ad_11'], limit: 8 });
  expect(h.$('.ad-visual')!.getAttribute('aria-label')).toBe('Visual of Summer UGC A');
  expect([...h.doc.querySelectorAll('.parents .item .nm')].map(e => e.textContent)).toEqual(['Brand FR', 'Brand FR / Broad']);
  await h.click('#crumb-back');
  expect(h.$('#page-title')!.textContent).toBe('Brand FR / Broad');
  h.w.document.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('Brand FR');
  await h.click('[data-fk="crumb:account"]');
  expect(h.$('#page-title')!.textContent).toBe('Acme FR');
  expect(h.errors).toEqual([]);
});

it('opens an entity from a deep link, with its parents named in the link', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?campaign=c_brand&adset=s_1' } } });
  expect(h.$('#page-title')!.textContent).toBe('Brand FR / Broad');
  expect(h.tools('get_account_entities')[0].params.arguments).toMatchObject({ level: 'adset', campaign_ids: ['c_brand'] });
  expect([...h.doc.querySelectorAll('.crumbs .crumb')].map(c => c.textContent)).toEqual(['Acme FR', 'Brand FR', 'Brand FR / Broad']);
  expect(h.lastContext().structuredContent.view).toMatchObject({ route: 'entity', entity: { level: 'adset', id: 's_1', campaignId: 'c_brand' } });
  expect(h.errors).toEqual([]);
});

const GOOGLE = { platform: 'google_ads', platformLabel: 'Google Ads', logoUrl: 'https://app.example.com/home/assets/google-ads.svg', accountId: '4817', name: 'Acme Search', currency: 'EUR', snapshot: true };
const googleSnapshot = () => ({ ...accountSnapshot(), platform: 'google_ads', platformLabel: 'Google Ads', accountId: '4817', breakdown: { dimension: 'Campaign', partial: false, rows: [
  { id: 'c_pmax', name: 'PMax / Catalog', current: { spend: 900, conversions: 30, cpa: 30 }, previous: { spend: 800, conversions: 28, cpa: 28.6 } },
  { id: 'c_search', name: 'Search / Brand', current: { spend: 300, conversions: 20, cpa: 15 }, previous: { spend: 290, conversions: 19, cpa: 15.3 } },
] } });
const googleEntities = (args: any) => {
  if (args.level === 'product') {
    if (args.group_by === 'category') return { supported: false, message: 'This account has no Google Shopping data for this period.', platform: 'google_ads', level: 'product', levelLabel: 'Product types', labels: {}, period: {}, previous: {} };
    const rows = args.group_by === 'brand' ? [{ id: 'Form', name: 'Form', current: vals(500, 20), previous: vals(450, 18) }] : [{ id: 'sku_1', name: 'Trail shoe', brand: 'Form', campaignId: null, adsetId: null, current: vals(300, 12), previous: vals(280, 10) }, { id: 'sku_2', name: 'Race belt', brand: 'Strider', campaignId: null, adsetId: null, current: vals(120, 4), previous: vals(100, 3) }];
    return { ...entities({ ...args, level: 'campaign' }), level: 'product', levelLabel: 'Products', rows, total: rows.length };
  }
  const rows = args.level === 'adset' ? [
    { id: 'ag_1', name: 'All products', kind: 'asset_group', campaignId: 'c_pmax', campaignName: 'PMax / Catalog', adsetId: null, adsetName: null, current: vals(600, 20), previous: vals(500, 18) },
    { id: 'ag_2', name: 'Running shoes', kind: 'asset_group', campaignId: 'c_pmax', campaignName: 'PMax / Catalog', adsetId: null, adsetName: null, current: vals(300, 10), previous: vals(300, 10) },
    { id: 'g_1', name: 'Brand exact', kind: 'ad_group', campaignId: 'c_search', campaignName: 'Search / Brand', adsetId: null, adsetName: null, current: vals(300, 20), previous: vals(290, 19) },
  ].filter(r => !args.campaign_ids || args.campaign_ids.includes(r.campaignId)) : [];
  return { ...entities(args), platform: 'google_ads', rows, total: rows.length };
};

it('opens Performance Max campaigns onto their asset groups, and Google Shopping by product, brand and product type', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [GOOGLE] }] });
  const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/4817' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: googleSnapshot() }), get_account_entities: (args: any) => ({ structuredContent: googleEntities(args) }),
  } });
  expect([...h.doc.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-tab'))).toEqual(['campaign', 'adset', 'ad', 'products', 'creatives']);
  await h.click('[data-fk="xp:row:google_ads:4817:c_pmax"]');
  const groups = [...h.doc.querySelectorAll('tr[data-row-key^="adset:"]')];
  expect(groups.map(r => r.querySelector('.nmlink')!.textContent)).toEqual(['All products', 'Running shoes']);
  expect(groups.every(r => r.querySelector('.kind-tag')!.textContent === 'Asset group')).toBe(true);
  expect(groups.some(r => r.querySelector('.xp'))).toBe(false);
  expect(h.$('#main')!.textContent).toContain('Performance Max has no ads level. Its assets are under Creatives.');
  h.$('[data-enter="row:google_ads:4817:c_pmax"]')!.click(); await h.flush();
  expect([...h.doc.querySelectorAll('[role="tab"]')].map(t => t.textContent!.replace(/\d+$/, ''))).toEqual(['Asset groups', 'Creatives']);
  h.$('[data-enter="adset:google_ads:4817:ag_1"]')!.click(); await h.flush();
  expect(h.$('.page-sub')!.textContent).toContain('Asset group');
  expect(h.$('#ent-change')).toBeNull();
  expect(h.$('#main')!.textContent).toContain('Asset groups follow their Performance Max campaign here');
  await h.click('[data-fk="crumb:account"]');
  await h.tab('products');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'product', group_by: 'product' });
  expect([...h.doc.querySelectorAll('tr[data-row-key^="product:"] .nm2')].map(e => e.textContent)).toEqual(['Trail shoe', 'Race belt']);
  await h.click('#group-brand');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'product', group_by: 'brand' });
  await h.click('#group-category');
  expect(h.$('#main')!.textContent).toContain('No Google Shopping data in this account for this period.');
  expect(h.errors).toEqual([]);
});

it('lets a GA4 property choose its breakdown, custom channel groups included', async () => {
  const GA = { platform: 'ga4', platformLabel: 'Google Analytics', logoUrl: 'https://app.example.com/home/assets/ga4.svg', accountId: 'properties/9', name: 'acme.fr', currency: 'EUR', snapshot: true };
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [GA] }] });
  const ga = (args: any) => ({ ...accountSnapshot(), platform: 'ga4', accountId: 'properties/9', metrics: [metric('sessions', 'Sessions', 'number', 1000, 900)], breakdown: { dimension: args.dimension === 'sessionSourceMedium' ? 'Source / medium' : 'Session channel', key: args.dimension ?? 'sessionDefaultChannelGroup', partial: false, rows: [{ id: 'Organic Search', name: 'Organic Search', current: { sessions: 600 }, previous: { sessions: 500 } }] } });
  const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/ga4/properties%2F9' } }, replies: {
    get_account_snapshot: (args: any) => ({ structuredContent: ga(args) }),
    get_breakdown_options: () => ({ structuredContent: { platform: 'ga4', default: 'sessionDefaultChannelGroup', dimensions: [
      { key: 'sessionDefaultChannelGroup', label: 'Default channel group', group: 'Channels' }, { key: 'sessionCustomChannelGroup:12', label: 'Acme channels', group: 'Custom channel groups' },
      { key: 'sessionSourceMedium', label: 'Source / medium', group: 'Traffic' }, { key: 'country', label: 'Country', group: 'Audience' }] } }),
  } });
  expect(h.tools('get_breakdown_options')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', platform: 'ga4', account_id: 'properties/9' });
  expect(h.$('#ga4-dim .lbl')!.textContent).toBe('Default channel group');
  await h.click('#ga4-dim');
  expect([...h.doc.querySelectorAll('#pop [role="group"]')].map(g => g.getAttribute('aria-label'))).toEqual(['Channels', 'Custom channel groups', 'Traffic', 'Audience']);
  await h.click('#pop [data-value="sessionSourceMedium"]');
  expect(h.tools('get_account_snapshot').at(-1).params.arguments).toMatchObject({ platform: 'ga4', dimension: 'sessionSourceMedium' });
  expect(h.$('#ga4-dim .lbl')!.textContent).toBe('Source / medium');
  expect(h.errors).toEqual([]);
});

it('lets an Adjust application choose OS and network breakdowns without advertising controls', async () => {
  const APP = { platform: 'adjust', platformLabel: 'Adjust', logoUrl: 'https://app.example.com/home/assets/adjust.svg', accountId: 'app-with-hyphens', name: 'Acme Mobile', currency: 'EUR', snapshot: true };
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [APP] }] });
  const native = (args: any) => ({ ...accountSnapshot(), platform: 'adjust', accountId: APP.accountId, accountName: APP.name,
    metrics: [metric('installs', 'Installs', 'number', 8, 4), metric('sessions', 'Sessions', 'number', 12, 6), metric('revenue', 'In-app revenue', 'currency', 39.96, 19.98)],
    breakdown: { dimension: args.dimension === 'network' ? 'Network' : 'Operating system', key: args.dimension ?? 'os_name', partial: false, rows: [{ id: '["android"]', name: 'android', current: { installs: 3, sessions: 4, revenue: 19.98 }, previous: { installs: 1, sessions: 2, revenue: 9.99 } }] } });
  const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/adjust/app-with-hyphens' } }, replies: {
    get_account_snapshot: (args: any) => ({ structuredContent: native(args) }),
    get_breakdown_options: () => ({ structuredContent: { platform: 'adjust', default: 'os_name', dimensions: [{ key: 'os_name', label: 'Operating system', group: 'Audience' }, { key: 'network', label: 'Network', group: 'Acquisition' }] } }),
  } });
  expect(h.tools('get_breakdown_options')[0].params.arguments).toMatchObject({ platform: 'adjust', account_id: 'app-with-hyphens' });
  expect(h.$('#adjust-dim .lbl')!.textContent).toBe('Operating system');
  expect(h.doc.body.textContent).toContain('Installs');
  expect(h.doc.body.textContent).toContain('In-app revenue');
  await h.click('#adjust-dim'); await h.click('#pop [data-value="network"]');
  expect(h.tools('get_account_snapshot').at(-1).params.arguments).toMatchObject({ platform: 'adjust', account_id: 'app-with-hyphens', dimension: 'network' });
  expect(h.$('#adjust-dim .lbl')!.textContent).toBe('Network');
  expect(h.doc.querySelector('[data-tab="creatives"]')).toBeNull();
  expect(h.tools('change_campaigns')).toEqual([]);
  expect(h.errors).toEqual([]);
});

const MEMORY = {
  workspace: { id: 'ws_acme', name: 'Acme Group' }, limits: { line: 300, fiche: 2000, staleAfterDays: 90 }, editUrl: 'https://app.example.com/dashboard/memory',
  fiches: [
    { scope: null, chars: 90, limit: 2000, lines: [
      { id: '11111111-1111-4111-8111-111111111111', section: 'objective', text: 'Target CPA 30 on purchases.', rule: null, author: 'Ana Ruiz', via: 'ChatGPT', updated_on: '2026-09-20', age_days: 9, stale: false },
      { id: '22222222-2222-4222-8222-222222222222', section: 'rules', text: 'Never edit BRAND_* campaigns.', rule: { kind: 'protect', name_pattern: 'BRAND_*' }, author: 'Lea', via: null, updated_on: '2026-06-01', age_days: 120, stale: true },
    ] },
    { scope: { platform: 'meta_ads', account_id: '1' }, chars: 30, limit: 2000, lines: [{ id: '33333333-3333-4333-8333-333333333333', section: 'context', text: 'Prospecting is 70% of spend.', rule: null, author: 'Ana Ruiz', via: null, updated_on: '2026-09-25', age_days: 4, stale: false }] },
  ],
  journal: [
    { id: 'n1', kind: 'note', platform: null, account_id: null, starts_on: '2026-09-26', ends_on: '2026-09-27', summary: 'Checkout outage on mobile.', reason: null, outcome: null, actor: 'Ana Ruiz', client_label: null },
    { id: 'c1', kind: 'change', platform: 'meta_ads', account_id: '1', starts_on: '2026-09-28', ends_on: '2026-09-28', resource_name: 'Prospecting', summary: 'Paused campaign "Prospecting" (Active to Paused)', reason: 'CPA twice the target', outcome: 'succeeded', actor: 'Ana Ruiz', client_label: 'ChatGPT' },
    { id: 'x1', kind: 'external', platform: 'meta_ads', account_id: '1', starts_on: '2026-09-28', ends_on: '2026-09-28', resource_name: 'Ad A', summary: 'Ad status updated "Ad A" (Active to Paused)', actor: 'Lea', client_label: null },
    { id: 'x2', kind: 'external', platform: 'meta_ads', account_id: '1', starts_on: '2026-09-28', ends_on: '2026-09-28', resource_name: 'Ad B', summary: 'Ad status updated "Ad B" (Active to Paused)', actor: 'Lea', client_label: null },
  ],
};

it('reads and edits the client memory with the tools assistants use, and says plainly when the plan does not include it', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/memory' } }, replies: {
    get_client_memory: () => ({ structuredContent: MEMORY }),
    remember: () => ({ structuredContent: { saved: true } }),
    note_event: () => ({ structuredContent: { saved: true } }),
    get_change_history: () => ({ structuredContent: { restricted: true, message: 'Only Owners and Admins can see the change history.', entries: [], nextCursor: null } }),
  } });
  expect(current(h)).toBe('memory');
  expect(h.tools('get_client_memory')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', all_accounts: true, include_journal: true, journal_limit: 30 });
  expect([...h.doc.querySelectorAll('.mcard > h2')].map(e => e.textContent)).toEqual(['Objective', 'Rules', 'Context', 'Learned']);
  expect(h.$('#page-title')!.textContent).toBe('Memory');
  expect(h.$('.page-sub')!.textContent).toBe('What the team knows about Acme Group. Every assistant reads it before it answers.');
  expect(h.$('.mcard[data-sec="rules"]')!.textContent).toContain('Checked on writesProtects names matching BRAND_*');
  expect(h.$('.mcard[data-sec="rules"]')!.textContent).toContain('Recheck');
  expect(h.$('.mcard[data-sec="context"]')!.textContent).toContain('Prospecting is 70% of spend.Acme FR only · Ana Ruiz');
  expect(h.$('.mcard[data-sec="learned"] .hint')!.textContent).toBe('What was tested, and the result.');
  expect(h.$('#mem-cap')!.textContent).toBe('90 of 2,000');
  expect(h.$('#mem-add')!.classList.contains('primary')).toBe(false);
  expect(h.$('#main')!.textContent).not.toMatch(/Checkout outage|CPA twice the target|Ad status updated/);
  expect(h.$('#mem-note')).toBeNull();
  expect(h.$('#period')).toBeNull();
  await h.click('#mem-add');
  await h.click('#medit-section'); await h.click('#pop [data-value="rules"]');
  const text = h.$('#medit-text') as HTMLTextAreaElement; text.value = 'Never pause Always-on video.'; text.dispatchEvent(new h.w.Event('input'));
  await h.click('#medit-check'); await h.click('#pop [data-value="protect"]');
  const pat = h.$('#medit-pattern') as HTMLInputElement; pat.value = 'Always-on*'; pat.dispatchEvent(new h.w.Event('input'));
  await h.click('#medit-save');
  expect(h.tools('remember')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', action: 'add', section: 'rules', text: 'Never pause Always-on video.', rule: { kind: 'protect', name_pattern: 'Always-on*' } });
  expect(h.tools('get_client_memory').length).toBe(2);
  await h.click('[data-fk="still:22222222-2222-4222-8222-222222222222"]');
  expect(h.tools('remember').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', action: 'replace', id: '22222222-2222-4222-8222-222222222222', text: 'Never edit BRAND_* campaigns.' });
  await h.click('[data-fk="edit:11111111-1111-4111-8111-111111111111"]');
  const edit = h.$('#medit-text') as HTMLTextAreaElement; edit.value = 'Target CPA 28 on purchases.'; edit.dispatchEvent(new h.w.Event('input'));
  await h.click('#medit-save');
  expect(h.tools('remember').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', action: 'replace', id: '11111111-1111-4111-8111-111111111111', text: 'Target CPA 28 on purchases.', section: 'objective' });
  await h.click('[data-fk="edit:33333333-3333-4333-8333-333333333333"]');
  await h.click('#medit-remove');
  expect(h.$('#medit-q')!.textContent).toBe('Remove this line? It leaves the fiche for the whole team.');
  await h.click('#medit-remove-yes');
  expect(h.tools('remember').at(-1).params.arguments).toEqual({ workspace_id: 'ws_acme', action: 'remove', id: '33333333-3333-4333-8333-333333333333' });
  await h.click('#go-activity');
  await h.click('#mem-note');
  const ev = h.$('#medit-text') as HTMLTextAreaElement; ev.value = 'Newsletter to 120,000.'; ev.dispatchEvent(new h.w.Event('input'));
  await h.click('#medit-save');
  expect(h.$('#medit-err')!.textContent).toBe('Pick the first day.');
  await h.click('#medit-dates');
  expect(h.$('[data-preset]')).toBeNull();
  await h.click(`.cal-day[data-iso="${utcDay(1)}"]`); await h.click(`.cal-day[data-iso="${utcDay(2)}"]`); await h.click('#cal-apply');
  await h.click('#medit-save');
  expect(h.tools('note_event')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', action: 'add', text: 'Newsletter to 120,000.', starts_on: utcDay(1), ends_on: utcDay(2) });
  expect(h.errors).toEqual([]);

  const planRefusal = () => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'PLAN_REQUIRED', message: "This feature is not included in this organisation's current Get MCP Ads plan. Everything else keeps working.", next_action: 'Explain that the current plan does not include this.', url: 'https://www.example.com/pricing' } }) }, { type: 'text', text: 'Workspace: Acme Group (ws_acme). Use workspace_id=ws_acme for follow-up calls.' }] });
  const refused = await mount({ payload: snapshot({ ...OWNER, ...PRICING_LEAK }), hostContext: { 'openai/deepLink': { url: '/memory' } }, replies: { get_client_memory: planRefusal } });
  expect(refused.$('#memory-locked .empty')!.textContent).toBe("Client memory is not included in your organisation's current Get MCP Ads planEverything else keeps working.");
  expect(refused.$('#main')!.textContent).not.toMatch(/workspace_id|upgrade|trial|pricing|Next action/i);
  expect(refused.$('#memory-locked')!.querySelectorAll('button, a, .btn')).toHaveLength(0);
  expect(refused.method('ui/open-link')).toHaveLength(0);
  expect(refused.errors).toEqual([]);
  const frLocale = await mount({ payload: snapshot(OWNER), hostContext: { locale: 'fr-FR', 'openai/deepLink': { url: '/memory' } }, replies: { get_client_memory: planRefusal } });
  expect(frLocale.$('#memory-locked .empty')!.textContent).toBe("Client memory is not included in your organisation's current Get MCP Ads planEverything else keeps working.");
  expect(frLocale.errors).toEqual([]);
});

const JOURNAL_1G = [
  { id: 'c1', kind: 'change', platform: 'meta_ads', account_id: '1', starts_on: '2026-09-29', ends_on: '2026-09-29', occurred_at: '2026-09-29T07:00:20Z', action: 'meta_update_campaign_status', resource_id: 'c_brand', resource_name: 'Brand FR', summary: 'update campaign status "Brand FR": status ACTIVE → PAUSED', reason: 'CPA twice the target', outcome: 'succeeded', actor: 'Ana Ruiz', client_label: 'ChatGPT' },
  ...[['b1', 'meta_update_campaign_budget', 'Brand FR', 'daily budget 80 → 100', 9], ['b2', 'meta_update_adset_budget', 'Brand FR / Broad', 'daily budget 50 → 60', 6], ['b3', 'meta_update_adset_budget', 'Brand FR / Retargeting', 'daily budget 30 → 35', 3]].map(([id, action, name, change, sec]) =>
    ({ id, kind: 'change', platform: 'meta_ads', account_id: '1', starts_on: '2026-09-28', ends_on: '2026-09-28', occurred_at: `2026-09-28T10:00:0${sec}Z`, action, resource_id: `r_${id}`, resource_name: name, summary: `${String(action).replace('meta_', '').replace(/_/g, ' ')} "${name}": ${change}`, reason: null, outcome: 'succeeded', actor: 'Lea', client_label: 'Claude' })),
  { id: 'n1', kind: 'note', platform: null, account_id: null, starts_on: '2026-09-26', ends_on: '2026-09-27', occurred_at: null, summary: 'Checkout outage on mobile.', reason: null, outcome: null, actor: 'Ana Ruiz', client_label: null },
  { id: 'x1', kind: 'external', platform: 'meta_ads', account_id: '1', starts_on: '2026-09-28', ends_on: '2026-09-28', resource_name: 'Ad A', summary: 'Ad status updated "Ad A" (Active to Paused)', actor: 'Lea', client_label: null },
  { id: 'x2', kind: 'external', platform: 'meta_ads', account_id: '1', starts_on: '2026-09-28', ends_on: '2026-09-28', resource_name: 'Ad B', summary: 'Ad status updated "Ad B" (Active to Paused)', actor: 'Lea', client_label: null },
];
const audit1g = (id: string, o: Record<string, unknown> = {}) => ({ id, at: '2026-09-29T07:00:00Z', who: { name: 'Ana Ruiz', email: 'ana@acme.test' }, tool: 'meta_update_campaign_status', label: 'Paused campaign', platform: 'meta_ads', accountId: 'act_1', workspace: 'Acme Group', entity: { level: 'campaign', id: 'c_brand', name: 'Brand FR' }, status: 'applied', detail: null, reason: 'CPA twice the target', ...o });
const AUDIT_1G = [
  audit1g('e1'),
  audit1g('e4', { at: '2026-09-29T07:30:00Z', who: { name: 'Lea', email: 'lea@acme.test' }, reason: null }),
  audit1g('e2', { at: '2026-09-29T06:00:00Z', tool: 'meta_update_ad_status', label: 'Activated ad', entity: { level: 'ad', id: 'ad_11', name: 'Summer UGC A' }, status: 'failed', reason: null }),
  audit1g('e3', { at: '2026-09-27T12:00:00Z', tool: 'meta_update_adset_budget', label: 'Changed ad set budget', entity: { level: 'ad set', id: 's_1', name: null }, detail: 'Daily budget 50 EUR', reason: null }),
];
const journalReplies = (o: { audit?: any } = {}) => ({
  get_client_memory: () => ({ structuredContent: { ...MEMORY, journal: JOURNAL_1G } }),
  note_event: () => ({ structuredContent: { saved: true } }),
  get_change_history: () => ({ structuredContent: o.audit ?? { restricted: false, retentionDays: 365, filtering: true, entries: AUDIT_1G, nextCursor: null } }),
});
const keys = (x: any) => [...x.doc.querySelectorAll('#group-journal .act-row')].map((r: any) => r.getAttribute('data-key'));

it('merges the journal and the audit log into one list, newest first, each write once, with its reason only when it has one', async () => {
  const h = await mount({ payload: snapshot({ ...OWNER, launches: [] }), hostContext: { 'openai/deepLink': { url: '/activity' } }, replies: journalReplies() });
  expect(h.tools('get_client_memory')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', all_accounts: true, include_journal: true, journal_limit: 30 });
  expect(h.tools('get_change_history')[0].params.arguments).toEqual({ limit: 20, workspace_id: 'ws_acme' });
  expect(h.$('#page-title')!.textContent).toBe('Activity');
  expect(h.$('.page-sub')!.textContent).toBe('Changes and notes in Acme Group');
  expect(keys(h)).toEqual(['a:e4', 'j:c1', 'a:e2', 'j:b1', 'j:x1', 'a:e3', 'j:n1']);
  expect(h.$('[data-key="a:e1"]')).toBeNull();
  const c1 = h.$('[data-key="j:c1"]')!;
  expect(c1.querySelector('.nm')!.textContent).toBe('Paused campaign');
  expect(c1.querySelector('.dd')!.textContent).toBe('Brand FR · Acme FR · Ana Ruiz via ChatGPT');
  expect(c1.querySelector('.why')!.textContent).toBe('CPA twice the target');
  expect([...h.doc.querySelectorAll('#group-journal .why')].map(e => e.textContent)).toEqual(['CPA twice the target']);
  expect(h.$('[data-key="a:e4"] .why')).toBeNull();
  expect(h.$('[data-key="a:e2"] .nm')!.textContent).toBe('Reactivated ad');
  expect(h.$('[data-key="a:e2"] .badge')!.textContent).toBe('Failed');
  await h.click('[data-key="j:c1"] .act-main');
  expect(h.$('#page-title')!.textContent).toBe('Brand FR');
  expect(h.errors).toEqual([]);

  const member = await mount({ payload: snapshot({ ...OWNER, access: { role: 'member', canManageSources: false, writes: true }, launches: [] }), hostContext: { 'openai/deepLink': { url: '/activity' } },
    replies: journalReplies({ audit: { restricted: true, message: 'Only Owners and Admins can see the change history.', entries: [], nextCursor: null } }) });
  expect(keys(member)).toEqual(['j:c1', 'j:b1', 'j:x1', 'j:n1']);
  expect(member.$('[data-key="j:c1"] .nm')!.textContent).toBe('Paused campaign');
  expect(member.$('[data-key="j:c1"] .why')!.textContent).toBe('CPA twice the target');
  expect(member.errors).toEqual([]);
});

it('filters the journal by where a change was made, and folds same-day budget changes of several levels into one line that opens', async () => {
  const h = await mount({ payload: snapshot({ ...OWNER }), hostContext: { 'openai/deepLink': { url: '/activity' } }, replies: journalReplies() });
  expect([...h.doc.querySelectorAll('.act-filter button')].map(b => b.textContent)).toEqual(['All', 'Get MCP Ads', 'In the platforms', 'Notes']);
  expect(h.$('[data-filter="all"]')!.getAttribute('aria-pressed')).toBe('true');
  expect(keys(h)).toContain('l:launch_1');
  expect(h.$('[data-key="l:launch_1"] .nm')!.textContent).toBe('Launch needs attention');
  await h.click('[data-filter="gma"]');
  expect(h.$('[data-filter="gma"]')!.getAttribute('aria-pressed')).toBe('true');
  expect(keys(h)).toEqual(['a:e4', 'j:c1', 'a:e2', 'l:launch_1', 'j:b1', 'a:e3']);
  await h.click('[data-filter="platforms"]');
  expect(keys(h)).toEqual(['j:x1']);
  expect(h.$('[data-key="j:x1"] .nm')!.textContent).toBe('Ad status updated ×2');
  expect(h.$('[data-key="j:x1"] .dd')!.textContent).toBe('Ad A, Ad B · Acme FR · Lea in Meta Ads Manager');
  await h.click('[data-filter="notes"]');
  expect(keys(h)).toEqual(['j:n1']);
  await h.click('[data-filter="all"]');
  const run = h.$('[data-key="j:b1"] .act-main')!;
  expect(run.querySelector('.nm')!.textContent).toBe('Budget updated ×3');
  expect(run.getAttribute('aria-expanded')).toBe('false');
  expect(run.querySelector('.dd')!.textContent).toBe('Brand FR, Brand FR / Broad +1 · Acme FR · Lea via Claude');
  await h.click('[data-key="j:b1"] .act-main');
  expect(h.$('[data-key="j:b1"] .act-main')!.getAttribute('aria-expanded')).toBe('true');
  expect([...h.doc.querySelectorAll('[data-key="j:b1"] .act-lines .ln')].map(e => e.textContent)).toEqual(['Brand FR · daily budget 80 → 100', 'Brand FR / Broad · daily budget 50 → 60', 'Brand FR / Retargeting · daily budget 30 → 35']);
  await h.click('#mem-note');
  const ev = h.$('#medit-text') as HTMLTextAreaElement; ev.value = 'Promo on the site.'; ev.dispatchEvent(new h.w.Event('input'));
  await h.click('#medit-dates'); await h.click(`.cal-day[data-iso="${utcDay(1)}"]`); await h.click(`.cal-day[data-iso="${utcDay(1)}"]`); await h.click('#cal-apply');
  await h.click('#medit-save');
  expect(h.tools('note_event')[0].params.arguments).toEqual({ workspace_id: 'ws_acme', action: 'add', text: 'Promo on the site.', starts_on: utcDay(1) });
  const frLocale = await mount({ payload: snapshot({ ...OWNER }), hostContext: { locale: 'fr-FR', 'openai/deepLink': { url: '/activity' } }, replies: journalReplies() });
  expect([...frLocale.doc.querySelectorAll('.act-filter button')].map(b => b.textContent)).toEqual(['All', 'Get MCP Ads', 'In the platforms', 'Notes']);
  expect(frLocale.$('[data-key="j:b1"] .nm')!.textContent).toBe('Budget updated ×3');
  for (const x of [h, frLocale]) expect(x.errors).toEqual([]);
});

it('reads a target over the last 30 days only where it is one account, coloured by better or worse against it', async () => {
  const target = (o: Record<string, unknown>) => ({ id: '11111111-1111-4111-8111-111111111111', metric: 'cpa', value: 30, direction: 'max', currency: 'EUR', label: 'purchase', platform: 'meta_ads', account_id: null, scope: 'platform', ...o });
  const open = (targets: any[], payload = snapshot(OWNER)) => mount({ payload, hostContext: { 'openai/deepLink': { url: '/memory' } }, replies: { get_client_memory: () => ({ structuredContent: { ...MEMORY, targets } }) } });
  const h = await open([target({}), target({ id: 't_budget', metric: 'budget_month', value: 12000, direction: 'exact', platform: null, scope: 'client', label: null })]);
  expect(h.tools('get_account_snapshot').filter(c => c.params.arguments.period === 'last_30_days').map(c => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', period: 'last_30_days' }]);
  const row = h.$('#mem-targets tr[data-target="11111111-1111-4111-8111-111111111111"]')!;
  expect(row.querySelector('th')!.textContent).toBe('Meta, cost per purchase');
  expect(row.querySelector('.goal')!.textContent).toBe('at most €30');
  expect(row.querySelector('.v')!.textContent).toBe('€27.57, better than the target');
  expect(row.querySelector('.v')!.getAttribute('data-tone')).toBe('good');
  expect(h.$('.mcard[data-sec="objective"] .flines')).toBeNull();
  expect(row.querySelector('[data-fk="edit:11111111-1111-4111-8111-111111111111"]')).not.toBeNull();
  expect(h.$('tr[data-target="t_budget"] .val')!.textContent).toBe('Whole workspace');
  expect(h.$('tr[data-target="t_budget"] .goal')!.textContent).toBe('€12,000');
  const worse = await open([target({ value: 25 })]);
  expect(worse.$('#mem-targets .v')!.getAttribute('data-tone')).toBe('bad');
  expect(worse.$('#mem-targets .v')!.textContent).toBe('€27.57, worse than the target');
  const two = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [
    { platform: 'meta_ads', platformLabel: 'Meta', logoUrl: LOGO, accountId: 'act_1', name: 'Acme FR', currency: 'EUR', snapshot: true },
    { platform: 'meta_ads', platformLabel: 'Meta', logoUrl: LOGO, accountId: 'act_2', name: 'Acme BE', currency: 'EUR', snapshot: true }] }] });
  const several = await open([target({})], two);
  expect(several.$('#mem-targets .val .tg-none')!.textContent).toBe('2 accounts');
  expect(several.$('#mem-targets .v')).toBeNull();
  expect(several.tools('get_account_snapshot').filter(c => c.params.arguments.period === 'last_30_days')).toEqual([]);
  const one = await open([target({ account_id: '2', scope: 'account' })], two);
  expect(one.tools('get_account_snapshot').filter(c => c.params.arguments.period === 'last_30_days').map(c => c.params.arguments.account_id)).toEqual(['act_2']);
  expect(one.$('#mem-targets tbody th')!.textContent).toBe('Meta · Acme BE, cost per purchase');
  for (const x of [h, worse, several, one]) expect(x.errors).toEqual([]);
});

it('opens an empty memory on its four hints, with Add a line as the one cobalt action and no instruction sentence', async () => {
  const empty = { ...MEMORY, fiches: [{ scope: null, chars: 0, limit: 2000, lines: [] }], journal: [] };
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/memory' } }, replies: { get_client_memory: () => ({ structuredContent: empty }) } });
  expect([...h.doc.querySelectorAll('.mcard .hint')].map(e => e.textContent)).toEqual(['KPI targets, conversion event, attribution window.', 'What must or must not be done.', 'Offer, margin, seasonality, stock.', 'What was tested, and the result.']);
  expect(h.$('#mem-add')!.classList.contains('primary')).toBe(true);
  expect([...h.doc.querySelectorAll('#main .btn.primary')].map(b => b.id)).toEqual(['mem-add']);
  expect(h.$('#mem-cap')!.textContent).toBe('0 of 2,000');
  expect(h.$('#main')!.textContent).not.toMatch(/fills this|as you work|Tell it/);
  expect(h.errors).toEqual([]);
});

it('lists the alert rules, active first, with their condition and checks, and pauses, resumes, checks or archives them as before', async () => {
  const rule = (id: string, o: Record<string, unknown> = {}) => ({ id, name: 'CPA guard', state: 'active', revision: 4, workspaceId: 'ws_acme', platform: 'meta_ads', platformLabel: 'Meta', accountId: 'act_1', metric: 'cpa', condition: 'CPA above 40 · last 7 complete days', firing: true, nextCheckAt: '2099-01-01T00:00:00Z', lastCheckedAt: '2026-09-29T06:00:00Z', url: 'https://app.example.com/dashboard/alerts/rule_cpa/open', ...o });
  const rules = [rule('rule_cpa'), rule('rule_spend', { name: 'Spend cap', state: 'paused', revision: 2, firing: false, nextCheckAt: null, condition: 'Spend above 500 · last complete day' }), rule('rule_us', { name: 'Globex ROAS', workspaceId: 'ws_globex', platform: 'tiktok_ads', accountId: '7001' })];
  const payload = (active: number) => withRules({ alerts: { entitled: true, active, limit: 25, recent: (withRules().alerts as any).recent, rules } });
  const h = await mount({ payload: payload(3), hostContext: { 'openai/deepLink': { url: '/alerts' } }, replies: { manage_alert: () => ({ structuredContent: { ok: true } }), open_ads_cockpit: () => ({ structuredContent: payload(3) }) } });
  expect([...h.doc.querySelectorAll('#group-alerts [data-rule]')].map(e => e.getAttribute('data-rule'))).toEqual(['rule_cpa', 'rule_spend']);
  expect(h.$('#group-alerts .sec-head .meta')!.textContent).toBe('1 active here, 3 of 25 across workspaces');
  expect(h.$('#group-alerts .sec-tools')!.textContent).toBe('Manage');
  const cpa = h.$('[data-rule="rule_cpa"]')!;
  expect(cpa.querySelector('.src')!.textContent).toBe('Meta · Acme FR');
  expect(cpa.querySelector('.cond')!.textContent).toBe('CPA above 40 · last 7 complete days');
  expect(cpa.querySelector('.chk')!.textContent).toMatch(/^Checked .+ · Next check /);
  expect(cpa.querySelector('.rstate')!.textContent).toBe('Triggered');
  expect(h.$('[data-rule="rule_spend"] .rstate')!.textContent).toBe('Paused');
  await h.click('[data-fk="manage:alert:rule_spend"]');
  expect([...h.doc.querySelectorAll('#manage-alert\\:rule_spend .btn')].map(b => b.getAttribute('data-act'))).toEqual(['resume', 'run_once', 'archive']);
  await h.click('[data-fk="m:resume:alert:rule_spend"]');
  expect(h.tools('manage_alert').at(-1).params.arguments).toMatchObject({ id: 'rule_spend', revision: 2, action: 'resume' });
  expect(h.tools('manage_alert').at(-1).params.arguments.request_id).toMatch(/^[0-9a-f-]{36}$/);
  await h.click('[data-fk="manage:alert:rule_cpa"]');
  await h.click('[data-fk="m:archive:alert:rule_cpa"]');
  expect(h.$('#manage-alert\\:rule_cpa .q')!.textContent).toBe('Archive “CPA guard”? It stops checking and leaves this list.');
  await h.click('[data-fk="archive-yes:alert:rule_cpa"]');
  expect(h.tools('manage_alert').at(-1).params.arguments).toMatchObject({ id: 'rule_cpa', revision: 4, action: 'archive' });
  await h.click('[data-fk="rule:rule_cpa"]');
  expect(h.$('#page-title')!.textContent).toBe('CPA guard');
  const all = await mount({ payload: payload(1), hostContext: { 'openai/deepLink': { url: '/alerts' } } });
  expect(all.$('#group-alerts .sec-head .meta')!.textContent).toBe('1 of 25 rules active');
  for (const x of [h, all]) expect(x.errors).toEqual([]);
});

it("never shows a tool's raw error, and leaves out KPIs a source does not report", async () => {
  const REDDIT = { platform: 'reddit_ads', platformLabel: 'Reddit', logoUrl: 'https://app.example.com/home/assets/reddit.svg', accountId: 't2_x', name: 'Acme Reddit', currency: 'EUR', snapshot: false };
  const payload = snapshot({ ...OWNER, settings: { ...snapshot().settings as any, kpiMetrics: ['spend', 'roas', 'cpa'] }, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [REDDIT] }] });
  const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/reddit_ads/t2_x' } }, replies: {
    get_creative_performance: (args: any) => ({ structuredContent: { ...performance({ ...args, metrics: args.metrics.filter((k: string) => k !== 'roas') }), metricDefinitions: DEFINITIONS.filter(d => d.key !== 'roas'), unavailableMetrics: args.metrics.includes('roas') ? ['roas'] : [], warnings: ['Not reported for this source: roas.'] } }),
  } });
  expect([...h.doc.querySelectorAll('.scores .kpick .lbl')].map(e => e.textContent)).toEqual(['Spend', 'CPA']);
  expect(h.$('details.notes')!.textContent).toContain('Not reported for this source: ROAS.');
  expect(h.$('details.notes')!.textContent).not.toContain('roas.');
  await h.click('#kpi-add');
  expect([...h.doc.querySelectorAll('#kpi-list [role="option"]')].map(o => o.getAttribute('data-key'))).not.toContain('roas');

  const raw = 'Unsupported creative KPIs for reddit_ads: roas. Use spend, impressions, clicks.';
  const failing = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/reddit_ads/t2_x' } }, replies: {
    get_creative_performance: () => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { message: raw } }) }, { type: 'text', text: 'Workspace: Demo (bb55). Use workspace_id=bb55 for follow-up calls.' }] }),
  } });
  const text = failing.$('#main')!.textContent!;
  expect(text).toContain('The creative report could not load. Not available for this source.');
  expect(text).not.toMatch(/reddit_ads|workspace_id|Use spend|follow-up/);
  expect(failing.$('[data-fk="cr-retry"]')).not.toBeNull();
  for (const x of [h, failing]) expect(x.errors).toEqual([]);
});

it('gives every source an account page that leads somewhere', async () => {
  const acc = (platform: string, label: string, id: string, snap = false) => ({ platform, platformLabel: label, logoUrl: null, accountId: id, name: label + ' account', currency: 'EUR', snapshot: snap });
  const all = [acc('snapchat_ads', 'Snapchat', 's1'), acc('linkedin_ads', 'LinkedIn', 'l1'), acc('bing_ads', 'Microsoft Advertising', 'b1'), acc('amazon_ads', 'Amazon Ads', 'a1'), acc('apple_ads', 'Apple Ads', 'p1'), acc('x_ads', 'X Ads', 'x1'), acc('rtb_house', 'RTB House', 'r1'), acc('search_console', 'Search Console', 'sc', true)];
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: all }] });
  const seen: Record<string, string[]> = {};
  for (const a of all) {
    const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: `/accounts/${a.platform}/${a.accountId}` } } });
    seen[a.platform] = [...h.doc.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-tab')!).concat(h.$('.lv-bar h2') ? [h.$('.lv-bar h2')!.textContent!] : []);
    expect(h.$('#page-title')!.textContent).toBe(a.name);
    expect(h.$('#account-analyze') ?? h.$('[data-fk="ask:figures"]')).not.toBeNull();
    expect(h.errors).toEqual([]);
  }
  expect(seen).toMatchObject({ snapchat_ads: ['Creatives'], linkedin_ads: ['Creatives'], bing_ads: ['Creatives'], amazon_ads: ['Creatives'], apple_ads: [], x_ads: [], rtb_house: [], search_console: ['Campaigns'] });
});

it('opens ChatGPT Ads creative reports and comparisons with the native account and workspace', async () => {
  const native = { platform: 'openai_ads', platformLabel: 'ChatGPT Ads', logoUrl: 'https://app.example.com/home/assets/chatgpt.svg', accountId: 'adacct_synthetic', name: 'ChatGPT shop', currency: 'EUR', snapshot: true };
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [native] }] });
  const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/openai_ads/adacct_synthetic' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: { ...accountSnapshot(), ...native } }),
    get_creative_performance: (args: any) => ({ structuredContent: { ...performance(args), creatives: [{ id: 'ad_native', platform: 'openai_ads', kind: 'image', name: 'uploaded_image.png', thumbnail: 'https://sdmntprsouthcentralus.oaiusercontent.com/files/test/raw?se=2026-10-21', adIds: ['ad_native'], relatedAds: [{ id: 'ad_native', name: 'FR_Gift_card.png' }], metrics: { spend: 15, conversions: 2, cpa: 7.5 } }], page: { hasMore: false, nextOffset: null } } }),
    openai_ads_list_ad_creatives: () => ({ structuredContent: { creatives: [{ id: 'ad_native', thumbnail: 'https://sdmntprsouthcentralus.oaiusercontent.com/files/test/raw?se=2027-01-01' }] } }),
  } });
  expect([...h.doc.querySelectorAll('[role="tab"]')].map(t => t.getAttribute('data-tab'))).toEqual(['breakdown', 'creatives']);
  await h.tab('creatives');
  expect(h.tools('get_creative_performance')[0].params.arguments).toMatchObject({ workspace_id: 'ws_acme', platform: 'openai_ads', account_id: 'adacct_synthetic' });
  expect(h.$('#main')!.textContent).toContain('FR_Gift_card.png');
  expect(h.$('#main')!.textContent).not.toContain('uploaded_image.png');
  await h.click('#cr-compare');
  await h.click('#pop [data-value="previous"]');
  expect(h.tools('get_creative_performance').at(-1).params.arguments).toMatchObject({ workspace_id: 'ws_acme', platform: 'openai_ads', account_id: 'adacct_synthetic', since: utcDay(-14), until: utcDay(-8) });
  const img = h.$('.thumb img') as HTMLImageElement;
  img.dispatchEvent(new h.w.Event('error'));
  await h.flush();
  expect(h.tools('openai_ads_list_ad_creatives')[0]?.params.arguments).toEqual({ workspace_id: 'ws_acme', adAccountId: 'adacct_synthetic', adIds: ['ad_native'], limit: 1 });
  expect(img.src).toContain('se=2027-01-01');
  img.dispatchEvent(new h.w.Event('load'));
  h.replies.openai_ads_list_ad_creatives = () => ({ structuredContent: { creatives: [{ id: 'ad_native', thumbnail: 'https://sdmntprsouthcentralus.oaiusercontent.com/files/test/raw?se=2027-01-02' }] } });
  const open = '[data-fk="view:crea:openai_ads:adacct_synthetic:ad_native"]';
  await h.click(open);
  const viewer = h.$('#viewer .viewer-media') as HTMLImageElement;
  expect(h.$('#viewer-title')!.textContent).toBe('FR_Gift_card.png');
  expect(viewer.src).toContain('se=2027-01-01');
  viewer.dispatchEvent(new h.w.Event('error'));
  await h.flush();
  expect(h.tools('openai_ads_list_ad_creatives')).toHaveLength(2);
  expect(viewer.src).toContain('se=2027-01-02');
  viewer.dispatchEvent(new h.w.Event('error'));
  await h.flush();
  expect(h.tools('openai_ads_list_ad_creatives')).toHaveLength(2);
  expect(h.$('#viewer .viewer-note')).not.toBeNull();
  await h.click('#viewer-close');
  await h.click(open);
  h.$('#viewer .viewer-media')!.dispatchEvent(new h.w.Event('error'));
  await h.flush();
  expect(h.tools('openai_ads_list_ad_creatives')).toHaveLength(3);
  await h.click('#viewer-close');
  await h.click(open);
  h.$('#viewer .viewer-media')!.dispatchEvent(new h.w.Event('error'));
  await h.flush();
  expect(h.tools('openai_ads_list_ad_creatives')).toHaveLength(3);
  expect(h.tools('get_account_entities')).toHaveLength(0);
  expect(h.errors).toEqual([]);
});

it('uses linked identities for missing names and shared creatives, preserving real name extensions', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } }, replies: {
    get_creative_performance: (args: any) => ({ structuredContent: { ...performance(args), creatives: [
      { ...CREATIVES[0], name: 'upload.png', relatedAds: [{ id: 'ad_11', name: 'Real ad.png' }, { id: 'ad_11', name: 'Real ad.png' }, { id: 'ad_12', name: 'Real ad.png' }], adIds: ['ad_11', 'ad_12', 'ad_13'] },
      { ...CREATIVES[1], name: 'upload.mp4', relatedAds: [{ id: 'ad_12', name: null }] },
    ] } }),
  } });
  await h.click('[data-fk="view:crea:meta_ads:act_1:cr_1"]');
  expect(h.$('#viewer-title')!.textContent).toBe('Real ad.png / Real ad.png / Ad ad_13');
  await h.click('#viewer-close');
  await h.click('[data-fk="view:crea:meta_ads:act_1:cr_2"]');
  expect(h.$('#viewer-title')!.textContent).toBe('Ad ad_12');
  expect(h.errors).toEqual([]);
});

it('retains asset-group names for Google creatives whose report IDs are groups', async () => {
  const account = { platform: 'google_ads', platformLabel: 'Google Ads', accountId: '123', name: 'Shop', currency: 'EUR', snapshot: true };
  const h = await mount({ payload: snapshot({ workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'read', accounts: [account] }] }), hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/123?tab=creatives' } }, replies: {
    get_creative_performance: (args: any) => ({ structuredContent: { ...performance(args), creatives: [{ ...CREATIVES[0], platform: 'google_ads', name: 'upload.png', nameSource: 'asset_group', relatedAds: [], adIds: ['group_1'], relatedAssetGroups: [{ id: 'group_1', name: 'PMax / Summer.png' }] }] } }),
  } });
  await h.click('[data-fk="view:crea:google_ads:123:cr_1"]');
  expect(h.$('#viewer-title')!.textContent).toBe('PMax / Summer.png');
  expect(h.errors).toEqual([]);
});

it('keeps ChatGPT Ads campaign figures without offering unsupported parent creative reports', async () => {
  const native = { platform: 'openai_ads', platformLabel: 'ChatGPT Ads', logoUrl: null, accountId: 'adacct_synthetic', name: 'ChatGPT shop', currency: 'EUR', snapshot: true };
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [native] }] });
  const h = await mount({ payload, hostContext: { 'openai/deepLink': { url: '/accounts/openai_ads/adacct_synthetic' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: { ...accountSnapshot(), ...native } }),
  } });
  await h.click('[data-enter="row:openai_ads:adacct_synthetic:c_brand"]');
  expect(h.$('#page-title')!.textContent).toBe('Brand FR');
  expect(h.$('#panel-overview .kpis')!.textContent).toContain('€512');
  expect(h.$('[data-tab="creatives"]')).toBeNull();
  expect(h.$('[data-fk="see-creatives"]')).toBeNull();
  expect(h.tools('get_creative_performance')).toHaveLength(0);
  expect(h.tools('get_account_entities')).toHaveLength(0);
  expect(h.errors).toEqual([]);
});

it('enters a campaign from the conversation panel and comes back to the account', async () => {
  const h = await mount({ payload: snapshot({ ...OWNER, mode: 'panel', focus: { platform: 'meta_ads', accountId: 'act_1' } }) });
  h.$('[data-enter="row:meta_ads:act_1:c_prosp"]')!.click(); await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('Prospecting');
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'adset', campaign_ids: ['c_prosp'] });
  await h.click('#crumb-back');
  expect(h.$('#page-title')).toBeNull();
  expect(h.$('#account .picker-label')!.textContent).toBe('Acme FR');
  expect(h.doc.querySelectorAll('[data-row-key^="row:"]').length).toBe(3);
  expect(h.errors).toEqual([]);
});

const withStates = () => {
  const snap = accountSnapshot();
  const states: Record<string, [string | null, string | null]> = { c_brand: ['active', 'ACTIVE'], c_prosp: ['paused', 'PAUSED'], c_retarg: [null, null] };
  snap.breakdown.rows = snap.breakdown.rows.map((r: any) => ({ ...r, status: states[r.id][0], statusRaw: states[r.id][1] }));
  return snap;
};
const ROW_STATES: Record<string, [string, string]> = { s_1: ['active', 'ACTIVE'], s_2: ['paused', 'PAUSED'], s_3: ['paused', 'CAMPAIGN_PAUSED'], ad_11: ['pending', 'PENDING_REVIEW'], ad_12: ['issue', 'DISAPPROVED'], ad_31: ['paused', 'CAMPAIGN_PAUSED'] };
const stateEntities = (args: any) => {
  const base = entities(args);
  return { ...base, rows: base.rows.map((r: any) => ({ ...r, status: ROW_STATES[r.id]?.[0] ?? null, statusRaw: ROW_STATES[r.id]?.[1] ?? null })) };
};

it('marks each row with its running state, quietly, and says when a parent pauses it', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: withStates() }),
    get_account_entities: (args: any) => ({ structuredContent: stateEntities(args) }),
  } });
  const row = (key: string) => h.$(`tr[data-row-key="${key}"]`)!;
  expect(row('row:meta_ads:act_1:c_brand').querySelector('.stm')!.getAttribute('data-st')).toBe('active');
  expect(row('row:meta_ads:act_1:c_brand').querySelector('.st-tag')).toBeNull();
  expect(row('row:meta_ads:act_1:c_brand').querySelector('.nm2 .sr')!.textContent).toBe(', Active');
  expect(row('row:meta_ads:act_1:c_prosp').querySelector('.stm')!.getAttribute('data-st')).toBe('paused');
  expect(row('row:meta_ads:act_1:c_prosp').querySelector('.st-tag')!.textContent).toBe('Paused');
  expect(row('row:meta_ads:act_1:c_retarg').querySelector('.stm, .st-tag')).toBeNull();
  await h.tab('adset');
  expect(row('adset:meta_ads:act_1:s_3').querySelector('.st-tag')!.textContent).toBe('Campaign paused');
  await h.tab('ad');
  expect(row('ad:meta_ads:act_1:ad_11').querySelector('.st-tag')!.textContent).toBe('In review');
  expect(row('ad:meta_ads:act_1:ad_12').querySelector('.st-tag')!.textContent).toBe('Disapproved');
  expect(row('ad:meta_ads:act_1:ad_12').querySelector('.st-tag')!.getAttribute('data-st')).toBe('issue');
  await h.flush();
  const shown = h.lastContext()?.structuredContent ?? JSON.parse(h.lastContext()!.content[0].text);
  expect(JSON.stringify(shown)).toContain('"statusRaw":"DISAPPROVED"');
  expect(h.errors).toEqual([]);
});

it('offers only the change that applies: Pause on what runs, Activate on what is paused, both when unknown', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: withStates() }),
    get_account_entities: (args: any) => ({ structuredContent: stateEntities(args) }),
  } });
  const acts = () => [...h.doc.querySelectorAll('#selbar .act .btn')].map(b => b.id).filter(id => id !== 'act-drill');
  h.byKey('row:meta_ads:act_1:c_brand').click(); await h.flush();
  expect(acts()).toEqual(['act-budget', 'act-pause']);
  h.byKey('row:meta_ads:act_1:c_brand').click(); h.byKey('row:meta_ads:act_1:c_prosp').click(); await h.flush();
  expect(acts()).toEqual(['act-budget', 'act-activate']);
  h.byKey('row:meta_ads:act_1:c_brand').click(); await h.flush();
  expect(acts()).toEqual(['act-activate', 'act-budget', 'act-pause']);
  h.byKey('row:meta_ads:act_1:c_brand').click(); h.byKey('row:meta_ads:act_1:c_prosp').click(); h.byKey('row:meta_ads:act_1:c_retarg').click(); await h.flush();
  expect(acts()).toEqual(['act-activate', 'act-pause']);
  expect(h.$('#act-budget-why')!.textContent).toBe('Budget not read for 1 campaign.');
  h.byKey('row:meta_ads:act_1:c_retarg').click(); await h.flush();
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_3').click(); await h.flush();
  expect(acts()).toEqual(['act-budget', 'act-pause']);
  expect(h.$('#act-parent')!.textContent).toBe('Its campaign is paused. Reactivate the campaign to run it.');
  expect(h.$('#act-budget')!.textContent).toBe('Campaign budget');
  h.byKey('adset:meta_ads:act_1:s_3').click(); await h.flush();
  h.$('[data-enter="adset:meta_ads:act_1:s_2"]')!.click(); await h.flush();
  expect(h.$('#entity-state')!.textContent).toBe('Paused');
  await h.click('#ent-change');
  expect([...h.doc.querySelectorAll('#pop [role="menuitem"]')].map(o => o.textContent)).toEqual(['Reactivate', 'Daily budget']);
  expect(h.errors).toEqual([]);
});

it('shows one running state at a time when a level holds several, and leaves the filter out otherwise', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: withStates() }),
    get_account_entities: (args: any) => ({ structuredContent: stateEntities(args) }),
  } });
  const keys = () => [...h.doc.querySelectorAll('tr[data-row-key]')].map(r => r.getAttribute('data-row-key'));
  const menu = h.$('[data-fk^="stf:"]')!;
  expect(menu).not.toBeNull();
  menu.click(); await h.flush();
  expect([...h.doc.querySelectorAll('#pop .mopt')].map(o => [o.getAttribute('data-value'), o.querySelector('.ml')!.textContent, o.querySelector('.mh')!.textContent])).toEqual([['', 'All states', '3'], ['active', 'Active', '1'], ['paused', 'Paused', '1']]);
  await h.click('#pop [data-value="paused"]');
  expect(keys()).toEqual(['row:meta_ads:act_1:c_prosp']);
  expect(h.$('[data-fk^="stf:"] .lbl')!.textContent).toBe('Paused');
  const one = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  expect(one.$('[data-fk^="stf:"]')).toBeNull();
  expect(one.doc.querySelectorAll('.stm').length).toBe(0);
  expect(h.errors).toEqual([]);
});

it('keeps state words out of sources the server could not read', async () => {
  const h = await mount({ payload: snapshot(OWNER), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } }, replies: {
    get_account_entities: (args: any) => ({ structuredContent: stateEntities(args) }),
  } });
  h.byKey('row:meta_ads:act_1:c_brand').click(); await h.flush();
  expect([...h.doc.querySelectorAll('#selbar .act .btn')].map(b => b.id).filter(id => id !== 'act-drill')).toEqual(['act-activate', 'act-budget', 'act-pause']);
  expect(h.$('#act-parent')).toBeNull();
  expect(h.errors).toEqual([]);
});

const CLIENT_TEAM = { canInvite: true, role: 'owner', invitations: [], members: [
  { userId: '11111111-1111-4111-8111-111111111111', name: 'Ana Ruiz', email: 'ana@acme.test', role: 'owner' },
  { userId: '22222222-2222-4222-8222-222222222222', name: 'Lea Martin', email: 'lea@acme.test', role: 'member', workspaces: [{ id: 'ws_acme', permission: 'read' }] },
] };
const clientReplies = (log: any[], refuse?: (args: any) => string | null, base: any = snapshot(OWNER)) => {
  let wss = JSON.parse(JSON.stringify(base.workspaces));
  return {
    get_team: () => ({ structuredContent: CLIENT_TEAM }),
    open_ads_cockpit: () => ({ structuredContent: { ...base, workspaces: wss } }),
    manage_clients: (args: any) => {
      log.push(args);
      const no = refuse?.(args);
      if (no) return { isError: true, content: [{ type: 'text', text: no }] };
      if (args.action === 'rename') wss = wss.map((w: any) => w.id === args.workspace_id ? { ...w, name: args.name } : w);
      if (args.action === 'archive') wss = wss.filter((w: any) => w.id !== args.workspace_id);
      if (args.action === 'move_accounts') {
        const moving = wss.flatMap((w: any) => w.accounts.filter((a: any) => args.accounts.some((m: any) => m.account_id === a.accountId && m.from_workspace_id === w.id)));
        wss = wss.map((w: any) => ({ ...w, accounts: w.id === args.workspace_id ? [...w.accounts, ...moving] : w.accounts.filter((a: any) => !moving.includes(a)) }));
      }
      return { structuredContent: { ok: true, action: args.action, workspaceId: args.workspace_id ?? 'ws_new', ...(args.action === 'create' ? { reconnectNeeded: true } : {}) } };
    },
  };
};

const MANAGER = (canCreateClients: boolean, canMoveBetweenClients: boolean) => ({ ...OWNER, access: { ...OWNER.access, canCreateClients, canMoveBetweenClients } });
it('moves ticked accounts to another client after a one-line summary, and sets a member\'s access as chosen', async () => {
  const log: any[] = [];
  const base = snapshot(MANAGER(false, true));
  const h = await mount({ payload: base, hostContext: { 'openai/deepLink': { url: '/clients' } }, replies: clientReplies(log, undefined, base) });
  expect(h.$('#page-title')!.textContent).toBe('Workspaces');
  expect([...h.doc.querySelectorAll('.cl-list .src-main .nm')].map(e => e.textContent)).toEqual(['Acme Group', 'Globex']);
  expect(h.$('#cl-new')).toBeNull();
  expect(h.$('.section .fine')!.textContent).toContain("Adding workspaces is not included in your organisation's current Get MCP Ads plan.");
  expect(h.$('#app')!.textContent).not.toMatch(/upgrade|trial|pricing/i);
  await h.click('[data-fk="cl:ws_acme"]');
  const body = h.$('#cl-body-ws_acme')!;
  expect([...body.querySelectorAll('.pick:not(.grant) .nm')].map(e => e.textContent)).toEqual(['Acme FR', 'Acme Snap']);
  expect(body.querySelector('[data-fk="clarch:ws_acme"]')).toBeNull();
  expect(body.querySelector('.cl-why')!.textContent).toBe('Move its ad accounts to another workspace to archive it.');
  (body.querySelector('[data-fk="clpick:acct:ws_acme:snapchat_ads:snap_9"]') as HTMLInputElement).click();
  await h.flush();
  expect(h.$('[data-fk="clto:ws_acme"] .lbl')!.textContent).toBe('To Globex');
  await h.click('#cl-move');
  expect(h.$('#clq-ws_acme')!.textContent).toBe('Move 1 account from Acme Group to Globex?');
  expect(h.doc.activeElement!.id).toBe('clq-ws_acme');
  expect(log).toEqual([]);
  await h.click('#cl-move-yes');
  expect(log).toEqual([{ action: 'move_accounts', workspace_id: 'ws_globex', accounts: [{ platform: 'snapchat_ads', account_id: 'snap_9', from_workspace_id: 'ws_acme' }] }]);
  expect(h.$('#status')!.textContent).toBe('1 account moved to Globex.');
  expect(h.tools('open_ads_cockpit').length).toBeGreaterThan(0);
  expect([...h.doc.querySelectorAll('#cl-body-ws_globex .pick:not(.grant) .nm')].map(e => e.textContent)).toEqual(['Globex US', 'Acme Snap']);
  const grant = h.$('[data-fk="clg:ws_acme:22222222-2222-4222-8222-222222222222"]')!;
  expect(grant.querySelector('.lbl')!.textContent).toBe('Read');
  expect(h.doc.querySelectorAll('#cl-body-ws_acme .pick.grant').length).toBe(1);
  grant.click(); await h.flush();
  await h.click('#pop [data-value="write"]');
  expect(log.at(-1)).toEqual({ action: 'grant', workspace_id: 'ws_acme', user_id: '22222222-2222-4222-8222-222222222222', permission: 'write' });
  expect(h.$('#status')!.textContent).toBe('Lea Martin can now read and change Acme Group.');
  expect(h.errors).toEqual([]);
});

it('renames a client, archives an empty one after asking, and shows a refusal as one plain sentence', async () => {
  const log: any[] = [];
  const empty = snapshot({ ...MANAGER(true, true), workspaces: [...(snapshot().workspaces as any[]), { id: 'ws_new', name: 'Initech', permission: 'write', isDefault: false, accounts: [] }, { id: 'ws_old', name: 'Hooli', permission: 'write', isDefault: false, accounts: [] }] });
  const refuse = (a: any) => a.action === 'rename' && a.name === 'Taken' ? JSON.stringify({ error: { code: '', message: 'Use workspace_id=ws_acme for follow-up calls.' } })
    : a.action === 'archive' && a.workspace_id === 'ws_old' ? JSON.stringify({ error: { code: '', message: "Move this client's ad accounts before archiving it. Its jobs and credentials will stop working." } }) : null;
  const h = await mount({ payload: empty, hostContext: { 'openai/deepLink': { url: '/clients' } }, replies: clientReplies(log, refuse, empty) });
  await h.click('[data-fk="cl:ws_acme"]');
  await h.click('[data-fk="clren:ws_acme"]');
  const input = h.$('#cl-name-ws_acme') as HTMLInputElement;
  expect(h.doc.activeElement).toBe(input);
  input.value = '   '; input.dispatchEvent(new h.w.Event('input'));
  await h.click('#cl-rename-save');
  expect(h.$('#cl-name-ws_acme-bad')!.textContent).toBe('Enter a name of 100 characters at most.');
  expect(log).toEqual([]);
  input.value = 'Taken'; input.dispatchEvent(new h.w.Event('input'));
  await h.click('#cl-rename-save');
  expect(h.$('#cl-err-ws_acme')!.textContent).toBe('This change could not be saved. Nothing was changed.');
  expect(h.$('#app')!.textContent).not.toContain('workspace_id');
  (h.$('#cl-name-ws_acme') as HTMLInputElement).value = 'Acme Holdings';
  h.$('#cl-name-ws_acme')!.dispatchEvent(new h.w.Event('input'));
  await h.click('#cl-rename-save');
  expect(log.at(-1)).toEqual({ action: 'rename', workspace_id: 'ws_acme', name: 'Acme Holdings' });
  expect(h.$('[data-fk="cl:ws_acme"] .nm')!.textContent).toBe('Acme Holdings');
  await h.click('[data-fk="cl:ws_new"]');
  expect(h.$('#cl-body-ws_new .cl-empty')!.textContent).toBe('No ad account in this workspace yet.');
  await h.click('[data-fk="clarch:ws_new"]');
  expect(h.$('#cla-ws_new')!.textContent).toBe('Archive “Initech”? It leaves every list in Get MCP Ads.');
  expect(log.filter(a => a.action === 'archive')).toEqual([]);
  await h.click('#cl-archive-yes');
  expect(log.at(-1)).toEqual({ action: 'archive', workspace_id: 'ws_new' });
  expect(h.$('[data-fk="cl:ws_new"]')).toBeNull();
  expect(h.$('#status')!.textContent).toBe('Initech is archived.');
  await h.click('[data-fk="cl:ws_old"]');
  await h.click('[data-fk="clarch:ws_old"]');
  await h.click('#cl-archive-yes');
  expect(h.$('#cl-err-ws_old')!.textContent).toBe("Move this client's ad accounts before archiving it. Its jobs and credentials will stop working.");
  expect(h.$('[data-fk="cl:ws_old"]')).not.toBeNull();
  expect(h.errors).toEqual([]);
});

it('creates a client on Enterprise and says it shows after reconnecting; members only read', async () => {
  const log: any[] = [];
  const h = await mount({ payload: snapshot(MANAGER(true, true)), hostContext: { 'openai/deepLink': { url: '/clients' } }, replies: clientReplies(log) });
  expect(h.$('.section .fine')!.textContent).not.toContain('Adding workspaces');
  await h.click('#cl-new');
  expect(h.doc.activeElement!.id).toBe('cl-create-name');
  const input = h.$('#cl-create-name') as HTMLInputElement;
  input.value = 'Umbrella'; input.dispatchEvent(new h.w.Event('input'));
  await h.click('#cl-create');
  expect(log).toEqual([{ action: 'create', name: 'Umbrella' }]);
  expect(h.$('#cl-created')!.textContent).toBe('Umbrella is created. Reconnect Get MCP Ads in ChatGPT to see it here: each connection lists the workspaces it was granted.');
  await h.click('#cl-create-done');
  expect(h.doc.activeElement!.id).toBe('cl-new');
  const member = await mount({ payload: snapshot({ access: { role: 'member', canManageSources: false, writes: true } }), hostContext: { 'openai/deepLink': { url: '/clients' } }, replies: clientReplies([]) });
  expect(member.$('.note')!.textContent).toBe('Only owners and admins can manage workspaces.');
  await member.click('[data-fk="cl:ws_acme"]');
  expect(member.doc.querySelectorAll('#cl-body-ws_acme input, #cl-body-ws_acme .cl-acts').length).toBe(0);
  expect(member.tools('get_team')).toEqual([]);
  const home = await mount({ payload: snapshot({ ...OWNER, access: { ...OWNER.access, canCreateClients: true }, selectedWorkspaceId: null }) });
  await home.click('#client');
  expect([...home.doc.querySelectorAll('#pop-list .mopt.act .ml')].map(e => e.textContent)).toEqual(['New workspace', 'Manage workspaces']);
  await home.click('#pop-list [data-value="__new"]');
  expect(home.$('#cl-create-name')).not.toBeNull();
  await member.click('#home');
  await member.click('#client');
  expect(member.$('#pop-list .mopt.act')).toBeNull();
  expect(h.errors).toEqual([]);
});

it('off Enterprise, moves accounts only into the default client, and never offers to archive it', async () => {
  const log: any[] = [];
  const wss = (acmeAccounts?: any[]) => (snapshot().workspaces as any[]).map(w => ({ ...w, isOrgDefault: w.id === 'ws_acme', ...(w.id === 'ws_acme' && acmeAccounts ? { accounts: acmeAccounts } : {}) }));
  const base = snapshot({ ...MANAGER(false, false), workspaces: wss() });
  const h = await mount({ payload: base, hostContext: { 'openai/deepLink': { url: '/clients' } }, replies: clientReplies(log, undefined, base) });
  expect(h.$('[data-fk="cl:ws_acme"] .sub')!.textContent).toMatch(/^Default workspace · 2 accounts/);
  await h.click('[data-fk="cl:ws_acme"]');
  expect(h.doc.querySelectorAll('#cl-body-ws_acme input.check').length).toBe(0);
  expect(h.$('#cl-only-ws_acme')!.textContent).toBe("On your organisation's current Get MCP Ads plan, ad accounts move only into Acme Group.");
  expect(h.$('[data-fk="clarch:ws_acme"]')).toBeNull();
  await h.click('[data-fk="cl:ws_globex"]');
  (h.$('[data-fk="clpick:acct:ws_globex:tiktok_ads:7001"]') as HTMLInputElement).click(); await h.flush();
  expect(h.$('[data-fk="clto:ws_globex"] .lbl')!.textContent).toBe('To Acme Group');
  await h.click('[data-fk="clto:ws_globex"]');
  expect([...h.doc.querySelectorAll('#pop .mopt')].map(o => o.getAttribute('data-value'))).toEqual(['ws_acme']);
  expect(h.$('#app')!.textContent).not.toMatch(/upgrade|trial|pricing|enterprise/i);
  const empty = snapshot({ ...MANAGER(false, false), workspaces: wss([]) });
  const e = await mount({ payload: empty, hostContext: { 'openai/deepLink': { url: '/clients' } }, replies: clientReplies([], undefined, empty) });
  await e.click('[data-fk="cl:ws_acme"]');
  expect(e.$('[data-fk="clarch:ws_acme"]')).toBeNull();
  expect(e.$('#cl-body-ws_acme .cl-why')).toBeNull();
  expect(e.$('[data-fk="clren:ws_acme"]')).not.toBeNull();
  expect(h.errors).toEqual([]);
  expect(e.errors).toEqual([]);
});

const typeAsk = async (h: Awaited<ReturnType<typeof mount>>, value: string) => {
  const field = h.$('#ask-input') as HTMLTextAreaElement;
  field.value = value; field.dispatchEvent(new h.w.Event('input', { bubbles: true }));
  await h.flush();
  return field;
};

it("sends the person's own question with the client, its accounts, the period and the ticks, and nothing when the field is empty", async () => {
  const h = await mount();
  const field = h.$('#ask-input') as HTMLTextAreaElement, send = h.$('#ask-send') as HTMLButtonElement;
  expect(h.$('label[for="ask-input"]')!.textContent).toBe('What do you want to know about Acme Group?');
  expect(field.hasAttribute('aria-label')).toBe(false);
  expect(field.placeholder).toBe('Ask about spend, results, a campaign or what to do next');
  expect(field.getAttribute('rows')).toBe('1');
  expect(field.getAttribute('aria-describedby')).toBe('ask-help');
  expect(h.$('#ask-note, .ask-note')).toBeNull();
  expect(h.$('#ask-help')!.textContent).toBe('Enter sends your question to ChatGPT with the workspace, accounts and period in view. Shift+Enter adds a line.');
  expect(send.getAttribute('aria-label')).toBe('Send to ChatGPT');
  expect(send.textContent).toContain('Send');
  expect(h.$('#ask-new')!.textContent).toBe('New chat');
  expect(h.$('.home-head + .ask')).not.toBeNull();
  expect(h.$('.ask + .att-sec')).not.toBeNull();

  expect(send.disabled).toBe(false);
  expect(send.getAttribute('aria-disabled')).toBe('true');
  send.click(); await h.flush();
  expect(h.w.document.activeElement).toBe(field);
  await key(h, field, 'Enter');
  await typeAsk(h, '   ');
  expect(send.getAttribute('aria-disabled')).toBe('true');
  await key(h, field, 'Enter');
  send.click(); await h.flush();
  (h.$('#ask-new') as HTMLButtonElement).click(); await h.flush();
  expect(h.method('ui/message')).toEqual([]);

  h.byKey('acct:ws_acme:meta_ads:act_1').click();
  await h.flush();
  await typeAsk(h, 'Which campaign drove the most purchases,\nand why?');
  expect(send.disabled).toBe(false);
  expect(send.hasAttribute('aria-disabled')).toBe(false);
  const shift = new h.w.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
  field.dispatchEvent(shift); await h.flush();
  expect(shift.defaultPrevented).toBe(false);
  await key(h, field, 'Escape');
  expect(h.$('#selbar')!.hidden).toBe(false);
  expect(h.method('ui/message')).toEqual([]);

  await key(h, field, 'Enter');
  expect(h.method('ui/message')).toHaveLength(1);
  const params = h.method('ui/message')[0].params;
  expect(params._meta).toBeUndefined();
  const [refs, ask] = params.content;
  expect(ask).toEqual({ type: 'text', text: 'Which campaign drove the most purchases,\nand why?' });
  expect(refs._meta).toEqual({ 'openai/title': 'Acme Group · Last 7 days · 1 selected' });
  for (const fact of ['Workspace: Acme Group (workspace_id ws_acme)', 'Meta “Acme FR” (meta_ads, act_1)', 'Snapchat “Acme Snap” (snapchat_ads, snap_9)',
    'Period: Last 7 days (2026-09-22 to 2026-09-28), compared with 2026-09-15 to 2026-09-21', 'Selected in the cockpit:', 'Meta account act_1', 'Use these exact IDs.', 'Show me a preview before changing anything.'])
    expect(refs.text).toContain(fact);
  expect(refs.text).not.toMatch(/Globex|7001|1\s?240|1,240/);
  expect(JSON.stringify(params)).not.toMatch(/[\u2013\u2014]/);

  expect((h.$('#ask-input') as HTMLTextAreaElement).value).toBe('');
  expect(h.$('#ask-send')!.getAttribute('aria-disabled')).toBe('true');
  expect(h.$('#ask-send')!.hasAttribute('data-sent')).toBe(true);
  expect(h.$('#status')!.textContent).toBe('Sent to ChatGPT. Continue in the conversation.');

  await typeAsk(h, 'Compare Meta and Snapchat');
  await h.click('#ask-new');
  expect(h.method('ui/message')).toHaveLength(2);
  expect(h.method('ui/message').at(-1).params._meta).toEqual({ 'openai/message': { target: 'new' } });
  expect(h.method('ui/message').at(-1).params.content[1].text).toBe('Compare Meta and Snapchat');
  expect(h.errors).toEqual([]);
});

it('keeps the draft through a re-render, scopes all clients by workspace, and copies the request where the host cannot send', async () => {
  const agency = await mount({ payload: snapshot({ selectedWorkspaceId: null }) });
  expect(agency.$('label[for="ask-input"]')!.textContent).toBe('What do you want to know about your ads?');
  await typeAsk(agency, 'Which client spent the most?');
  await agency.click('#home');
  expect((agency.$('#ask-input') as HTMLTextAreaElement).value).toBe('Which client spent the most?');
  await key(agency, agency.$('#ask-input')!, 'Enter');
  const [refs] = agency.method('ui/message')[0].params.content;
  expect(refs._meta['openai/title']).toBe('All workspaces · Last 7 days');
  for (const fact of ['Workspace: Acme Group (workspace_id ws_acme)', 'Workspace: Globex (workspace_id ws_globex)', 'TikTok “Globex US” (tiktok_ads, 7001)', 'Period: Last 7 days']) expect(refs.text).toContain(fact);
  expect(agency.errors).toEqual([]);

  const h = await mount({ capabilities: {} });
  expect(h.$('#ask-new')).toBeNull();
  const field = await typeAsk(h, 'Why did CPA rise?');
  await key(h, field, 'Enter');
  expect(h.method('ui/message')).toEqual([]);
  expect(h.$('#fallback')!.hidden).toBe(false);
  const copy = (h.$('#fallback-text') as HTMLTextAreaElement).value;
  for (const fact of ['workspace_id ws_acme', 'act_1', 'snap_9', '2026-09-22']) expect(copy).toContain(fact);
  expect(copy.endsWith('\nWhy did CPA rise?')).toBe(true);
  expect((h.$('#ask-input') as HTMLTextAreaElement).value).toBe('Why did CPA rise?');
  expect(h.errors).toEqual([]);
});

it('shows what travels with the question as tags in the composer: client, period, and the ticks once there are any', async () => {
  const tags = (x: Awaited<ReturnType<typeof mount>>) => Array.from(x.doc.querySelectorAll('#ask-ctx > li')).map(li => [li.getAttribute('data-kind'), li.querySelector('.v')!.textContent]);
  const h = await mount();
  const ctx = h.$('#ask-ctx')!;
  expect(ctx.tagName).toBe('UL');
  expect(ctx.getAttribute('aria-label')).toBe('Sent with your question');
  expect(ctx.closest('.ask-box')).not.toBeNull();
  expect(ctx.querySelector('button, a, input')).toBeNull();
  expect(tags(h)).toEqual([['client', 'Acme Group'], ['period', 'Last 7 days']]);
  expect(ctx.querySelectorAll('[data-kind="client"] .stack .logo')).toHaveLength(2);
  expect(ctx.querySelector('[data-kind="client"] .sr')!.textContent).toBe(', 2 accounts');

  await typeAsk(h, 'Why did CPA rise?');
  const field = h.$('#ask-input');
  h.byKey('acct:ws_acme:meta_ads:act_1').click();
  await h.flush();
  expect(tags(h)).toEqual([['client', 'Acme Group'], ['period', 'Last 7 days'], ['sel', '1 selected']]);
  expect(h.$('#ask-input')).toBe(field);
  expect((h.$('#ask-input') as HTMLTextAreaElement).value).toBe('Why did CPA rise?');
  await key(h, h.$('#ask-input')!, 'Enter');
  expect(h.method('ui/message')[0].params.content[0]._meta['openai/title']).toBe('Acme Group · Last 7 days · 1 selected');
  await h.click('#sel-clear');
  expect(tags(h)).toEqual([['client', 'Acme Group'], ['period', 'Last 7 days']]);

  await h.click('#period');
  await h.click('[data-preset="last_30_days"]');
  expect(tags(h)[1]).toEqual(['period', 'Last 30 days']);

  const agency = await mount({ payload: snapshot({ selectedWorkspaceId: null }) });
  expect(tags(agency)).toEqual([['client', 'All workspaces'], ['period', 'Last 7 days']]);
  expect(agency.$('#ask-ctx [data-kind="client"] .sr')!.textContent).toBe(', 3 accounts');
  const frLocale = await mount({ hostContext: { locale: 'fr-FR' } });
  expect(frLocale.$('#ask-ctx')!.getAttribute('aria-label')).toBe('Sent with your question');
  frLocale.byKey('acct:ws_acme:meta_ads:act_1').click();
  await frLocale.flush();
  expect(tags(frLocale)).toEqual([['client', 'Acme Group'], ['period', 'Last 7 days'], ['sel', '1 selected']]);
  for (const x of [h, agency, frLocale]) {
    expect(x.$('.ask')!.textContent).not.toMatch(/[\u2013\u2014]/);
    expect(x.errors).toEqual([]);
  }
});

it('greets the person by first name when the account has one, and never with a stand-in name', async () => {
  const named = await mount({ payload: snapshot({ person: { firstName: 'Alex' } }) });
  expect(named.$('.greet')!.textContent).toMatch(/^Good (morning|afternoon|evening), Alex$/);
  expect(named.$('.greet')!.tagName).toBe('H1');
  expect(named.$('.greet')!.nextElementSibling!.textContent).toBe('Three things need you in Acme Group.');
  expect(named.$('.home-head')!.nextElementSibling!.classList.contains('ask')).toBe(true);
  const frLocale = await mount({ payload: snapshot({ person: { firstName: 'Alex' } }), hostContext: { locale: 'fr-FR' } });
  expect(frLocale.$('.greet')!.textContent).toMatch(/^Good (morning|afternoon|evening), Alex$/);
  expect(frLocale.$('label[for="ask-input"]')!.textContent).toBe('What do you want to know about Acme Group?');
  expect((frLocale.$('#ask-input') as HTMLTextAreaElement).placeholder).toBe('Ask about spend, results, a campaign or what to do next');
  expect(frLocale.$('#ask-note, .ask-note')).toBeNull();
  expect(frLocale.$('#ask-help')!.textContent).toBe('Enter sends your question to ChatGPT with the workspace, accounts and period in view. Shift+Enter adds a line.');
  expect(frLocale.$('#ask-send')!.textContent).toContain('Send');
  for (const person of [undefined, { firstName: null }, { firstName: '   ' }, { firstName: 42 }]) {
    const x = await mount({ payload: snapshot(person === undefined ? {} : { person }) });
    expect(x.$('.greet')).toBeNull();
    expect(x.$('h1.home-title')!.textContent).toBe('Three things need you in Acme Group.');
    expect(x.$('#ask-input')).not.toBeNull();
    expect(x.$('#main')!.textContent).not.toMatch(/Good (morning|afternoon|evening)|undefined|\bnull\b|\b42\b/);
    expect(x.errors).toEqual([]);
  }
  for (const x of [named, frLocale]) expect(x.errors).toEqual([]);
});

it('keeps the ask bar to the full home: not in the compact card, the panel, an account page or the guided setup', async () => {
  const compact = await mount({ hostContext: { displayMode: 'inline' } });
  expect(compact.$('#ask-input')).toBeNull();
  const panel = await mount({ payload: snapshot({ mode: 'panel', focus: { platform: 'meta_ads', accountId: 'act_1' } }) });
  expect(panel.$('#ask-input')).toBeNull();
  const page = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  expect(page.$('#ask-input')).toBeNull();
  const inline = await mount({ hostContext: { displayMode: 'inline', availableDisplayModes: ['inline'] } });
  expect(inline.doc.documentElement.dataset.compact).toBe('false');
  expect(inline.$('#ask-input')).toBeNull();
  expect(inline.$('.att-card')).not.toBeNull();
  const setup = await mount({ payload: nothingSelected(), replies: { get_sources: () => ({ structuredContent: sources() }) } });
  expect(setup.$('#setup-title')).not.toBeNull();
  expect(setup.$('#ask-input')).toBeNull();
  for (const x of [compact, panel, page, inline, setup]) expect(x.errors).toEqual([]);
});

const providerLimited = (message: string) => ({ isError: true, content: [
  { type: 'text', text: JSON.stringify({ error: { code: 'PLATFORM_ERROR', message } }) },
  { type: 'text', text: 'Workspace: Acme Group (ws_acme). Use workspace_id=ws_acme for follow-up calls.' },
] });
const CREATIVES_LINK = { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } };

it("names a platform's own throttling, keeps the page, waits for nothing and offers Try again", async () => {
  for (const message of ['Meta API error 17: User request limit reached', 'Meta API error 80004: There have been too many calls to this ad-account. Wait a bit and try again.']) {
    let refused = true;
    const h = await mount({ payload: snapshot(OWNER), hostContext: CREATIVES_LINK, replies: { get_creative_performance: (args: any) => (refused ? providerLimited(message) : { structuredContent: performance(args) }) } });
    expect(h.$('#main')!.textContent).toContain('The creative report could not load. Meta is limiting requests right now. Try again in a few minutes.');
    expect(h.$('#page-title')!.textContent).toBe('Acme FR');
    await h.expire();
    expect(h.tools('get_creative_performance')).toHaveLength(1);
    refused = false;
    await h.click('[data-fk="cr-retry"]');
    expect(h.tools('get_creative_performance')).toHaveLength(2);
    expect(h.doc.querySelectorAll('input[data-sel-key^="crea:meta_ads:act_1:"]').length).toBeGreaterThan(0);
    expect(h.errors).toEqual([]);
  }
});

const LAUNCH_ID = '5f0b6d4e-8c1a-4f2e-9b3d-7a6c5e4d3b2a';
const HASH = 'a'.repeat(64);
const stuck = (o: Record<string, unknown> = {}) => ({ id: LAUNCH_ID, title: 'Autumn launch', status: 'needs_attention', workspaceId: 'ws_acme', platforms: ['meta_ads', 'x_ads'], succeededSteps: 1, totalSteps: 14, updatedAt: '2026-09-28T18:00:00Z',
  issue: { platform: 'x_ads', kind: 'refused', step: 'Line item', message: 'X refused the line item.' }, close: { revision: 3, approvalHash: HASH }, ...o });
const withLaunch = (l: any, extra: Record<string, unknown> = {}) => snapshot({ ...OWNER, launches: [l], exports: [], alerts: { entitled: true, active: 0, limit: 25, recent: [] }, ...extra });
const NO_VIEW = { open_campaign_launch: () => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'ACCOUNT_NOT_ALLOWED', message: 'This account is not selected in an authorized workspace.' } }) }] }) };

it('says why a launch needs attention in the list, and shows the step and the sentence on its page', async () => {
  const h = await mount({ payload: withLaunch(stuck()), replies: NO_VIEW });
  const row = [...h.doc.querySelectorAll('#main .att-card')].find(el => el.textContent!.includes('Autumn launch'))!;
  expect(row.querySelector('.att-detail')!.textContent).toBe('X Ads · X refused the line item.');
  expect(row.querySelector('.att-acts .btn')!.textContent).toBe('Open launch');
  const named = await mount({ payload: withLaunch(stuck({ issue: { platform: 'meta_ads', kind: 'refused', step: null, message: 'Meta refused the ad: the page is restricted.' } })) });
  const r2 = [...named.doc.querySelectorAll('#main .att-card')].find(el => el.textContent!.includes('Autumn launch'))!;
  expect(r2.querySelector('.att-detail')!.textContent).toBe('Meta refused the ad: the page is restricted.');
  expect(r2.querySelector('.att-detail .logo img')!.getAttribute('src')).toBe(LOGO);
  expect(row.textContent).not.toContain('1 of 14 steps');
  await h.click('[data-fk="att:0"]');
  expect(h.$('#page-title')!.textContent).toBe('Autumn launch');
  expect(h.$('#issue-title')!.textContent).toBe('Refused step');
  expect(h.$('.issue-head .meta')!.textContent).toBe('X Ads');
  expect(h.$('#issue-msg')!.textContent).toBe('X refused the line item.');
  expect(h.$('.issue-step')!.textContent).toBe('StepLine item');
  expect(h.$('#issue-means')!.textContent).toBe('The launch stopped at this step. What it created before is saved and stays paused, and nothing is retried on its own.');
  expect(h.$('.issue-help')!.textContent).toBe('Fix it in chat with a new revision for your approval, or close the launch.');
  expect(h.$('.badge')!.getAttribute('data-level')).toBe('warning');
  expect(h.$('.note[data-level="error"]')).toBeNull();
  expect(h.$('#main [role="alert"]')).toBeNull();
  expect(h.$('#launch-open')).toBeNull();
  await h.click('#launch-fix');
  const sent = h.method('ui/message')[0].params.content;
  expect(sent.at(-1).text).toBe('Help me fix the blocked steps in “Autumn launch”. Keep what was already created.');
  expect(sent[0].text).toBe(`Launch ${LAUNCH_ID} (revision 3) needs attention. Blocked: X Ads, step “Line item”, refused: X refused the line item. Open it with open_campaign_launch, then help me fix it with a new revision for my approval; created objects must not be recreated.\nWorkspace ID: ws_acme. Use these exact IDs.`);
  const u = await mount({ payload: withLaunch(stuck({ issue: { platform: 'meta_ads', kind: 'uncertain', step: null, message: 'The outcome of this step is unknown.' } })), hostContext: { 'openai/deepLink': { url: `/launches/${LAUNCH_ID}` } }, replies: NO_VIEW });
  expect(u.$('#issue-title')!.textContent).toBe('Step with an unknown outcome');
  expect(u.$('#issue-means')!.textContent).toBe('The platform did not confirm this step, so the launch stopped there rather than risk creating it twice. What it created before is saved and stays paused.');
  expect(u.$('.issue-step')).toBeNull();
  expect(h.errors).toEqual([]);
});

it('closes a launch after asking in place, with exactly the arguments the server needs, then refreshes the list', async () => {
  const closed = { ...stuck(), status: 'cancelled', issue: undefined, close: undefined };
  const h = await mount({ payload: withLaunch(stuck()), hostContext: { 'openai/deepLink': { url: `/launches/${LAUNCH_ID}` } }, replies: {
    ...NO_VIEW,
    cancel_campaign_launch: (a: any) => ({ structuredContent: { id: a.id, status: 'cancelled' } }),
    open_ads_cockpit: () => ({ structuredContent: withLaunch(closed) }),
  } });
  expect(h.$('#issue-title')).not.toBeNull();
  await h.click('#launch-close');
  expect(h.$('#lclose-q')!.textContent).toBe('Close “Autumn launch”?');
  expect(h.$('#lclose .what')!.textContent).toBe('Future work on this launch stops. Nothing is deleted or activated, and anything already created stays paused on the platform. This cannot be undone.');
  expect(h.doc.activeElement!.id).toBe('lclose-keep');
  expect(h.tools('cancel_campaign_launch')).toEqual([]);
  await h.click('#lclose-keep');
  expect(h.$('#lclose')).toBeNull();
  await h.click('#launch-close');
  await h.click('#lclose-yes');
  expect(h.tools('cancel_campaign_launch').map(c => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', id: LAUNCH_ID, revision: 3, approvalHash: HASH, confirm: true }]);
  expect(h.tools('open_ads_cockpit')).toHaveLength(1);
  expect(h.$('.badge')!.textContent).toBe('Cancelled');
  expect(h.$('#launch-close')).toBeNull();
  expect(h.$('.note')!.textContent).toContain('This launch is closed.');
  expect(h.$('#status')!.textContent).toBe('Launch closed.');
  await h.click('[data-fk="back"]');
  expect(h.$('#app')!.textContent).not.toContain('Needs attention');
  expect(h.errors).toEqual([]);
});

it('keeps the launch and says so in one line when closing fails', async () => {
  const h = await mount({ payload: withLaunch(stuck()), hostContext: { 'openai/deepLink': { url: `/launches/${LAUNCH_ID}` } }, replies: {
    ...NO_VIEW,
    cancel_campaign_launch: () => ({ isError: true, content: [{ type: 'text', text: 'Launch cancellation is not configured.' }] }),
  } });
  await h.click('#launch-close');
  await h.click('#lclose-yes');
  expect(h.$('#lclose-err')!.textContent).toBe('Launch cancellation is not configured.');
  expect((h.$('#lclose-yes') as HTMLButtonElement).disabled).toBe(false);
  expect(h.$('#issue-title')).not.toBeNull();
  expect(h.tools('open_ads_cockpit')).toEqual([]);
});

it('offers no Close to read-only members or viewers, nor without the close token', async () => {
  const ro = await mount({ payload: withLaunch(stuck({ workspaceId: 'ws_globex' }), { selectedWorkspaceId: 'ws_globex' }), hostContext: { 'openai/deepLink': { url: `/launches/${LAUNCH_ID}` } }, replies: NO_VIEW });
  expect(ro.$('#issue-title')).not.toBeNull();
  expect(ro.$('#launch-close')).toBeNull();
  expect(ro.$('.issue-help')!.textContent).toBe('Fix it in chat with a new revision for your approval.');
  const viewer = await mount({ payload: withLaunch(stuck(), { access: { role: 'viewer', canManageSources: false, writes: true } }), hostContext: { 'openai/deepLink': { url: `/launches/${LAUNCH_ID}` } }, replies: NO_VIEW });
  expect(viewer.$('#launch-close')).toBeNull();
  const old = await mount({ payload: withLaunch(stuck({ close: undefined, issue: undefined })), hostContext: { 'openai/deepLink': { url: `/launches/${LAUNCH_ID}` } }, replies: NO_VIEW });
  expect(old.$('#launch-close')).toBeNull();
  expect(old.$('.note')!.textContent).toContain('The launch stopped at a step a platform refused or did not confirm.');
  expect(old.$('.note')!.getAttribute('data-level')).toBeNull();
});

it('opens a launch that needs attention without any error, when the launch tool refuses and when the host has no tools', async () => {
  const refuse = () => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'ACCOUNT_NOT_ALLOWED', message: 'This account is not selected in an authorized workspace.' } }) }] });
  const link = { 'openai/deepLink': { url: '/' } };
  for (const capabilities of [undefined, { message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} } }]) {
    const h = await mount({ payload: withLaunch(stuck()), hostContext: link, capabilities, replies: { open_campaign_launch: refuse, get_campaign_launch: refuse, list_campaign_launches: refuse } });
    await h.click('[data-fk="att:0"]');
    expect(h.tools('open_campaign_launch').map((c: any) => c.params.arguments)).toEqual(capabilities === undefined ? [{ workspace_id: 'ws_acme', id: LAUNCH_ID }] : []);
    expect(h.tools().filter((c: any) => /launch/.test(c.params.name) && c.params.name !== 'open_campaign_launch')).toEqual([]);
    expect(h.$('#page-title')!.textContent).toBe('Autumn launch');
    expect(h.$('#issue-msg')!.textContent).toBe('X refused the line item.');
    expect(h.$('.issue-step')!.textContent).toBe('StepLine item');
    const page = h.$('#app')!.textContent!;
    expect(page).not.toMatch(/not selected|no access|don.t have access|could not load|not available|read access/i);
    expect(h.$('.note[data-level="error"]')).toBeNull();
    expect(h.$('#main [role="alert"]')).toBeNull();
    expect(h.$('#status')!.textContent).toBe('');
    expect(!!h.$('#launch-close')).toBe(capabilities === undefined);
    expect(h.errors).toEqual([]);
  }
});

const CLAUDE_HOST = { serverTools: {}, openLinks: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} } };

it('names Claude on the ask button, says the message waits in its box, and writes the period in lower case inside the sentence', async () => {
  const h = await mount({ hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  await h.flush();
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  expect(h.$('#sel-analyze')!.textContent).toBe('Ask Claude');
  (h.$('#sel-analyze') as HTMLButtonElement).click();
  await h.flush();
  const text = h.method('ui/message').at(-1).params.content.map((b: any) => b.text).join('\n');
  expect(text).toContain('over last 7 days (2026-09-22 to 2026-09-28)');
  expect(text).toContain('workspace Acme Group');
  expect(text).not.toMatch(/, client /);
  expect(h.$('#status')!.textContent).toBe('Added to your message to Claude.');
  expect(h.errors).toEqual([]);
});

it('keeps Ask ChatGPT and Sent to ChatGPT where the host sends the message itself', async () => {
  const h = await mount({ hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  await h.flush();
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  expect(h.$('#sel-analyze')!.textContent).toBe('Ask ChatGPT');
  (h.$('#sel-analyze') as HTMLButtonElement).click();
  await h.flush();
  expect(h.$('#status')!.textContent).toBe('Sent to ChatGPT. Continue in the conversation.');
});

it('writes amounts in whole euros, unit costs and ROAS with two decimals, counts whole from 10, millions short, changes to the unit', async () => {
  const big = () => {
    const s = accountSnapshot();
    s.metrics = [metric('spend', 'Spend', 'currency', 7584204.4, 3540000), metric('impressions', 'Impressions', 'number', 58880000, 30500000),
      metric('conversions', 'Website purchases', 'number', 9859.4, 3331), metric('cpa', 'CPA', 'currency', 25.134, 46.6)];
    s.breakdown.rows = [
      { id: 'c_brand', name: 'Brand FR', current: { spend: 247726.3, conversions: 0.74, cpa: 116.614, impressions: 30000, clicks: 700, ctr: 2.33 }, previous: { spend: 155800, conversions: 1, cpa: 90, impressions: 29000, clicks: 800, ctr: 2.7 } },
      { id: 'c_prosp', name: 'Prospecting', current: { spend: 73.3, conversions: 16, cpa: 4.58, impressions: 50000, clicks: 1200, ctr: 2.4 }, previous: null },
    ] as any;
    return s;
  };
  const h = await mount({ replies: { get_account_snapshot: () => ({ structuredContent: big() }) }, hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } } });
  await h.flush();
  const head = h.$('#main')!.textContent!;
  expect(head).toContain('€7.58M');
  expect(head).toContain('58.88M');
  expect(head).toContain('9,859');
  expect(head).toContain('€25.13');
  expect(head).not.toMatch(/€7,584,204|K\b/);
  expect(head).toContain('114%');
  expect(head).not.toMatch(/114\.2%/);
  const brand = h.byKey('row:meta_ads:act_1:c_brand').closest('tr')!.textContent!;
  expect(brand).toContain('€247,726');
  expect(brand).toContain('€116.61');
  expect(brand).toContain('0.7');
  expect(brand).not.toContain('0.74');
  const prosp = h.byKey('row:meta_ads:act_1:c_prosp').closest('tr')!.textContent!;
  expect(prosp).toContain('€73.30');
  expect(prosp).toContain('€4.58');
  expect(prosp).toContain('16');
  expect(h.errors).toEqual([]);
});

it('keeps the creative studio suggestion to ChatGPT, where its variations are made; compare takes its place elsewhere', async () => {
  const starts = (x: any) => [...x.doc.querySelectorAll('.start')].map((el: any) => el.getAttribute('data-start'));
  const claude = await mount({ payload: snapshot({ ...OWNER, alerts: { entitled: true, active: 3, limit: 25, recent: [] }, launches: [], exports: [] }), hostName: 'claude-ai', capabilities: CLAUDE_HOST });
  expect(starts(claude)).toEqual(['weekly', 'report', 'waste', 'compare']);
  expect(claude.$('.starts')!.textContent).not.toContain('ChatGPT');
});

const acct = (platform: string, platformLabel: string, accountId: string, name: string, currency: string, snap = true) =>
  ({ platform, platformLabel, logoUrl: `https://app.example.com/home/assets/${platform}.svg`, accountId, name, currency, snapshot: snap });
const ARLO = [
  acct('meta_ads', 'Meta', 'act_1', 'Acquisition', 'EUR'), acct('google_ads', 'Google Ads', 'g_1', 'Shopping', 'EUR'), acct('tiktok_ads', 'TikTok', 't_1', 'Performance', 'USD'),
  acct('openai_ads', 'ChatGPT Ads', 'o_1', 'Maison Arlo', 'EUR'), acct('pinterest_ads', 'Pinterest', 'p_1', 'FR Acquisition', 'EUR'), acct('ga4', 'GA4', 'properties/1', 'maisonarlo.com', 'EUR'),
  acct('search_console', 'Search Console', 'sc-domain:maisonarlo.com', 'maisonarlo.com', 'EUR'), acct('rtb_house', 'RTB House', 'rtb_1', 'Retargeting', 'EUR', false),
];
const SPEND: Record<string, [number, number]> = { act_1: [247725.65, 155652.6], g_1: [387377.25, 140803.97], t_1: [62624.64, 27337.46], o_1: [3534.42, 1257.58], p_1: [27166.52, 15048.13] };
const arloSnapshot = (args: any) => {
  const a = ARLO.find(x => x.accountId === args.account_id)!;
  if (a.platform === 'ga4') return { ...accountSnapshot(), platform: 'ga4', accountId: a.accountId, currency: 'EUR', metrics: [metric('sessions', 'Sessions', 'number', 5938159, 3956581), metric('ecommercePurchases', 'Purchases', 'number', 54210, 27300), metric('purchaseRevenue', 'Purchase revenue', 'currency', 7584203.82, 4341871.35)] };
  if (a.platform === 'search_console') return { ...accountSnapshot(), platform: 'search_console', accountId: a.accountId, currency: null, metrics: [metric('clicks', 'Organic clicks', 'number', 1200, 1000)] };
  const [cur, prev] = SPEND[a.accountId];
  const ms = [metric('spend', 'Spend', 'currency', cur, prev)];
  if (a.platform === 'openai_ads') ms.push(metric('conversions', 'Goal conversions', 'number', 204, 42));
  else ms.push(metric('conversions', a.platform === 'meta_ads' ? 'Website purchases' : a.platform === 'tiktok_ads' ? 'Optimization results' : a.platform === 'pinterest_ads' ? 'Checkouts' : 'Conversions', 'number', 100, 80), metric('cpa', 'CPA', 'currency', cur / 9859, prev / 3335));
  return { ...accountSnapshot(), platform: a.platform, platformLabel: a.platformLabel, accountId: a.accountId, accountName: a.name, currency: a.currency, metrics: ms };
};
const arlo = (o: Record<string, unknown> = {}) => snapshot({ ...OWNER, person: { firstName: 'Claire' },
  workspaces: [{ id: 'ws_arlo', name: 'Maison Arlo', permission: 'write', isDefault: true, accounts: ARLO }, ...snapshot().workspaces.map((w: any) => ({ ...w, isDefault: false }))],
  selectedWorkspaceId: 'ws_arlo', alerts: { entitled: true, active: 4, activeByWorkspace: { ws_arlo: 3, ws_acme: 1 }, limit: 25, recent: [] }, launches: [],
  exports: [{ id: 'exp_h', title: 'Daily spend by source', state: 'active', lastRun: 'succeeded', lastRunAt: '2026-09-29T05:00:00Z', nextRunAt: '2026-09-29T06:00:00Z', schedule: 'hourly', error: null, spreadsheetUrl: null, workspaceId: 'ws_arlo' },
    { id: 'exp_o', title: 'One-off', state: 'active', lastRun: 'succeeded', lastRunAt: '2026-09-29T05:00:00Z', nextRunAt: null, schedule: 'once', error: null, spreadsheetUrl: null, workspaceId: 'ws_arlo' }], automations: [], ...o });
const tileText = (x: any, key: string) => x.$(`.tile-figs[data-snap="${key}"]`)!.textContent;

it('shows a workspace as tiles: spend and its change, the cost of a result in words, goal conversions where there is no cost, revenue for analytics', async () => {
  const h = await mount({ payload: arlo(), replies: { get_account_snapshot: (args: any) => ({ structuredContent: arloSnapshot(args) }) } });
  expect(h.tools('get_account_snapshot').map(c => c.params.arguments.account_id)).toEqual(['act_1', 'g_1', 't_1', 'o_1', 'p_1', 'properties/1']);
  expect([...h.doc.querySelectorAll('.tile-src .tile-name')].map(e => e.textContent)).toEqual(['MetaAcquisition', 'Google AdsShopping', 'TikTokPerformance', 'ChatGPT AdsMaison Arlo', 'PinterestFR Acquisition', 'GA4maisonarlo.com']);
  const meta = tileText(h, 'acct:ws_arlo:meta_ads:act_1');
  expect(meta).toContain('€247,726');
  expect(meta).toContain('+59%');
  expect(meta).toContain('€25.13 per website purchase');
  expect(meta).toContain('−46%');
  expect(h.$('.tile-figs[data-snap="acct:ws_arlo:meta_ads:act_1"] .tile-sub .d')!.getAttribute('data-tone')).toBe('good');
  expect(h.$('.tile-figs[data-snap="acct:ws_arlo:meta_ads:act_1"] .tile-big .d')!.hasAttribute('data-tone')).toBe(false);
  expect(tileText(h, 'acct:ws_arlo:tiktok_ads:t_1')).toContain('per result');
  const gpt = tileText(h, 'acct:ws_arlo:openai_ads:o_1');
  expect(gpt).toContain('204 goal conversions');
  expect(gpt).toContain('+386%');
  expect(gpt).not.toContain(' per ');
  const ga4 = tileText(h, 'acct:ws_arlo:ga4:properties/1');
  expect(ga4).toContain('€7.58M');
  expect(ga4).toContain('+75%');
  expect(ga4).toContain('Revenue');
  expect(ga4).toContain('54,210 transactions');
  expect(ga4).toContain('+99%');
  await h.click('[data-fk="open:acct:ws_arlo:meta_ads:act_1"]');
  expect(h.$('#page-title')!.textContent).toBe('Acquisition');
  expect(h.errors).toEqual([]);
});

it('adds spend per currency, never across currencies, and leaves analytics out', async () => {
  const h = await mount({ payload: arlo(), replies: { get_account_snapshot: (args: any) => ({ structuredContent: arloSnapshot(args) }) } });
  const totals = [...h.doc.querySelectorAll('#spend-totals .total')].map(e => e.textContent);
  expect(totals).toEqual(['Ad spend in euros, four sources€665,804+113% up versus the previous period']);
  expect(h.$('#spend-totals')!.textContent).not.toMatch(/\$|dollar/i);
  const twice = ARLO.map(a => a.accountId === 'p_1' ? { ...a, currency: 'USD' } : a);
  const two = await mount({ payload: arlo({ workspaces: [{ id: 'ws_arlo', name: 'Maison Arlo', permission: 'write', isDefault: true, accounts: twice }] }),
    replies: { get_account_snapshot: (args: any) => ({ structuredContent: { ...arloSnapshot(args), ...(args.account_id === 'p_1' ? { currency: 'USD' } : {}) } }) } });
  expect([...two.doc.querySelectorAll('#spend-totals .total .lbl')].map(e => e.textContent)).toEqual(['Ad spend in euros, three sources', 'Ad spend in US dollars, two sources']);
  expect([...two.doc.querySelectorAll('#spend-totals .total .v')].map(e => e.textContent)).toEqual(['€638,637', '$89,791']);
  for (const x of [h, two]) expect(x.errors).toEqual([]);
});

it('says under the tiles what has no figures and what runs on its own, and loads the rest on one click', async () => {
  const h = await mount({ payload: arlo(), replies: { get_account_snapshot: (args: any) => ({ structuredContent: arloSnapshot(args) }) } });
  const foot = h.$('.src-foot')!;
  expect(foot.textContent).toContain('Search ConsoleLoad figures');
  expect(foot.textContent).toContain('RTB House, no figures in the cockpit yet');
  expect(h.$('#foot-runs')!.textContent).toBe('3 alerts watching, 1 Google Sheet refreshing every hour');
  await h.click('#load-figures');
  expect(h.tools('get_account_snapshot').at(-1).params.arguments.account_id).toBe('sc-domain:maisonarlo.com');
  expect(h.$('.tile-figs[data-snap="acct:ws_arlo:search_console:sc-domain:maisonarlo.com"]')).not.toBeNull();
  expect(h.$('.src-foot')!.textContent).not.toContain('Load figures');
  await h.click('#foot-runs');
  expect(page(h)).toBe('runs');
  await h.click('#home');
  await h.click('[data-fk="foot:acct:ws_arlo:rtb_house:rtb_1"]');
  expect(h.$('#page-title')!.textContent).toBe('Retargeting');
  expect(h.errors).toEqual([]);
});

it('shows a skeleton per tile while the figures arrive account by account', async () => {
  const h = await mount({ payload: arlo(), replies: { get_account_snapshot: (args: any) => (args.account_id === 'act_1' ? { structuredContent: arloSnapshot(args) } : (() => { throw new Error('pending'); })()) } });
  expect(h.$('.tile-figs[data-snap="acct:ws_arlo:meta_ads:act_1"] .sk')).toBeNull();
  expect(tileText(h, 'acct:ws_arlo:google_ads:g_1')).toBe('Figures could not load');
  const slow = await mount({ payload: arlo(), replies: { get_account_snapshot: undefined as any } });
  expect(slow.doc.querySelectorAll('.tile-figs[aria-busy="true"] .sk.w-fig').length).toBe(6);
  expect(slow.$('#spend-totals .total')!.textContent).toBe('Ad spend in euros');
  expect(slow.$('#spend-totals .sk')).not.toBeNull();
  for (const x of [h, slow]) expect(x.errors).toEqual([]);
});

it('drops the ask box in Claude, whose own reply box floats over the app, and keeps it in ChatGPT', async () => {
  const claude = await mount({ payload: arlo(), hostName: 'claude-ai', capabilities: CLAUDE_HOST, replies: { get_account_snapshot: (args: any) => ({ structuredContent: arloSnapshot(args) }) } });
  expect(claude.$('#ask-input')).toBeNull();
  expect(claude.$('.greet')!.textContent).toMatch(/, Claire$/);
  expect(claude.$('.home-sub')!.textContent).toBe('Nothing needs your attention.');
  expect(claude.$('.tiles-src')).not.toBeNull();
  const chatgpt = await mount({ payload: arlo(), replies: { get_account_snapshot: (args: any) => ({ structuredContent: arloSnapshot(args) }) } });
  expect(chatgpt.$('#ask-input')).not.toBeNull();
  for (const x of [claude, chatgpt]) expect(x.errors).toEqual([]);
});

it('lists the workspaces in one menu: All workspaces first, marks, sources, counts, Default and Read only', async () => {
  const h = await mount({ payload: snapshot({ ...OWNER, access: { ...OWNER.access, canCreateClients: true } }) });
  expect(h.$('#client .ws-tile')!.textContent).toBe('AG');
  expect(h.$('#client .picker-label')!.textContent).toBe('Acme Group');
  await h.click('#client');
  const opts = [...h.doc.querySelectorAll('#pop-list .mopt')];
  expect(h.$('#pop-list .mgrp')!.textContent).toBe('Workspaces');
  expect(opts.map(o => o.querySelector('.ml')!.textContent)).toEqual(['All workspaces', 'Acme Group', 'Globex', 'New workspace', 'Manage workspaces']);
  expect(opts.map(o => o.querySelector('.badge')?.textContent ?? null)).toEqual([null, 'Default', 'Read only', null, null]);
  expect(opts.slice(0, 3).map(o => o.querySelector('.msub')!.textContent)).toEqual(['2 workspaces', '2 sources', '1 source']);
  expect(opts[1].querySelectorAll('.msub .marks .logo')).toHaveLength(2);
  expect(opts.slice(0, 3).map(o => o.querySelector('.att')?.textContent ?? '')).toEqual(['3 needs attention', '3 needs attention', '']);
  expect(opts[1].getAttribute('aria-selected')).toBe('true');
  await h.click('#pop-list [data-value=""]');
  expect(h.$('#client .picker-label')!.textContent).toBe('All workspaces');
  expect(h.$('#client .ws-tile.all')).not.toBeNull();
  expect(h.errors).toEqual([]);
});

it('across all workspaces: the cards name their workspace, a failed export is fixed in chat, an alert opens, then the workspaces', async () => {
  const h = await mount({ payload: snapshot({ ...OWNER, selectedWorkspaceId: null }) });
  expect(h.$('.home-title')!.textContent).toBe('Three things need you across your workspaces.');
  expect([...h.doc.querySelectorAll('.att-card .att-when')].map(e => e.textContent)).toEqual(['Acme Group · Sep 29', 'Acme Group · Sep 29', 'Acme Group · Sep 28']);
  const cards = [...h.doc.querySelectorAll('.att-card')];
  expect(cards[0].querySelector('.att-detail')!.textContent).toBe('The last run failed: Spreadsheet not found.');
  expect(cards[0].querySelector('.att-acts .btn')!.textContent).toBe('Fix in chat');
  expect(cards[1].querySelector('.att-acts .btn')!.textContent).toBe('Open alert');
  (cards[0].querySelector('.att-acts .btn') as HTMLButtonElement).click();
  await h.flush();
  expect(h.method('ui/message').at(-1).params.content[1].text).toBe('This Google Sheets export failed. Diagnose it and tell me how to fix it. Do not change anything yet.');
  expect(h.$('.ws-sec h2')!.textContent).toBe('Workspaces');
  const rows = [...h.doc.querySelectorAll('.ws-list .client')];
  expect(rows.map(r => r.querySelector('.nm')!.textContent)).toEqual(['Acme Group', 'Globex']);
  expect(rows[1].querySelector('.badge')!.textContent).toBe('Read only');
  expect(rows[0].querySelector('.dd')!.textContent).toContain('2 sources');
  expect(h.$('.start')).toBeNull();
  expect(h.$('#period')).toBeNull();
  await h.click('#main .att-card:nth-child(2) .att-acts .btn');
  expect(h.$('#page-title')!.textContent).toBe('CPA guard');
  expect(h.errors).toEqual([]);
});

it('sets up a workspace with no source: the guided start for owners and admins, who can for members', async () => {
  const lumen = (access: Record<string, unknown>) => snapshot({ access, workspaces: [...snapshot().workspaces, { id: 'ws_lumen', name: 'Lumen', permission: 'write', isDefault: false, accounts: [] }], selectedWorkspaceId: 'ws_lumen', person: { firstName: 'Claire' } });
  const manager = await mount({ payload: lumen(OWNER.access), replies: { get_sources: () => ({ structuredContent: metaConnected() }) } });
  expect(manager.$('.home-sub')!.textContent).toBe('Lumen has no source yet.');
  expect(manager.$('#setup-title')!.textContent).toBe('Bring in your ad accounts');
  expect(manager.$('.ws-setup .setup-head p')!.textContent).toBe('Connect a platform, then select the ad accounts Get MCP Ads may reach. Nothing is read before you select an account.');
  expect(manager.$('.ws-setup .steps')).not.toBeNull();
  expect(manager.$('.ws-setup .src-list .src[data-platform="meta_ads"]')!.textContent).toContain('Connected · 0 of 2 selected');
  expect(manager.$('.ws-setup .tiles')).toBeNull();
  await manager.click('#ws-add');
  expect(manager.$('.ws-setup .tiles [data-platform="google_ads"]')).not.toBeNull();
  expect(manager.tools('get_sources')).toHaveLength(1);
  expect(manager.tools('get_account_snapshot')).toEqual([]);
  const member = await mount({ payload: lumen({ role: 'member', canManageSources: false, writes: true }) });
  expect(member.$('.ws-lock h2')!.textContent).toBe("Bring in Lumen's ad accounts");
  expect(member.$('.ws-lock p')!.textContent).toBe('Your access cannot connect platforms or choose ad accounts here. Ask an owner or admin, then refresh.');
  expect(member.$('#setup-title')).toBeNull();
  expect(member.tools('get_sources')).toEqual([]);
  for (const x of [manager, member]) expect(x.errors).toEqual([]);
});

it('files accounts chosen from a workspace setup into that workspace, and keeps Sources organization-wide', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [...snapshot().workspaces, { id: 'ws_lumen', name: 'Lumen', permission: 'write', isDefault: false, accounts: [] }], selectedWorkspaceId: 'ws_lumen' });
  const h = await mount({ payload, replies: {
    get_sources: () => ({ structuredContent: metaConnected() }),
    select_ad_accounts: (args: any) => ({ structuredContent: { ok: true, platform: args.platform, selected: args.account_ids, total: 1, limit: null } }),
  } });
  await h.click('#src-meta_ads');
  (h.$('[data-pick="act_2"]') as HTMLInputElement).click();
  await h.flush();
  await h.click('.src-save');
  expect(h.tools('select_ad_accounts').at(-1).params.arguments).toEqual({ platform: 'meta_ads', account_ids: ['act_2'], workspace_id: 'ws_lumen' });
  expect(h.errors).toEqual([]);
});

const ACME = (extra: Record<string, unknown> = {}) => snapshot({ ...OWNER, ...extra });
const META_PAGE = { 'openai/deepLink': { url: '/accounts/meta_ads/act_1' } };

it('names the source after the workspace in the bar, lists the workspace\'s sources and greys the one without figures', async () => {
  const h = await mount({ payload: ACME(), hostContext: META_PAGE, hostName: 'claude' });
  expect(h.$('.bar-slash')).not.toBeNull();
  expect(h.$('#source')!.getAttribute('aria-label')).toBe('Source: Acme FR');
  expect(h.$('.back')!.textContent).toBe('Home');
  expect(h.$('.src-head .page-sub')!.textContent).toBe('Meta · euros');
  await h.click('#source');
  const opts = [...h.doc.querySelectorAll('#pop .mopt')];
  expect(opts.slice(0, 2).map(o => [o.querySelector('.ml')!.textContent, o.querySelector('.mh')!.textContent, o.classList.contains('quiet')])).toEqual([['Meta', 'Acme FR', false], ['Snapchat', 'Acme Snap', true]]);
  expect(opts.slice(2).map(o => o.getAttribute('data-value'))).toEqual(['__campaigns']);
  await h.click('#pop [data-value="acct:ws_acme:snapchat_ads:snap_9"]');
  expect(h.$('#page-title')!.textContent).toBe('Acme Snap');
  expect(h.$('#source')!.getAttribute('aria-label')).toBe('Source: Acme Snap');
  const home = await mount({ payload: ACME() });
  expect(home.$('#source')).toBeNull();
  for (const x of [h, home]) expect(x.errors).toEqual([]);
});

it('counts a level in its tab only once it is read, with every row read and a plus when the read hit its limit', async () => {
  let capped = false;
  const h = await mount({ payload: ACME(), hostContext: META_PAGE, replies: { get_account_entities: (args: any) => ({ structuredContent: entities(args, { total: capped ? 1000 : 72, capped }) }) } });
  const count = (tab: string) => h.$(`[data-tab="${tab}"] .n`)?.textContent ?? null;
  expect(count('campaign')).toBe('3');
  expect(count('adset')).toBeNull();
  expect(count('ad')).toBeNull();
  expect(count('creatives')).toBeNull();
  await h.tab('ad');
  expect(count('ad')).toBe('72');
  expect(count('adset')).toBeNull();
  capped = true;
  await h.tab('adset');
  expect(count('adset')).toBe('1,000+');
  expect(h.errors).toEqual([]);
});

it('shows each ad\'s picture from its row first, then from the creatives already read, else a neutral placeholder', async () => {
  const ROW_THUMB = 'https://scontent.xx.fbcdn.net/v/row-ad-11.jpg';
  const h = await mount({ payload: ACME(), hostContext: META_PAGE, replies: {
    get_account_entities: (args: any) => { const d = entities(args); d.rows = d.rows.map((r: any) => r.id === 'ad_11' ? { ...r, thumbnail: ROW_THUMB } : r.id === 'ad_31' ? { ...r, thumbnail: 'http://insecure.example.com/x.jpg' } : r); return { structuredContent: d }; },
  } });
  await h.tab('ad');
  const src = (x: any, id: string) => x.$(`tr[data-row-key="ad:meta_ads:act_1:${id}"] .rthumb img`)?.getAttribute('src') ?? null;
  const ph = (x: any, id: string) => !!x.$(`tr[data-row-key="ad:meta_ads:act_1:${id}"] .rthumb .ph`);
  expect(src(h, 'ad_11')).toBe(ROW_THUMB);
  expect([src(h, 'ad_12'), ph(h, 'ad_12')]).toEqual([null, true]);
  expect([src(h, 'ad_31'), ph(h, 'ad_31')]).toEqual([null, true]);
  const fb = await mount({ payload: ACME(), hostContext: { 'openai/deepLink': { url: '/accounts/meta_ads/act_1?tab=creatives' } }, replies: {
    get_account_entities: (args: any) => { const d = entities(args); d.rows = d.rows.map((r: any) => r.id === 'ad_12' ? { ...r, thumbnail: ROW_THUMB } : r); return { structuredContent: d }; },
  } });
  await fb.tab('ad');
  expect(src(fb, 'ad_11')).toBe(THUMB);
  expect(src(fb, 'ad_12')).toBe(ROW_THUMB);
  fb.byKey('ad:meta_ads:act_1:ad_11').click(); await fb.flush();
  expect(JSON.stringify(fb.lastContext().structuredContent)).not.toContain(THUMB);
  for (const x of [h, fb]) expect(x.errors).toEqual([]);
});

it('reads the preview\'s before from the app\'s rows and adds what the ticked rows spent over the period', async () => {
  const expires = () => new Date(Date.now() + 30 * 60000 - 5000).toISOString();
  const h = await mount({ payload: ACME(), hostContext: META_PAGE, hostName: 'claude', replies: {
    get_account_entities: (args: any) => { const d = entities(args); d.rows = d.rows.map((r: any) => ({ ...r, status: r.id === 'ad_31' ? 'pending' : 'active', statusRaw: r.id === 'ad_31' ? 'IN_PROCESS' : 'ACTIVE' })); return { structuredContent: d }; },
    change_campaigns: (args: any) => ({ structuredContent: { preview: true, platform: 'meta_ads', platformLabel: 'Meta', accountId: 'act_1', action: args.action, level: args.level, currency: 'EUR', items: args.ids.map((id: string) => ({ id, name: args.names[id], before: null, after: { status: 'paused' } })), warnings: [], confirmToken: 'tok', expiresAt: expires() } }),
  } });
  await h.tab('ad');
  h.byKey('ad:meta_ads:act_1:ad_11').click();
  h.byKey('ad:meta_ads:act_1:ad_12').click();
  await h.flush();
  expect(h.$('#selbar .count')!.textContent).toBe('2 ads selected');
  expect(h.$('#acct-ask')!.hidden).toBe(true);
  await h.click('#act-pause');
  expect([...h.doc.querySelectorAll('.diff li .chg')].map(c => c.textContent)).toEqual(['Active, Paused', 'Active, Paused']);
  expect(h.$('.sheet-sum')!.textContent).toBe('These 2 ads spent €300 over the last 7 days.Nothing changes in Meta until you confirm.');
  expect(h.$('#sheet-valid')!.textContent).toBe('Valid for 30 minutes');
  expect(h.$('#sheet-confirm')!.textContent).toBe('Confirm: pause 2 ads');
  await h.click('#sheet-cancel');
  h.byKey('ad:meta_ads:act_1:ad_11').click(); h.byKey('ad:meta_ads:act_1:ad_12').click(); h.byKey('ad:meta_ads:act_1:ad_31').click();
  await h.flush();
  await h.click('#act-pause');
  expect(h.$('.diff li .chg')!.textContent).toBe('New value: Paused');
  expect(h.$('.sheet-sum p')!.textContent).toBe('This ad spent €600 over the last 7 days.');
  expect(h.errors).toEqual([]);
});

it('shows the result in place of the bar, re-reads the ads it changed, and offers Reactivate on the ads that changed only', async () => {
  const paused = new Set<string>();
  const h = await mount({ payload: ACME(), hostContext: META_PAGE, hostName: 'claude', replies: {
    get_account_entities: (args: any) => { const d = entities(args); d.rows = d.rows.map((r: any) => ({ ...r, status: paused.has(r.id) ? 'paused' : 'active', statusRaw: paused.has(r.id) ? 'PAUSED' : 'ACTIVE' })); return { structuredContent: d }; },
    change_campaigns: (args: any) => {
      if (!args.confirm_token) return { structuredContent: { preview: true, platform: 'meta_ads', platformLabel: 'Meta', accountId: 'act_1', action: args.action, level: args.level, currency: 'EUR', items: args.ids.map((id: string) => ({ id, name: args.names[id], before: null, after: { status: args.action === 'pause' ? 'paused' : 'active' } })), warnings: [], confirmToken: 'tok_ad', expiresAt: '' } };
      const results = args.ids.map((id: string) => id === 'ad_12' ? { id, ok: false, error: "This ad is in review and can't be edited." } : { id, ok: true });
      results.forEach((r: any) => { if (r.ok) paused.add(r.id); });
      return { structuredContent: { applied: true, results } };
    },
  } });
  await h.tab('ad');
  const readsBefore = h.tools('get_account_entities').length;
  for (const id of ['ad_11', 'ad_12', 'ad_31']) h.byKey(`ad:meta_ads:act_1:${id}`).click();
  await h.flush();
  await h.click('#act-pause');
  const writes = h.tools('change_campaigns').length;
  await h.click('#sheet-confirm');
  expect(h.tools('change_campaigns').length).toBe(writes + 1);
  const reads = h.tools('get_account_entities').slice(readsBefore);
  expect(reads.map(c => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', platform: 'meta_ads', account_id: 'act_1', level: 'ad', period: 'last_7_days' }]);
  expect(h.$('#sheet')!.hidden).toBe(true);
  expect(h.$('#sel-slot #selbar')!.classList.contains('done')).toBe(true);
  expect(h.$('#sel-result')!.textContent).toBe('2 of 3 ads paused');
  const row = (id: string) => h.$(`tr[data-row-key="ad:meta_ads:act_1:${id}"]`)!;
  expect(['ad_11', 'ad_12', 'ad_31'].map(id => row(id).classList.contains('is-changed'))).toEqual([true, false, true]);
  expect(row('ad_11').querySelector('.st-tag')!.textContent).toBe('Paused');
  expect(!!row('ad_12').querySelector('.st-tag')).toBe(false);
  expect(row('ad_12').querySelector('.fail')!.textContent).toBe("Not pausedThis ad is in review and can't be edited.");
  expect(h.$('#acct-ask')!.hidden).toBe(true);
  expect(h.$('#res-undo')!.textContent).toBe('Reactivate 2 ads');
  await h.click('#res-undo');
  const undo = h.tools('change_campaigns').at(-1).params.arguments;
  expect(undo).toMatchObject({ action: 'activate', level: 'ad', ids: ['ad_11', 'ad_31'] });
  expect(undo.confirm_token).toBeUndefined();
  expect([...h.doc.querySelectorAll('.diff li .chg')].map(c => c.textContent)).toEqual(['Paused, Active', 'Paused, Active']);
  await h.click('#sheet-cancel');
  h.byKey('ad:meta_ads:act_1:ad_12').click();
  await h.flush();
  expect(!!h.$('#sel-result')).toBe(false);
  expect(h.doc.querySelectorAll('tr.is-changed').length).toBe(0);
  expect(h.$('#selbar .count')!.textContent).toBe('1 ad selected');
  expect(h.errors).toEqual([]);
});

it('re-reads ad sets after a change at their level, keeping the rows on screen while it reads', async () => {
  const h = await mount({ payload: ACME(), hostContext: META_PAGE, replies: {
    change_campaigns: (args: any) => args.confirm_token ? { structuredContent: { applied: true, results: args.ids.map((id: string) => ({ id, ok: true })) } }
      : { structuredContent: { preview: true, platform: 'meta_ads', action: args.action, level: args.level, currency: 'EUR', items: args.ids.map((id: string) => ({ id, name: args.names[id], before: null, after: { status: 'paused' } })), warnings: [], confirmToken: 'tok', expiresAt: '' } },
  } });
  await h.tab('adset');
  h.byKey('adset:meta_ads:act_1:s_1').click();
  await h.flush();
  const reads = h.tools('get_account_entities').length;
  await h.click('#act-pause');
  await h.click('#sheet-confirm');
  expect(h.tools('get_account_entities').length).toBe(reads + 1);
  expect(h.tools('get_account_entities').at(-1).params.arguments).toMatchObject({ level: 'adset' });
  expect(h.doc.querySelectorAll('tr[data-row-key^="adset:"]').length).toBe(3);
  expect(h.$('#sel-result')!.textContent).toBe('1 ad set paused');
  expect(h.errors).toEqual([]);
});

it('puts the read-only lock in the selection bar and makes Ask the cobalt action', async () => {
  const h = await mount({ payload: ACME({ workspaces: [{ ...snapshot().workspaces[0], permission: 'read' }] }), hostContext: META_PAGE, hostName: 'claude' });
  h.byKey('row:meta_ads:act_1:c_brand').click();
  await h.flush();
  expect(h.$('#sel-slot #selbar #act-locked')!.textContent).toBe('Your current plan or role cannot change campaigns.');
  expect(!!h.$('#act-pause')).toBe(false);
  expect(h.$('#sel-analyze')!.textContent).toBe('Ask Claude');
  expect(h.$('#sel-analyze')!.classList.contains('primary')).toBe(true);
  expect(h.$('tr[data-row-key="row:meta_ads:act_1:c_retarg"]')!.textContent).toContain('n/a');
  expect(h.errors).toEqual([]);
});

const GA4_ACC = { platform: 'ga4', platformLabel: 'Google Analytics', logoUrl: 'https://app.example.com/home/assets/ga4.svg', accountId: 'properties/990000459', name: 'maisonarlo.com', currency: 'EUR', snapshot: true };
const ga4Snapshot = () => ({
  ...accountSnapshot(), platform: 'ga4', platformLabel: 'Google Analytics', accountId: GA4_ACC.accountId, accountName: GA4_ACC.name, currency: 'EUR',
  metrics: [metric('sessions', 'Sessions', 'number', 5938159, 3958772), metric('keyEvents', 'Key events', 'number', 210000, 160000), metric('transactions', 'Transactions', 'number', 54210, 27241),
    metric('totalRevenue', 'Revenue', 'currency', 7584203.82, 4333830.75), metric('engagementRate', 'Engagement rate', 'percent', 61.2, 60.1), metric('engagedSessions', 'Engaged sessions', 'number', 3634153, 2379223)],
  breakdown: { dimension: 'Session channel', key: 'sessionDefaultChannelGroup', partial: false, rows: [
    { id: 'Organic Social', name: 'Organic Social', current: { sessions: 1722644, keyEvents: 60000, transactions: 4932, totalRevenue: 767138, engagementRate: 55, engagedSessions: 950000 }, previous: { sessions: 926153, keyEvents: 40000, transactions: 2021, totalRevenue: 353520, engagementRate: 54, engagedSessions: 500000 } },
    { id: 'Organic Search', name: 'Organic Search', current: { sessions: 890610, keyEvents: 50000, transactions: 8149, totalRevenue: 1097213, engagementRate: 66, engagedSessions: 590000 }, previous: { sessions: 767767, keyEvents: 45000, transactions: 4222, totalRevenue: 634227, engagementRate: 64, engagedSessions: 500000 } },
  ] },
  findings: [],
});
const GA4_OPTIONS = { platform: 'ga4', default: 'sessionDefaultChannelGroup', dimensions: [
  { key: 'sessionDefaultChannelGroup', label: 'Default channel group', group: 'Channels' }, { key: 'sessionSourceMedium', label: 'Source / medium', group: 'Traffic' }] };

it('heads a GA4 property with its own totals, never the sum of its channels', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [GA4_ACC] }] });
  const h = await mount({ payload, hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/accounts/ga4/properties%2F990000459' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: ga4Snapshot() }), get_breakdown_options: () => ({ structuredContent: GA4_OPTIONS }) } });
  const figs = [...h.doc.querySelectorAll('.hfigs .hfig')].map(f => [f.querySelector('dt')!.textContent, f.querySelector('.v')!.textContent]);
  expect(figs).toEqual([['Sessions', '5.94M'], ['Revenue', '€7.58M'], ['Transactions', '54,210']]);
  expect(h.$('.hfigs')!.textContent).not.toContain('2.61M');
  expect([...h.doc.querySelectorAll('.hfigs .hfig .d')].map(d => d.textContent!.replace(/ (up|down) .*$/, ''))).toEqual(['+50%', '+75%', '+99%']);
  expect([...h.doc.querySelectorAll('.tbl thead th button.sort')].map(b => b.firstChild!.textContent)).toEqual(['Name', 'Sessions', 'Revenue', 'Transactions', 'Key events', 'Engagement rate']);
  expect(h.errors).toEqual([]);
});

it('shows the change under every value of a GA4 row, and its breakdown picker where the level tabs stand', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [GA4_ACC] }] });
  const h = await mount({ payload, hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/accounts/ga4/properties%2F990000459' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: ga4Snapshot() }), get_breakdown_options: () => ({ structuredContent: GA4_OPTIONS }) } });
  const row = h.$('tr[data-row-key="row:ga4:properties/990000459:Organic Social"]')!;
  const cells = [...row.querySelectorAll('td:not(.c-sel)')];
  expect(cells.map(td => td.querySelector('.v')!.textContent)).toEqual(['1,722,644', '€767,138', '4,932', '60,000', '55%']);
  expect(cells.every(td => !!td.querySelector('.d'))).toBe(true);
  expect(cells.slice(0, 3).map(td => td.querySelector('.d')!.textContent!.replace(/ .*$/, ''))).toEqual(['▲86%', '▲117%', '▲144%']);
  const pick = h.$('.lv-tools #ga4-dim')!;
  expect(pick).not.toBeNull();
  expect(pick.querySelector('.lbl')!.textContent).toBe('Default channel group');
  expect(pick.textContent).toBe('Default channel group');
  expect(h.$('.lv .cnt')).toBeNull();
  expect(h.$('.lv h2.sr')!.textContent).toBe('Channels');
  await h.click('#ga4-dim'); await h.click('#pop [data-value="sessionSourceMedium"]');
  expect(h.tools('get_account_snapshot').at(-1).params.arguments).toMatchObject({ platform: 'ga4', dimension: 'sessionSourceMedium' });
  expect(h.errors).toEqual([]);
});

const GOOGLE_ACC = { platform: 'google_ads', platformLabel: 'Google Ads', logoUrl: 'https://app.example.com/home/assets/google-ads.svg', accountId: '9900000005', name: 'Shopping', currency: 'EUR', snapshot: true };
const shoppingSnapshot = (partial: boolean) => ({
  ...accountSnapshot(), platform: 'google_ads', platformLabel: 'Google Ads', accountId: GOOGLE_ACC.accountId, accountName: 'Shopping',
  metrics: [metric('spend', 'Spend', 'currency', 387377, 140864), metric('conversions', 'Conversions', 'number', 36765, 14589), metric('cpa', 'CPA', 'currency', 10.54, 9.66), metric('impressions', 'Impressions', 'number', 81780000, 37690000)],
  breakdown: { dimension: 'Campaign', partial, rows: [
    { id: 'g_1', name: 'PMAX_Non-brand_Top', status: 'active', statusRaw: 'ENABLED', budget: { amount: 6000, period: 'daily', from: 'self' }, current: { spend: 172868, conversions: 10681, cpa: 16.18, impressions: 30000000 }, previous: { spend: 60656, conversions: 3317, cpa: 18.29, impressions: 14000000 } },
    { id: 'g_2', name: 'Search_Non-brand_Mid-suppliers', status: 'active', statusRaw: 'ENABLED', budget: { amount: 900, period: 'daily', from: 'self' }, current: { spend: 24767, conversions: 771, cpa: 32.12, impressions: 2000000 }, previous: { spend: 1805, conversions: 62.5, cpa: 28.88, impressions: 300000 } },
  ] },
  findings: [],
});

it('shows the change under every value of a Google campaign row, and says a limited list under the table', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [GOOGLE_ACC] }] });
  const h = await mount({ payload, hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/9900000005' } }, replies: { get_account_snapshot: () => ({ structuredContent: shoppingSnapshot(true) }) } });
  expect([...h.doc.querySelectorAll('.hfigs dt')].map(d => d.textContent)).toEqual(['Spend', 'Conversions', 'CPA', 'Impressions']);
  for (const id of ['g_1', 'g_2']) {
    const cells = [...h.doc.querySelectorAll(`tr[data-row-key="row:google_ads:9900000005:${id}"] td:not(.c-sel):not(.c-bud)`)];
    expect(cells.length).toBe(4);
    expect(cells.every(td => !!td.querySelector('.d'))).toBe(true);
  }
  expect(h.$('tr[data-row-key="row:google_ads:9900000005:g_1"] td.c-bud')).not.toBeNull();
  const line = [...h.doc.querySelectorAll('.lv p.fine')].find(p => p.textContent === 'Partial list: the source returned a limited selection of rows.')!;
  expect(line).toBeTruthy();
  expect(line.previousElementSibling!.classList.contains('tbl-wrap')).toBe(true);
  const full = await mount({ payload, hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/9900000005' } }, replies: { get_account_snapshot: () => ({ structuredContent: shoppingSnapshot(false) }) } });
  expect(full.$('#main')!.textContent).not.toContain('Partial list');
  for (const x of [h, full]) expect(x.errors).toEqual([]);
});

it('keeps the bottom of a full-screen page clear of the host reply box', () => {
  expect(COCKPIT_APP_HTML).toContain(':root[data-display="fullscreen"][data-mode="cockpit"] main{padding-bottom:max(120px,calc(40px + var(--safe-bottom)))}');
});

it('reads Shopping product types without an intro: New under a new spend, n/a and 0.00 for a row that did not convert', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [GOOGLE_ACC] }] });
  const P = [{ key: 'spend', label: 'Spend', format: 'currency' }, { key: 'conversions', label: 'Conversions', format: 'number' }, { key: 'revenue', label: 'Conversion value', format: 'currency' }, { key: 'impressions', label: 'Impressions', format: 'number' }, { key: 'cpa', label: 'CPA', format: 'currency' }, { key: 'roas', label: 'ROAS', format: 'ratio' }];
  const pnull = Object.fromEntries(P.map(m => [m.key, null]));
  const rows = [
    { id: 'Women', name: 'Women', current: { spend: 107019, conversions: 7950, revenue: 1065909, impressions: 1, cpa: 13.46, roas: 9.96 }, previous: { spend: 54325, conversions: 4000, revenue: 558000, impressions: 1, cpa: 13.58, roas: 10.27 } },
    { id: 'Home', name: 'Home', current: { spend: 14200, conversions: 863, revenue: 148532, impressions: 1, cpa: 16.45, roas: 10.46 }, previous: pnull },
    { id: 'Sweaters', name: 'Men > Clothing > Sweaters and sweatshirts > Sweaters', current: { spend: 5.35, conversions: 0, revenue: 0, impressions: 1, cpa: null, roas: null }, previous: { spend: 5.75, conversions: 0, revenue: 0, impressions: 1, cpa: null, roas: 0 } },
  ];
  const h = await mount({ payload, hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/accounts/google_ads/9900000005?tab=products' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: shoppingSnapshot(false) }),
    get_account_entities: (args: any) => ({ structuredContent: { ...entities(args), platformLabel: 'Google Ads', metrics: P, rows: args.group_by === 'category' ? rows : [], total: 3 } }),
  } });
  await h.click('#group-category');
  expect(h.$('#main')!.textContent).not.toContain('Google Shopping performance by product, brand or product type.');
  expect(h.$('.group-bar .group-by')!.textContent).toBe('Group by');
  expect(h.$('#group-category')!.textContent).toBe('Product types3');
  expect([...h.doc.querySelectorAll('.tbl thead th button.sort')].map(b => b.firstChild!.textContent).slice(0, 5)).toEqual(['Name', 'Spend', 'Conversions', 'CPA', 'ROAS']);
  const cells = (id: string) => [...h.doc.querySelectorAll(`tr[data-row-key="product:category:google_ads:9900000005:${id}"] td:not(.c-sel)`)];
  const home = cells('Home');
  expect(home[0].querySelector('.v')!.textContent).toBe('€14,200');
  expect(home[0].querySelector('[data-new]')!.firstChild!.textContent).toBe('New');
  expect(home.slice(1).some(td => td.querySelector('.d'))).toBe(false);
  expect(h.$('tr[data-row-key="product:category:google_ads:9900000005:Home"] .nmcell')!.textContent).not.toContain('New');
  const sw = cells('Sweaters').map(td => td.querySelector('.v')!.textContent);
  expect(sw.slice(0, 4)).toEqual(['€5.35', '0', 'n/a', '0.00']);
  expect(cells('Sweaters').every(td => td.querySelector('.v')!.textContent!.trim() !== '')).toBe(true);
  expect(h.errors).toEqual([]);
});

const RTB_ACC = { platform: 'rtb_house', platformLabel: 'RTB House', logoUrl: 'https://app.example.com/home/assets/rtb-house.svg', accountId: 'arlo-adv-1', name: 'Retargeting', currency: 'EUR', snapshot: false };
const X_ACC = { platform: 'x_ads', platformLabel: 'X Ads', logoUrl: null, accountId: '9xdemo1abcd', name: 'Arlo X', currency: 'EUR', snapshot: false };

it('gives a source without cockpit figures its subtitle and three ready requests, sent only by the person', async () => {
  const payload = snapshot({ ...OWNER, period: { key: 'last_30_days', label: 'Last 30 days', since: '2026-10-11', until: '2026-11-09', previous: { since: '2026-09-11', until: '2026-10-10' } },
    workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [RTB_ACC] }] });
  const h = await mount({ payload, hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/accounts/rtb_house/arlo-adv-1' } } });
  expect(h.$('#page-title')!.textContent).toBe('Retargeting');
  expect(h.$('.page-sub')!.textContent).toBe('RTB House · no figures in the cockpit yet');
  expect(h.$('#main')!.textContent).not.toContain('Ask in the conversation instead.');
  expect(h.tools()).toEqual([]);
  expect(h.method('ui/message')).toEqual([]);
  expect(h.$('#period')).not.toBeNull();
  expect(h.$('.nofig h2')!.textContent).toBe('Start a request');
  const tiles = [...h.doc.querySelectorAll('.nofig .start')];
  expect(tiles.map(b => [b.querySelector('.st')!.textContent, b.querySelector('.sd')!.textContent])).toEqual([
    ['RTB House figures', 'Spend and results over the last 30 days'],
    ['RTB House campaigns', 'Each campaign with its status'],
    ['Pause or reactivate a campaign', 'Shown to you before anything changes'],
  ]);
  const scope = 'RTB House account “Retargeting” (arlo-adv-1), workspace Acme Group\nWorkspace ID: ws_acme. Use these exact IDs.';
  const sent = async (id: string) => { await h.click(`[data-fk="ask:${id}"]`); return h.method('ui/message').at(-1).params; };
  expect(await sent('figures')).toEqual({ role: 'user', content: [{ type: 'text', text: scope + '\nShow the RTB House figures of this account over last 30 days (2026-10-11 to 2026-11-09), compared with 2026-09-11 to 2026-10-10: spend, results and what changed. Do not change anything yet.' }] });
  expect(await sent('campaigns')).toEqual({ role: 'user', content: [{ type: 'text', text: scope + '\nList the RTB House campaigns of this account with their status and their spend over last 30 days (2026-10-11 to 2026-11-09), compared with 2026-09-11 to 2026-10-10. Do not change anything yet.' }] });
  expect(await sent('status')).toEqual({ role: 'user', content: [{ type: 'text', text: scope + '\nI want to pause or reactivate an RTB House campaign in this account. List the campaigns with their status, then show me a preview of the change before applying it. Do not change anything yet.' }] });
  expect(h.method('ui/message')).toHaveLength(3);
  expect(h.$('#status')!.textContent).toBe('Added to your message to Claude.');
  expect(h.tools()).toEqual([]);
  expect(h.errors).toEqual([]);
});

it('offers pause or reactivate only where the source has it and the workspace can write', async () => {
  const at = (acc: any, permission: string) => snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission, isDefault: true, accounts: [acc] }] });
  const ids = (x: any) => [...x.doc.querySelectorAll('.nofig .start')].map((b: any) => b.getAttribute('data-start'));
  const x = await mount({ payload: at(X_ACC, 'write'), hostContext: { 'openai/deepLink': { url: '/accounts/x_ads/9xdemo1abcd' } } });
  expect(x.$('.page-sub')!.textContent).toBe('X Ads · no figures in the cockpit yet');
  expect(ids(x)).toEqual(['figures', 'campaigns']);
  expect(x.$('.nofig .start .st')!.textContent).toBe('X Ads figures');
  const readOnly = await mount({ payload: at(RTB_ACC, 'read'), hostContext: { 'openai/deepLink': { url: '/accounts/rtb_house/arlo-adv-1' } } });
  expect(ids(readOnly)).toEqual(['figures', 'campaigns']);
  const declined = await mount({ payload: at({ ...GOOGLE_ACC, platform: 'pinterest_ads', platformLabel: 'Pinterest', snapshot: true }, 'write'), hostContext: { 'openai/deepLink': { url: '/accounts/pinterest_ads/9900000005' } }, replies: {
    get_account_snapshot: () => ({ structuredContent: { supported: false, platform: 'pinterest_ads', message: 'Not available.' } }) } });
  expect(declined.$('#main')!.textContent).not.toContain('Ask in the conversation instead.');
  for (const z of [x, readOnly, declined]) expect(z.errors).toEqual([]);
});

it('words the ready requests in English under a French host locale', async () => {
  const payload = snapshot({ ...OWNER, workspaces: [{ id: 'ws_acme', name: 'Acme Group', permission: 'write', isDefault: true, accounts: [RTB_ACC] }] });
  const h = await mount({ payload, hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { locale: 'fr-FR', 'openai/deepLink': { url: '/accounts/rtb_house/arlo-adv-1' } } });
  expect(h.$('.page-sub')!.textContent).toBe('RTB House · no figures in the cockpit yet');
  expect([...h.doc.querySelectorAll('.nofig .start .sd')].map(e => e.textContent)).toEqual(['Spend and results over the last 7 days', 'Each campaign with its status', 'Shown to you before anything changes']);
  await h.click('[data-fk="ask:figures"]');
  expect(h.method('ui/message').at(-1).params.content[0].text).toContain('Show the RTB House figures of this account over last 7 days');
  expect(h.errors).toEqual([]);
});

const EDIT_ID = '7c2e4b1a-3d5f-4e6a-8b9c-0d1e2f3a4b5c', TT_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', EDIT_HASH = 'b'.repeat(64);
const swap = (n: number, name: string, status: string, extra: Record<string, unknown> = {}) => ({ id: `swap_${n}`, label: `Swap the image of ${name}`, tool: 'openai_ads_update_ad', phase: 'build',
  arguments: { ad_id: `ad_88${n}`, name, creative: { image: { $asset: `logo_${n}` } } }, status, ...(status === 'succeeded' ? { result: { id: `ad_88${n}` } } : {}), ...extra });
const editView = (o: Record<string, unknown> = {}) => ({
  id: EDIT_ID, revision: 2, approvalHash: EDIT_HASH, title: 'Swap 5 images for the logo versions', brief: '', intent: 'edit', activate: false,
  createdAt: '2026-09-27T14:00:00Z', approvedAt: '2026-09-27T14:05:00Z', cancelledAt: null, status: 'needs_attention', needsContinuation: false, creativeGroups: [], assets: [],
  targets: [{ id: 'openai', platform: 'openai_ads', accountId: 'oai_4471', currency: 'EUR', formats: ['image'], steps: [
    { id: 'up_1', label: 'Upload logo images', tool: 'openai_ads_upload_image', phase: 'build', arguments: {}, status: 'succeeded' },
    swap(1, 'Woman look, blazer', 'succeeded'), swap(2, 'Man look, black shirt', 'succeeded'), swap(3, 'Woman look, trench', 'succeeded'),
    swap(4, 'Lamps', 'blocked', { error: 'Image is below the minimum size of 600 × 600 px. Saved IDs: ad_884. Use workspace_id=ws_acme for follow-up calls.' }),
    swap(5, 'Bags', 'pending'),
  ] }], notes: [], ...o });
const editLaunch = () => ({ id: EDIT_ID, title: 'Swap 5 images for the logo versions', status: 'needs_attention', intent: 'edit', workspaceId: 'ws_acme', platforms: ['openai_ads'], succeededSteps: 4, totalSteps: 6, updatedAt: '2026-09-28T18:00:00Z',
  issue: { platform: 'openai_ads', kind: 'refused', step: 'Swap the image of Lamps', message: 'Image is below the minimum size of 600 × 600 px.' }, close: { revision: 2, approvalHash: EDIT_HASH } });
const tiktokView = () => ({
  id: TT_ID, revision: 1, approvalHash: 'c'.repeat(64), title: 'Prospecting Smart+ video test', brief: '', intent: 'create', activate: false,
  createdAt: '2026-09-26T09:00:00Z', approvedAt: '2026-09-26T09:10:00Z', cancelledAt: null, status: 'needs_attention', needsContinuation: false, creativeGroups: [], assets: [],
  targets: [{ id: 'tt', platform: 'tiktok_ads', accountId: '7990000000000000002', currency: 'EUR', formats: ['video'], steps: [
    { id: 'c', label: 'Campaign', tool: 'tiktok_create_campaign', phase: 'build', arguments: { campaign_name: 'FR_Prospecting_Smart+_Video' }, status: 'succeeded', result: { campaign_id: '1840001' } },
    { id: 'g', label: 'Ad group', tool: 'tiktok_create_adgroup', phase: 'build', arguments: { adgroup_name: 'FR_Broad_18-44' }, status: 'succeeded', result: { adgroup_id: '1840002' } },
    { id: 'a', label: 'Ads', tool: 'tiktok_create_ads', phase: 'build', status: 'unknown', error: 'Execution was interrupted. Inspect the provider and saved IDs before creating any replacement; this step will not be retried.',
      arguments: { configuration: { creatives: [{ ad_name: 'Hook, unboxing 15s' }, { ad_name: 'Hook, runner POV' }, { ad_name: 'Hook, studio packshot' }] } } },
  ] }], notes: [] });
const ttLaunch = () => ({ id: TT_ID, title: 'Prospecting Smart+ video test', status: 'needs_attention', intent: 'create', workspaceId: 'ws_acme', platforms: ['tiktok_ads'], succeededSteps: 2, totalSteps: 3, updatedAt: '2026-09-27T10:00:00Z',
  issue: { platform: 'tiktok_ads', kind: 'uncertain', step: 'Ads', message: 'Execution was interrupted.' }, close: { revision: 1, approvalHash: 'c'.repeat(64) } });
const launchPage = (h: any) => ({
  rows: [...h.doc.querySelectorAll('.ltbl tbody tr:not(.lgrp)')].map((tr: any) => [tr.querySelector('.nm2').textContent, tr.querySelector('.st-tag').textContent, tr.querySelector('.lsaid')?.textContent ?? null]),
  figs: [...h.doc.querySelectorAll('.lt-figs .hfig')].map((f: any) => [f.querySelector('dt').textContent, f.querySelector('.v').textContent]),
  heading: h.$('.lt-sec .sec-title h2')!.textContent, count: h.$('.lt-sec .sec-title .meta')?.textContent,
});
const at = (id: string) => ({ 'openai/deepLink': { url: `/launches/${id}` } });

it('reads a launch with open_campaign_launch alone and lists its ads, their state beside the name, counted in the launch\'s own verb', async () => {
  const h = await mount({ payload: withLaunch(editLaunch()), hostContext: at(EDIT_ID), replies: { open_campaign_launch: () => ({ structuredContent: editView() }) } });
  expect(h.tools().map((c: any) => [c.params.name, c.params.arguments])).toEqual([['open_campaign_launch', { workspace_id: 'ws_acme', id: EDIT_ID }]]);
  expect(h.$('#page-title')!.textContent).toBe('Swap 5 images for the logo versions');
  expect(h.$('.lt-row .badge')!.textContent).toBe('Needs attention');
  expect(h.$('.lt-sub')!.textContent).toContain('ChatGPT Ads · Acme Group · Edit · ');
  const p = launchPage(h);
  expect(p.heading).toBe('Ads');
  expect(p.count).toBe('5');
  expect(p.rows).toEqual([
    ['Woman look, blazer', 'Updated', null], ['Man look, black shirt', 'Updated', null], ['Woman look, trench', 'Updated', null],
    ['Lamps', 'Refused', 'Image is below the minimum size of 600 × 600 px.'], ['Bags', 'Not started', null]]);
  expect(p.figs).toEqual([['Updated', '3'], ['Refused', '1'], ['Not started', '1']]);
  expect(h.$('.ltbl tr[data-s="refused"]')).not.toBeNull();
  expect(h.$('.ltbl thead')!.textContent).toBe('NameID');
  expect(h.$('#issue-title')).toBeNull();
  expect(h.$('#launch-fix')!.textContent).toBe('Fix in chat');
  expect(h.$('#launch-close')).not.toBeNull();
  expect(h.$('#app')!.textContent).not.toMatch(/Saved IDs|workspace_id/);
  expect(h.errors).toEqual([]);
});

it('says Created for a create launch, keeps the campaign and ad group rows, and shows an unknown outcome as such', async () => {
  const h = await mount({ payload: withLaunch(ttLaunch()), hostContext: at(TT_ID), replies: { open_campaign_launch: () => ({ structuredContent: tiktokView() }) } });
  const p = launchPage(h);
  expect(p.heading).toBe('Campaigns and ads');
  expect(p.count).toBe('5');
  expect(p.rows).toEqual([
    ['FR_Prospecting_Smart+_Video', 'Created', 'Campaign'], ['FR_Broad_18-44', 'Created', 'Ad group'],
    ...['Hook, unboxing 15s', 'Hook, runner POV', 'Hook, studio packshot'].map(n => [n, 'Outcome unknown', 'The platform did not confirm this step. It is not retried.'])]);
  expect(p.figs).toEqual([['Created', '2'], ['Refused', '0'], ['Outcome unknown', '3'], ['Not started', '0']]);
  expect(h.$('.lt-sub')!.textContent).toContain('TikTok · Acme Group · Create · ');
  expect([...h.doc.querySelectorAll('.ltbl tbody .c-id')].map((c: any) => c.textContent)).toEqual(['1840001', '1840002', '', '', '']);
  expect(h.errors).toEqual([]);
});

it('fixes in chat with the launch app\'s ask and a readable full text, and sends nothing until the person does', async () => {
  const h = await mount({ payload: withLaunch(editLaunch()), hostContext: at(EDIT_ID), replies: { open_campaign_launch: () => ({ structuredContent: { result: editView() } }) } });
  await h.click('#launch-fix');
  const sent = h.method('ui/message')[0].params.content;
  expect(sent.at(-1).text).toBe('Help me fix the ChatGPT Ads ad “Lamps” in “Swap 5 images for the logo versions”. Keep what was already created.');
  expect(sent[0].text).toBe(`Launch ${EDIT_ID} (revision 2) needs attention. Blocked:\n- ChatGPT Ads ad “Lamps” (account oai_4471, step swap_4): Image is below the minimum size of 600 × 600 px.\nOpen it with open_campaign_launch for the saved IDs, then help me fix it with a new revision for my approval; created objects must not be recreated.\nWorkspace ID: ws_acme. Use these exact IDs.`);
  expect(sent[0].text).not.toMatch(/\[\{|workspace_id=|Saved IDs/);
  expect(sent[0]._meta['openai/title']).toBe('Swap 5 images for the logo versions');
  expect(h.tools().map((c: any) => c.params.name)).toEqual(['open_campaign_launch']);
  const c = await mount({ hostName: 'claude-ai', capabilities: CLAUDE_HOST, payload: withLaunch(editLaunch()), hostContext: at(EDIT_ID), replies: { open_campaign_launch: () => ({ structuredContent: editView() }) } });
  await c.click('#launch-fix');
  const text = c.method('ui/message')[0].params.content.map((b: any) => b.text).join('\n');
  expect(text.endsWith('Help me fix the ChatGPT Ads ad “Lamps” in “Swap 5 images for the logo versions”. Keep what was already created.')).toBe(true);
  expect(text).toContain(`Launch ${EDIT_ID} (revision 2) needs attention. Blocked:\n- ChatGPT Ads ad “Lamps”`);
  expect(c.$('#status')!.textContent).toBe('Added to your message to Claude.');
  expect(h.errors).toEqual([]);
});

it('still confirms Close launch in place on the rows page, then closes with the snapshot\'s token', async () => {
  const h = await mount({ payload: withLaunch(editLaunch()), hostContext: at(EDIT_ID), replies: {
    open_campaign_launch: () => ({ structuredContent: editView() }),
    cancel_campaign_launch: (a: any) => ({ structuredContent: { id: a.id, status: 'cancelled' } }),
    open_ads_cockpit: () => ({ structuredContent: withLaunch({ ...editLaunch(), status: 'cancelled', issue: undefined, close: undefined }) }),
  } });
  await h.click('#launch-close');
  expect(h.$('#lclose-q')!.textContent).toBe('Close “Swap 5 images for the logo versions”?');
  expect(h.doc.activeElement!.id).toBe('lclose-keep');
  expect(h.tools('cancel_campaign_launch')).toEqual([]);
  expect(launchPage(h).rows).toHaveLength(5);
  await h.click('#lclose-yes');
  expect(h.tools('cancel_campaign_launch').map((c: any) => c.params.arguments)).toEqual([{ workspace_id: 'ws_acme', id: EDIT_ID, revision: 2, approvalHash: EDIT_HASH, confirm: true }]);
  expect(h.$('.lt-row .badge')!.textContent).toBe('Cancelled');
  expect(h.$('#launch-close')).toBeNull();
  expect(h.$('#launch-fix')).toBeNull();
  expect(h.$('#launch-open')).not.toBeNull();
  expect(h.$('.lt-sec .note')!.textContent).toContain('This launch is closed.');
  expect(launchPage(h).rows.at(-1)).toEqual(['Bags', 'Not done', null]);
  expect(h.errors).toEqual([]);
});

it('never draws a late answer on another launch', async () => {
  const h = await mount({ payload: withLaunch(editLaunch(), { launches: [editLaunch(), ttLaunch()] }), hostContext: at(EDIT_ID) });
  const first = h.tools('open_campaign_launch')[0];
  expect(first.params.arguments.id).toBe(EDIT_ID);
  expect(h.$('.lt-figs[aria-busy="true"]')).not.toBeNull();
  h.deliver({ method: 'ui/notifications/host-context-changed', params: at(TT_ID) });
  await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('Prospecting Smart+ video test');
  const second = h.tools('open_campaign_launch')[1];
  expect(second.params.arguments.id).toBe(TT_ID);
  h.deliver({ id: first.id, result: { structuredContent: editView() } });
  await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('Prospecting Smart+ video test');
  expect(h.doc.querySelectorAll('.ltbl .nm2')).toHaveLength(0);
  expect(h.$('#app')!.textContent).not.toContain('Lamps');
  h.deliver({ id: second.id, result: { structuredContent: editView() } });
  await h.flush();
  expect(h.$('#app')!.textContent).not.toContain('Lamps');
  expect(h.$('#issue-title')).not.toBeNull();
  h.deliver({ method: 'ui/notifications/host-context-changed', params: at(EDIT_ID) });
  await h.flush();
  expect(launchPage(h).rows.map(r => r[0])).toContain('Lamps');
  expect(h.tools('open_campaign_launch')).toHaveLength(2);
  expect(h.errors).toEqual([]);
});

it('keeps what the snapshot gives on a host without tools, and Fix in chat still names the launch', async () => {
  const h = await mount({ payload: withLaunch(editLaunch()), hostContext: at(EDIT_ID), capabilities: { message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} } } });
  expect(h.tools()).toEqual([]);
  expect(h.$('.ltbl')).toBeNull();
  expect(h.$('#issue-msg')!.textContent).toBe('Image is below the minimum size of 600 × 600 px.');
  expect(h.$('#launch-close')).toBeNull();
  await h.click('#launch-fix');
  const text = h.method('ui/message')[0].params.content.map((b: any) => b.text).join('\n');
  expect(text).toContain(`Launch ${EDIT_ID} (revision 2) needs attention. Blocked: ChatGPT Ads, step “Swap the image of Lamps”, refused: Image is below the minimum size of 600 × 600 px.`);
  expect(text.endsWith('Help me fix the blocked steps in “Swap 5 images for the logo versions”. Keep what was already created.')).toBe(true);
  expect(h.errors).toEqual([]);
});

it('shows the launch page in English under a French host locale', async () => {
  const h = await mount({ payload: withLaunch(editLaunch()), hostContext: { ...at(EDIT_ID), locale: 'fr-FR' }, replies: { open_campaign_launch: () => ({ structuredContent: editView() }) } });
  const p = launchPage(h);
  expect(p.heading).toBe('Ads');
  expect(p.figs).toEqual([['Updated', '3'], ['Refused', '1'], ['Not started', '1']]);
  expect(h.$('#launch-fix')!.textContent).toBe('Fix in chat');
  expect(h.errors).toEqual([]);
});

const H_ACCTS = [
  acct('meta_ads', 'Meta', 'act_1', 'Acquisition', 'EUR'), acct('google_ads', 'Google Ads', 'g_1', 'Shopping', 'EUR'), acct('tiktok_ads', 'TikTok', 't_1', 'Performance', 'USD'),
  acct('openai_ads', 'ChatGPT Ads', 'o_1', 'Maison Arlo', 'EUR'), acct('pinterest_ads', 'Pinterest', 'p_1', 'FR Acquisition', 'EUR'), acct('ga4', 'GA4', 'properties/1', 'maisonarlo.com', 'EUR'),
  acct('meta_ads', 'Meta', 'act_2', 'Retargeting', 'EUR'),
];
const own = (amount: number) => ({ amount, period: 'daily', from: 'self' });
const hrow = (id: string, name: string, spend: number, prev: number, results: number, status: string | null, budget?: unknown) => ({
  id, name, ...(status ? { status, statusRaw: status.toUpperCase() } : {}), ...(budget === undefined ? {} : { budget }),
  current: { spend, conversions: results, cpa: results ? spend / results : null }, previous: { spend: prev, conversions: Math.round(results * 0.8), cpa: prev / Math.max(1, Math.round(results * 0.8)) },
});
const H_ROWS: Record<string, any[]> = {
  act_1: [hrow('m_dpa', 'PROSP-RTG_DPA_Full-Catalogue', 181123.4, 44500, 7598, 'active', own(3500)), hrow('m_asc', 'PROSP-RTG_ASC_Operations', 66603.2, 22000, 2261, 'active', null)],
  g_1: [hrow('g_top', 'PMAX_Non-brand_Top', 172868.1, 60700, 10681, 'active', own(6000)), hrow('g_sup', 'Search_Non-brand_Top-suppliers', 67700.3, 19800, 2362, 'active', own(2000)),
    hrow('g_pure', 'Search_Brand_Pure', 12100.6, 9900, 9918, 'paused', { amount: 640, period: 'daily', from: 'self', shared: true }), hrow('g_zero', 'Search_Old', 0, 300, 0, 'paused', own(10))],
  t_1: [hrow('t_cat', 'FR_Prospecting_Smart+_Catalog', 37538.9, 16100, 3583, 'active', own(1500))],
  o_1: [hrow('o_run', 'Running shoes / Prompts', 3534.4, 1257.6, 204, null)],
  p_1: [hrow('p_chk', 'Shopping_Catalog_Checkout_Performance+', 19208.5, 6950, 2170, null)],
  act_2: [hrow('m_rtg', 'RTG_DPA_Full-Catalogue', 24100.7, 20100, 1050, 'paused', own(1700))],
};
const H_LABEL: Record<string, string> = { meta_ads: 'Website purchases', google_ads: 'Conversions', tiktok_ads: 'Optimization results', openai_ads: 'Goal conversions', pinterest_ads: 'Checkouts' };
const hSnap = (args: any) => {
  const a = H_ACCTS.find(x => x.accountId === args.account_id)!;
  if (a.platform === 'ga4') return { ...accountSnapshot(), platform: 'ga4', accountId: a.accountId, currency: 'EUR', metrics: [metric('sessions', 'Sessions', 'number', 5938159, 3956581)], breakdown: { dimension: 'Session channel', rows: [] } };
  const rows = H_ROWS[a.accountId], sum = (k: 'current' | 'previous') => rows.reduce((s, r) => s + r[k].spend, 0), conv = rows.reduce((s, r) => s + r.current.conversions, 0);
  const ms = [metric('spend', 'Spend', 'currency', sum('current'), sum('previous')), metric('conversions', H_LABEL[a.platform], 'number', conv, Math.round(conv * 0.8))];
  if (a.platform !== 'openai_ads') ms.push(metric('cpa', 'CPA', 'currency', sum('current') / conv, sum('previous') / Math.round(conv * 0.8)));
  return { ...accountSnapshot(), platform: a.platform, platformLabel: a.platformLabel, accountId: a.accountId, accountName: a.name, currency: a.currency, metrics: ms, breakdown: { dimension: 'Campaign', partial: false, rows } };
};
const H_PAYLOAD = (o: Record<string, unknown> = {}) => snapshot({ ...OWNER, person: { firstName: 'Claire' },
  workspaces: [{ id: 'ws_arlo', name: 'Maison Arlo', permission: 'write', isDefault: true, accounts: H_ACCTS }, ...snapshot().workspaces.map((w: any) => ({ ...w, isDefault: false }))],
  selectedWorkspaceId: 'ws_arlo', alerts: { entitled: true, active: 0, limit: 25, recent: [] }, launches: [], exports: [], automations: [], ...o });
const changes = (o: { refuse?: string } = {}) => (args: any) => {
  if (o.refuse === args.account_id && !args.confirm_token) return { isError: true, content: [{ type: 'text', text: 'Search_Non-brand_Top-suppliers is in a shared budget experiment and cannot be paused. Nothing was changed.' }] };
  if (args.confirm_token) return { structuredContent: { applied: true, results: args.ids.map((id: string) => ({ id, ok: true })) } };
  const after = args.action === 'set_daily_budget' ? { dailyBudget: args.daily_budget } : { status: args.action === 'pause' ? 'paused' : 'active' };
  return { structuredContent: { preview: true, platform: args.platform, accountId: args.account_id, action: args.action, level: args.level, currency: args.currency ?? 'EUR', confirmToken: `tok_${args.account_id}`,
    expiresAt: new Date(Date.now() + 30 * 60000).toISOString(), items: args.ids.map((id: string) => ({ id, name: args.names[id] ?? null, before: null, after })), warnings: [] } };
};
const hMount = (o: { replies?: Record<string, (args: any) => any>; hostContext?: Record<string, unknown>; payload?: any } = {}) => mount({ payload: o.payload ?? H_PAYLOAD(), hostName: 'claude-ai', capabilities: CLAUDE_HOST,
  hostContext: o.hostContext ?? { 'openai/deepLink': { url: '/campaigns' } }, replies: { get_account_snapshot: (args: any) => ({ structuredContent: hSnap(args) }), ...o.replies } });
const hKey = (platform: string, account: string, id: string) => `row:${platform}:${account}:${id}`;
const tick = async (h: any, ...keys: string[]) => { for (const k of keys) { h.byKey(k).click(); await h.flush(); } };
const rowKeys = (h: any) => [...h.doc.querySelectorAll('#camp-list tr[data-row-key]')].map((tr: any) => tr.getAttribute('data-row-key'));
const barButtons = (h: any) => [...h.doc.querySelectorAll('#selbar button')].map((b: any) => b.id).filter(Boolean);

it('opens All campaigns from the chevron after the home\'s spend total, and from the source menu', async () => {
  const h = await mount({ payload: H_PAYLOAD(), hostName: 'claude-ai', capabilities: CLAUDE_HOST, replies: { get_account_snapshot: (args: any) => ({ structuredContent: hSnap(args) }) } });
  expect(h.tools('get_account_snapshot').map(c => c.params.arguments.account_id)).toEqual(['act_1', 'g_1', 't_1', 'o_1', 'p_1', 'properties/1']);
  const go = [...h.doc.querySelectorAll('#spend-totals .total.go')] as HTMLElement[];
  expect(go.map(b => b.querySelector('.lbl')!.textContent)).toEqual(['Ad spend in euros, four sources']);
  expect(go[0].querySelector('.chev')).not.toBeNull();
  expect(go[0].getAttribute('aria-label')).toMatch(/All campaigns$/);
  go[0].click(); await h.flush();
  expect(h.$('#page-title')!.textContent).toBe('All campaigns');
  expect(h.$('.page-sub')!.textContent).toBe('Every campaign with spend in Maison Arlo, from each source as it reports it');
  expect(h.$('.back')!.textContent).toBe('Home');
  expect(h.tools('get_account_snapshot').map(c => c.params.arguments.account_id)).toEqual(['act_1', 'g_1', 't_1', 'o_1', 'p_1', 'properties/1', 'act_2']);
  await h.click('.back');
  await h.click('[data-fk="open:acct:ws_arlo:meta_ads:act_1"]');
  await h.click('#source');
  await h.click('#pop [data-value="__campaigns"]');
  expect(h.$('#page-title')!.textContent).toBe('All campaigns');
  expect(h.errors).toEqual([]);
});

it('lists every source\'s campaigns by spend within each currency, each result in its own platform\'s words, never summed, sorted or compared', async () => {
  const h = await hMount();
  expect(rowKeys(h)).toEqual([hKey('meta_ads', 'act_1', 'm_dpa'), hKey('google_ads', 'g_1', 'g_top'), hKey('google_ads', 'g_1', 'g_sup'), hKey('meta_ads', 'act_1', 'm_asc'),
    hKey('meta_ads', 'act_2', 'm_rtg'), hKey('pinterest_ads', 'p_1', 'p_chk'), hKey('google_ads', 'g_1', 'g_pure'), hKey('openai_ads', 'o_1', 'o_run'), hKey('tiktok_ads', 't_1', 't_cat')]);
  expect([...h.doc.querySelectorAll('#camp-list tr.camp-cur')].map(e => e.textContent)).toEqual(['In euros', 'In US dollars']);
  const row = (k: string) => h.$(`#camp-list tr[data-row-key="${k}"]`)!;
  expect(row(hKey('google_ads', 'g_1', 'g_pure')).querySelector('.c-name .st-tag')!.textContent).toBe('Paused');
  expect(row(hKey('meta_ads', 'act_1', 'm_dpa')).querySelector('.c-name .st-tag')).toBeNull();
  expect(row(hKey('meta_ads', 'act_1', 'm_dpa')).querySelector('.c-acct')!.textContent).toBe('Meta · Acquisition');
  expect(row(hKey('meta_ads', 'act_1', 'm_dpa')).querySelector('.c-spend .v')!.textContent).toBe('€181,123');
  expect(row(hKey('meta_ads', 'act_1', 'm_dpa')).querySelector('.c-res .v')!.textContent).toBe('7,598');
  expect(row(hKey('meta_ads', 'act_1', 'm_dpa')).querySelector('.c-unit')!.textContent).toBe('website purchases');
  expect(row(hKey('meta_ads', 'act_1', 'm_dpa')).querySelector('.c-cost')!.textContent).toContain('€23.84');
  expect(row(hKey('meta_ads', 'act_1', 'm_dpa')).querySelector('.c-cost')!.textContent).toContain('per website purchase');
  expect(row(hKey('google_ads', 'g_1', 'g_top')).querySelector('.c-unit')!.textContent).toBe('conversions');
  expect(row(hKey('tiktok_ads', 't_1', 't_cat')).querySelector('.c-unit')!.textContent).toBe('optimization results');
  expect(row(hKey('tiktok_ads', 't_1', 't_cat')).querySelector('.c-spend .v')!.textContent).toBe('$37,539');
  expect(row(hKey('pinterest_ads', 'p_1', 'p_chk')).querySelector('.c-unit')!.textContent).toBe('checkouts');
  expect(row(hKey('openai_ads', 'o_1', 'o_run')).querySelector('.c-unit')!.textContent).toBe('goal conversions');
  expect(row(hKey('openai_ads', 'o_1', 'o_run')).querySelector('.c-cost .v')).toBeNull();
  expect([...h.doc.querySelectorAll('#camp-list thead button.sort')].map(b => b.getAttribute('data-fk'))).toEqual(['sort:camp:name', 'sort:camp:spend']);
  expect([...h.doc.querySelectorAll('#camp-list thead th')].map(e => e.textContent)).toEqual(['', 'Name', 'Account', 'Spend▼', 'Results', 'Result', 'Cost per result']);
  expect(h.$('#camp-list tr.total')).toBeNull();
  const results = Object.values(H_ROWS).flat().reduce((s, r) => s + r.current.conversions, 0);
  expect(h.$('#main')!.textContent).not.toContain(results.toLocaleString('en-US'));
  expect([...h.doc.querySelectorAll('#camp-totals .total .lbl')].map(e => e.textContent)).toEqual(['Ad spend in euros, five sources', 'Ad spend in US dollars, one source']);
  expect([...h.doc.querySelectorAll('#camp-totals .total .v')].map(e => e.textContent)).toEqual(['€547,239', '$37,539']);
  await h.click('[data-fk="sort:camp:spend"]');
  expect(rowKeys(h).at(-1)).toBe(hKey('tiktok_ads', 't_1', 't_cat'));
  expect(rowKeys(h)[0]).toBe(hKey('openai_ads', 'o_1', 'o_run'));
  await h.click('#camp-filter');
  expect([...h.doc.querySelectorAll('#pop .mopt')].map(o => o.querySelector('.ml')!.textContent)).toEqual(['All sources', 'Meta', 'Google Ads', 'TikTok', 'ChatGPT Ads', 'Pinterest']);
  await h.click('#pop [data-value="meta_ads"]');
  expect(rowKeys(h).every(k => k.startsWith('row:meta_ads:'))).toBe(true);
  expect(h.$('#camp-filter')!.textContent).toContain('3 campaigns');
  expect([...h.doc.querySelectorAll('#camp-totals .total .lbl')].map(e => e.textContent)).toEqual(['Ad spend in euros, two sources']);
  expect(h.errors).toEqual([]);
});

it('fills in account by account: a skeleton row while one reads, a failed one says so with Try again and leaves the others be', async () => {
  let tiktokDown = true;
  const h = await hMount({ replies: { get_account_snapshot: (args: any) => { if (args.account_id === 't_1' && tiktokDown) throw new Error('upstream'); return { structuredContent: hSnap(args) }; } } });
  expect(rowKeys(h)).toContain(hKey('meta_ads', 'act_1', 'm_dpa'));
  expect(rowKeys(h).some(k => k.startsWith('row:tiktok_ads:'))).toBe(false);
  const err = h.$('#camp-list tr.camp-err[data-acct="acct:ws_arlo:tiktok_ads:t_1"]')!;
  expect(err.textContent).toContain('TikTok · Performance');
  expect(err.textContent).toContain('Figures could not load.');
  expect([...h.doc.querySelectorAll('#camp-totals .total .lbl')].map(e => e.textContent)).toEqual(['Ad spend in euros, five sources']);
  tiktokDown = false;
  await h.click('[data-fk="camp-retry:acct:ws_arlo:tiktok_ads:t_1"]');
  expect(rowKeys(h)).toContain(hKey('tiktok_ads', 't_1', 't_cat'));
  expect(h.$('#camp-list tr.camp-err')).toBeNull();
  const slow = await hMount({ replies: { get_account_snapshot: undefined as any } });
  expect([...slow.doc.querySelectorAll('#camp-list tr.camp-wait')].map(e => e.getAttribute('data-acct'))).toEqual(['acct:ws_arlo:meta_ads:act_1', 'acct:ws_arlo:google_ads:g_1', 'acct:ws_arlo:tiktok_ads:t_1', 'acct:ws_arlo:openai_ads:o_1', 'acct:ws_arlo:pinterest_ads:p_1', 'acct:ws_arlo:meta_ads:act_2']);
  expect(slow.$('#camp-totals .sk')).not.toBeNull();
  for (const x of [h, slow]) expect(x.errors).toEqual([]);
});

it('offers only the changes every ticked row takes: Pause across platforms, nothing but Ask for ChatGPT Ads, a budget only in one currency on own daily budgets', async () => {
  const h = await hMount();
  const why = () => h.$('#selbar #act-why')?.textContent ?? '';
  await tick(h, hKey('meta_ads', 'act_1', 'm_dpa'), hKey('google_ads', 'g_1', 'g_sup'));
  expect(h.$('#selbar .count')!.textContent).toBe('2 campaigns selected');
  expect(barButtons(h)).toEqual(['sel-clear', 'sel-analyze', 'act-budget', 'act-pause']);
  expect(h.$('#act-pause')!.className).toContain('primary');
  expect(h.$('#act-pause')!.textContent).toBe('Pause 2 campaigns');
  expect(h.$('#sel-analyze')!.textContent).toBe('Ask Claude');
  await tick(h, hKey('tiktok_ads', 't_1', 't_cat'));
  expect(barButtons(h)).toEqual(['sel-clear', 'sel-analyze', 'act-pause']);
  expect(why()).toBe('A daily budget needs campaigns in one currency.');
  await tick(h, hKey('openai_ads', 'o_1', 'o_run'));
  expect(barButtons(h)).toEqual(['sel-clear', 'sel-analyze']);
  expect(h.$('#sel-analyze')!.className).toContain('primary');
  expect(why()).toBe('ChatGPT Ads campaigns are not changed from here.');
  await h.click('#sel-clear');
  await tick(h, hKey('meta_ads', 'act_1', 'm_asc'), hKey('google_ads', 'g_1', 'g_top'));
  expect(barButtons(h)).toEqual(['sel-clear', 'sel-analyze', 'act-pause']);
  expect(why()).toBe('A daily budget needs campaigns with their own daily budget.');
  await h.click('#sel-clear');
  await tick(h, hKey('meta_ads', 'act_1', 'm_dpa'), hKey('meta_ads', 'act_2', 'm_rtg'));
  expect(barButtons(h)).toEqual(['sel-clear', 'sel-analyze', 'act-budget']);
  expect(why()).toBe('Pause and Reactivate need campaigns in one state.');
  expect(h.errors).toEqual([]);
});

it('previews one change_campaigns per platform and account with exact arguments, and applies nothing before Confirm', async () => {
  const h = await hMount({ replies: { change_campaigns: changes() } });
  await tick(h, hKey('google_ads', 'g_1', 'g_sup'), hKey('meta_ads', 'act_1', 'm_asc'), hKey('google_ads', 'g_1', 'g_top'));
  await h.click('#act-pause');
  const calls = h.tools('change_campaigns').map(c => c.params.arguments);
  expect(calls).toEqual([
    { workspace_id: 'ws_arlo', platform: 'meta_ads', account_id: 'act_1', level: 'campaign', ids: ['m_asc'], action: 'pause', names: { m_asc: 'PROSP-RTG_ASC_Operations' } },
    { workspace_id: 'ws_arlo', platform: 'google_ads', account_id: 'g_1', level: 'campaign', ids: ['g_sup', 'g_top'], action: 'pause', names: { g_sup: 'Search_Non-brand_Top-suppliers', g_top: 'PMAX_Non-brand_Top' } },
  ]);
  expect(h.$('#sheet-title')!.textContent).toBe('Pause 3 campaigns');
  expect(h.$('#sheet .eyebrow')!.textContent).toBe('MAMaison Arlo · 2 sources');
  expect([...h.doc.querySelectorAll('#sheet .mg-head')].map(e => e.textContent)).toEqual(['Meta · Acquisition', 'Google Ads · Shopping']);
  expect([...h.doc.querySelectorAll('#sheet .mgroup .diff li')].map(li => li.querySelector('.nm')!.textContent + ' ' + li.querySelector('.chg')!.textContent)).toEqual([
    'PROSP-RTG_ASC_Operations Active, Paused', 'Search_Non-brand_Top-suppliers Active, Paused', 'PMAX_Non-brand_Top Active, Paused']);
  expect(h.$('#sheet-spent')!.textContent).toBe('These 3 campaigns spent €307,172 over the last 7 days.');
  expect(h.$('#sheet-hold')!.textContent).toBe('Nothing changes in Meta or Google Ads until you confirm.');
  expect(h.$('#sheet-confirm')!.textContent).toBe('Confirm: pause 3 campaigns');
  expect(h.tools('change_campaigns').some(c => c.params.arguments.confirm_token)).toBe(false);
  await h.click('#sheet-cancel');
  expect(h.$('#sheet')!.hidden).toBe(true);
  await h.click('#act-pause');
  h.doc.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await h.flush();
  expect(h.$('#sheet')!.hidden).toBe(true);
  expect(h.tools('change_campaigns').some(c => c.params.arguments.confirm_token)).toBe(false);
  expect(h.errors).toEqual([]);
});

it('confirms each group once with its own token, re-reads the changed accounts and shows the result per row', async () => {
  const h = await hMount({ replies: { change_campaigns: changes() } });
  await tick(h, hKey('meta_ads', 'act_1', 'm_asc'), hKey('google_ads', 'g_1', 'g_sup'));
  await h.click('#act-pause');
  const snaps = () => h.tools('get_account_snapshot').map(c => c.params.arguments.account_id);
  const before = snaps().length;
  await h.click('#sheet-confirm');
  const confirms = h.tools('change_campaigns').filter(c => c.params.arguments.confirm_token).map(c => c.params.arguments);
  expect(confirms).toEqual([
    { workspace_id: 'ws_arlo', platform: 'meta_ads', account_id: 'act_1', level: 'campaign', ids: ['m_asc'], action: 'pause', names: { m_asc: 'PROSP-RTG_ASC_Operations' }, confirm_token: 'tok_act_1' },
    { workspace_id: 'ws_arlo', platform: 'google_ads', account_id: 'g_1', level: 'campaign', ids: ['g_sup'], action: 'pause', names: { g_sup: 'Search_Non-brand_Top-suppliers' }, confirm_token: 'tok_g_1' },
  ]);
  expect(snaps().slice(before).sort()).toEqual(['act_1', 'g_1']);
  expect(h.$('#sheet')!.hidden).toBe(true);
  expect(h.$('#sel-result')!.textContent).toBe('2 campaigns paused');
  expect(h.doc.querySelectorAll('#camp-list tr.is-changed').length).toBe(2);
  expect(h.$('#res-undo')!.textContent).toBe('Reactivate 2 campaigns');
  expect(h.lastContext().structuredContent.changes.map((c: any) => [c.platform, c.accountId, c.ids])).toEqual([['meta_ads', 'act_1', ['m_asc']], ['google_ads', 'g_1', ['g_sup']]]);
  expect(h.errors).toEqual([]);
});

it('shows a refused group and why, lets the others be confirmed, and says which rows were left as is', async () => {
  const h = await hMount({ replies: { change_campaigns: changes({ refuse: 'g_1' }) } });
  await tick(h, hKey('meta_ads', 'act_1', 'm_dpa'), hKey('google_ads', 'g_1', 'g_sup'));
  await h.click('#act-pause');
  const google = h.$('#sheet .mgroup[data-group="google_ads:g_1"]')!;
  expect(google.getAttribute('data-phase')).toBe('error');
  expect(google.querySelector('.mg-note')!.textContent).toBe('Search_Non-brand_Top-suppliers is in a shared budget experiment and cannot be paused. Nothing was changed.');
  expect(google.querySelector('.diff.off')!.textContent).toContain('Left as is');
  expect(h.$('#sheet-others')!.textContent).toBe('1 campaign can still be confirmed.');
  expect(h.$('#sheet-hold')!.textContent).toBe('Nothing changes in Meta until you confirm.');
  expect(h.$('#sheet-confirm')!.textContent).toBe('Confirm: pause 1 campaign');
  expect(h.$('#sheet-cancel')).not.toBeNull();
  await h.click('#sheet-confirm');
  expect(h.tools('change_campaigns').filter(c => c.params.arguments.confirm_token).map(c => c.params.arguments.account_id)).toEqual(['act_1']);
  expect(h.$('#sel-result')!.textContent).toBe('1 of 2 campaigns paused');
  const left = h.$(`#camp-list tr[data-row-key="${hKey('google_ads', 'g_1', 'g_sup')}"] .fail`)!;
  expect(left.textContent).toContain('Not paused');
  expect(left.textContent).toContain('shared budget experiment');
  expect(h.errors).toEqual([]);
});

it('sets one daily budget across platforms in one currency, one preview per account with its amount and currency', async () => {
  const h = await hMount({ replies: { change_campaigns: changes() } });
  await tick(h, hKey('meta_ads', 'act_1', 'm_dpa'), hKey('google_ads', 'g_1', 'g_sup'));
  await h.click('#act-budget');
  const input = h.$('#bud-amount') as HTMLInputElement;
  input.value = '3,500'; input.dispatchEvent(new h.w.Event('input'));
  await h.click('#bud-preview');
  expect(h.tools('change_campaigns').map(c => [c.params.arguments.account_id, c.params.arguments.action, c.params.arguments.daily_budget, c.params.arguments.currency])).toEqual([['act_1', 'set_daily_budget', 3500, 'EUR'], ['g_1', 'set_daily_budget', 3500, 'EUR']]);
  expect(h.$('#sheet-title')!.textContent).toBe('Set €3,500 a day on 2 campaigns');
  expect([...h.doc.querySelectorAll('#sheet .mgroup .diff li .chg')].map(e => e.textContent)).toEqual(['€3,500, €3,500No change', '€2,000, €3,500']);
  expect(h.$('#sheet-confirm')!.textContent).toBe('Confirm: €3,500 a day');
  expect(h.errors).toEqual([]);
});

it('asks Claude about a cross-platform selection in one message, platform by platform, with IDs and nothing changed yet', async () => {
  const h = await hMount();
  await tick(h, hKey('tiktok_ads', 't_1', 't_cat'), hKey('openai_ads', 'o_1', 'o_run'), hKey('meta_ads', 'act_1', 'm_dpa'));
  await h.click('#sel-analyze');
  const text = h.method('ui/message').at(-1).params.content.map((b: any) => b.text).join('\n') as string;
  const at = (s: string) => text.indexOf(s);
  for (const id of ['m_dpa', 'act_1', 't_cat', 't_1', 'o_run', 'o_1', 'ws_arlo']) expect(text).toContain(id);
  expect(at('m_dpa')).toBeLessThan(at('t_cat'));
  expect(at('t_cat')).toBeLessThan(at('o_run'));
  expect(text).toMatch(/Analyze these 3 campaigns/);
  expect(text.trim().endsWith('Do not change anything yet.')).toBe(true);
  expect(h.tools('change_campaigns')).toEqual([]);
  expect(text).not.toMatch(/[–—]/);
  expect(h.errors).toEqual([]);
});

it('shows All campaigns and its grouped preview in English under a French host locale, from one dictionary', async () => {
  const h = await hMount({ hostContext: { 'openai/deepLink': { url: '/campaigns' }, locale: 'fr-FR' }, replies: { change_campaigns: changes({ refuse: 'g_1' }) } });
  expect(h.$('#page-title')!.textContent).toBe('All campaigns');
  expect([...h.doc.querySelectorAll('#camp-list thead th')].map(e => e.textContent).slice(1)).toEqual(['Name', 'Account', 'Spend▼', 'Results', 'Result', 'Cost per result']);
  await tick(h, hKey('meta_ads', 'act_1', 'm_dpa'), hKey('tiktok_ads', 't_1', 't_cat'));
  expect(h.$('#act-why')!.textContent).toBe('A daily budget needs campaigns in one currency.');
  const src = COCKPIT_APP_HTML.slice(COCKPIT_APP_HTML.indexOf('var L = {'), COCKPIT_APP_HTML.indexOf('var S = {'));
  for (const k of ['allCampaigns', 'campSub', 'allSources', 'colAccount', 'colSpend', 'colResults', 'colResultName', 'colCost', 'perWord', 'noCost', 'inCurrency', 'campNone', 'campNoSources', 'campPartial', 'cxNoChange', 'cxStates', 'cxCurrency', 'cxOwnDaily', 'mOthers1', 'mOthersN', 'mLeft']) expect(src.split(`${k}: "`).length, k).toBe(2);
  expect(h.errors).toEqual([]);
});

const asset = (file: string) => `https://app.example.com/home/assets/${file}.svg`;
const DARK_ACCOUNTS = [
  { platform: 'openai_ads', platformLabel: 'ChatGPT Ads', logoUrl: asset('chatgpt'), accountId: 'o_1', name: 'Arlo ChatGPT', currency: 'EUR', snapshot: true },
  { platform: 'tiktok_ads', platformLabel: 'TikTok', logoUrl: asset('tiktok'), accountId: 't_1', name: 'Performance', currency: 'EUR', snapshot: true },
  { platform: 'meta_ads', platformLabel: 'Meta', logoUrl: asset('meta'), accountId: 'act_1', name: 'Acquisition', currency: 'EUR', snapshot: true },
  { platform: 'google_ads', platformLabel: 'Google Ads', logoUrl: asset('google-ads'), accountId: 'g_1', name: 'Shopping', currency: 'EUR', snapshot: true },
  { platform: 'apple_ads', platformLabel: 'Apple Ads', logoUrl: asset('apple-ads'), accountId: 'ap_1', name: 'Arlo Apple', currency: 'EUR', snapshot: false },
  { platform: 'amazon_ads', platformLabel: 'Amazon Ads', logoUrl: asset('amazon-ads'), accountId: 'am_1', name: 'Arlo Amazon', currency: 'EUR', snapshot: false },
  { platform: 'reddit_ads', platformLabel: 'Reddit', logoUrl: asset('reddit'), accountId: 'r_1', name: 'Arlo Reddit', currency: 'EUR', snapshot: false },
  { platform: 'adjust', platformLabel: 'Adjust', logoUrl: asset('adjust'), accountId: 'adj_1', name: 'Arlo app', currency: 'EUR', snapshot: false },
  { platform: 'rtb_house', platformLabel: 'RTB House', logoUrl: asset('rtb-house'), accountId: 'arlo-adv-1', name: 'Retargeting', currency: 'EUR', snapshot: false },
  { platform: 'linkedin_ads', platformLabel: 'LinkedIn', logoUrl: asset('linkedin'), accountId: 'li_1', name: 'Arlo LinkedIn', currency: 'EUR', snapshot: false },
];
const darkPayload = () => snapshot({ ...OWNER, workspaces: [{ id: 'ws_arlo', name: 'Maison Arlo', permission: 'write', isDefault: true, accounts: DARK_ACCOUNTS }] });
const marks = (x: any, file: string) => [...x.doc.querySelectorAll(`img[data-logo="${asset(file)}"]`)].map((img: any) => [img.getAttribute('src'), img.getAttribute('data-dark')]);

it('draws black marks light in the dark theme and leaves colored marks as they are', async () => {
  const h = await mount({ payload: darkPayload(), hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { theme: 'dark', 'openai/deepLink': { url: '/accounts/rtb_house/arlo-adv-1' } } });
  await h.click('#source');
  for (const file of ['chatgpt', 'tiktok', 'apple-ads', 'amazon-ads']) {
    expect(marks(h, file).length, file).toBeGreaterThan(0);
    for (const [src, dark] of marks(h, file)) { expect(src, file).toBe(asset(`${file}-dark`)); expect(dark).toBeNull(); }
  }
  expect(marks(h, 'meta')[0]).toEqual([asset('meta-dark'), null]);
  for (const file of ['reddit', 'adjust']) for (const [src, dark] of marks(h, file)) { expect(src).toBe(asset(file)); expect(dark).toBe('lift'); }
  for (const file of ['rtb-house', 'linkedin', 'google-ads']) {
    expect(marks(h, file).length, file).toBeGreaterThan(0);
    for (const [src, dark] of marks(h, file)) { expect(src, file).toBe(asset(file)); expect(dark).toBeNull(); }
  }
  expect(h.errors).toEqual([]);
});

it('retints drawn marks when the host changes theme, an open menu included', async () => {
  const h = await mount({ payload: darkPayload(), hostName: 'claude-ai', capabilities: CLAUDE_HOST, hostContext: { 'openai/deepLink': { url: '/campaigns' } } });
  await h.click('#camp-filter');
  expect(marks(h, 'chatgpt').every(([src]) => src === asset('chatgpt'))).toBe(true);
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { theme: 'dark' } });
  await h.flush();
  expect(h.doc.documentElement.getAttribute('data-theme')).toBe('dark');
  expect(marks(h, 'chatgpt').length).toBeGreaterThan(0);
  expect(marks(h, 'chatgpt').every(([src]) => src === asset('chatgpt-dark'))).toBe(true);
  expect(marks(h, 'tiktok').every(([src]) => src === asset('tiktok-dark'))).toBe(true);
  expect(marks(h, 'rtb-house').every(([src]) => src === asset('rtb-house'))).toBe(true);
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { theme: 'light' } });
  await h.flush();
  expect(marks(h, 'chatgpt').every(([src]) => src === asset('chatgpt'))).toBe(true);
  expect(h.errors).toEqual([]);
});

it('keeps the dark theme rules after the kit: cobalt fills, light rings, black marks inverted', () => {
  const kitEnd = COCKPIT_APP_HTML.indexOf('@keyframes pulse{50%{opacity:.5}}');
  expect(kitEnd).toBeGreaterThan(0);
  const css = COCKPIT_APP_HTML.slice(kitEnd, COCKPIT_APP_HTML.indexOf('</style>'));
  expect(css).toContain(':root[data-theme="dark"]{--accent:#3a5bff;--on-accent:#fff;--focus:#7b8fff;');
  expect(css).toContain(':root[data-theme="dark"] .logo img[data-dark="lift"]{filter:invert(1)}');
  const map = COCKPIT_APP_HTML.slice(COCKPIT_APP_HTML.indexOf('var LOGO_DARK = '), COCKPIT_APP_HTML.indexOf('};', COCKPIT_APP_HTML.indexOf('var LOGO_DARK = ')));
  for (const file of ['rtb-house', 'linkedin', 'google-ads', 'pinterest', 'microsoft', 'snapchat', 'search-console']) expect(map).not.toContain(`"${file}"`);
});
