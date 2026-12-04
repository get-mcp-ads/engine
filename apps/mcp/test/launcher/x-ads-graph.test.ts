import { afterEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../../src/registry';
import { executeLaunch, launchView } from '../../src/launcher/engine';
import { planSchema } from '../../src/launcher/schema';
import { validatePlan } from '../../src/launcher/policy';
import { launchAdCount } from '../../src/launcher/ad-count';
import { amendSteps } from '../../src/launcher/amend';
import { memoryStore, png } from './fixtures';

const account = '9xdemo1abcd', user = '2990000000000000001';
const env = { LAUNCHER_MODE: 'production' };
const ref = (step: string, path: string, sample = '1') => ({ $ref: `${step}#${path}`, sample });
const mp4 = btoa('0000ftypisom' + 'x'.repeat(64));
const tools = collect('x_ads', { accessToken: 'TEST', allowedAccountIds: [account], scope: 'ads.read ads.write media.write offline.access' });
const call = async (name: string, args: any) => tools.find(t => t.name === name)!.handler(args) as any;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function graph(options: { videoCheck?: boolean } = {}) {
  const steps: any[] = [];
  const push = (id: string, tool: string, args: any, check = false) => steps.push({ id, label: id, tool: 'x_ads_' + tool, arguments: args, ...(check ? { phase: 'check', ready: { path: '/ready', equals: true } } : {}) });
  push('camp', 'create_campaign', { funding_instrument_id: 'fund1', name: 'ISO_X_CAROUSEL_TEST' });
  push('li', 'create_line_item', { campaign_id: ref('camp', '/data/id'), objective: 'WEBSITE_CLICKS', product_type: 'PROMOTED_TWEETS', placements: 'ALL_ON_TWITTER', goal: 'LINK_CLICKS', daily_budget_amount_local_micro: 1_000_000, start_time: '2027-01-01T08:00:00Z', end_time: '2027-01-07T08:00:00Z' });
  push('up_video', 'upload_media', { media_base64: { $asset: 'clip', field: 'bytesBase64' }, media_type: 'video/mp4' });
  if (options.videoCheck !== false) push('video_ready', 'get_media_upload_status', { media_id: ref('up_video', '/data/id', '123') }, true);
  push('lib_video', 'create_media_library_item', { media_key: ref('up_video', '/data/media_key', '13_1'), name: 'ISO clip', title: 'Get MCP Ads' });
  push('up_image', 'upload_media', { media_base64: { $asset: 'still', field: 'bytesBase64' }, media_type: 'image/png' });
  push('lib_image', 'create_media_library_item', { media_key: ref('up_image', '/data/media_key', '3_1'), name: 'ISO still' });
  push('card', 'create_card', { name: 'ISO carousel', components: [{ type: 'SWIPEABLE_MEDIA', media_keys: [ref('up_video', '/data/media_key', '13_1'), ref('up_image', '/data/media_key', '3_1')] }, { type: 'DETAILS', title: 'Get MCP Ads', destination: { type: 'WEBSITE', url: 'https://www.example.com' } }] });
  push('post_card', 'create_ad_post', { as_user_id: user, text: 'Carrousel Get MCP Ads', card_uri: ref('card', '/data/card_uri', 'card://1') });
  push('post_images', 'create_ad_post', { as_user_id: user, text: 'Deux images', media_keys: [ref('up_image', '/data/media_key', '3_1'), ref('up_image', '/data/media_key', '3_1')] });
  push('promo_card', 'promote_post', { line_item_id: ref('li', '/data/id'), tweet_ids: ref('post_card', '/data/id_str') });
  push('promo_images', 'promote_post', { line_item_id: ref('li', '/data/id'), tweet_ids: ref('post_images', '/data/id_str') });
  return planSchema.parse({ title: 'X carousel', brief: 'Paused X website carousel from raw media', assets: [{ id: 'clip', name: 'clip.mp4', mimeType: 'video/mp4', bytesBase64: mp4 }, { id: 'still', name: 'still.png', mimeType: 'image/png', bytesBase64: png }],
    targets: [{ id: 'x', platform: 'x_ads', accountId: account, currency: 'EUR', formats: ['carousel', 'image'], steps }] });
}

function simulatedX(options: { refuseLineItem?: boolean; rateLimit?: { tool: string; times: number; as: 'http' | 'problem'; headers?: Record<string, string> } } = {}) {
  const writes: { name: string; args: any }[] = [], media: string[] = [], refusedForRate: string[] = [];
  let statusPolls = 0, next = 100;
  vi.stubGlobal('fetch', vi.fn(async (raw: string, init: any) => {
    const url = new URL(raw);
    if (url.host === 'api.x.com') {
      if (init.method === 'GET') return Response.json({ data: { id: '123', media_key: '13_123', processing_info: { state: ++statusPolls === 1 ? 'in_progress' : 'succeeded' } } });
      const body = JSON.parse(init.body);
      media.push(url.pathname + (body.media_category ? `:${body.media_category}` : ''));
      if (url.pathname === '/2/media/upload') return Response.json({ data: { id: '456', media_key: '3_456' } });
      if (url.pathname.endsWith('/initialize')) return Response.json({ data: { id: '123', media_key: '13_123' } });
      if (url.pathname.endsWith('/append')) return Response.json({ data: { expires_at: 1 } });
      return Response.json({ data: { id: '123', media_key: '13_123', processing_info: { state: 'pending' } } });
    }
    const { params } = JSON.parse(init.body), name = params.name, args = params.arguments;
    const text = (v: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(v) }], ...(v && (v as any).errors ? { isError: true } : {}) } });
    if (name === 'create_line_item' && options.refuseLineItem) return text({ errors: [{ code: 'INVALID', message: 'All line items in video views and pre-roll views campaigns must use the same goal.', attribute: '' }], request: { params: args } });
    const limit = options.rateLimit;
    if (limit && name === limit.tool && refusedForRate.length < limit.times) {
      refusedForRate.push(args.media_key ?? name);
      if (limit.as === 'http') return new Response(null, { status: 429, headers: limit.headers });
      return Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ type: 'about:blank', title: 'Too Many Requests', detail: 'Too Many Requests', status: 429 }) }], isError: true } });
    }
    writes.push({ name, args });
    const id = 'e' + ++next;
    if (name === 'create_card') return text({ data: { id, card_uri: `card://${id}`, name: args.name } });
    if (name === 'create_ad_post') return text({ data: { id: 2116092669047013719, id_str: `21160926690470137${next}` } });
    if (name === 'create_media_library_item') return text({ data: { media_key: args.media_key } });
    if (name === 'promote_post') return text({ data: [{ id, line_item_id: args.line_item_id, tweet_id: args.tweet_ids }] });
    return text({ data: { id, entity_status: 'PAUSED' } });
  }));
  return { writes, media, refusedForRate };
}

describe('X Ads Launcher graph from raw media', () => {
  it('requires a readiness check after every video or GIF upload, bound to that exact upload', () => {
    expect(() => validatePlan(graph())).not.toThrow();
    expect(() => validatePlan(graph({ videoCheck: false }))).toThrow('x_ads_get_media_upload_status ready:true');
    expect(launchAdCount({ plan: graph(), steps: {} } as any)).toBe(2);
  });

  it('shows the carousel card through its post in native card order', () => {
    const group = (order: string[]) => ({ ...graph(), creativeGroups: [{ id: 'carousel', label: 'Carrousel Get MCP Ads', format: 'carousel' as const, media: order.map(assetId => ({ assetId, role: 'card' as const })), uses: [{ targetId: 'x', stepId: 'post_card' }] }] });
    expect(() => validatePlan(group(['clip', 'still']))).not.toThrow();
    expect(() => validatePlan(group(['still', 'clip']))).toThrow('carousel/Story order');
  });

  it('uploads, waits for processing, registers and builds paused ads with every generated reference', async () => {
    const x = simulatedX();
    const setup = await memoryStore(graph());
    let launch = await setup.store.approve(setup.launch);
    for (let i = 0; i < 10 && launchView(launch).status !== 'created_paused'; i++) launch = (await executeLaunch(launch, setup.store, call, env, async () => {})).launch;
    expect(launchView(launch).status).toBe('created_paused');
    expect(x.media).toEqual(['/2/media/upload/initialize:amplify_video', '/2/media/upload/123/append', '/2/media/upload/123/finalize', '/2/media/upload:tweet_image']);
    expect(launch.steps['x/video_ready'].status).toBe('succeeded');
    const by = (name: string) => x.writes.filter(w => w.name === name).map(w => w.args);
    expect(by('create_media_library_item').map(a => a.media_key)).toEqual(['13_123', '3_456']);
    expect(by('create_card')[0].components[0]).toEqual({ type: 'SWIPEABLE_MEDIA', media_keys: ['13_123', '3_456'] });
    const [cardPost, imagePost] = by('create_ad_post');
    expect(cardPost.card_uri).toMatch(/^card:\/\/e\d+$/);
    expect(imagePost.media_keys).toBe('3_456,3_456');
    expect(by('promote_post').map(a => a.line_item_id)).toEqual(['e102', 'e102']);
    expect(x.writes.every(w => w.args.account_id === account)).toBe(true);
    const before = x.writes.length;
    await executeLaunch(launch, setup.store, call, env, async () => {});
    expect(x.writes).toHaveLength(before);
  });

  it('blocks a step X refused with a validation error instead of holding an uncertain write', async () => {
    const x = simulatedX({ refuseLineItem: true });
    const setup = await memoryStore(graph());
    let launch = await setup.store.approve(setup.launch);
    for (let i = 0; i < 3; i++) launch = (await executeLaunch(launch, setup.store, call, env, async () => {})).launch;
    expect(launch.steps['x/li']).toMatchObject({ status: 'blocked', result: { applied: false, outcome: 'rejected', errors: [{ code: 'INVALID' }] } });
    expect(launch.steps['x/li'].error).toContain('same goal');
    expect(launchView(launch).status).toBe('needs_attention');
    expect(x.writes.map(w => w.name)).toEqual(['create_campaign']);
    expect(amendSteps(launch, launch.plan)['x/camp'].status).toBe('succeeded');
  });

  it.each([
    ['HTTP 429 with x-rate-limit-reset', { as: 'http' as const, headers: { 'x-rate-limit-reset': String(Date.parse('2026-10-30T16:59:30Z') / 1000) } }, '2026-10-30T16:59:30.000Z'],
    ['HTTP 429 with retry-after', { as: 'http' as const, headers: { 'retry-after': '90' } }, '2026-10-30T16:58:00.000Z'],
    ['problem details relayed by the Ads MCP, without headers', { as: 'problem' as const }, '2026-10-30T16:57:30.000Z'],
  ])('waits out a rate refusal (%s), then sends the same write once, never holding it unknown', async (_, limit, retryAt) => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-30T16:56:30Z'));
    const x = simulatedX({ rateLimit: { tool: 'create_media_library_item', times: 1, ...limit } });
    const setup = await memoryStore(graph());
    let launch = await setup.store.approve(setup.launch);
    for (let i = 0; i < 6; i++) launch = (await executeLaunch(launch, setup.store, call, env, async () => {})).launch;
    expect(launch.steps['x/lib_video']).toMatchObject({ status: 'waiting', retryAt });
    expect(launch.steps['x/lib_video'].error).toBe(`The platform asked us to slow down and applied nothing. Saved progress will resume after ${retryAt}.`);
    expect(launchView(launch)).toMatchObject({ status: 'in_progress', needsContinuation: true, nextRetryAt: retryAt });
    expect(x.refusedForRate).toEqual(['13_123']);
    const sent = x.writes.length;
    launch = (await executeLaunch(launch, setup.store, call, env, async () => {})).launch;
    expect(x.writes).toHaveLength(sent);
    vi.setSystemTime(new Date(Date.parse(retryAt) + 1000));
    for (let i = 0; i < 6 && launchView(launch).status !== 'created_paused'; i++) launch = (await executeLaunch(launch, setup.store, call, env, async () => {})).launch;
    expect(launchView(launch).status).toBe('created_paused');
    expect(x.writes.filter(w => w.name === 'create_media_library_item').map(w => w.args.media_key)).toEqual(['13_123', '3_456']);
    expect(x.refusedForRate).toHaveLength(1);
  });
});

describe('X rate refusals on every write', () => {
  const mcp = (body: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true } });
  const answers: Record<string, () => Response> = {
    'HTTP 429': () => new Response(null, { status: 429, headers: { 'retry-after': '30' } }),
    'problem details 429': () => mcp({ type: 'about:blank', title: 'Too Many Requests', detail: 'Too Many Requests', status: 429 }),
    'TOO_MANY_REQUESTS': () => mcp({ errors: [{ code: 'TOO_MANY_REQUESTS', message: 'Rate limit exceeded' }] }),
  };
  const writes: [string, Record<string, unknown>][] = [
    ['x_ads_create_campaign', { funding_instrument_id: 'fund1', name: 'ISO_X' }],
    ['x_ads_create_line_item', { campaign_id: 'c1', objective: 'WEBSITE_CLICKS', product_type: 'PROMOTED_TWEETS', placements: 'ALL_ON_TWITTER', goal: 'LINK_CLICKS', daily_budget_amount_local_micro: 1_000_000, start_time: '2027-01-01T08:00:00Z', end_time: '2027-01-07T08:00:00Z' }],
    ['x_ads_create_card', { name: 'ISO card', components: [{ type: 'MEDIA', media_key: '3_456' }, { type: 'DETAILS', title: 'Get MCP Ads', destination: { type: 'WEBSITE', url: 'https://www.example.com' } }] }],
    ['x_ads_create_ad_post', { as_user_id: user, text: 'Get MCP Ads' }],
    ['x_ads_promote_post', { line_item_id: 'l1', tweet_ids: '2116092669047013719' }],
    ['x_ads_create_media_library_item', { media_key: '3_456', name: 'ISO still' }],
    ['x_ads_rename_campaign', { campaign_id: 'c1', name: 'ISO renamed' }],
  ];
  it.each(writes.flatMap(([tool, args]) => Object.keys(answers).map(answer => [tool, answer, args] as const)))('%s refused with %s applied nothing and can be sent again after the delay', async (tool, answer, args) => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-30T16:56:30Z'));
    vi.stubGlobal('fetch', vi.fn(async () => answers[answer]()));
    const result = await call(tool, { account_id: account, ...args, confirm: true });
    const retryAt = answer === 'HTTP 429' ? '2026-10-30T16:57:00.000Z' : '2026-10-30T16:57:30.000Z';
    expect(result).toMatchObject({ isError: true, _meta: { providerNotApplied: 'rate_limited', providerRetryAt: retryAt } });
    expect(JSON.parse(result.content[0].text)).toMatchObject({ applied: false, outcome: 'rate_limited', retryAt });
  });
  it('keeps an envelope mixing a rate code with another error, and a refused later media segment, uncertain', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => mcp({ errors: [{ code: 'TOO_MANY_REQUESTS' }, { code: 'INVALID', message: 'Bad goal' }] })));
    const mixed = await call('x_ads_create_campaign', { account_id: account, funding_instrument_id: 'fund1', name: 'ISO_X', confirm: true });
    expect(mixed._meta).toBeUndefined();
    expect(JSON.parse(mixed.content[0].text).outcome).toBeUndefined();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': '20' } })));
    const image = await call('x_ads_upload_media', { account_id: account, media_base64: png, media_type: 'image/png', confirm: true });
    expect(image._meta).toMatchObject({ providerNotApplied: 'rate_limited' });
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => raw.endsWith('/initialize') ? Response.json({ data: { id: '123', media_key: '13_123' } }) : new Response(null, { status: 429 })));
    const video = await call('x_ads_upload_media', { account_id: account, media_base64: mp4, media_type: 'video/mp4', confirm: true });
    expect(video._meta).toBeUndefined();
    expect(JSON.parse(video.content[0].text)).toMatchObject({ applied: false, phase: 'append', partialUploadMayExist: true });
  });
});
