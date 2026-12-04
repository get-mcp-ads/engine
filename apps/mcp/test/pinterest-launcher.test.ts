import { afterEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { encryptToken } from '../src/crypto';
import { pinterestEffectiveGroup, validatePinterestGroupBudget, validatePinterestSettings, validatePinterestPerformanceSettings } from '../src/pinterest-settings';
import { launchContract, validateContract } from '../src/launcher/contract';
import { validatePlan, pinterestStandardTestAllowed } from '../src/launcher/policy';
import { planSchema } from '../src/launcher/schema';
import { launchAdCount } from '../src/launcher/jobs';
import { reconcileStep } from '../src/launcher/reconcile';
import { memoryStore, png, ref } from './launcher/fixtures';
import { executeLaunch } from '../src/launcher/engine';

const config = { accessToken: 'private-token', environment: 'production', logLevel: 'error', orgId: 'org', jobSigningKey: 'ab'.repeat(32), mediaOrigin: 'https://media.example.com/mcp' } as const;
async function call(tool: string, args: Record<string, unknown>, cfg = config) {
  const result = await collect('pinterest_ads', cfg).find(t => t.name === tool)!.handler({ adAccountId: '123', ...args }) as any;
  return { ...JSON.parse(result.content[0].text), isError: result.isError };
}
const sourceUrl = async (overrides = {}) => 'https://media.example.com/launcher-media/' + await encryptToken(JSON.stringify({ purpose: 'launcher-media', orgId: 'org', id: 'launch', revision: 1, workspaceId: 'workspace', assetId: 'video', expires: Date.now() + 600000, ...overrides }), config.jobSigningKey);
const group = { name: 'France', billable_event: 'CLICKTHROUGH', targeting_spec: { LOCATION: ['FR'], LOCALE: ['fr'] }, start_time: 1800000000 };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Pinterest settings and paused native writes', () => {
  it('verifies inherited CBO dates only against the exact parent, rejecting conflicting group dates', () => {
    const parent = { id: '200', is_campaign_budget_optimization: true, start_time: 1800000000, end_time: 1800001000 };
    const nativeGroup = { id: '300', campaign_id: '200', budget_type: 'CBO_ADGROUP', start_time: null, end_time: null };
    expect(pinterestEffectiveGroup(nativeGroup, parent)).toMatchObject({ start_time: parent.start_time, end_time: parent.end_time });
    expect(pinterestEffectiveGroup(nativeGroup, { ...parent, id: '999' })).toEqual(nativeGroup);
    expect(() => validatePinterestGroupBudget({ end_time: 1800000500 }, parent, true)).toThrow('overrides');
  });
  it.each([
    { dailyBudget: 20 }, { lifetimeBudget: 20, configuration: { end_time: 1800000500 } },
    { configuration: { daily_spend_cap: 20000000 } },
    { configuration: { is_campaign_budget_optimization: false } },
    { dailyBudget: 20, configuration: { is_performance_plus: true, is_flexible_daily_budgets: true, start_time: 1800000000 } },
  ])('previews budget mode %j without mutating', async args => {
    const network = vi.fn(); vi.stubGlobal('fetch', network);
    const result = await call('pinterest_create_campaign', { name: 'QA', objective: 'CONSIDERATION', ...args });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result.payload.status).toBe('PAUSED'); expect(network).not.toHaveBeenCalled();
  });
  it.each([
    { daily_spend_cap: 20000000, lifetime_spend_cap: 20000000 },
    { daily_spend_cap: 1.5 }, { daily_spend_cap: -1 }, { lifetime_spend_cap: 20000000 },
    { start_time: 1800000000000, daily_spend_cap: 20000000 },
    { start_time: 1800000000, end_time: 1799999999, daily_spend_cap: 20000000 },
    { is_performance_plus: true, is_automated_campaign: true, start_time: 1800000000, daily_spend_cap: 20000000, is_flexible_daily_budgets: true },
    { is_performance_plus: true, daily_spend_cap: 20000000, is_flexible_daily_budgets: true },
    { is_performance_plus: true, start_time: 1800000000, daily_spend_cap: 20000000 },
  ])('rejects unsafe campaign settings %j before network', async configuration => {
    const network = vi.fn(); vi.stubGlobal('fetch', network);
    expect((await call('pinterest_create_campaign', { name: 'QA', objective: 'CONSIDERATION', configuration, confirm: true })).isError).toBe(true);
    expect(network).not.toHaveBeenCalled();
  });
  it.each([
    { GENDER: ['male'], MINIMUM_AGE: '18', MAXIMUM_AGE: '24' },
    { GENDER: ['female'], MINIMUM_AGE: '25', MAXIMUM_AGE: '44' },
    { MINIMUM_AGE: '45', MAXIMUM_AGE: '65+' },
    { AGE_BUCKET: ['25-34'], AUDIENCE_INCLUDE: ['987'], AUDIENCE_EXCLUDE: ['986'] },
    { INTEREST: ['123'], APPTYPE: ['iphone', 'ipad'] },
  ])('preserves targeting %j and pause', async extra => {
    const configuration = { ...group, targeting_spec: { ...group.targeting_spec, ...extra } };
    const result = await call('pinterest_create_adgroup', { campaignId: '200', configuration });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result.payload).toMatchObject({ ...configuration, status: 'PAUSED' });
  });
  it.each([
    { MINIMUM_AGE: '18' }, { MAXIMUM_AGE: '65+' }, { MINIMUM_AGE: '40', MAXIMUM_AGE: '25' },
    { MINIMUM_AGE: '17', MAXIMUM_AGE: '24' }, { MINIMUM_AGE: '65+', MAXIMUM_AGE: '65+' },
    { MINIMUM_AGE: '18', MAXIMUM_AGE: '24', AGE_BUCKET: ['18-24'] },
    { LOCALE: ['fr_FR'] }, { AUDIENCE_INCLUDE: ['123'], AUDIENCE_EXCLUDE: ['123'] },
    { LOCATION: ['FR'], LOCATION_EXCLUDE: ['FR'] },
  ])('rejects incompatible targeting %j', targeting_spec => {
    expect(() => validatePinterestSettings('adgroup', { targeting_spec })).toThrow();
  });
  it('checks the merged schedule and CBO ownership on generic updates', async () => {
    const fetcher = vi.fn(async (url: string, _options?: RequestInit) => Response.json(url.endsWith('/campaigns/200') ? { id: '200', is_campaign_budget_optimization: true } : { id: '300', campaign_id: '200', start_time: 1800000000 }));
    vi.stubGlobal('fetch', fetcher);
    for (const configuration of [{ end_time: 1799999999 }, { budget_in_micro_currency: 20000000, budget_type: 'DAILY' }]) {
      expect((await call('pinterest_update_adgroup_configuration', { adGroupId: '300', configuration, confirm: true })).isError).toBe(true);
    }
    expect(fetcher.mock.calls.every(([, options]) => !(options as any)?.method || (options as any)?.method === 'GET')).toBe(true);
  });
  it('creates only ad-only Pins without requiring a board and waits for processed video', async () => {
    const image = await call('pinterest_create_pin', { configuration: { is_removable: true, media_source: { source_type: 'image_url', url: 'https://cdn.example.com/image.png', is_standard: true } } });
    expect(image.isError, JSON.stringify(image)).not.toBe(true);
    const fetcher = vi.fn(async () => Response.json({ id: '123', status: 'processing' })); vi.stubGlobal('fetch', fetcher);
    const video = await call('pinterest_create_pin', { configuration: { is_removable: true, media_source: { source_type: 'video_id', media_id: '400', cover_image_url: 'https://cdn.example.com/image.png' } }, confirm: true });
    expect(video.error).toContain('not ready'); expect(fetcher.mock.calls).toHaveLength(2);
  });
  it('preserves the acknowledged ID when native readback differs or fails', async () => {
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => Response.json(options?.method === 'POST' ? { items: [{ data: { id: '200' } }] } : { id: '200', status: 'ACTIVE' }));
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_campaign', { name: 'QA', objective: 'CONSIDERATION', dailyBudget: 20, confirm: true });
    expect(result).toMatchObject({ applied: true, result: { items: [{ data: { id: '200' } }] }, verification: { confirmed: false } });
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });
  it.each(['image', 'video'])('previews a collection with an explicit %s hero and forces PAUSED', async () => {
    const result = await call('pinterest_create_collection_ad', { adGroupId: '300', productGroupId: '500', heroPinId: '400', configuration: { status: 'ACTIVE' } });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result.payload.product_group_promotion[0]).toMatchObject({ status: 'PAUSED', creative_type: 'COLLECTION', collections_hero_pin_id: '400', catalog_product_group_id: '500' });
  });
  it('checks the collection hero and reads back the acknowledged promotion before reporting success', async () => {
    const promotion = { id: '600', ad_group_id: '300', catalog_product_group_id: '500', collections_hero_pin_id: '400', creative_type: 'COLLECTION', status: 'PAUSED' };
    const fetcher = vi.fn(async (url: string, options?: RequestInit) => Response.json(options?.method === 'POST' ? { items: [{ data: { id: '600' } }] } : url.endsWith('/product_group_promotions/600') ? promotion : { id: '123' }));
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_collection_ad', { adGroupId: '300', productGroupId: '500', heroPinId: '400', configuration: {}, confirm: true });
    expect(result).toMatchObject({ applied: true, verification: { confirmed: true, id: '600' } });
    expect(fetcher.mock.calls.at(-1)?.[0]).toContain('/ad_accounts/123/product_group_promotions/600');
  });
  it('explains a Trial permission refusal without suggesting repeated reconnections', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, options?: RequestInit) => options?.method === 'POST' ? Response.json({ message: 'Apps with Trial access may not create Pins in production' }, { status: 403 }) : Response.json({ id: '123' })));
    const result = await call('pinterest_create_pin', { configuration: { is_removable: true, media_source: { source_type: 'image_url', url: 'https://cdn.example.com/image.png' } }, confirm: true });
    expect(result).toMatchObject({ isError: true, humanActionRequired: true, retrySafe: false });
    expect(result.nextAction).toContain('same Trial app');
  });
  it('distinguishes a read-only Standard token from an application access-tier refusal', async () => {
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => options?.method === 'POST'
      ? Response.json({ message: "Missing ['boards:write', 'pins:write']" }, { status: 401 })
      : Response.json({ id: '123' }));
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_pin', { configuration: { is_removable: true, media_source: { source_type: 'image_url', url: 'https://cdn.example.com/image.png' } }, confirm: true });
    expect(result).toMatchObject({ isError: true, applied: false, humanActionRequired: true, retrySafe: false });
    expect(result.nextAction).toContain('OAuth with the missing write scopes');
    expect(result.nextAction).not.toContain('approve Standard access');
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });
});

describe('Pinterest recette ISO, 30 October 2026', () => {
  it.each(['VIDEO_COMPLETION', 'LEADS', 'APP_INSTALL', 'CTV_CONSIDERATION', 'SALES'])('previews a %s campaign the v5 documentation lists', async objective => {
    const network = vi.fn(); vi.stubGlobal('fetch', network);
    const result = await call('pinterest_create_campaign', { name: 'QA', objective, dailyBudget: 1 });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result.payload).toMatchObject({ objective_type: objective, status: 'PAUSED' }); expect(network).not.toHaveBeenCalled();
  });
  it.each(['VIDEO_VIEW', 'WEB_SESSIONS'])('no longer offers the deprecated %s objective', async objective => {
    expect((await call('pinterest_create_campaign', { name: 'QA', objective, dailyBudget: 1 })).isError).toBe(true);
  });
  it('validates a LEADS campaign step before approval, like SALES', () => {
    const p = pinterestPlan(1); (p.targets[0].steps[0].arguments as any).objective = 'LEADS';
    expect(() => validatePlan(p)).not.toThrow();
  });
  it('reports a 4xx answer to the mutation as a conclusive refusal, not an unknown outcome', async () => {
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => options?.method === 'POST'
      ? Response.json({ code: 403, message: 'Your app does not have access to create Pins in this format' }, { status: 403 })
      : Response.json({ id: '123' }));
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_pin', { configuration: { is_removable: true, media_source: { source_type: 'image_url', url: 'https://cdn.example.com/image.png', is_standard: false } }, confirm: true });
    expect(result).toMatchObject({ isError: true, applied: false, outcome: 'rejected', retrySafe: false });
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });
  it('keeps a 5xx answer to the mutation unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, options?: RequestInit) => options?.method === 'POST' ? Response.json({ message: 'Internal' }, { status: 500 }) : Response.json({ id: '123' })));
    const result = await call('pinterest_create_pin', { configuration: { is_removable: true, media_source: { source_type: 'image_url', url: 'https://cdn.example.com/image.png' } }, confirm: true });
    expect(result).toMatchObject({ isError: true, outcome: 'unknown' });
  });
  it('waits for a fresh video Pin to be transcoded before its single ad POST (2945)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      let pinReads = 0;
      const ad = { id: '600', ad_group_id: '300', pin_id: '400', name: 'Video', creative_type: 'VIDEO', status: 'PAUSED' };
      const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === 'POST') return Response.json({ items: [{ data: { id: '600' } }] });
        if (url.includes('/pins/400')) return Response.json({ id: '400', media: { media_type: 'video', duration: ++pinReads < 3 ? null : 10000 } });
        if (url.includes('/ads/600')) return Response.json(ad);
        return Response.json(url.includes('/ad_groups/300') ? { id: '300', campaign_id: '200' } : { id: url.includes('/campaigns/200') ? '200' : '123' });
      });
      vi.stubGlobal('fetch', fetcher);
      const pending = call('pinterest_create_ad', { adGroupId: '300', pinId: '400', configuration: { name: 'Video', creative_type: 'VIDEO' }, confirm: true });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await pending).toMatchObject({ applied: true, verification: { confirmed: true, id: '600' } });
      expect(pinReads).toBe(3);
      const posts = fetcher.mock.calls.map(([url, options], i) => ({ url, i, post: options?.method === 'POST' }));
      expect(posts.filter(c => c.post)).toHaveLength(1);
      expect(posts.findIndex(c => c.post)).toBeGreaterThan(Math.max(...posts.filter(c => c.url.includes('/pins/400')).map(c => c.i)));
    } finally { vi.useRealTimers(); }
  });
  it('reviews a video creative with its own cover still, not as a second variant', () => {
    const media = (id: string, mimeType: string) => ({ id, name: id, mimeType, mediaId: crypto.randomUUID() });
    const plan = (groupMedia: unknown[]) => planSchema.parse({ title: 'Video', brief: 'Paused.', assets: [media('clip', 'video/mp4'), media('still', 'image/jpeg')],
      creativeGroups: [{ id: 'video', label: 'Video', format: 'video', media: groupMedia, uses: [{ targetId: 'pinterest', stepId: 'ad' }] }],
      targets: [{ id: 'pinterest', platform: 'pinterest_ads', accountId: '123', currency: 'EUR', formats: ['video'], steps: [
        { id: 'prep', label: 'Prepare', tool: 'pinterest_prepare_video_upload', arguments: { sourceUrl: { $asset: 'clip', field: 'url' } } },
        { id: 'up', label: 'Upload', tool: 'pinterest_upload_video', arguments: { sourceUrl: { $asset: 'clip', field: 'url' }, uploadReceipt: ref('prep', '/result/uploadReceipt') } },
        { id: 'ready', label: 'Ready', tool: 'pinterest_get_video_upload', phase: 'check', ready: { path: '/ready', equals: true }, arguments: { uploadReceipt: ref('prep', '/result/uploadReceipt') } },
        { id: 'pin', label: 'Pin', tool: 'pinterest_create_pin', arguments: { configuration: { is_removable: true, media_source: { source_type: 'video_id', media_id: ref('prep', '/result/mediaId'), cover_image_url: { $asset: 'still', field: 'url' } } } } },
        { id: 'ad', label: 'Ad', tool: 'pinterest_create_ad', arguments: { adGroupId: '300', pinId: ref('pin', '/result/id'), configuration: { name: 'Video', creative_type: 'VIDEO' } } },
      ] }] });
    expect(() => validatePlan(plan([{ assetId: 'clip', role: 'variant' }, { assetId: 'still', role: 'cover' }]))).not.toThrow();
    expect(() => validatePlan(plan([{ assetId: 'clip', role: 'variant' }]))).toThrow('preview media differs');
    expect(() => validatePlan(plan([{ assetId: 'clip', role: 'variant' }, { assetId: 'still', role: 'variant' }]))).toThrow('matching media variants');
    expect(() => validatePlan(plan([{ assetId: 'still', role: 'cover' }]))).toThrow('matching media variants');
  });
  it('previews ad-group keywords of every match type without calling Pinterest', async () => {
    const network = vi.fn(); vi.stubGlobal('fetch', network);
    const keywords = ['BROAD', 'PHRASE', 'EXACT', 'EXACT_NEGATIVE', 'PHRASE_NEGATIVE'].map((matchType, i) => ({ value: `mcp ads ${i}`, matchType }));
    const result = await call('pinterest_create_keywords', { level: 'ad_group', adGroupId: '300', keywords });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result).toMatchObject({ applied: false, path: '/ad_accounts/123/keywords', payload: { parent_id: '300' } });
    expect(result.payload.keywords).toEqual(keywords.map(k => ({ value: k.value, match_type: k.matchType })));
    expect(network).not.toHaveBeenCalled();
  });
  it.each([
    [{ level: 'campaign', campaignId: '200', keywords: [{ value: 'ads', matchType: 'BROAD' }] }, 'only exclude'],
    [{ level: 'ad_account', keywords: [{ value: 'ads', matchType: 'EXACT' }] }, 'only exclude'],
    [{ level: 'ad_group', campaignId: '200', keywords: [{ value: 'ads', matchType: 'BROAD' }] }, 'exactly the parent'],
    [{ level: 'ad_group', adGroupId: '300', keywords: [{ value: 'Ads', matchType: 'EXACT' }, { value: 'ads', matchType: 'EXACT' }] }, 'only once'],
  ])('refuses keywords Pinterest would not accept %#', async (args, message) => {
    const network = vi.fn(); vi.stubGlobal('fetch', network);
    expect(await call('pinterest_create_keywords', { ...args, confirm: true })).toMatchObject({ isError: true, error: expect.stringContaining(message) });
    expect(network).not.toHaveBeenCalled();
  });
  it('creates campaign negatives once and confirms them in the parent list', async () => {
    const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === 'POST') return Response.json({ keywords: [{ id: '900', parent_id: '200', value: 'free', match_type: 'PHRASE_NEGATIVE', archived: false }], errors: [] });
      if (url.includes('/keywords')) return Response.json({ items: [{ id: '900', parent_id: '200', value: 'free', match_type: 'PHRASE_NEGATIVE', archived: false }], bookmark: null });
      return Response.json({ id: url.includes('/campaigns/200') ? '200' : '123' });
    });
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_keywords', { level: 'campaign', campaignId: '200', keywords: [{ value: 'free', matchType: 'PHRASE_NEGATIVE' }], confirm: true });
    expect(result).toMatchObject({ applied: true, verification: { confirmed: true, ids: ['900'] } });
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('campaign_id=200'))).toBe(true);
  });
  it('keeps per-item keyword errors as a refusal, partial when some were created', async () => {
    const reply = (created: unknown[]) => vi.fn(async (_url: string, options?: RequestInit) => options?.method === 'POST'
      ? Response.json({ keywords: created, errors: [{ data: { value: 'x', match_type: 'EXACT' }, error_messages: ['Advertisers and Campaigns only accept excluded targeting attributes.'] }] })
      : Response.json({ id: '300' }));
    vi.stubGlobal('fetch', reply([]));
    expect(await call('pinterest_create_keywords', { level: 'ad_group', adGroupId: '300', keywords: [{ value: 'x', matchType: 'EXACT' }], confirm: true })).toMatchObject({ isError: true, applied: false, outcome: 'rejected' });
    vi.stubGlobal('fetch', reply([{ id: '901', value: 'y', match_type: 'BROAD' }]));
    expect(await call('pinterest_create_keywords', { level: 'ad_group', adGroupId: '300', keywords: [{ value: 'x', matchType: 'EXACT' }, { value: 'y', matchType: 'BROAD' }], confirm: true })).toMatchObject({ isError: true, outcome: 'partial' });
  });
  it('binds keywords to the ad group created earlier in the same launch', () => {
    const p = pinterestPlan(1);
    p.targets[0].steps.splice(2, 0, { id: 'keywords', label: 'Keywords', tool: 'pinterest_create_keywords', phase: 'build', arguments: { level: 'ad_group', adGroupId: ref('group', '/result/items/0/data/id'), keywords: [{ value: 'agence media', matchType: 'PHRASE' }, { value: 'free', matchType: 'EXACT_NEGATIVE' }] } });
    expect(() => validatePlan(p)).not.toThrow();
  });
  it('applies the declared defaults when a read tool is called with raw arguments', async () => {
    const fetcher = vi.fn(async () => Response.json({ items: [] })); vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_get_conversion_setup', {});
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(result.surfaces).toEqual(['CONVERSION_TAGS', 'OCPM_ELIGIBLE', 'PAGE_VISIT', 'EVENT_QUALITY_SCORE', 'ADVERTISER_DEFINED_EVENTS']);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/conversion_tags'))).toBe(true);
  });
});

describe('Pinterest streaming video bridge', () => {
  function provider(size = 24) {
    const bytes = new Uint8Array(size); bytes.set(new TextEncoder().encode('....ftypisom'), 0);
    let uploaded = new Uint8Array();
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://media.example.com')) return new Response(init?.method === 'HEAD' ? null : bytes, { headers: { 'content-type': 'video/mp4', 'content-length': String(size) } });
      if (url.includes('s3-accelerate.amazonaws.com')) {
        expect(new Headers(init?.headers).get('authorization')).toBe(null);
        expect(init?.redirect).toBe('manual'); expect(init?.body).toBeInstanceOf(ReadableStream);
        uploaded = new Uint8Array(await new Response(init?.body).arrayBuffer());
        expect(uploaded.byteLength).toBe(Number(new Headers(init?.headers).get('content-length')));
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/media') && init?.method === 'POST') return Response.json({ media_id: '800', upload_url: 'https://pinterest-media-upload.s3-accelerate.amazonaws.com/', upload_parameters: { key: 'test', policy: 'private-policy' } });
      if (url.endsWith('/media/800')) return Response.json({ media_id: '800', status: 'succeeded' });
      return Response.json({ id: '123' });
    });
    vi.stubGlobal('fetch', fetcher); return { fetcher, bytes, uploaded: () => uploaded };
  }
  it('streams exactly the frozen bytes, hides native credentials and separately proves readiness', async () => {
    const p = provider(), source = await sourceUrl();
    const prepared = await call('pinterest_prepare_video_upload', { sourceUrl: source, confirm: true });
    expect(prepared.isError, JSON.stringify(prepared)).not.toBe(true); expect(JSON.stringify(prepared)).not.toContain('private-policy');
    const uploadReceipt = prepared.result.uploadReceipt;
    const uploaded = await call('pinterest_upload_video', { sourceUrl: source, uploadReceipt, confirm: true });
    expect(uploaded).toMatchObject({ applied: true, ready: false, result: { mediaId: '800', byteLength: 24 } });
    expect(new TextDecoder().decode(p.uploaded())).toContain('ftypisom');
    expect(await call('pinterest_get_video_upload', { uploadReceipt })).toMatchObject({ ready: true, mediaId: '800' });
    expect(p.fetcher.mock.calls.filter(([url, init]) => url.endsWith('/media') && init?.method === 'POST')).toHaveLength(1);
  });
  it.each([{ orgId: 'foreign' }, { expires: 1 }])('rejects foreign/expired media %j before any request', async overrides => {
    const p = provider();
    expect((await call('pinterest_prepare_video_upload', { sourceUrl: await sourceUrl(overrides), confirm: true })).isError).toBe(true);
    expect(p.fetcher).not.toHaveBeenCalled();
  });
  it('rejects arbitrary URLs, oversized video and receipts from another account', async () => {
    const p = provider();
    for (const sourceUrl of ['https://127.0.0.1/video.mp4', 'https://attacker.example/video', 'https://media.example.com/other']) {
      expect((await call('pinterest_prepare_video_upload', { sourceUrl, confirm: true })).isError).toBe(true);
    }
    expect(p.fetcher).not.toHaveBeenCalled();
    const source = await sourceUrl(), prepared = await call('pinterest_prepare_video_upload', { sourceUrl: source, confirm: true });
    p.fetcher.mockClear();
    expect((await call('pinterest_upload_video', { adAccountId: '999', sourceUrl: source, uploadReceipt: prepared.result.uploadReceipt, confirm: true })).isError).toBe(true);
    expect(p.fetcher).not.toHaveBeenCalled();
    p.fetcher.mockImplementation(async () => new Response(null, { headers: { 'content-type': 'video/mp4', 'content-length': String(501 * 1024 * 1024) } }));
    expect((await call('pinterest_prepare_video_upload', { sourceUrl: source, confirm: true })).error).toContain('500 MB');
    expect(p.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([[500_000_000, false], [500_000_001, true]])('enforces the shared plan file limit at exactly %i bytes', async (size, rejected) => {
    const p = provider(), original = p.fetcher.getMockImplementation()!;
    p.fetcher.mockImplementation(async (url, init) => init?.method === 'HEAD' ? new Response(null, { headers: { 'content-type': 'video/mp4', 'content-length': String(size) } }) : original(url, init));
    const result = await call('pinterest_prepare_video_upload', { sourceUrl: await sourceUrl(), confirm: true });
    expect(Boolean(result.isError)).toBe(rejected);
    expect(p.fetcher.mock.calls.filter(([url, init]) => url.endsWith('/media') && init?.method === 'POST')).toHaveLength(rejected ? 0 : 1);
  });
  it('does not reuse the receipt for a different creative', async () => {
    const p = provider(), source = await sourceUrl(), prepared = await call('pinterest_prepare_video_upload', { sourceUrl: source, confirm: true });
    p.fetcher.mockClear();
    expect((await call('pinterest_upload_video', { sourceUrl: await sourceUrl({ assetId: 'other' }), uploadReceipt: prepared.result.uploadReceipt, confirm: true })).error).toContain('differs');
    expect(p.fetcher).not.toHaveBeenCalled();
  });
  it('still permits reading processing status after the upload receipt expires, never another upload', async () => {
    provider(); const source = await sourceUrl(), prepared = await call('pinterest_prepare_video_upload', { sourceUrl: source, confirm: true });
    const current = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(current + 2 * 3600000);
    expect(await call('pinterest_get_video_upload', { uploadReceipt: prepared.result.uploadReceipt })).toMatchObject({ ready: true });
    expect((await call('pinterest_upload_video', { sourceUrl: source, uploadReceipt: prepared.result.uploadReceipt, confirm: true })).error).toContain('expired');
  });
  it.each(['redirect', 'truncated', 'oversized'])('stops a %s frozen transfer without accepting it or following another destination', async failure => {
    const p = provider(), source = await sourceUrl(), prepared = await call('pinterest_prepare_video_upload', { sourceUrl: source, confirm: true });
    const initialFetch = p.fetcher.getMockImplementation()!;
    p.fetcher.mockImplementation(async (url, init) => url.startsWith('https://media.example.com') ? failure === 'redirect'
      ? new Response(null, { status: 302, headers: { location: 'https://untrusted.example/video.mp4' } })
      : new Response(new Uint8Array(failure === 'truncated' ? 12 : 25), { headers: { 'content-type': 'video/mp4', 'content-length': '24' } }) : initialFetch(url, init));
    expect((await call('pinterest_upload_video', { sourceUrl: source, uploadReceipt: prepared.result.uploadReceipt, confirm: true })).isError).toBe(true);
    expect(p.fetcher.mock.calls.some(([url]) => url.includes('untrusted.example'))).toBe(false);
    expect(p.fetcher.mock.calls.filter(([url, init]) => url.endsWith('/media') && init?.method === 'POST')).toHaveLength(1);
  });
});

function pinterestPlan(count = 2) {
  return planSchema.parse({ title: 'Pinterest QA bulk', brief: 'France/French. 20 EUR/day maximum. Everything paused.', assets: [{ id: 'hero', name: 'QA.png', mimeType: 'image/png', bytesBase64: png }], requirements: { dailyBudget: { currency: 'EUR', maximum: 20 }, fields: [] }, targets: [{ id: 'pinterest', platform: 'pinterest_ads', accountId: '123', currency: 'EUR', formats: ['image'], steps: [
    { id: 'campaign', label: 'Campaign', tool: 'pinterest_create_campaign', arguments: { name: 'QA', objective: 'CONSIDERATION', configuration: { daily_spend_cap: 20000000 } } },
    { id: 'group', label: 'Group', tool: 'pinterest_create_adgroup', arguments: { campaignId: ref('campaign', '/result/items/0/data/id'), configuration: structuredClone(group) } },
    ...Array.from({ length: count }, (_, i) => [
      { id: `pin_${i}`, label: `Image ${i}`, tool: 'pinterest_create_pin', arguments: { configuration: { is_removable: true, title: `QA ${i}`, media_source: { source_type: 'image_base64', content_type: 'image/png', data: { $asset: 'hero', field: 'bytesBase64' } } } } },
      { id: `ad_${i}`, label: `Ad ${i}`, tool: 'pinterest_create_ad', arguments: { adGroupId: ref('group', '/result/items/0/data/id'), pinId: ref(`pin_${i}`), configuration: { name: `QA ${i}`, creative_type: 'REGULAR' } } },
    ]).flat(),
  ] }] });
}
describe('Pinterest bulk approval and recovery', () => {
  function performancePlan() {
    const p = pinterestPlan(1);
    Object.assign(p.targets[0].steps[0].arguments.configuration as object, { is_performance_plus: true, is_flexible_daily_budgets: true, start_time: 1800000000 });
    p.targets[0].steps[1].arguments.configuration = { name: 'Performance France', billable_event: 'CLICKTHROUGH', bid_strategy_type: 'AUTOMATIC_BID', targeting_spec: { LOCATION: ['FR'] } };
    p.targets[0].steps[1].arguments.performancePlusUnderPausedCampaign = true;
    return p;
  }
  it('previews the explicit paused-campaign exception with three standard creative types', () => {
    for (const creative_type of ['REGULAR', 'VIDEO', 'CAROUSEL']) {
      const p = performancePlan(); (p.targets[0].steps[3].arguments.configuration as any).creative_type = creative_type;
      expect(() => validatePlan(p)).not.toThrow();
      expect(launchContract(p).delivery).toContain('groups ACTIVE');
      expect(launchContract(p).facts).toContainEqual(expect.objectContaining({ category: 'delivery', value: true }));
    }
  });
  it('requires explicit approval for the Performance+ group exception and disallows activation in that proposal', () => {
    const p = performancePlan(); delete p.targets[0].steps[1].arguments.performancePlusUnderPausedCampaign;
    expect(() => validatePlan(p)).toThrow('explicit approval');
    p.targets[0].steps[1].arguments.performancePlusUnderPausedCampaign = true; p.activate = true;
    p.targets[0].steps.push({ id: 'activate', label: 'Activate campaign', phase: 'activate', tool: 'pinterest_update_campaign_status', arguments: { campaignId: ref('campaign', '/result/items/0/data/id'), status: 'ACTIVE' } });
    expect(() => validatePlan(p)).toThrow('cannot be combined');
  });
  it.each([{ is_performance_plus: true, status: 'ACTIVE' }, { is_performance_plus: false, status: 'PAUSED' }])('never uses the exception on an ineligible parent %j', parent => {
    return (async () => {
      const fetcher = vi.fn(async () => Response.json({ id: '200', ...parent, is_campaign_budget_optimization: true })); vi.stubGlobal('fetch', fetcher);
      const result = await call('pinterest_create_adgroup', { campaignId: '200', configuration: performancePlan().targets[0].steps[1].arguments.configuration, performancePlusUnderPausedCampaign: true, confirm: true });
      expect(result).toMatchObject({ isError: true, error: expect.stringContaining('existing PAUSED Performance+') });
      expect(fetcher.mock.calls.every(([, opts]: any) => !opts?.method || opts.method === 'GET')).toBe(true);
    })();
  });
  it('reads back both the ACTIVE group and PAUSED parent without activating anything else', async () => {
    const configuration = performancePlan().targets[0].steps[1].arguments.configuration;
    const nativeGroup = { ...(configuration as object), id: '300', campaign_id: '200', status: 'ACTIVE', budget_type: 'CBO_ADGROUP' };
    const fetcher = vi.fn(async (url: string, opts?: RequestInit) => Response.json(opts?.method === 'POST' ? { items: [{ data: { id: '300' } }] } : url.endsWith('/ad_groups/300') ? nativeGroup : { id: '200', is_performance_plus: true, is_campaign_budget_optimization: true, status: 'PAUSED' }));
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_adgroup', { campaignId: '200', configuration, performancePlusUnderPausedCampaign: true, confirm: true });
    expect(result).toMatchObject({ applied: true, verification: { confirmed: true, id: '300' } });
    const writes = fetcher.mock.calls.filter(([, opts]) => opts?.method === 'POST'); expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0][1]!.body as string)).toMatchObject([{ campaign_id: '200', status: 'ACTIVE' }]);
    expect(fetcher.mock.calls.at(-1)![0]).toContain('/campaigns/200');
  });
  it('never overrides a contradictory explicit group status with the Performance+ exception', async () => {
    const p = performancePlan(); (p.targets[0].steps[1].arguments.configuration as any).status = 'PAUSED';
    expect(() => validatePlan(p)).toThrow('Omit configuration.status');
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_adgroup', { campaignId: '200', configuration: p.targets[0].steps[1].arguments.configuration, performancePlusUnderPausedCampaign: true, confirm: true });
    expect(result.isError).toBe(true); expect(fetcher).not.toHaveBeenCalled();
  });
  it('retains the created group ID if the parent is no longer paused at readback', async () => {
    const configuration = performancePlan().targets[0].steps[1].arguments.configuration;
    let created = false;
    const fetcher = vi.fn(async (url: string, opts?: RequestInit) => {
      if (opts?.method === 'POST') { created = true; return Response.json({ items: [{ data: { id: '300' } }] }); }
      return Response.json(url.endsWith('/ad_groups/300') ? { ...(configuration as object), id: '300', campaign_id: '200', status: 'ACTIVE', budget_type: 'CBO_ADGROUP' } : { id: '200', is_performance_plus: true, is_campaign_budget_optimization: true, status: created ? 'ACTIVE' : 'PAUSED' });
    });
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_adgroup', { campaignId: '200', configuration, performancePlusUnderPausedCampaign: true, confirm: true });
    expect(result).toMatchObject({ applied: true, result: { items: [{ data: { id: '300' } }] }, verification: { confirmed: false, id: '300' } });
    expect(fetcher.mock.calls.filter(([, opts]) => opts?.method === 'POST')).toHaveLength(1);
  });
  it.each([
    { LOCALE: ['fr'] }, { GENDER: ['female'] }, { AGE_BUCKET: ['25-34'] },
    { MINIMUM_AGE: '25', MAXIMUM_AGE: '44' }, { INTEREST: ['123'] },
  ])('rejects incompatible Performance+ targeting before approval without discarding %j', extra => {
    const p = performancePlan(); const spec = (p.targets[0].steps[1].arguments.configuration as any).targeting_spec;
    Object.assign(spec, extra); const original = structuredClone(spec);
    expect(() => validatePlan(p)).toThrow('Performance+'); expect(spec).toEqual(original);
  });
  it.each(['placement_group', 'start_time', 'budget_type', 'budget_in_micro_currency', 'bid_in_micro_currency'])('rejects Performance+ group field %s before approval', field => {
    const p = performancePlan(); delete p.requirements?.dailyBudget;
    (p.targets[0].steps[1].arguments.configuration as any)[field] = field === 'placement_group' ? 'ALL' : field === 'budget_type' ? 'CBO_ADGROUP' : 1800000000;
    expect(() => validatePlan(p)).toThrow('Performance+');
  });
  it('allows all adult ages but never silently replaces an explicit collection with shopping', () => {
    const p = performancePlan(); const configuration = p.targets[0].steps[1].arguments.configuration as any;
    configuration.targeting_spec.AGE_BUCKET = ['18-24', '25-34', '35-44', '45-49', '50-54', '55-64', '65+'];
    expect(() => validatePlan(p)).not.toThrow();
    const ad = p.targets[0].steps[3]; ad.tool = 'pinterest_create_collection_ad'; ad.arguments = { adGroupId: ref('group', '/result/items/0/data/id'), productGroupId: '500', heroPinId: ref('pin_0'), configuration: {} };
    expect(() => validatePlan(p)).toThrow('explicit image/video collection');
  });
  it('checks existing Performance+ parents before native group and collection mutations', async () => {
    const fetcher = vi.fn(async (url: string) => Response.json(url.endsWith('/campaigns/200') ? { id: '200', is_performance_plus: true, is_campaign_budget_optimization: true } : { id: '300', campaign_id: '200' }));
    vi.stubGlobal('fetch', fetcher);
    const result = await call('pinterest_create_adgroup', { campaignId: '200', configuration: { name: 'France', billable_event: 'CLICKTHROUGH', bid_strategy_type: 'AUTOMATIC_BID', targeting_spec: { LOCATION: ['FR'], LOCALE: ['fr'] } }, confirm: true });
    expect(result).toMatchObject({ isError: true, error: expect.stringContaining('LOCALE') });
    const collection = await call('pinterest_create_collection_ad', { adGroupId: '300', productGroupId: '500', heroPinId: '400', configuration: {}, confirm: true });
    expect(collection).toMatchObject({ isError: true, error: expect.stringContaining('explicit image/video collection') });
    expect(fetcher.mock.calls.every(([, options]: any) => !options?.method || options.method === 'GET')).toBe(true);
  });
  it('validates only requested Performance+ update fields, allowing status changes despite native defaults', () => {
    expect(() => validatePinterestPerformanceSettings('adgroup', { status: 'PAUSED' }, { is_performance_plus: true }, false)).not.toThrow();
    expect(() => validatePinterestPerformanceSettings('adgroup', { targeting_spec: { LOCATION: ['FR'], LOCALE: ['fr'] } }, { is_performance_plus: true }, false)).toThrow('LOCALE');
  });
  it.each(['rejected', 'unknown', 'partial'])('preserves a native %s receipt and never replays the dispatched step', async outcome => {
    const p = performancePlan(); p.targets[0].steps = [p.targets[0].steps[1]]; p.targets[0].steps[0].arguments.campaignId = '200';
    const { store, records, launch } = await memoryStore(p); launch.approvedAt = new Date().toISOString(); records.set(launch.id, launch);
    const receipt = { applied: false, outcome, result: { items: [{ exceptions: [{ error_code: 4073, message: 'Pausing or archiving of Performance Plus ad groups is not allowed.' }] }] } };
    const invoke = vi.fn(async (_name: string, args: any) => ({ ...(args.confirm ? { isError: true } : {}), content: [{ type: 'text', text: JSON.stringify(args.confirm ? receipt : { payload: { status: 'PAUSED' } }) }] }));
    const result = await executeLaunch(launch, store, invoke, { LAUNCHER_TEST_ACCOUNTS: '{"pinterest_ads":["123"]}' }, async () => {});
    expect(result.launch.steps['pinterest/group']).toMatchObject({ status: outcome === 'rejected' ? 'blocked' : 'unknown', result: receipt });
    await executeLaunch(result.launch, store, invoke, { LAUNCHER_TEST_ACCOUNTS: '{"pinterest_ads":["123"]}' }, async () => {});
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  it('reviews a collection hero separately from its catalog and counts the resulting ad', async () => {
    const p = pinterestPlan(1), target = p.targets[0]; target.formats = ['collection'];
    target.steps[3] = { ...target.steps[3], tool: 'pinterest_create_collection_ad', arguments: { adGroupId: ref('group','/result/items/0/data/id'), productGroupId: '500', heroPinId: ref('pin_0'), configuration: {} } };
    p.creativeGroups = [{ id: 'cover', label: 'Collection cover', format: 'collection', media: [{ assetId: 'hero', role: 'cover' }], uses: [{ targetId: target.id, stepId: 'ad_0' }] }];
    expect(() => validatePlan(p)).not.toThrow();
    const { launch } = await memoryStore(p); expect(launchAdCount(launch)).toBe(1);
    target.steps[3].arguments.heroPinId = '999';
    expect(() => validatePlan(p)).toThrow('preview media differs');
  });
  it('counts exact native micro budgets and rejects an overrun', () => {
    const p = pinterestPlan(); expect(() => validatePlan(p)).not.toThrow();
    expect(launchContract(p).budgets).toMatchObject([{ amount: 20, period: 'day', currency: 'EUR' }]);
    (p.targets[0].steps[0].arguments.configuration as any).daily_spend_cap = 20000001;
    expect(() => validateContract(p)).toThrow('Combined');
    p.targets[0].steps[0].arguments = { name: 'QA', objective: 'CONSIDERATION', configuration: { is_campaign_budget_optimization: false } };
    Object.assign(p.targets[0].steps[1].arguments.configuration as object, { budget_type: 'DAILY', budget_in_micro_currency: 20000000 });
    expect(() => validateContract(p)).not.toThrow();
    (p.targets[0].steps[1].arguments.configuration as any).budget_type = 'LIFETIME'; expect(() => validateContract(p)).toThrow('explicit daily budgets');
  });
  it('rejects organic Pins and requires two explicit QA allowlists', () => {
    const p = pinterestPlan(); delete (p.targets[0].steps[2].arguments.configuration as any).is_removable;
    expect(() => validatePlan(p)).toThrow('ad-only');
    const env = { LAUNCHER_TEST_ACCOUNTS: '{"pinterest_ads":["123"]}', LAUNCHER_PINTEREST_STANDARD_TEST_ACCOUNTS: '["123"]' };
    expect(pinterestStandardTestAllowed(p.targets[0], env)).toBe(true);
    expect(pinterestStandardTestAllowed(p.targets[0], { ...env, LAUNCHER_PINTEREST_STANDARD_TEST_ACCOUNTS: '[]' })).toBe(false);
  });
  it('counts 200 bulk ads and continues checkpoints without reissuing a creation', async () => {
    const p = pinterestPlan(200); validatePlan(p); const { store, records, launch: initial } = await memoryStore(p);
    let launch = initial; expect(launchAdCount(launch)).toBe(200);
    launch = { ...launch, approvedAt: new Date().toISOString() }; records.set(launch.id, launch);
    const mutations: string[] = [];
    const invoke = vi.fn(async (name: string, args: any) => {
      if (!args.confirm) return { content: [{ type: 'text', text: JSON.stringify({ applied: false, payload: args }) }] };
      mutations.push(name + ':' + JSON.stringify(args));
      return { content: [{ type: 'text', text: JSON.stringify({ applied: true, result: name.endsWith('pin') ? { id: String(1000 + mutations.length) } : { items: [{ data: { id: String(1000 + mutations.length) } }] } }) }] };
    });
    for (let i = 0; i < 110; i++) launch = (await executeLaunch(launch, store, invoke, { LAUNCHER_TEST_ACCOUNTS: '{"pinterest_ads":["123"]}' }, async () => {})).launch;
    expect(mutations).toHaveLength(402); expect(new Set(mutations).size).toBe(402);
    expect(Object.values(launch.steps).every(s => s.status === 'succeeded')).toBe(true);
  }, 30000);
  it('reconciles a Pinterest ID by reading, without creating a replacement', async () => {
    const p = pinterestPlan(), { store, records, launch } = await memoryStore(p);
    launch.approvedAt = new Date().toISOString(); launch.steps['pinterest/campaign'] = { status: 'unknown', result: { applied: true, result: { items: [{ data: { id: '200' } }] }, verification: { confirmed: false } } }; records.set(launch.id, launch);
    const invoke = vi.fn(async (name: string) => ({ content: [{ type: 'text', text: JSON.stringify(name === 'pinterest_create_campaign' ? { payload: { name: 'QA', status: 'PAUSED', daily_spend_cap: 20000000 } } : { data: { id: '200', name: 'QA', status: 'PAUSED', daily_spend_cap: 20000000 } }) }] }));
    const final = await reconcileStep(launch, 'pinterest', 'campaign', store, invoke);
    expect(final.steps['pinterest/campaign'].status).toBe('succeeded'); expect(invoke.mock.calls).toHaveLength(2);
  });
  it('reconciles an acknowledged collection through its promotion ID and exact hero', async () => {
    const p = pinterestPlan(1), step = p.targets[0].steps[3];
    step.tool = 'pinterest_create_collection_ad'; step.arguments = { adGroupId: '300', productGroupId: '500', heroPinId: '400', configuration: {} };
    const { store, records, launch } = await memoryStore(p);
    launch.approvedAt = new Date().toISOString(); launch.steps['pinterest/ad_0'] = { status: 'unknown', result: { applied: true, result: { items: [{ data: { id: '600' } }] }, verification: { confirmed: false } } }; records.set(launch.id, launch);
    const promotion = { id: '600', status: 'PAUSED', ad_group_id: '300', catalog_product_group_id: '500', collections_hero_pin_id: '400', creative_type: 'COLLECTION' };
    const invoke = vi.fn(async (name: string) => ({ content: [{ type: 'text', text: JSON.stringify(name === step.tool ? { payload: { ad_group_id: '300', product_group_promotion: [promotion] } } : { data: promotion }) }] }));
    expect((await reconcileStep(launch, 'pinterest', 'ad_0', store, invoke)).steps['pinterest/ad_0'].status).toBe('succeeded');
    expect(invoke.mock.calls[1]).toEqual(['pinterest_get_account_entities', { adAccountId: '123', entity: 'PRODUCT_GROUP_PROMOTION', entityId: '600' }]);
  });
  it('blocks activation in the standard QA account before any native call', async () => {
    const p = pinterestPlan(1); p.activate = true;
    const { store, records, launch } = await memoryStore(p); launch.approvedAt = new Date().toISOString(); records.set(launch.id, launch);
    const invoke = vi.fn();
    const result = await executeLaunch(launch, store, invoke, { LAUNCHER_TEST_ACCOUNTS: '{"pinterest_ads":["123"]}', LAUNCHER_PINTEREST_STANDARD_TEST_ACCOUNTS: '["123"]' }, async () => {});
    expect(result.launch.steps['pinterest/campaign']).toMatchObject({ status: 'blocked', error: expect.stringContaining('only permit paused') }); expect(invoke).not.toHaveBeenCalled();
  });
  it('stops permanently failed video processing and keeps the uploaded media checkpoint', async () => {
    const p = pinterestPlan(1); p.targets[0].steps = [{ id: 'processed', label: 'Video ready', tool: 'pinterest_get_video_upload', arguments: { uploadReceipt: 'opaque' }, phase: 'check', ready: { path: '/ready', equals: true } }];
    const { store, records, launch } = await memoryStore(p); launch.approvedAt = new Date().toISOString(); records.set(launch.id, launch);
    const invoke = vi.fn(async () => ({ content: [{ type: 'text', text: JSON.stringify({ mediaId: '800', ready: false, failed: true }) }] }));
    const result = await executeLaunch(launch, store, invoke, { LAUNCHER_TEST_ACCOUNTS: '{"pinterest_ads":["123"]}' }, async () => {});
    expect(result.launch.steps['pinterest/processed']).toMatchObject({ status: 'blocked', result: { mediaId: '800' } });
    await executeLaunch(result.launch, store, invoke, { LAUNCHER_TEST_ACCOUNTS: '{"pinterest_ads":["123"]}' }, async () => {}); expect(invoke).toHaveBeenCalledTimes(1);
  });
});
