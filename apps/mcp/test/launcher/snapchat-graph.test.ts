import { afterEach, expect, it, vi } from 'vitest';
import { collect } from '../../src/registry';
import { executeLaunch, nativePayload } from '../../src/launcher/engine';
import { planSchema } from '../../src/launcher/schema';
import { validatePlan } from '../../src/launcher/policy';
import { snapSizedAssetIds } from '../../src/launcher/snapchat';
import { launchAdCount } from '../../src/launcher/jobs';
import { memoryStore, png } from './fixtures';

const account = 'e2388280-0000-4000-8000-000000000001', sample = 'bb427192-1670-460b-94e1-6f06d31650ed';
const ref = (step: string, path: string) => ({ $ref: step + '#' + path, sample });
const start = '2027-01-01T10:00:00+01:00', end = '2027-01-03T10:00:00+01:00';
const tools = collect('snapchat_ads', { accessToken: 'TEST' });
const call = async (name: string, args: any) => tools.find(t => t.name === name)!.handler(args) as any;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function graph(format: 'image' | 'video' | 'collection-image' | 'collection-video' | 'story', cbo = false) {
  const steps: any[] = [], video = format.includes('video');
  const push = (id: string, tool: string, args: any, check = false) => steps.push({ id, label: id, tool: 'snapchat_' + tool, arguments: args, ...(check ? { phase: 'check', ready: { path: '/ready', equals: true } } : {}) });
  push('media', 'create_media', { spec: { name: 'Test original', type: video ? 'VIDEO' : 'IMAGE' } });
  push('upload', 'upload_media', { mediaId: ref('media', '/media/0/media/id'), fileName: video ? 'test.mp4' : 'test.png', mimeType: video ? 'video/mp4' : 'image/png', base64: { $asset: 'hero', field: 'bytesBase64' } });
  push('ready', 'get_media_status', { mediaId: ref('upload', '/mediaId') }, true);
  if (format === 'collection-video') {
    push('tile-media', 'create_media', { spec: { name: 'Test tile image', type: 'IMAGE' } });
    push('tile-upload', 'upload_media', { mediaId: ref('tile-media', '/media/0/media/id'), fileName: 'tile.png', mimeType: 'image/png', base64: { $asset: 'tile', field: 'bytesBase64' } });
    push('tile-ready', 'get_media_status', { mediaId: ref('tile-upload', '/mediaId') }, true);
  }
  push('campaign', 'create_campaign', { spec: { name: 'PROSP-RTG_ASC_WEB&APP_Ope-Spe_TEST_EG_20260919', start_time: start, end_time: end, objective_v2_properties: { objective_v2_type: 'AWARENESS_AND_ENGAGEMENT' }, ...(cbo ? { daily_budget_micro: 20_000_000, pacing_level: 'CAMPAIGN', shared_properties: { shared_optimization_goal: 'IMPRESSIONS', shared_ad_squad_bid_strategy: 'AUTO_BID' } } : {}) } });
  push('squad', 'create_adsquad', { parentId: ref('campaign', '/campaigns/0/campaign/id'), spec: { name: 'ASC_Ope-Spe_WEB&APP_PROSP_TEST_EG_20260919', type: 'SNAP_ADS', start_time: start, end_time: end, optimization_goal: 'IMPRESSIONS', billing_event: 'IMPRESSION', bid_strategy: 'AUTO_BID', targeting: { geos: [{ country_code: 'fr', operation: 'INCLUDE' }], demographics: [{ min_age: 25, max_age: 44, gender: 'FEMALE', languages: ['fr'] }] }, placement_v2: { config: 'AUTOMATIC' }, ...(!cbo ? { daily_budget_micro: 20_000_000 } : {}) } });
  const creative = { profile_properties: { profile_id: sample }, name: 'QA explicit asset', type: 'WEB_VIEW', headline: 'Discover the collection', brand_name: 'QA', top_snap_media_id: ref('upload', '/mediaId'), web_view_properties: { url: 'https://example.com/fr' } };
  let adType = 'REMOTE_WEBPAGE', path: string | undefined;
  if (format.startsWith('collection')) {
    for (let i = 0; i < 4; i++) push('tile' + i, 'create_creative_element', { spec: { name: 'Tuile ' + i, type: 'BUTTON', interaction_type: 'WEB_VIEW', button_properties: { button_overlay_media_id: ref(format === 'collection-video' ? 'tile-upload' : 'upload', '/mediaId') }, web_view_properties: { url: 'https://example.com/fr/' + i } } });
    push('zone', 'create_interaction_zone', { spec: { name: 'QA tiles', headline: 'MORE', creative_element_ids: [0, 1, 2, 3].map(i => ref('tile' + i, '/creative_elements/0/creative_element/id')) } });
    push('creative', 'create_creative', { spec: { ...creative, type: 'COLLECTION', collection_properties: { interaction_zone_id: ref('zone', '/interaction_zones/0/interaction_zone/id'), default_fallback_interaction_type: 'WEB_VIEW' } } });
    adType = 'COLLECTION'; path = '/spec/top_snap_media_id';
  } else if (format === 'story') {
    push('child1', 'create_creative', { spec: { ...creative, name: 'First screen' } });
    push('child2', 'create_creative', { spec: { ...creative, name: 'Second screen' } });
    push('creative', 'create_creative', { spec: { profile_properties: { profile_id: sample }, name: 'QA Story', type: 'COMPOSITE', composite_properties: { creative_ids: [ref('child1', '/creatives/0/creative/id'), ref('child2', '/creatives/0/creative/id')] } } }); adType = 'STORY';
  } else push('creative', 'create_creative', { spec: creative });
  push('ad', 'create_ad', { parentId: ref('squad', '/adsquads/0/adsquad/id'), spec: { name: 'prosp_collection_statique_ia-gen_TEST_EG_20260919', type: adType, creative_id: ref('creative', '/creatives/0/creative/id') } });
  const logical = format.startsWith('collection') ? 'collection' : format;
  return planSchema.parse({ title: 'Snap ' + format, brief: 'France, French, always paused', assets: [{ id: 'hero', name: 'Test', mimeType: video ? 'video/mp4' : 'image/png', bytesBase64: png }, ...(format === 'collection-video' ? [{ id: 'tile', name: 'Tile', mimeType: 'image/png', bytesBase64: png }] : [])], targets: [{ id: 'snap', platform: 'snapchat_ads', accountId: account, currency: 'EUR', formats: [logical], steps }], requirements: { dailyBudget: { maximum: 20, currency: 'EUR' } }, creativeGroups: [{ id: 'creative', label: 'Creative', format: logical, media: format === 'story' ? [{ assetId: 'hero', role: 'card' }, { assetId: 'hero', role: 'card' }] : [{ assetId: 'hero', role: logical === 'collection' ? 'cover' : 'variant' }], uses: [{ targetId: 'snap', stepId: 'creative', ...(path ? { path } : {}) }] }] });
}

function simulatedProvider() {
  const objects = new Map<string, any>([[account, { id: account, test: true, currency: 'EUR' }]]), posts: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (raw: string, init: any) => {
    const url = new URL(raw), segments = url.pathname.split('/'), last = segments.at(-1)!;
    if (init.method === 'GET') {
      const kind = segments.at(-2)!, entity = objects.get(last);
      if (!entity) return Response.json({ error: 'not found' }, { status: 404 });
      if (kind === 'adsquads') expect(url.searchParams.get('return_placement_v2')).toBe('true');
      return Response.json({ [kind]: [{ [kind === 'media' ? kind : kind.slice(0, -1)]: entity }] });
    }
    if (last === 'upload') { const medium = objects.get(segments.at(-2)!); medium.media_status = 'READY'; posts.push('upload'); return Response.json({ result: medium }); }
    const payload = JSON.parse(init.body), collection = Object.keys(payload)[0], kind = collection === 'media' ? collection : collection.slice(0, -1);
    const item = { ...payload[collection][0], id: crypto.randomUUID(), ...(kind === 'media' ? { media_status: 'PENDING_UPLOAD' } : {}) };
    if (['campaign', 'adsquad', 'ad'].includes(kind)) expect(item.status).toBe('PAUSED');
    objects.set(item.id, item); posts.push(kind);
    return Response.json({ [collection]: [{ [kind]: item }], request_status: 'SUCCESS' });
  }));
  return { objects, posts };
}

it('waits on a throttled sandbox health check, then rechecks test:true before any write',async()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-09-19T05:40:00Z'));
  const setup=await memoryStore(graph('image'));let launch=await setup.store.approve(setup.launch);
  let checks=0;
  const throttled=vi.fn(async()=>{checks++;return {isError:true,content:[{type:'text',text:'Quota'}],_meta:{gatewayNotDispatched:true,gatewayRetryAt:'2026-09-19T06:00:00Z'}};});
  const env={LAUNCHER_TEST_ACCOUNTS:JSON.stringify({snapchat_ads:[account]})};
  launch=(await executeLaunch(launch,setup.store,throttled,env,async()=>{})).launch;
  expect(launch.steps['snap/media']).toMatchObject({status:'waiting',retryAt:'2026-09-19T06:00:00Z'});
  await executeLaunch(launch,setup.store,throttled,env,async()=>{});expect(checks).toBe(1);
  vi.setSystemTime(new Date('2026-09-19T06:00:01Z'));
  const provider=simulatedProvider();provider.objects.get(account).test=false;
  const result=await executeLaunch(launch,setup.store,call,env,async()=>{});
  expect(result.errors[0]).toContain('test:true');expect(provider.posts).toHaveLength(0);
});

it.each(['image', 'video', 'collection-image', 'collection-video', 'story'] as const)('runs an approved %s graph through the native tools and verifies all receipts without duplicate writes', async format => {
  const p = graph(format, true); validatePlan(p);
  const provider = simulatedProvider(), setup = await memoryStore(p); let launch = await setup.store.approve(setup.launch);
  for (let i = 0; i < 8; i++) {
    const result = await executeLaunch(launch, setup.store, call, { LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ snapchat_ads: [account] }) }, async () => {});
    expect(result.errors).toEqual([]); launch = result.launch;
  }
  expect(Object.values(launch.steps).map(s => s.status)).toEqual(p.targets[0].steps.map(() => 'succeeded'));
  expect(provider.posts).toHaveLength(p.targets[0].steps.filter(s => s.phase === 'build').length);
  expect(launchAdCount(launch)).toBe(1);
  expect([...provider.objects.values()].filter(o => o.status).every(o => o.status === 'PAUSED')).toBe(true);
});

const settings = ['AWARENESS_AND_ENGAGEMENT', 'TRAFFIC', 'SALES', 'LEADS', 'APP_PROMOTION'].flatMap(objective => [true, false].flatMap(cbo => ['MALE', 'FEMALE'].flatMap(gender => [[18, 24], [25, 44], [45, 65]].map(ages => ({ objective, cbo, gender, ages })))));
it.each(settings)('locally validates objective/budget/demographics $objective CBO=$cbo $gender $ages without claiming native eligibility', async ({ objective, cbo, gender, ages }) => {
  const p = graph('image', cbo), steps = p.targets[0].steps;
  (steps.find(s => s.id === 'campaign')!.arguments.spec as any).objective_v2_properties = { objective_v2_type: objective };
  (steps.find(s => s.id === 'squad')!.arguments.spec as any).targeting.demographics = [{ min_age: ages[0], max_age: ages[1], gender }];
  validatePlan(p);
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  for (const step of steps.filter(s => ['campaign', 'squad'].includes(s.id))) {
    const args: any = { ...step.arguments, adAccountId: account, parentId: sample, confirm: false }; if (step.id === 'campaign') delete args.parentId;
    expect(nativePayload(await call(step.tool, args)).providerValidated).toBe(false);
  }
  expect(fetcher).not.toHaveBeenCalled();
});
it('fits 200 frozen image ads and their visual groups within one reviewed Enterprise graph', async () => {
  const original = graph('image', true), target = original.targets[0];
  const templates = target.steps.filter(s => !['campaign', 'squad'].includes(s.id));
  target.steps = target.steps.filter(s => ['campaign', 'squad'].includes(s.id));
  original.assets = []; original.creativeGroups = [];
  for (let i = 0; i < 200; i++) {
    const assetId = 'image' + i, prefix = 'n' + i + '-';
    original.assets.push({ id: assetId, name: assetId + '.png', mimeType: 'image/png', mediaId: crypto.randomUUID() });
    for (const template of templates) {
      const step = structuredClone(template); step.id = prefix + step.id;
      if (template.id === 'upload') {
        step.tool = 'snapchat_upload_frozen_image';
        step.arguments = { mediaId: ref('media', '/media/0/media/id'), sourceUrl: { $asset: assetId, field: 'url' } };
      }
      const rewrite = (v: any) => { if (!v || typeof v !== 'object') return; if (v.$ref) {
        if (!v.$ref.startsWith('squad#')) v.$ref = prefix + v.$ref;
        if (v.$ref.includes('-upload#')) v.$ref = v.$ref.replace('#/mediaId', '#/result/mediaId');
      } else Object.values(v).forEach(rewrite); };
      rewrite(step.arguments); target.steps.push(step);
    }
    original.creativeGroups.push({ id: assetId, label: assetId, format: 'image', media: [{ assetId, role: 'variant' }], uses: [{ targetId: target.id, stepId: prefix + 'creative' }] });
  }
  const parsed = planSchema.parse(original); validatePlan(parsed);
  expect(parsed.assets).toHaveLength(200); expect(parsed.targets[0].steps).toHaveLength(1002);
  expect(launchAdCount((await memoryStore(parsed)).launch)).toBe(200);
}, 20000);

it('refuses a Top Snap that is not 9:16 and a Story preview that is not a 3:5 PNG before approval', () => {
  const sized = (format: 'image' | 'video', width: number, height: number) => {
    const p = graph(format); p.assets[0].frozen = { sha256: 'x', byteLength: 1, expiresAt: '2027-01-01T00:00:00Z', dimensions: { width, height } }; return p;
  };
  for (const [w, h] of [[1080, 1080], [1080, 1350], [1920, 1080]]) {
    expect(() => validatePlan(sized('image', w, h))).toThrow('must be 9:16');
    expect(() => validatePlan(sized('video', w, h))).toThrow('must be 9:16');
  }
  expect(() => validatePlan(sized('image', 1080, 1920))).not.toThrow();
  const preview = graph('image'), steps = preview.targets[0].steps;
  steps.splice(steps.findIndex(s => s.id === 'creative'), 0, { id: 'preview', label: 'preview', tool: 'snapchat_create_creative', phase: 'build', arguments: { spec: { name: 'Preview', type: 'PREVIEW', profile_properties: { profile_id: sample }, preview_properties: { preview_media_id: ref('upload', '/mediaId'), logo_media_id: ref('upload', '/mediaId'), preview_headline: 'Get MCP Ads' } } } });
  preview.assets[0].mimeType = 'image/jpeg';
  expect(() => validatePlan(preview)).toThrow('3:5 PNG');
  preview.assets[0].mimeType = 'image/png'; preview.assets[0].frozen = { sha256: 'x', byteLength: 1, expiresAt: '2027-01-01T00:00:00Z', dimensions: { width: 1200, height: 1200 } };
  expect(() => validatePlan(preview)).toThrow('3:5 PNG');
});

it('reads the stored size of every Top Snap and Story preview original, with or without a creative group ratio', () => {
  const p = graph('image'); p.creativeGroups = [];
  p.assets.push({ id: 'unused', name: 'unused.png', mimeType: 'image/png', bytesBase64: png });
  expect([...snapSizedAssetIds(p)]).toEqual(['hero']);
  const steps = p.targets[0].steps;
  steps.splice(steps.findIndex(s => s.id === 'creative'), 0, { id: 'preview', label: 'preview', tool: 'snapchat_create_creative', phase: 'build', arguments: { spec: { name: 'Preview', type: 'PREVIEW', profile_properties: { profile_id: sample }, preview_properties: { preview_media_id: { $asset: 'preview', field: 'nativeId' }, preview_headline: 'Get MCP Ads' } } } });
  expect([...snapSizedAssetIds(p)]).toEqual(['preview', 'hero']);
  p.targets[0].platform = 'tiktok_ads';
  expect(snapSizedAssetIds(p).size).toBe(0);
});
