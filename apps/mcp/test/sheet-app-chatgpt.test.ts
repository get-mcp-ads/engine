import { afterEach, expect, it } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { SHEET_APP_HTML } from '../src/sheet-app-markup';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

const OPENAI = {
  serverTools: {}, openLinks: {}, message: { text: {} },
  updateModelContext: { text: {}, structuredContent: {} },
  experimental: { 'openai/modelContext': {}, 'openai/message': {} },
};
const payload = (overrides: Record<string, unknown> = {}) => ({
  workspace: { id: 'ws_1' },
  export: {
    id: 'c5949f7a-c0b9-45f1-a1ca-12da40457e87', revision: 3, state: 'active', spreadsheet_url: 'https://docs.google.com/spreadsheets/d/test_file/edit', next_run_at: '2026-09-29T13:00:00Z', error_message: null,
    config: { name: 'Meta spend', query: { source: 'meta_ads', account_ids: ['act_123'], level: 'account', dimensions: ['date'], metrics: ['spend'] }, period: { type: 'today' }, schedule: { type: 'daily', time: '08:00', timezone: 'Europe/Paris', weekday: 1 }, target: { type: 'new', title: 'Meta spend', sheet_name: 'Data', replace_existing_tab: false }, google_connection_id: 'google-1' },
  },
  accounts: [{ source: 'meta_ads', account_id: 'act_123' }], catalog: { meta_ads: { name: 'Meta Ads' } }, connections: [{ id: 'google-1', label: 'owner@example.test' }],
  limits: { intervalMinutes: 60 }, jobs: [{ id: 'job', state: 'succeeded', row_count: 14, created_at: '2026-09-29T12:00:00Z' }],
  connect_url: 'https://app.example.com/exports/c5949f7a-c0b9-45f1-a1ca-12da40457e87/google',
  ...overrides,
});

type Reply = (message: any) => { result?: any; error?: { code: number; message: string } } | undefined;
async function mount(data: any = payload(), capabilities: any = OPENAI, reply?: Reply) {
  const errors: unknown[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const calls: any[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let w: any, timerId = 0;
  const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent('message', { source: host, data: { jsonrpc: '2.0', ...message } }));
  const host = {
    postMessage(message: any) {
      calls.push(message);
      if (message.id === undefined) return;
      const custom = message.method === 'tools/call' && reply ? reply(message) : undefined;
      if (custom) { queueMicrotask(() => deliver({ id: message.id, ...custom })); return; }
      const result = message.method === 'ui/initialize' ? { protocolVersion: '2026-01-26', hostInfo: { name: 'chatgpt' }, hostCapabilities: capabilities, hostContext: { theme: 'dark', platform: 'web' } } : {};
      queueMicrotask(() => deliver({ id: message.id, result }));
    },
  };
  const dom = new JSDOM(SHEET_APP_HTML, {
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
    for (let round = 0; round < 6; round++) {
      await settle();
      const due = [...timers.entries()].filter(([, timer]) => timer.ms <= 1000);
      if (!due.length) break;
      for (const [id, timer] of due) { timers.delete(id); timer.fn(); }
    }
    await settle();
  };
  await flush();
  const notify = (p: any) => deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: structuredClone(p) } });
  notify(data);
  await flush();
  const get = (id: string) => w.document.getElementById(id) as any;
  const method = (name: string) => calls.filter(c => c.method === name);
  return { w, get, method, notify, deliver, flush, errors, calls };
}

it('shares the open export as one background block, once, and never as a composer attachment', async () => {
  const h = await mount();
  const updates = h.method('ui/update-model-context');
  expect(updates).toHaveLength(1);
  const { content, structuredContent } = updates[0].params;
  expect(content).toHaveLength(1);
  expect(content[0].annotations).toEqual({ audience: ['assistant'] });
  expect(content[0]._meta).toBeUndefined();
  expect(JSON.parse(content[0].text)).toEqual(structuredContent);
  expect(structuredContent).toMatchObject({ kind: 'getmcpads_sheet_export_context', export: { id: 'c5949f7a-c0b9-45f1-a1ca-12da40457e87', revision: 3, name: 'Meta spend', state: 'active' }, latest_run: { state: 'succeeded', row_count: 14 } });
  expect(JSON.stringify(structuredContent)).not.toContain('google-1');
  h.notify(payload());
  await h.flush();
  expect(h.method('ui/update-model-context')).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

it('stays silent once the person removes the context', async () => {
  const h = await mount();
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': null } });
  const changed = payload();
  changed.export.revision = 4;
  h.notify(changed);
  await h.flush();
  expect(h.method('ui/update-model-context')).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

it('uses a single structured or text context in hosts without the OpenAI extension', async () => {
  const structured = await mount(payload(), { serverTools: {}, updateModelContext: { structuredContent: {} } });
  expect(structured.method('ui/update-model-context')[0].params.content).toBeUndefined();
  expect(structured.method('ui/update-model-context')[0].params.structuredContent.kind).toBe('getmcpads_sheet_export_context');
  const text = await mount(payload(), { serverTools: {}, updateModelContext: { text: {} } });
  const [block] = text.method('ui/update-model-context')[0].params.content;
  expect(block.annotations).toBeUndefined();
  expect(block.text).toContain('getmcpads_sheet_export_context');
});

it('offers one fix in chat when a refresh failed, ending with the hold', async () => {
  const failed = payload({ jobs: [{ id: 'job', state: 'failed', row_count: 0, created_at: '2026-09-29T12:00:00Z', error: { message: 'Spreadsheet moved to trash' } }] });
  const h = await mount(failed);
  expect(h.get('fix').hidden).toBe(false);
  expect(h.get('open-file').classList.contains('primary')).toBe(false);
  expect(h.get('result').getAttribute('data-state')).toBe('failed');
  h.get('fix').click();
  await h.flush();
  const params = h.method('ui/message').at(-1).params;
  expect(params._meta).toBeUndefined();
  const [refs, ask] = params.content;
  expect(refs._meta).toEqual({ 'openai/title': 'Meta spend' });
  expect(refs.text).toContain('c5949f7a-c0b9-45f1-a1ca-12da40457e87');
  expect(refs.text).toContain('Spreadsheet moved to trash');
  expect(ask.text).toBe('This Google Sheets export stopped refreshing. Help me fix it. Do not change anything yet.');
  expect(h.get('run').hidden).toBe(true);
  expect(h.get('pause').hidden).toBe(true);
  expect(h.errors).toEqual([]);
});

it('keeps Open Google Sheets as the one primary action when the export is healthy', async () => {
  const h = await mount();
  expect(h.get('fix').hidden).toBe(true);
  expect(h.get('open-file').classList.contains('primary')).toBe(true);
  expect(h.get('job-status').textContent).toMatch(/^14 rows · Updated 29 Sept?, 14:00$/);
  expect(h.get('when-sub').textContent).toMatch(/^Every day at 08:00, Paris time · Next 29 Sept?, 15:00$/);
  expect(h.get('job-status').textContent + ' ' + h.get('when-sub').textContent).not.toMatch(/:\d\d:\d\d/);
  expect(h.errors).toEqual([]);
});

it('asks what to change before touching the export, as a question plus a titled item', async () => {
  const h = await mount();
  h.get('edit-report').click();
  await h.flush();
  const [refs, ask] = h.method('ui/message').at(-1).params.content;
  expect(refs._meta['openai/title']).toBe('Meta spend');
  expect(refs.text).toContain('revision 3');
  expect(ask.text).toMatch(/^I want to change the data in this Google Sheets export\. Ask me only what/);
  expect(ask.text.endsWith('Do not change anything yet.')).toBe(true);
  expect(`${refs.text} ${ask.text}`).not.toMatch(/[\u2013\u2014]/);
  expect(h.errors).toEqual([]);
});

const refuse = (name: string) => ({ error: { code: -32000, message: `MCP app cannot call tool outside its trusted tool scope: ${name}` } });

it('retries a refused tool once through run_tool, with the same arguments', async () => {
  const h = await mount(payload(), OPENAI, message => message.params.name === 'run_tool' ? { result: { structuredContent: payload() } } : refuse(message.params.name));
  h.get('run').click();
  await h.flush();
  const tools = h.method('tools/call').map(c => c.params);
  expect(tools[0].name).toBe('manage_sheet_export');
  expect(tools[1]).toEqual({ name: 'run_tool', arguments: { name: 'manage_sheet_export', arguments: tools[0].arguments } });
  expect(tools[0].arguments).toMatchObject({ action: 'run', workspace_id: 'ws_1' });
  expect(h.get('notice').hidden).toBe(true);
  h.get('run').click();
  await h.flush();
  expect(h.method('tools/call').slice(2).map(c => c.params.name)).toEqual(['run_tool']);
  expect(h.errors).toEqual([]);
});

it('says in plain words that the tool list is outdated when the router is refused too', async () => {
  const h = await mount(payload(), OPENAI, message => refuse(message.params.name));
  h.get('run').click();
  await h.flush();
  expect(h.method('tools/call').map(c => c.params.name)).toEqual(['manage_sheet_export', 'run_tool']);
  expect(h.get('notice').textContent).toBe('ChatGPT has an older list of Get MCP Ads tools. Refresh the plugin in ChatGPT settings, then try again.');
  expect(h.get('notice').textContent).not.toContain('trusted tool scope');
  expect(h.errors).toEqual([]);
});
