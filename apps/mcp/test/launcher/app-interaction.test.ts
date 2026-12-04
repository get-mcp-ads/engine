import { afterEach, describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { LAUNCHER_HTML } from '../../src/launcher/app-markup';
import { INLINE_RESULT } from '../../src/tool-quality';
import { launchView } from '../../src/launcher/engine';
import { planSchema, type LaunchPlan } from '../../src/launcher/schema';
import { compose } from '../../src/media-plan/compose';
import { translate } from '../../src/media-plan/translate';
import { memoryStore } from './fixtures';
import { boundFr } from '../media-plan/fixtures';

const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));

type Timer = { fn: () => void; at: number };
type Options = { caps?: any; hostInfo?: any; hostContext?: any; payload?: any; media?: any[]; readMedia?: () => any[]; deliverResult?: boolean; holdInit?: boolean; refuse?: (name: string) => string | undefined };

async function mount(options: Options = {}) {
  const calls: any[] = [], timers = new Map<number, Timer>();
  let now = Date.parse('2026-09-19T06:30:00Z'), timerId = 0;
  const payload: any = options.payload ?? quotaPayload();
  let win: any, releaseInit = () => {};
  const deliver = (message: any) => win.dispatchEvent(new win.MessageEvent('message', { source: host as any, data: { jsonrpc: '2.0', ...message } }));
  const host = { postMessage(message: any) {
    calls.push(message);
    if (message.id === undefined || !message.method) return;
    const result = message.method === 'ui/initialize'
      ? { protocolVersion: '2026-01-26', hostInfo: options.hostInfo ?? { name: 'test-host' }, hostCapabilities: options.caps ?? { serverTools: {} }, hostContext: { theme: 'light', ...(options.hostContext ?? {}) } }
      : message.method === 'tools/call' ? (options.refuse?.(message.params.name) ? { isError: true, content: [{ type: 'text', text: options.refuse(message.params.name) }] } : { structuredContent: structuredClone(payload), ...(options.readMedia ? { _meta: { launcherMedia: options.readMedia() } } : {}) })
      : message.method === 'ui/update-model-context' ? { _meta: { 'openai/modelContext': { updateId: 'update-' + calls.length } } }
      : {};
    if (message.method === 'ui/initialize' && options.holdInit) { releaseInit = () => deliver({ id: message.id, result }); return; }
    queueMicrotask(() => deliver({ id: message.id, result }));
  } };
  const dom = new JSDOM(LAUNCHER_HTML, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://sandbox.test', beforeParse(w: any) {
    win = w;
    Object.defineProperty(w, 'parent', { value: host });
    w.ResizeObserver = class { observe() {} };
    w.Date.now = () => now;
    w.setTimeout = ((fn: () => void, ms = 0) => { const id = ++timerId; timers.set(id, { fn, at: now + ms }); return id; }) as any;
    w.clearTimeout = ((id: number) => timers.delete(id)) as any;
  } });
  windows.push(dom);
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
  await settle();
  const notify = (meta?: any) => deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: structuredClone(payload), ...(meta ? { _meta: meta } : {}) } });
  if (options.deliverResult !== false) notify(options.media ? { launcherMedia: options.media } : undefined);
  const get = (id: string) => win.document.getElementById(id) as HTMLButtonElement;
  const tools = () => calls.filter(m => m.method === 'tools/call');
  const contexts = () => calls.filter(m => m.method === 'ui/update-model-context');
  const messages = () => calls.filter(m => m.method === 'ui/message');
  const advance = async (ms: number) => {
    now += ms;
    for (let round = 0; round < 5; round++) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= now);
      if (!due.length) break;
      due.forEach(([id]) => timers.delete(id)); due.forEach(([, t]) => t.fn()); await settle();
    }
  };
  const row = (text: string) => [...win.document.querySelectorAll('[data-row-key]')].find((r: any) => r.textContent.includes(text)) as HTMLElement;
  const tick = async (text: string) => { const box = row(text).querySelector('input') as HTMLInputElement; box.checked = !box.checked; box.dispatchEvent(new win.Event('change')); await settle(); };
  return { win: () => win, get, tools, contexts, messages, payload, notify, deliver, settle, advance, row, tick, calls, releaseInit: async () => { releaseInit(); await settle(); }, advanceToReset() {
    now = Date.parse(payload.nextRetryAt) + 1;
    const scheduled = [...timers.values()].filter(t => t.at <= now + 3_600_000); timers.clear(); scheduled.forEach(t => t.fn());
  } };
}

function quotaPayload(): any {
  return {
    id: 'saved-launch', revision: 2, approvalHash: 'unchanged-approval',
    title: 'Paused Snapchat acceptance', brief: 'Sandbox only', intent: 'create',
    activate: false, approvedAt: '2026-09-19T06:10:00Z', cancelledAt: null,
    status: 'in_progress', needsContinuation: true, nextRetryAt: '2026-09-19T07:00:00Z',
    assets: [], targets: [{ platform: 'snapchat_ads', accountId: 'sandbox', currency: 'EUR', formats: ['image'], steps: [
      { id: 'campaign', phase: 'build', label: 'Campaign', status: 'succeeded', arguments: {}, result: { id: 'existing-campaign' } },
      { id: 'ad', phase: 'build', label: 'Ad', status: 'waiting', retryAt: '2026-09-19T07:00:00Z', error: 'The provider refused this request for its rate limit (HTTP 429) before applying anything. Saved progress will resume after 2026-09-19T07:00:00Z.', arguments: {} },
    ] }],
  };
}

const ref = (id: string, path = '/result/id') => ({ $ref: id + '#' + path, sample: '1' });
function draft(): any {
  return {
    id: '5b0e8f5a-8f0e-4a44-9c43-2f1b8f6c9a10', revision: 3, approvalHash: 'c'.repeat(64),
    title: 'Form Running fall launch', brief: 'US runners, 50 USD a day.', intent: 'create', activate: false,
    approvedAt: null, cancelledAt: null, status: 'draft', needsContinuation: false, activationAvailable: true, activationSupported: true,
    workspace: { id: 'client-b', name: 'Client B', permission: 'write' },
    assets: [{ id: 'pair', name: 'Everyday pair.webp', mimeType: 'image/webp' }, { id: 'spare', name: 'Spare.webp', mimeType: 'image/webp' }],
    creativeGroups: [],
    contract: { budgets: [{ targetId: 'meta', stepId: 'group', path: '/dailyBudget', currency: 'USD', amount: 50, period: 'day' }], unusedAssetIds: ['spare'], delivery: 'Create paused' },
    targets: [{ id: 'meta', platform: 'meta_ads', accountId: 'act_42', currency: 'USD', formats: ['image'], initialDeliveryState: 'PAUSED', steps: [
      { id: 'image', label: 'Upload supplied image', tool: 'meta_upload_ad_image', phase: 'build', status: 'pending', arguments: { bytesBase64: { $asset: 'pair', field: 'bytesBase64' } } },
      { id: 'campaign', label: 'Create campaign', tool: 'meta_create_campaign', phase: 'build', status: 'pending', arguments: { name: 'Form Running / Fall / Prospecting', objective: 'OUTCOME_TRAFFIC' } },
      { id: 'group', label: 'Create ad set', tool: 'meta_create_adset', phase: 'build', status: 'pending', arguments: { campaignId: ref('campaign'), name: 'US runners 25 to 44', dailyBudget: 50, configuration: { targeting: { geo_locations: { countries: ['US'] }, age_min: 25, age_max: 44 } } } },
      { id: 'creative', label: 'Create creative', tool: 'meta_create_adcreative', phase: 'build', status: 'pending', arguments: { name: 'Everyday pair creative', spec: { object_story_spec: { page_id: '99', link_data: { image_hash: ref('image', '/result/images/*/hash'), name: 'Meet your everyday pair.', message: 'Built for the miles you actually run.', link: 'https://formrunning.example/everyday', call_to_action: { type: 'SHOP_NOW' } } } } } },
      { id: 'ad', label: 'Create ad', tool: 'meta_create_ad', phase: 'build', status: 'pending', arguments: { adSetId: ref('group'), creativeId: ref('creative'), name: 'Everyday pair' } },
      { id: 'enable', label: 'Activate ad', tool: 'meta_update_ad_status', phase: 'activate', status: 'pending', arguments: { adId: ref('ad'), status: 'ACTIVE' } },
    ] }],
  };
}
const CHATGPT = { serverTools: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} }, experimental: { 'openai/modelContext': {}, 'openai/message': {} } };
const MEDIA = [{ id: 'pair', url: 'https://mcp.example.com/launcher/media/pair.webp' }];

it('shows the ChatGPT Ads proposal name, copy and exact landing page', async () => {
  const payload = draft();
  payload.targets = [{ id: 'chatgpt', platform: 'openai_ads', accountId: 'adacct_synthetic', currency: 'EUR', formats: ['image'], steps: [
    { id: 'ad', label: 'Create ad', tool: 'openai_ads_create_ad', phase: 'build', status: 'pending', arguments: { body: { ad_group_id: 'adgrp_synthetic', name: 'Gift card', status: 'paused', creative: { type: 'chat_card', title: 'A gift for everyone', body: 'Choose your gift.', target_url: 'https://shop.example/gift-card', file_id: 'file_synthetic' } } } },
  ] }];
  const h = await mount({ payload });
  const text = h.get('targets').textContent!;
  expect(text).toContain('ChatGPT Ads');
  expect(text).toContain('A gift for everyone');
  expect(text).toContain('Choose your gift.');
  expect(h.get('targets').querySelector('.dest')?.textContent).toContain('shop.example/gift-card');
  expect(h.tools()).toEqual([]);
});

it('follows a publication made from the chat without a second card (Claude, 06/11/2026)', async () => {
  const h = await mount({ payload: draft() });
  expect(h.tools()).toEqual([]);
  expect(h.get('status').textContent).toBe('Proposal');
  Object.assign(h.payload, { approvedAt: '2026-09-19T06:31:00Z', status: 'in_progress', needsContinuation: true, background: true });
  await h.advance(20_000);
  expect(h.tools().map(t => [t.params.name, t.params.arguments.id])).toEqual([['open_campaign_launch', draft().id]]);
  expect(h.get('status').textContent).toBe('In progress');
  expect(h.get('sum').textContent).toContain('This card updates on its own.');
  h.payload.targets[0].steps.forEach((s: any) => { if (s.phase === 'build') { s.status = 'succeeded'; s.result = { id: '1' }; } });
  Object.assign(h.payload, { status: 'created_paused', needsContinuation: false, background: undefined });
  await h.advance(3_000);
  expect(h.get('status').textContent).toBe('Created paused');
  const reads = h.tools().length;
  await h.advance(15 * 60_000);
  expect(h.tools()).toHaveLength(reads);
});

it('reads a quiet proposal now and then, redraws only on a change, and stops after ten minutes', async () => {
  const h = await mount({ payload: draft() });
  const title = h.get('title');
  for (let i = 0; i < 4; i++) await h.advance(60_000);
  expect(h.tools().length).toBeGreaterThan(0);
  expect(h.tools().every(t => t.params.name === 'open_campaign_launch')).toBe(true);
  expect(h.get('title')).toBe(title);
  Object.assign(h.payload, { revision: 4, approvalHash: 'd'.repeat(64), title: 'Form Running fall launch v2' });
  await h.advance(60_000);
  expect(h.get('title').textContent).toBe('Form Running fall launch v2');
  for (let i = 0; i < 12; i++) await h.advance(60_000);
  const reads = h.tools().length;
  await h.advance(30 * 60_000);
  expect(h.tools()).toHaveLength(reads);
});

describe('a launch being created, read again every few seconds', () => {
  let signature = 0;
  const resigned = () => [{ id: 'pair', url: 'https://mcp.example.com/launcher-media/token-' + (++signature) }];
  const creating = () => Object.assign(draft(), { approvedAt: '2026-09-19T06:29:00Z', status: 'in_progress', needsContinuation: true, background: true });
  const read = async (h: Awaited<ReturnType<typeof mount>>) => {
    const before = h.tools().length;
    for (let i = 0; i < 60 && h.tools().length === before; i++) await h.advance(1_000);
    expect(h.tools().length).toBe(before + 1);
  };
  const progress = (h: Awaited<ReturnType<typeof mount>>, done: number) => {
    h.payload.targets[0].steps.forEach((s: any, i: number) => { if (s.phase !== 'build') return; s.status = i < done ? 'succeeded' : i === done ? 'running' : 'pending'; if (i < done) s.result = { id: '10' + i }; });
  };
  const loaded = (img: any) => { Object.defineProperty(img, 'complete', { value: true }); Object.defineProperty(img, 'naturalWidth', { value: 480 }); };

  it('keeps every thumbnail, row, section and the bar in place while only progress and statuses change', async () => {
    signature = 0;
    const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: creating(), media: resigned(), readMedia: resigned });
    const doc = h.win().document, targets = h.get('targets');
    const imgs = [...targets.querySelectorAll('.thumb img')] as HTMLImageElement[];
    expect(imgs.length).toBeGreaterThan(0);
    const src = imgs.map(i => i.getAttribute('src'));
    expect(src.every(s => s === 'https://mcp.example.com/launcher-media/token-1')).toBe(true);
    const sections = [...targets.querySelectorAll('section.platform')], rows = [...targets.querySelectorAll('[data-row-key]')];
    const settings = targets.querySelector('details.settings') as HTMLDetailsElement; settings.open = true;
    const box = h.row('Everyday pair').querySelector('input') as HTMLInputElement; box.focus();
    expect(doc.activeElement).toBe(box);
    expect(h.get('sum').textContent).toContain('0 of 5 steps done');
    const meter = h.get('sum').querySelector('.meter') as HTMLElement;

    progress(h, 2); await read(h);
    progress(h, 4); await read(h);
    expect(h.tools().every(t => t.params.name === 'open_campaign_launch')).toBe(true);
    expect(signature).toBeGreaterThanOrEqual(3);

    const now = [...targets.querySelectorAll('.thumb img')];
    expect(now).toHaveLength(imgs.length);
    now.forEach((img, i) => { expect(img).toBe(imgs[i]); expect(img.getAttribute('src')).toBe(src[i]); });
    expect([...targets.querySelectorAll('section.platform')]).toEqual(sections);
    [...targets.querySelectorAll('[data-row-key]')].forEach((r, i) => expect(r).toBe(rows[i]));
    expect(targets.querySelector('details.settings')).toBe(settings);
    expect(settings.open).toBe(true);
    expect(doc.activeElement).toBe(box);
    expect(h.get('sum').textContent).toContain('4 of 5 steps done');
    const bar = h.get('sum').querySelector('.meter') as HTMLElement;
    expect(bar).toBe(meter);
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('80%');
    expect(bar.getAttribute('aria-valuenow')).toBe('4');
    expect(h.row('Everyday pair').querySelector('.state .label')!.textContent).toBe('Creating');
    expect(h.row('US runners').querySelector('.state .label')!.textContent).toBe('Created');
  });

  it('keeps a loaded thumbnail across a new revision of the same file, and loads a changed file from its new address', async () => {
    signature = 0;
    const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: creating(), media: resigned(), readMedia: resigned });
    const targets = h.get('targets'), first = targets.querySelector('.thumb img') as HTMLImageElement;
    loaded(first);
    const section = targets.querySelector('section.platform');
    Object.assign(h.payload, { revision: 4, approvalHash: 'd'.repeat(64) });
    await read(h);
    expect(targets.querySelector('section.platform')).not.toBe(section);
    expect(targets.querySelector('.thumb img')).toBe(first);
    expect(first.getAttribute('src')).toBe('https://mcp.example.com/launcher-media/token-1');
    h.payload.assets[0] = { ...h.payload.assets[0], sha256: 'e'.repeat(64) };
    Object.assign(h.payload, { revision: 5, approvalHash: 'f'.repeat(64) });
    await read(h);
    const fresh = targets.querySelector('.thumb img') as HTMLImageElement;
    expect(fresh).not.toBe(first);
    expect(fresh.getAttribute('src')).toBe('https://mcp.example.com/launcher-media/token-' + signature);
  });

  it('gives a thumbnail that never loaded a fresh address once its own may have expired', async () => {
    signature = 0;
    const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: creating(), media: resigned(), readMedia: resigned });
    const targets = h.get('targets'), first = targets.querySelector('.thumb img') as HTMLImageElement;
    progress(h, 1); await read(h);
    expect(targets.querySelector('.thumb img')).toBe(first);
    await h.advance(5 * 60_000);
    progress(h, 2); await read(h);
    const now = targets.querySelector('.thumb img') as HTMLImageElement;
    expect(now).not.toBe(first);
    expect(now.getAttribute('src')).toBe('https://mcp.example.com/launcher-media/token-' + signature);
  });
});

it('reads the view at the top level when result only points to it (gateway envelope)', async () => {
  const payload = { ...draft(), result: INLINE_RESULT, workspace: { id: 'client-b', name: 'Client B', permission: 'write' } };
  const h = await mount({ payload });
  expect(h.get('title').textContent).toBe('Form Running fall launch');
  expect(h.get('targets').textContent).toContain('Everyday pair');
  h.get('reload').click(); await h.settle();
  expect(h.tools().map(t => [t.params.name, t.params.arguments.workspace_id])).toEqual([['open_campaign_launch', 'client-b']]);
  expect(h.get('title').textContent).toBe('Form Running fall launch');
});

it('shows a platform wait as a wait, prevents premature continuation and keeps refresh read-only', async () => {
  const h = await mount();
  expect(h.get('sum').textContent).toMatch(/Waiting for Snapchat: resumes at \d/);
  expect(h.get('sum').textContent).toContain('Snapchat sets the pace; progress is saved.');
  expect(h.get('publish').textContent).toBe('Waiting for Snapchat');
  expect(h.row('Ad').querySelector('.state')!.textContent).toMatch(/^Waiting for SnapchatResumes at \d/);
  expect(h.row('Ad').querySelector('.dot')!.getAttribute('data-s')).toBe('waiting');
  expect(h.get('targets').querySelector('.issue')).toBeNull();
  expect(h.get('targets').querySelector('.p-sum small')!.textContent).toMatch(/^Waiting, resumes at \d/);
  expect(h.get('publish').disabled).toBe(true);
  expect(h.get('targets').textContent).toContain('existing-campaign');
  h.get('publish').click();
  expect(h.tools()).toEqual([]);
  h.get('reload').click(); await h.settle();
  expect(h.tools().map(t => t.params.name)).toEqual(['open_campaign_launch']);
  expect(h.get('publish').disabled).toBe(true);
});

it('reenables continuation after the reset without automatically writing or changing approval', async () => {
  const h = await mount();
  h.advanceToReset();
  expect(h.get('sum').textContent).not.toContain('Waiting for');
  expect(h.get('publish').disabled).toBe(false);
  const writes = () => h.tools().filter(t => t.params.name !== 'open_campaign_launch');
  expect(writes()).toEqual([]);
  h.get('publish').click(); await h.settle();
  expect(writes()).toHaveLength(1);
  expect(writes()[0].params).toEqual({ name: 'continue_campaign_launch', arguments: {
    id: 'saved-launch', revision: 2, approvalHash: 'unchanged-approval',
  } });
});

it('clears the wait when cancellation arrives and keeps publication disabled after reset', async () => {
  const h = await mount();
  h.payload.cancelledAt = '2026-09-19T06:40:00Z';
  h.payload.status = 'cancelled'; h.payload.needsContinuation = false; h.notify();
  h.advanceToReset();
  expect(h.get('sum').textContent).not.toContain('Waiting for');
  expect(h.get('publish').disabled).toBe(true);
  expect(h.tools()).toEqual([]);
});

it('shows saved delivery warnings next to the completed step without interpreting them as markup', async () => {
  const h = await mount();
  h.payload.targets[0].steps[0].deliveryWarnings = ['Review the effective schedule <b>before activation</b>.'];
  h.notify();
  const targets = h.get('targets');
  expect(targets.textContent).toContain('At creation or last edit: Review the effective schedule <b>before activation</b>.');
  expect(targets.querySelector('[role="note"]')?.querySelector('b')).toBeNull();
  expect(h.tools()).toEqual([]);
});

it('keeps refresh and continuation in the workspace authorized for the displayed proposal', async () => {
  const h = await mount();
  h.payload.workspace = { id: 'client-b', name: 'Client B', permission: 'write' };
  h.notify();
  h.get('reload').click(); await h.settle();
  h.advanceToReset(); h.get('publish').click(); await h.settle();
  expect(h.tools().map(t => t.params.name).filter((n, i, all) => n !== all[i - 1])).toEqual(['open_campaign_launch', 'continue_campaign_launch']);
  for (const call of h.tools()) expect(call.params.arguments.workspace_id).toBe('client-b');
  expect(h.tools().at(-1).params.arguments.approvalHash).toBe('unchanged-approval');
});

it('reads the native plan as campaign, ad set and ad, with the creative merged into its ad', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA });
  const rows = [...h.win().document.querySelectorAll('[data-row-key]')].map((r: any) => r.querySelector('.role').textContent);
  expect(rows).toEqual(['Campaign', 'Ad set', 'Ad']);
  expect(h.row('Form Running / Fall').textContent).toContain('Traffic');
  expect(h.row('US runners').textContent).toContain('US · Ages 25 to 44 · $50 a day');
  const ad = h.row('Everyday pair');
  expect(ad.textContent).toContain('Meet your everyday pair.');
  expect(ad.textContent).toContain('Built for the miles you actually run.');
  expect(ad.textContent).toContain('formrunning.example/everyday · Shop now');
  expect(ad.querySelector('img')?.getAttribute('src')).toBe(MEDIA[0].url);
  expect(h.get('unused').textContent).toContain('Spare.webp');
  expect(h.get('intro').textContent).toBe('Meta · 1 ad · Revision 3');
  expect(h.get('publish').textContent).toBe('Approve and create paused');
  expect(h.get('teach').hidden).toBe(false);
  expect(h.get('teach').textContent).toContain('tell ChatGPT what to do');
  await h.advance(1000);
  expect(h.contexts()).toEqual([]);
  expect(h.tools()).toEqual([]);
});

it('shares ticked ads as titled ChatGPT attachments with a thumbnail and one background block, never publishing', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA });
  await h.tick('Everyday pair');
  expect(h.get('selbar').hidden).toBe(false);
  expect(h.get('selbar').textContent).toContain('1 selected');
  await h.advance(300);
  expect(h.contexts()).toHaveLength(1);
  const params = h.contexts()[0].params;
  const [visible, background] = params.content;
  expect(visible._meta['openai/title']).toBe('Everyday pair · Meta ad');
  expect(visible._meta['openai/thumbnail']).toEqual({ src: MEDIA[0].url });
  expect(visible.text).toContain('headline “Meet your everyday pair.”');
  expect(visible.text).not.toContain('https://');
  expect(background.annotations).toEqual({ audience: ['assistant'] });
  const json = JSON.parse(background.text);
  expect(json).toEqual(params.structuredContent);
  expect(json.kind).toBe('getmcpads_launch_context');
  expect(json.proposal).toMatchObject({ id: draft().id, revision: 3, approved: false, workspaceId: 'client-b' });
  expect(json.selection[0]).toMatchObject({ kind: 'ad', targetId: 'meta', stepIds: ['ad', 'creative'], headline: 'Meet your everyday pair.', status: 'proposed' });
  expect(json.note).toContain('never an approval');
  expect(background.text).not.toContain('c'.repeat(64));
  expect(h.get('selbar').textContent).toContain('Attached to your next message to ChatGPT');
  h.notify({ launcherMedia: MEDIA }); await h.advance(300);
  expect(h.contexts()).toHaveLength(1);
  await h.tick('US runners'); await h.tick('Form Running / Fall');
  await h.advance(299); expect(h.contexts()).toHaveLength(1);
  await h.advance(1); expect(h.contexts()).toHaveLength(2);
  const titles = h.contexts()[1].params.content.filter((b: any) => b._meta).map((b: any) => b._meta['openai/title']);
  expect(titles).toEqual(['Everyday pair · Meta ad', 'US runners 25 to 44 · Meta ad set', 'Form Running / Fall / Prospecting · Meta campaign']);
  expect(h.contexts()[1].params.content[1]._meta['openai/thumbnail']).toEqual({ src: '__LOGO_BASE__meta.svg', mimeType: 'image/svg+xml' });
  expect(h.tools()).toEqual([]);
  expect(h.messages()).toEqual([]);
});

it('clears ticks when the person removes the attachment and stays silent until the next tick', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA });
  await h.tick('Everyday pair'); await h.tick('US runners'); await h.advance(300);
  expect(h.contexts()).toHaveLength(1);
  const sent = h.contexts()[0].params.content;
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': { updateId: 'host-2', content: [sent[1], sent[2]] } } });
  await h.settle();
  expect((h.row('Everyday pair').querySelector('input') as HTMLInputElement).checked).toBe(false);
  expect((h.row('US runners').querySelector('input') as HTMLInputElement).checked).toBe(true);
  await h.advance(300);
  expect(h.contexts()).toHaveLength(2);
  expect(JSON.parse(h.contexts()[1].params.content.at(-1).text).selection.map((s: any) => s.name)).toEqual(['US runners 25 to 44']);
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': null } });
  await h.settle();
  expect(h.win().document.querySelectorAll('input[data-sel-key]:checked')).toHaveLength(0);
  expect(h.get('notice').textContent).toContain('Selection removed');
  h.get('reload').click(); await h.settle(); await h.advance(1000);
  expect(h.contexts()).toHaveLength(2);
  await h.tick('Everyday pair'); await h.advance(300);
  expect(h.contexts()).toHaveLength(3);
  expect(h.tools().map(t => t.params.name)).toEqual(['open_campaign_launch']);
});

it('restores the ticks ChatGPT still holds when the proposal remounts, without calling any tool', async () => {
  const first = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA });
  await first.tick('Everyday pair'); await first.advance(300);
  const held = first.contexts()[0].params;
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA, hostContext: { 'openai/modelContext': { updateId: 'kept', ...held } } });
  expect((h.row('Everyday pair').querySelector('input') as HTMLInputElement).checked).toBe(true);
  expect(h.get('selbar').textContent).toContain('1 selected');
  expect(h.tools()).toEqual([]);
  const other = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: { ...draft(), id: 'another-proposal' }, media: MEDIA, hostContext: { 'openai/modelContext': { updateId: 'kept', ...held } } });
  expect(other.win().document.querySelectorAll('input[data-sel-key]:checked')).toHaveLength(0);
});

it('offers Revise in chat with the exact IDs and workspace where the host cannot attach context', async () => {
  const h = await mount({ caps: { serverTools: {}, message: { text: {} } }, payload: draft(), media: MEDIA });
  await h.tick('Everyday pair');
  expect(h.get('sel-revise')).not.toBeNull();
  h.get('sel-revise').click(); await h.settle();
  const text = h.messages()[0].params.content[0].text;
  expect(text).toContain(draft().id);
  expect(text).toContain('revision 3');
  expect(text).toContain('Meta ad “Everyday pair” (target meta, step ad and creative)');
  expect(text).toContain('Do not publish or change anything yet unless I explicitly asked for it.');
  expect(text).toContain('workspace_id=client-b');
  expect(h.contexts()).toEqual([]);
  expect(h.tools()).toEqual([]);
});

it('uses structured context only in hosts without the OpenAI extension, and closes it on teardown', async () => {
  const h = await mount({ caps: { serverTools: {}, updateModelContext: { structuredContent: {} } }, hostInfo: { name: 'Claude' }, payload: draft(), media: MEDIA });
  await h.tick('Everyday pair'); await h.advance(300);
  expect(h.contexts()).toHaveLength(1);
  expect(h.contexts()[0].params.content).toBeUndefined();
  expect(h.contexts()[0].params.structuredContent.selection[0].name).toBe('Everyday pair');
  expect(h.get('selbar').textContent).toContain('Shared with Claude');
  h.deliver({ id: 'bye', method: 'ui/resource-teardown', params: {} }); await h.settle();
  expect(h.contexts().at(-1).params).toEqual({ structuredContent: { kind: 'getmcpads_launch_context', version: 1, active: false } });
});

it('approves only the displayed revision, and a selection or context change never publishes', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA });
  await h.tick('Everyday pair'); await h.advance(300);
  h.deliver({ method: 'ui/notifications/host-context-changed', params: { 'openai/modelContext': { updateId: 'x', structuredContent: { kind: 'getmcpads_launch_context', selection: [{ key: 'meta/group' }] } } } });
  await h.settle(); await h.advance(1000);
  expect(h.tools()).toEqual([]);
  h.get('publish').click(); await h.settle();
  expect(h.tools().map(t => t.params)).toEqual([{ name: 'publish_campaign_launch', arguments: { id: draft().id, revision: 3, approvalHash: 'c'.repeat(64), confirm: true, workspace_id: 'client-b' } }]);
});

it('expands a Google Ads batch into its campaign, ad group and ad, keyed by operation', async () => {
  const google: any = { ...draft(), creativeGroups: [], contract: { budgets: [{ targetId: 'google', stepId: 'build', path: '/operations/0/create/amountMicros', currency: 'USD', amount: 30, period: 'day' }], unusedAssetIds: [] },
    targets: [{ id: 'google', platform: 'google_ads', accountId: '123-456-7890', currency: 'USD', formats: ['image'], steps: [{ id: 'build', label: 'Create Demand Gen campaign', tool: 'google_ads_apply_plan', phase: 'build', status: 'pending', arguments: { operations: [
      { kind: 'campaignBudgetOperation', create: { resourceName: 'customers/1/campaignBudgets/-1', amountMicros: '30000000' } },
      { kind: 'campaignOperation', create: { resourceName: 'customers/1/campaigns/-2', name: 'Form Running Demand Gen', advertisingChannelType: 'DEMAND_GEN', campaignBudget: 'customers/1/campaignBudgets/-1' } },
      { kind: 'adGroupOperation', create: { resourceName: 'customers/1/adGroups/-3', name: 'US runners', campaign: 'customers/1/campaigns/-2' } },
      { kind: 'assetOperation', create: { resourceName: 'customers/1/assets/-4', name: 'Pair', imageAsset: { data: { $asset: 'pair', field: 'bytesBase64' } } } },
      { kind: 'adGroupAdOperation', create: { adGroup: 'customers/1/adGroups/-3', ad: { name: 'Everyday pair DG', finalUrls: ['https://formrunning.example/'], demandGenMultiAssetAd: { businessName: 'Form Running', headlines: [{ text: 'Meet your everyday pair.' }], descriptions: [{ text: 'Soft, light, ready.' }], marketingImages: [{ asset: 'customers/1/assets/-4' }] } } } },
    ] } }] }] };
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: google, media: MEDIA });
  const keys = [...h.win().document.querySelectorAll('[data-row-key]')].map((r: any) => r.getAttribute('data-row-key'));
  expect(keys).toEqual(['google/build#/operations/1', 'google/build#/operations/2', 'google/build#/operations/4']);
  expect(h.row('Form Running Demand Gen').textContent).toContain('Demand Gen · $30 a day');
  expect(h.row('Everyday pair DG').textContent).toContain('Soft, light, ready.');
  expect(h.row('Everyday pair DG').querySelector('img')?.getAttribute('src')).toBe(MEDIA[0].url);
  await h.tick('Everyday pair DG'); await h.advance(300);
  expect(JSON.parse(h.contexts()[0].params.content.at(-1).text).selection[0]).toMatchObject({ stepIds: ['build'], path: '/operations/4', tool: 'google_ads_apply_plan' });
});

it('chooses website or website and app per Meta target, keeps the choice on a refusal, then shows it read-only', async () => {
  let refusal: string | undefined = 'Ad set step meta/group: this account can advertise 2 apps. Choose the app and set its promoted_object.';
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA, refuse: name => name === 'set_campaign_launch_destination' ? refusal : undefined });
  const box = () => h.win().document.querySelector('input[data-destination="meta"]') as HTMLInputElement;
  expect(box().checked).toBe(false);
  expect(box().closest('.platform')!.querySelector('h2')!.textContent).toBe('Meta');
  box().click(); await h.settle();
  expect(h.tools().map(t => t.params)).toEqual([{ name: 'set_campaign_launch_destination', arguments: { id: draft().id, revision: 3, approvalHash: 'c'.repeat(64), targetId: 'meta', destination: 'web_and_app', workspace_id: 'client-b' } }]);
  expect(h.get('notice').textContent).toContain('this account can advertise 2 apps');
  expect(box().checked).toBe(false);
  expect(box().disabled).toBe(false);
  refusal = undefined;
  Object.assign(h.payload, { revision: 4, approvalHash: 'd'.repeat(64) }); h.payload.targets[0].destination = 'web_and_app';
  box().click(); await h.settle();
  expect(box().checked).toBe(true);
  expect(h.get('notice').textContent).toBe('Website and app saved as revision 4. Review it before approving.');
  expect(h.tools().filter(t => t.params.name === 'publish_campaign_launch')).toEqual([]);
  Object.assign(h.payload, { approvedAt: '2026-09-19T07:00:00Z', status: 'created_paused' }); h.notify(); await h.settle();
  expect(box()).toBeNull();
  expect(h.win().document.querySelector('.platform .acct')!.textContent).toBe('Account act_42 · USD · Website and app');
});

function tiktokMusic(): any {
  const payload = draft();
  const tt = (id: string, tool: string, configuration: any) => ({ id, label: id, tool, phase: 'build', status: 'pending', arguments: { advertiserId: '7990000000000000001', configuration } });
  const carousel = (name: string, extra: any = {}) => ({ ad_name: name, ad_format: 'CAROUSEL_ADS', image_ids: ['img-1', 'img-2'], ad_text: 'Two pairs, one run.', ...extra });
  const smart = (name: string, info: any, adConfiguration?: any) => ({ adgroup_id: ref('group', '/result/adgroup_id'), ad_name: name, creative_list: [{ creative_info: { ad_format: 'CAROUSEL_ADS', image_info: [{ web_uri: 'img-1' }], ...info } }], ad_text_list: [{ ad_text: 'Smart+' }], ...(adConfiguration ? { ad_configuration: adConfiguration } : {}) });
  payload.targets.push({ id: 'tiktok', platform: 'tiktok_ads', accountId: '7990000000000000001', currency: 'EUR', formats: ['image', 'video'], steps: [
    tt('campaign', 'tiktok_create_campaign_advanced', { campaign_name: 'TikTok fall', objective_type: 'TRAFFIC' }),
    tt('group', 'tiktok_create_adgroup', { campaign_id: ref('campaign', '/result/campaign_id'), adgroup_name: 'France 18+', location_ids: ['3017382'] }),
    tt('carousel', 'tiktok_create_ads', { creatives: [carousel('Carousel pair', { music_id: '7001', landing_page_url: 'https://formrunning.example/', call_to_action: 'SHOP_NOW' })] }),
    tt('video', 'tiktok_create_ads', { creatives: [{ ad_name: 'Video run', ad_format: 'SINGLE_VIDEO', video_id: 'v-1', ad_text: 'Run with us.' }] }),
    tt('video-music', 'tiktok_create_ads', { creatives: [{ ad_name: 'Video with a track', ad_format: 'SINGLE_VIDEO', video_id: 'v-2', music_id: '7009', ad_text: 'Run again.' }] }),
    tt('bare', 'tiktok_create_ads', { creatives: [carousel('Bare carousel', { music_id: '7002' })] }),
    tt('silent', 'tiktok_create_ads', { creatives: [carousel('Silent carousel')] }),
    tt('smart-refresh', 'tiktok_create_smart_plus_ad', smart('Smart refresh', { music_info: { music_id: '7001' } }, { creative_auto_enhancement_strategy_list: ['MUSIC_REFRESH'] })),
    tt('smart-default', 'tiktok_create_smart_plus_ad', smart('Smart default', { music_info: { music_id: '7003' } })),
    tt('smart-kept', 'tiktok_create_smart_plus_ad', smart('Smart kept', { music_info: { music_id: '7004' } }, { creative_auto_enhancement_strategy_list: [] })),
    tt('pangle', 'tiktok_create_ads', { creatives: [{ ad_name: 'Pangle still', ad_format: 'SINGLE_IMAGE', image_ids: ['img-3'], ad_text: 'Still life.' }] }),
  ] });
  payload.contract.facts = [
    { targetId: 'tiktok', stepId: 'carousel', path: '/configuration/creatives/0/music_id', category: 'music', value: '7001', source: 'proposal', reference: "Corporate VP13 by Kei, searched in TikTok's library" },
    { targetId: 'tiktok', stepId: 'bare', path: '/configuration/creatives/0/music_id', category: 'music', value: '7002', source: 'provider', reference: 'recommended for these images' },
    { targetId: 'tiktok', stepId: 'smart-refresh', path: '/configuration/creative_list/0/creative_info/music_info/music_id', category: 'music', value: '7001', source: 'user', reference: 'Run, Forrest, Run' },
    { targetId: 'tiktok', stepId: 'smart-refresh', path: '/configuration/ad_configuration/creative_auto_enhancement_strategy_list', category: 'music', value: ['MUSIC_REFRESH'], source: 'proposal' },
  ];
  return payload;
}

it('shows the music of every TikTok ad, never a silent choice, and only on TikTok', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: tiktokMusic(), media: MEDIA });
  const sound = (name: string) => h.row(name).querySelector('.sound') as HTMLElement | null;
  const line = (name: string) => sound(name)!.querySelector('.sound-text')!.textContent!.replace('Music: ', '').replace(/Proposed/g, '');
  expect(line('Carousel pair')).toBe("Corporate VP13 by Kei, searched in TikTok's library");
  expect(sound('Carousel pair')!.querySelector('.track')!.textContent).toBe('Corporate VP13 by Kei');
  expect(sound('Carousel pair')!.querySelector('.track')!.getAttribute('title')).toBe('TikTok music ID 7001');
  expect(sound('Carousel pair')!.querySelector('.mark')).not.toBeNull();
  expect([...h.row('Carousel pair').querySelector('.copy-box')!.children].map(c => c.className)).toEqual(['copy', 'sound', 'dest']);
  expect(line('Bare carousel')).toBe('Music ID 7002, recommended for these images');
  expect(sound('Bare carousel')!.querySelector('.track')!.textContent).toBe('Music ID 7002');
  expect(sound('Bare carousel')!.querySelector('.mark')).not.toBeNull();
  expect(line('Video run')).toBe('Original sound');
  expect(sound('Video run')!.querySelector('.mark')).toBeNull();
  expect(line('Video with a track')).toBe('Original sound · TikTok ignores music on video ads');
  expect(line('Silent carousel')).toBe('No music chosen · TikTok needs one for image ads');
  expect(sound('Silent carousel')!.getAttribute('data-level')).toBe('warning');
  expect(line('Smart refresh')).toBe('Run, Forrest, Run · TikTok may replace it (music refresh on)');
  expect(sound('Smart refresh')!.querySelector('.track')!.textContent).toBe('Run, Forrest, Run');
  expect(sound('Smart refresh')!.querySelector('.mark')).toBeNull();
  expect(sound('Smart refresh')!.querySelector('.nw')!.textContent).toBe('(music refresh on)');
  expect(line('Smart default')).toBe('Music ID 7003 · TikTok may replace it (default setting)');
  expect(line('Smart kept')).toBe('Music ID 7004');
  expect(sound('Pangle still')).toBeNull();
  expect(sound('Everyday pair')).toBeNull();
  await h.tick('Carousel pair'); await h.tick('Everyday pair'); await h.advance(300);
  const content = h.contexts()[0].params.content;
  expect(content[0].text).toContain("music Corporate VP13 by Kei, searched in TikTok's library (music ID 7001)");
  const [tiktok, meta] = JSON.parse(content.at(-1).text).selection;
  expect(tiktok.music).toEqual({ shown: "Corporate VP13 by Kei, searched in TikTok's library", tracks: [{ musicId: '7001', reference: "Corporate VP13 by Kei, searched in TikTok's library", proposed: true }], originalSound: false, missing: false, musicRefresh: null });
  expect(meta).not.toHaveProperty('music');
  expect(h.tools()).toEqual([]);
  Object.assign(h.payload, { approvedAt: '2026-09-19T07:00:00Z', status: 'created_paused' }); h.notify(); await h.settle();
  expect(line('Carousel pair')).toBe("Corporate VP13 by Kei, searched in TikTok's library");
  expect(sound('Carousel pair')!.querySelector('.mark')).toBeNull();
});

it("names the advertiser's own music file as chosen by the advertiser, never as one of the ad's visuals", async () => {
  const payload = tiktokMusic(), steps = payload.targets[1].steps;
  payload.assets.push({ id: 'jingle', name: 'Get MCP Ads jingle.mp3', mimeType: 'audio/mpeg' });
  const step = (id: string, tool: string, args: any) => ({ id, label: id, tool, phase: 'build', status: 'pending', arguments: { advertiserId: '7990000000000000001', ...args } });
  steps.unshift(step('tt-image', 'tiktok_upload_ad_image', { bytesBase64: { $asset: 'pair', field: 'bytesBase64' }, fileName: 'pair.webp' }), step('tt-music', 'tiktok_upload_music', { bytesBase64: { $asset: 'jingle', field: 'bytesBase64' }, fileName: 'Get MCP Ads jingle' }));
  steps.push(step('own', 'tiktok_create_ads', { configuration: { creatives: [{ ad_name: 'Own music carousel', ad_format: 'CAROUSEL_ADS', image_ids: [ref('tt-image', '/media/id')], music_id: ref('tt-music', '/media/id'), ad_text: 'Our sound.' }] } }));
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload, media: MEDIA });
  const sound = h.row('Own music carousel').querySelector('.sound') as HTMLElement;
  expect(sound.querySelector('.sound-text')!.textContent!.replace('Music: ', '')).toBe('Get MCP Ads jingle.mp3, chosen by the advertiser');
  expect(sound.querySelector('.track')!.textContent).toBe('Get MCP Ads jingle.mp3');
  expect(sound.querySelector('.mark')).toBeNull();
  expect(h.row('Own music carousel').querySelectorAll('.thumb')).toHaveLength(1);
  expect([...h.row('Own music carousel').querySelectorAll('.thumb')].some(t => t.outerHTML.includes('jingle'))).toBe(false);
});

function mediaShapes(): any {
  const payload = draft();
  const image = (id: string, width = 1080, height = 1080) => ({ id, name: id + '.jpg', mimeType: 'image/jpeg', dimensions: { width, height } });
  const video = (id: string, width: number, height: number) => ({ id, name: id + '.mp4', mimeType: 'video/mp4', dimensions: { width, height } });
  payload.assets = [image('trail'), image('road'), video('v916', 1080, 1920), video('v11', 1080, 1080), video('v169', 1920, 1080), video('film', 1000, 1500), image('still', 1000, 1500),
    image('a'), image('b'), image('hero', 1080, 1350), image('s1', 1080, 1920), image('s2', 1080, 1920), image('s3', 1080, 1920), image('loose1'), image('loose2')];
  const asset = (id: string, field = 'nativeId') => ({ $asset: id, field });
  const step = (id: string, tool: string, args: any) => ({ id, label: id, tool, phase: 'build', status: 'pending', arguments: args });
  const ad = (id: string, name: string, media: string[]) => step(id, 'meta_create_ad', { adSetId: ref('group'), name, creative: { spec: { images: media.map(m => asset(m, 'hash')) } } });
  payload.targets[0].steps = [payload.targets[0].steps[1], payload.targets[0].steps[2], ad('carousel', 'Three terrains', ['trail', 'road']),
    ad('ratios', 'Run film', ['v916', 'v11', 'v169']), ad('pair', 'Two looks', ['a', 'b']), ad('single', 'Hero shot', ['hero']), ad('loose', 'Loose pair', ['loose1', 'loose2'])];
  payload.targets.push(
    { id: 'pinterest', platform: 'pinterest_ads', accountId: '549755885175', currency: 'USD', formats: ['video'], steps: [step('pin', 'pinterest_create_pin', { configuration: { title: 'Pin film', media_source: { media_id: asset('film'), cover_image_url: asset('still', 'url') } } })] },
    { id: 'snap', platform: 'snapchat_ads', accountId: 'snap-1', currency: 'USD', formats: ['story'], steps: [step('story', 'snapchat_create_ad', { spec: { name: 'Fall story', media: ['s1', 's2', 's3'].map(m => asset(m)) } })] },
  );
  const uses = (targetId: string, stepId: string) => [{ targetId, stepId }];
  payload.creativeGroups = [
    { id: 'terrains', label: 'Terrains', format: 'carousel', media: ['trail', 'road', 'trail'].map(assetId => ({ assetId, role: 'card' })), uses: uses('meta', 'carousel') },
    { id: 'film', label: 'Run film', format: 'video', media: [{ assetId: 'v916', role: 'variant', ratio: '9:16' }, { assetId: 'v11', role: 'variant', ratio: '1:1' }, { assetId: 'v169', role: 'variant', ratio: '16:9' }], uses: uses('meta', 'ratios') },
    { id: 'look-a', label: 'Look A', format: 'image', media: [{ assetId: 'a', role: 'variant' }], uses: uses('meta', 'pair') },
    { id: 'look-b', label: 'Look B', format: 'image', media: [{ assetId: 'b', role: 'variant' }], uses: uses('meta', 'pair') },
    { id: 'hero', label: 'Hero', format: 'image', media: [{ assetId: 'hero', role: 'variant' }], uses: uses('meta', 'single') },
    { id: 'pin', label: 'Pin film', format: 'video', media: [{ assetId: 'still', role: 'cover' }, { assetId: 'film', role: 'variant' }], uses: uses('pinterest', 'pin') },
    { id: 'story', label: 'Fall story', format: 'story', media: ['s1', 's2', 's3'].map(assetId => ({ assetId, role: 'card' })), uses: uses('snap', 'story') },
  ];
  return payload;
}

it('names what each ad is made of: cards, ratio variants, a video and its cover, never a card or a cover as a variant', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: mediaShapes(), media: MEDIA });
  const facts = (name: string) => h.row(name).querySelector('.facts')!.textContent;
  const caps = (name: string) => [...h.row(name).querySelectorAll('.cap')].map(c => c.textContent);
  expect(facts('Three terrains')).toBe('Ad · Carousel · 3 cards');
  expect(caps('Three terrains')).toEqual(['Card 1', 'Card 2', 'Card 3']);
  expect(facts('Run film')).toBe('Ad · Video · 3 variants');
  expect(caps('Run film')).toEqual(['9:16', '1:1', '16:9']);
  expect([...h.win().document.querySelectorAll('.facts')].map(f => f.textContent).filter(t => /variant/.test(t!))).toEqual(['Ad · Video · 3 variants']);
  expect(facts('Pin film')).toBe('Creative · Video with cover');
  expect(caps('Pin film')).toEqual(['Video', 'Cover']);
  expect(facts('Two looks')).toBe('Ad · Image · 2 creatives');
  expect(facts('Fall story')).toBe('Ad · Story · 3 Snaps');
  expect(caps('Fall story')).toEqual(['Snap 1', 'Snap 2', 'Snap 3']);
  expect(facts('Hero shot')).toBe('Ad · Image');
  expect(caps('Hero shot')).toEqual([]);
  expect(facts('Loose pair')).toBe('Ad · 2 images');
  expect(caps('Loose pair')).toEqual([]);
  await h.tick('Three terrains'); await h.tick('Pin film'); await h.advance(300);
  const content = h.contexts()[0].params.content;
  expect(content[0].text).toContain('Carousel, 3 cards');
  expect(JSON.parse(content.at(-1).text).selection.map((s: any) => s.creative)).toEqual(['Carousel, 3 cards', 'Video with cover']);
  expect(h.tools()).toEqual([]);
});

const usage = (over: any = {}) => ({ ads: 1240, monthlyLimit: 5000, usedThisPeriod: 1000, remaining: 4000, overQuota: false, largeLaunch: true, estimatedMinutes: 42, ...over });
const typeCount = (h: any, value: string) => { const input = h.get('confirm-count') as HTMLInputElement; input.value = value; input.dispatchEvent(new (h.win().Event)('input')); };

it('states the ads, what is left of the month and the time, then has the exact number typed past 500 ads', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: { ...draft(), usage: usage() }, media: MEDIA });
  expect(h.get('sum').querySelector('.quota')!.textContent).toBe('Uses 1,240 of the 4,000 ads left this month · About 42 minutes to create');
  expect(h.get('sum').textContent).toContain('1,240 ads, all paused');
  expect(h.get('intro').textContent).toBe('Meta · 1,240 ads · Revision 3');
  h.get('publish').click(); await h.settle();
  expect(h.tools()).toEqual([]);
  expect(h.get('sum').querySelector('.confirm label')!.textContent).toBe('Type 1240 to confirm the number of ads');
  expect(h.get('publish').textContent).toBe('Approve 1,240 ads');
  expect(h.get('publish').disabled).toBe(true);
  expect(h.get('uncount').hidden).toBe(false);
  typeCount(h, '1204'); expect(h.get('publish').disabled).toBe(true);
  h.get('publish').click(); await h.settle(); expect(h.tools()).toEqual([]);
  h.get('uncount').click(); await h.settle();
  expect(h.get('confirm-count')).toBeNull();
  expect(h.get('publish').textContent).toBe('Approve and create paused');
  h.get('publish').click(); await h.settle();
  expect((h.get('confirm-count') as HTMLInputElement).value).toBe('');
  typeCount(h, '1 240'); expect(h.get('publish').disabled).toBe(false);
  h.get('publish').click(); await h.settle();
  expect(h.tools().map(t => t.params)).toEqual([{ name: 'publish_campaign_launch', arguments: { id: draft().id, revision: 3, approvalHash: 'c'.repeat(64), confirm: true, confirmAdCount: 1240, workspace_id: 'client-b' } }]);
});

it('asks for the number when the server counts more than 500 ads the card could not count', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: draft(), media: MEDIA, refuse: name => name === 'publish_campaign_launch' ? JSON.stringify({ error: { code: 'LARGE_LAUNCH_CONFIRMATION_REQUIRED', message: 'This launch creates 612 ads. Ask the person to confirm the exact number (in the Launcher card or in chat), then publish with confirmAdCount: 612.' } }) : undefined });
  h.get('publish').click(); await h.settle();
  expect(h.get('notice').hidden).toBe(true);
  expect(h.get('sum').querySelector('.confirm label')!.textContent).toBe('Type 612 to confirm the number of ads');
  expect(h.get('publish').textContent).toBe('Approve 612 ads');
});

it('offers no Approve the quota would refuse, only a reduction in chat, and says when nothing is left', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: { ...draft(), usage: usage({ ads: 620, monthlyLimit: 500, usedThisPeriod: 360, remaining: 140, overQuota: true }) }, media: MEDIA });
  const quota = h.get('sum').querySelector('.quota')!;
  expect(quota.getAttribute('data-level')).toBe('warning');
  expect(quota.textContent).toBe("Only 140 of this month's 500 ads are left. Remove 480 to approve it.");
  expect(h.get('publish').hidden).toBe(true);
  expect(h.get('reduce').hidden).toBe(false);
  h.get('reduce').click(); await h.settle();
  expect(h.messages()[0].params.content[0].text).toBe('Reduce “Form Running fall launch” to 140 ads or fewer, the ads left this month, then show me the revised proposal. Do not publish yet.');
  expect(h.tools()).toEqual([]);
  h.payload.usage = usage({ ads: 620, monthlyLimit: 500, usedThisPeriod: 500, remaining: 0, overQuota: true }); h.notify(); await h.settle();
  expect(h.get('sum').querySelector('.quota')!.textContent).toBe("All 500 of this month's ads are used. The proposal stays saved.");
  expect(h.get('reduce').hidden).toBe(true);
  expect(h.get('publish').hidden).toBe(true);
});

it('takes nothing more from the month for an amended revision whose ads are already reserved, and keeps Approve', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: { ...draft(), usage: usage({ ads: 300, pendingAds: 0, monthlyLimit: 500, usedThisPeriod: 300, remaining: 200, largeLaunch: false, estimatedMinutes: 12 }) }, media: MEDIA });
  expect(h.get('sum').querySelector('.quota')!.textContent).toBe('About 12 minutes to create');
  expect(h.get('publish').hidden).toBe(false);
  expect(h.get('reduce').hidden).toBe(true);
  h.payload.usage = usage({ ads: 300, pendingAds: 300, monthlyLimit: 500, usedThisPeriod: 250, remaining: 250, overQuota: true, largeLaunch: false }); h.notify(); await h.settle();
  expect(h.get('sum').querySelector('.quota')!.textContent).toBe("Only 250 of this month's 500 ads are left. Remove 50 to approve it.");
});

it('lists each ad of a TikTok batch, shows its wait with the time, then each created ID by its exact name', async () => {
  const payload = draft();
  const creative = (name: string) => ({ ad_name: name, ad_format: 'SINGLE_VIDEO', video_id: 'v-' + name, ad_text: 'Run with us.' });
  Object.assign(payload, { approvedAt: '2026-09-19T06:00:00Z', status: 'in_progress', needsContinuation: true, nextRetryAt: '2026-09-19T06:35:00Z', usage: usage({ ads: 3, largeLaunch: false, estimatedMinutes: 2 }) });
  payload.targets = [{ id: 'tiktok', platform: 'tiktok_ads', accountId: '7990000000000000001', currency: 'EUR', formats: ['video'], steps: [
    { id: 'campaign', label: 'Campaign', tool: 'tiktok_create_campaign_advanced', phase: 'build', status: 'succeeded', arguments: { configuration: { campaign_name: 'TikTok fall' } }, result: { campaign_id: '1' } },
    { id: 'group', label: 'Ad group', tool: 'tiktok_create_adgroup', phase: 'build', status: 'succeeded', arguments: { configuration: { adgroup_name: 'France 18+' } }, result: { adgroup_id: '2' } },
    { id: 'ads', label: '3 ads in France 18+', tool: 'tiktok_create_ads', phase: 'build', status: 'waiting', retryAt: '2026-09-19T06:35:00Z', error: 'The provider refused this request for its rate limit (HTTP 429) before applying anything.', arguments: { configuration: { adgroup_id: ref('group', '/result/adgroup_id'), creatives: ['Run A', 'Run B', 'Run C'].map(creative) } } },
  ] }];
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload, media: MEDIA });
  const keys = [...h.win().document.querySelectorAll('[data-row-key]')].map((r: any) => r.getAttribute('data-row-key'));
  expect(keys).toEqual(['tiktok/campaign', 'tiktok/group', 'tiktok/ads#/configuration/creatives/0', 'tiktok/ads#/configuration/creatives/1', 'tiktok/ads#/configuration/creatives/2']);
  expect(h.row('Run B').querySelector('.state')!.textContent).toMatch(/^Waiting for TikTokResumes at \d/);
  expect(h.get('targets').querySelector('.issue')).toBeNull();
  expect(h.get('sum').textContent).toMatch(/Waiting for TikTok: resumes at \d.*TikTok sets the pace; progress is saved\./);
  expect(h.get('publish').textContent).toBe('Waiting for TikTok');
  expect(h.get('publish').disabled).toBe(true);
  Object.assign(h.payload, { status: 'created_paused', needsContinuation: false, nextRetryAt: undefined });
  Object.assign(h.payload.targets[0].steps[2], { status: 'succeeded', retryAt: undefined, error: undefined, result: { ad_ids: ['333', '111', '222'], verification: { confirmed: true, entities: [{ ad_id: '333', ad_name: 'Run C' }, { ad_id: '111', ad_name: 'Run A' }, { ad_id: '222', ad_name: 'Run B' }] } } });
  h.notify(); await h.settle();
  expect(h.row('Run B').querySelector('.state .id')!.textContent).toBe('ID 222');
  expect(h.row('Run C').querySelector('.state .id')!.textContent).toBe('ID 333');
  expect(h.get('sum').textContent).toContain('3 ads on TikTok');
});
it('closes the typed count when the proposal goes over the quota: no Cancel left alone, the focus on what the dock offers', async () => {
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: { ...draft(), usage: usage() }, media: MEDIA });
  const doc = h.win().document;
  h.get('publish').click(); await h.settle(); await h.advance(0);
  expect(doc.activeElement).toBe(h.get('confirm-count'));
  typeCount(h, '12');
  h.payload.usage = usage({ usedThisPeriod: 4200, remaining: 800, overQuota: true }); h.notify(); await h.settle();
  expect(h.get('confirm-count')).toBeNull();
  expect(h.get('uncount').hidden).toBe(true);
  expect(h.get('publish').hidden).toBe(true);
  expect(h.get('reduce').hidden).toBe(false);
  expect(doc.activeElement).toBe(h.get('reduce'));
  h.payload.usage = usage({ usedThisPeriod: 5000, remaining: 0, overQuota: true }); h.notify(); await h.settle();
  expect(h.get('reduce').hidden).toBe(true);
  expect(doc.activeElement).toBe(h.get('sum'));
  expect(h.get('sum').getAttribute('tabindex')).toBe('-1');
  h.payload.usage = usage(); h.notify(); await h.settle();
  expect(h.get('confirm-count')).toBeNull();
  expect(h.get('publish').textContent).toBe('Approve and create paused');
  expect(h.tools()).toEqual([]);
});
it('gives each ad of a TikTok batch its ID by its full name past 200 characters, and none to a name used twice', async () => {
  const payload = draft();
  const long = (tail: string) => 'FR_HLV_AWA_RENT_TT_202708_' + 'Halvane_rentree_creator_cut_'.repeat(8) + tail;
  const names = [long('A'), long('B'), 'Twin', 'Twin'];
  expect(long('A').length).toBeGreaterThan(200);
  expect(long('A').slice(0, 199)).toBe(long('B').slice(0, 199));
  Object.assign(payload, { approvedAt: '2026-09-19T06:00:00Z', status: 'created_paused', needsContinuation: false });
  payload.targets = [{ id: 'tiktok', platform: 'tiktok_ads', accountId: '7990000000000000001', currency: 'EUR', formats: ['video'], steps: [
    { id: 'campaign', label: 'Campaign', tool: 'tiktok_create_campaign_advanced', phase: 'build', status: 'succeeded', arguments: { configuration: { campaign_name: 'TikTok fall' } }, result: { campaign_id: '1' } },
    { id: 'group', label: 'Ad group', tool: 'tiktok_create_adgroup', phase: 'build', status: 'succeeded', arguments: { configuration: { adgroup_name: 'France 18+' } }, result: { adgroup_id: '2' } },
    { id: 'ads', label: '4 ads in France 18+', tool: 'tiktok_create_ads', phase: 'build', status: 'succeeded', arguments: { configuration: { adgroup_id: ref('group', '/result/adgroup_id'), creatives: names.map(name => ({ ad_name: name, ad_format: 'SINGLE_VIDEO', video_id: 'v-1', ad_text: 'Run with us.' })) } },
      result: { ad_ids: ['222', '111', '333'], verification: { confirmed: true, entities: [{ ad_id: '222', ad_name: long('B') }, { ad_id: '111', ad_name: long('A') }, { ad_id: '333', ad_name: 'Twin' }] } } },
  ] }];
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload, media: MEDIA });
  const line = (i: number) => h.win().document.querySelector(`[data-row-key="tiktok/ads#/configuration/creatives/${i}"]`) as HTMLElement;
  expect(line(0).querySelector('.name')!.textContent).toBe(long('A').slice(0, 199) + '…');
  expect(line(0).querySelector('.state .id')!.textContent).toBe('ID 111');
  expect(line(1).querySelector('.state .id')!.textContent).toBe('ID 222');
  expect(line(2).querySelector('.state .id')).toBeNull();
  expect(line(3).querySelector('.state .id')).toBeNull();
});
it('marks none of the ads of a TikTok batch composed from a media plan as proposed: their copy is the plan\'s', async () => {
  const { doc, accounts, providerFacts } = boundFr();
  const campaign = translate(doc, providerFacts).campaigns.find(c => c.campaignKey === 'fr-tt-awa-rent-hlv')!;
  const ad = campaign.adSets[0].ads[0];
  campaign.adSets[0].ads = ['Run A', 'Run B', 'Run C'].map(name => ({ ...ad, name }));
  const composed = compose(doc, [campaign], accounts.filter(a => a.platform === 'tiktok_ads'), { planId: '00000000-0000-4000-8000-000000000001', version: 1, name: 'Halvane FA27' });
  const { launch } = await memoryStore(planSchema.parse(composed.proposals[0].plan) as LaunchPlan);
  const h = await mount({ caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, payload: launchView(launch), media: MEDIA });
  const ads = [...h.win().document.querySelectorAll('[data-row-key*="#/configuration/creatives/"]')] as HTMLElement[];
  expect(ads.map(r => r.getAttribute('data-row-key')!.split('#')[1])).toEqual(['/configuration/creatives/0', '/configuration/creatives/1', '/configuration/creatives/2']);
  for (const name of ['Run A', 'Run B', 'Run C']) expect(h.row(name).querySelector('.mark')).toBeNull();
});

describe('a second copy opened by an older tool list', () => {
  const by = (name: string) => ({ toolInfo: { id: 'call-1', tool: { name, inputSchema: { type: 'object' } } } });
  const line = (h: Awaited<ReturnType<typeof mount>>) => h.win().document.querySelector('#app > .k-follow') as HTMLElement | null;
  const quiet = (h: Awaited<ReturnType<typeof mount>>) => h.calls.filter(m => ['tools/call', 'ui/update-model-context', 'ui/message'].includes(m.method));

  it.each(['revise_campaign_launch', 'set_campaign_launch_destination', 'set_campaign_launch_activation', 'publish_campaign_launch', 'continue_campaign_launch', 'reconcile_campaign_launch_step', 'retry_campaign_launch_step', 'cancel_campaign_launch'])(
    'steps aside to one line when %s opened it, and reads, shares and calls nothing', async (tool) => {
      const payload = draft();
      Object.assign(payload, { approvedAt: '2026-09-19T06:31:00Z', status: 'in_progress', needsContinuation: true, background: true });
      const held = { structuredContent: { kind: 'getmcpads_launch_context', proposal: { id: payload.id }, selection: [{ key: 'meta/campaign' }] } };
      const h = await mount({ payload, caps: CHATGPT, hostInfo: { name: 'ChatGPT' }, hostContext: { ...by(tool), 'openai/modelContext': held } });
      const app = h.get('app');
      expect(app.classList.contains('k-followed')).toBe(true);
      expect(line(h)!.querySelector('.k-follow__name')!.textContent).toBe('Form Running fall launch');
      expect(line(h)!.querySelector('.k-follow__note')!.textContent).toBe('Shown in the card above');
      expect(line(h)!.querySelector('button')!.textContent).toBe('Show here');
      expect(h.get('title').textContent).toBe('');
      expect(h.get('targets').children).toHaveLength(0);
      for (let i = 0; i < 40; i++) await h.advance(60_000);
      const w = h.win(); w.document.dispatchEvent(new w.Event('visibilitychange'));
      await h.settle();
      expect(quiet(h)).toEqual([]);
      h.deliver({ id: 99, method: 'ui/resource-teardown', params: {} });
      await h.settle();
      expect(quiet(h)).toEqual([]);
    });

  it('waits for ui/initialize when the result comes first, so the copy never draws the proposal', async () => {
    const h = await mount({ payload: draft(), hostContext: by('publish_campaign_launch'), holdInit: true });
    expect(h.get('title').textContent).toBe('');
    expect(line(h)).toBeNull();
    await h.releaseInit();
    expect(line(h)!.textContent).toContain('Form Running fall launch');
    expect(h.get('title').textContent).toBe('');
    for (let i = 0; i < 20; i++) await h.advance(60_000);
    expect(quiet(h)).toEqual([]);
  });

  it('stays whole when the tool that opened it creates or reopens the launch, or when the host does not say', async () => {
    for (const hostContext of [by('prepare_campaign_launch'), by('open_campaign_launch'), by('duplicate_campaign_launch'), {}, { toolInfo: { tool: {} } }]) {
      const h = await mount({ payload: draft(), hostContext });
      expect(line(h), JSON.stringify(hostContext)).toBeNull();
      expect(h.get('app').classList.contains('k-followed')).toBe(false);
      expect(h.get('title').textContent).toBe('Form Running fall launch');
      await h.advance(20_000);
      expect(h.tools().map(t => t.params.name)).toEqual(['open_campaign_launch']);
    }
  });

  it('stays whole when the result came first and the tool creates the launch', async () => {
    const h = await mount({ payload: draft(), hostContext: by('prepare_campaign_launch'), holdInit: true });
    await h.releaseInit();
    expect(line(h)).toBeNull();
    expect(h.get('title').textContent).toBe('Form Running fall launch');
    await h.advance(20_000);
    expect(h.tools().map(t => t.params.name)).toEqual(['open_campaign_launch']);
  });

  it('shows the whole card on Show here, which then follows its launch as the real one', async () => {
    const h = await mount({ payload: draft(), hostContext: by('revise_campaign_launch') });
    await h.advance(60_000);
    expect(quiet(h)).toEqual([]);
    line(h)!.querySelector('button')!.click();
    await h.settle();
    expect(line(h)).toBeNull();
    expect(h.get('app').classList.contains('k-followed')).toBe(false);
    expect(h.get('title').textContent).toBe('Form Running fall launch');
    expect(h.get('publish').hidden).toBe(false);
    await h.advance(20_000);
    expect(h.tools().map(t => t.params.name)).toEqual(['open_campaign_launch']);
  });

  it('steps aside when the host names the tool only in a later context change', async () => {
    const h = await mount({ payload: draft() });
    expect(h.get('title').textContent).toBe('Form Running fall launch');
    h.deliver({ method: 'ui/notifications/host-context-changed', params: by('continue_campaign_launch') });
    await h.settle();
    expect(line(h)!.textContent).toContain('Form Running fall launch');
    const before = quiet(h).length;
    for (let i = 0; i < 20; i++) await h.advance(60_000);
    expect(quiet(h)).toHaveLength(before);
  });
});
