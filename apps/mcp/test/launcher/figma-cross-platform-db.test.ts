import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLOUD_SCOPES } from '@get-mcp-ads/db/launcher';
import { sqlClient } from '../sql-client';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';
import { collect } from '../../src/registry';
import { importOne, importSelection, importView } from '../../src/launcher/media-store';
import { freezeMedia, hydrateStep } from '../../src/launcher/frozen-media';
import { reserveLaunch, settleRun } from '../../src/launcher/jobs';
import { launcherWorkspace } from '../../src/launcher/workspace';
import { launchStore } from '../../src/launcher/store';
import { planSchema, type Launch, type LaunchPlan } from '../../src/launcher/schema';
import { ref } from './fixtures';
import { variants, png, digest, dimensions, nodeIds, copy, destination, fixtureStorage, simulatedProviders, creationPlan, nativeSpec, type Variant, type Row } from './figma-graph-fixtures';

const url = process.env.LAUNCHER_DATABASE_URL_TEST;
if (url && !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\w+_test$/.test(url)) throw new Error('Dedicated local test database required.');
const db = url ? sqlClient(url) : null, sql = db?.sql as unknown as Sql;
const advertiser = '456', identityId = '70001', musicId = '70002';
const tikImage = (variant: Variant, revision = 1) => `tt-${digest(png(variant, revision))}`;
const progress = (view: Row) => JSON.stringify(view.targets?.map((target: Row) => ({ id: target.id, steps: target.steps.filter((step: Row) => ['unknown', 'blocked', 'waiting'].includes(step.status)) })));

function providers(failFirstAdReadback: boolean, musicUnavailable = false) {
  const meta = simulatedProviders(), entities = new Map<string, Row>(), images = new Map<string, Row>(), filenames = new Set<string>();
  const writes: { endpoint: string; id: string; body: Row }[] = [], recommendations: string[][] = [];
  const faults = { unreadableAd: '', blockReadback: failFirstAdReadback, musicAvailable: !musicUnavailable }; let sequence = 90000;
  const request = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const u = new URL(String(input));
    if (u.hostname !== 'sandbox-ads.tiktok.com') return meta.request(input, init);
    expect(new Headers(init.headers).get('Access-Token')).toBe('fixture-tiktok-token');
    const endpoint = u.pathname.replace('/open_api/v1.3/', '');
    if (init.method === 'POST' && endpoint === 'file/image/ad/upload/') {
      expect(init.body).toBeInstanceOf(FormData); const data = init.body as FormData;
      expect(data.get('advertiser_id')).toBe(advertiser); expect(data.get('upload_type')).toBe('UPLOAD_BY_FILE');
      const name = String(data.get('file_name'));
      if (filenames.has(name)) return Response.json({ code: 40002, message: 'file_name already exists in this advertiser' });
      const file = data.get('image_file') as File; expect(file.type).toBe('image/png');
      const bytes = Buffer.from(await file.arrayBuffer());
      expect(data.get('image_signature')).toBe(createHash('md5').update(bytes).digest('hex'));
      const variant = variants.find(v => png(v).equals(bytes) || png(v, 2).equals(bytes))!; expect(variant).toBeDefined();
      const id = `tt-${digest(bytes)}`; filenames.add(name);
      images.set(id, { image_id: id, image_url: `https://fixture.tiktok.invalid/${id}.png`, is_carousel_usable: true, ...dimensions[variant] });
      writes.push({ endpoint, id, body: { file_name: name, bytesBase64: bytes.toString('base64'), advertiser_id: advertiser } });
      return Response.json({ code: 0, data: { image_id: id } });
    }
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body)); expect(body.advertiser_id).toBe(advertiser);
      const [level, operation] = endpoint.split('/'); expect(['campaign', 'adgroup', 'ad']).toContain(level);
      if (operation === 'update') {
        expect(level).toBe('ad'); expect(body.patch_update).toBe(true); expect(body.creatives).toHaveLength(1);
        const patch = body.creatives[0], current = entities.get(patch.ad_id)!;
        expect(current).toBeDefined(); expect(current.adgroup_id).toBe(body.adgroup_id);
        expect(patch.operation_status).toBeUndefined();
        entities.set(patch.ad_id, { ...current, ...patch }); writes.push({ endpoint, id: patch.ad_id, body });
        return Response.json({ code: 0, data: { ad_ids: [patch.ad_id] } });
      }
      expect(operation).toBe('create');
      const id = String(sequence++), fields = level === 'ad' ? body.creatives[0] : body;
      expect(fields.operation_status).toBe('DISABLE');
      if (level === 'ad') {
        expect(body.creatives).toHaveLength(1); expect(entities.get(body.adgroup_id)?.adgroup_id).toBe(body.adgroup_id);
        expect(fields).toMatchObject({ ad_format: 'CAROUSEL_ADS', identity_type: 'TT_USER', identity_id: identityId, music_id: musicId, call_to_action: 'LEARN_MORE', landing_page_url: destination, ad_text: copy });
        expect(fields.image_ids).toHaveLength(1); expect(images.has(fields.image_ids[0])).toBe(true);
        if (!faults.unreadableAd && failFirstAdReadback) faults.unreadableAd = id;
      }
      if (level === 'adgroup') expect(entities.get(body.campaign_id)?.campaign_id).toBe(body.campaign_id);
      entities.set(id, { ...fields, advertiser_id: advertiser, [`${level}_id`]: id, ...(level === 'ad' ? { adgroup_id: body.adgroup_id } : {}) });
      writes.push({ endpoint, id, body }); return Response.json({ code: 0, data: level === 'ad' ? { ad_ids: [id] } : { [`${level}_id`]: id } });
    }
    if (endpoint === 'advertiser/info/') return Response.json({ code: 0, data: { list: [{ advertiser_id: advertiser, currency: 'EUR' }] } });
    expect(u.searchParams.get('advertiser_id')).toBe(advertiser);
    if (endpoint === 'file/image/ad/info/') {
      const ids = JSON.parse(u.searchParams.get('image_ids')!); return Response.json({ code: 0, data: { list: ids.map((id: string) => images.get(id)).filter(Boolean) } });
    }
    if (endpoint === 'file/music/get/') {
      expect(u.searchParams.get('music_scene')).toBe('CAROUSEL_ADS');
      const urls = JSON.parse(u.searchParams.get('filtering')!).image_urls;
      expect(urls).toHaveLength(2); expect(urls[0]).toBe(urls[1]);
      expect([...images.values()].some(image => image.image_url === urls[0])).toBe(true);
      recommendations.push(urls); return Response.json({ code: 0, data: { musics: [{ music_id: faults.musicAvailable ? musicId : '79999', name: 'Fixture recommendation' }] } });
    }
    expect(['campaign/get/', 'adgroup/get/', 'ad/get/']).toContain(endpoint);
    const filters = JSON.parse(u.searchParams.get('filtering')!), ids = Object.values(filters).find(Array.isArray) as string[];
    if (faults.blockReadback && ids.includes(faults.unreadableAd)) return Response.json({ code: 50000, message: 'Simulated TikTok readback unavailable after acknowledged write' }, { status: 503 });
    return Response.json({ code: 0, data: { list: ids.map(id => entities.get(id)).filter(Boolean) } });
  });
  return { meta, entities, images, writes, recommendations, faults, request };
}

function multiPlatformPlan(media: Record<Variant, string>): LaunchPlan {
  const plan = creationPlan('separate-ads', media), uploadNonce = crypto.randomUUID(), steps: Row[] = [];
  for (const variant of variants) {
    steps.push({ id: `upload-${variant}`, label: `Upload ${variant} to TikTok once`, tool: 'tiktok_upload_ad_image', arguments: { fileName: `${variant}-${uploadNonce}.png`, bytesBase64: { $asset: variant, field: 'bytesBase64' } } });
    steps.push({ id: `music-${variant}`, label: 'Verify the approved music for this exact image', tool: 'tiktok_get_carousel_music', phase: 'check', arguments: { imageIds: [ref(`upload-${variant}`, '/media/id', 'tt-image')] }, ready: { path: '/musics/0/music_id', equals: musicId } });
  }
  const uses: { variant: Variant; targetId: string; stepId: string }[] = [];
  for (let campaign = 1; campaign <= 2; campaign++) {
    const campaignId = `campaign-${campaign}`;
    steps.push({ id: campaignId, label: campaignId, tool: 'tiktok_create_campaign_advanced', arguments: { configuration: { campaign_name: campaignId, objective_type: 'TRAFFIC', budget_optimize_on: false, budget_mode: 'BUDGET_MODE_INFINITE' } } });
    for (let group = 1; group <= 2; group++) {
      const groupId = `${campaignId}-group-${group}`;
      steps.push({ id: groupId, label: groupId, tool: 'tiktok_create_adgroup', arguments: { currency: 'EUR', configuration: { campaign_id: ref(campaignId, '/result/campaign_id'), adgroup_name: groupId, promotion_type: 'WEBSITE', optimization_goal: 'CLICK', billing_event: 'CPC', pacing: 'PACING_MODE_SMOOTH', budget: 50, budget_mode: 'BUDGET_MODE_DAY', schedule_type: 'SCHEDULE_START_END', schedule_start_time: '2027-01-01T00:00:00Z', schedule_end_time: '2027-02-01T00:00:00Z', location_ids: ['3017382'], placement_type: 'PLACEMENT_TYPE_NORMAL', placements: ['PLACEMENT_TIKTOK'] } } });
      for (const variant of variants) {
        const adId = `${groupId}-${variant}`;
        steps.push({ id: adId, label: adId, tool: 'tiktok_create_ads', arguments: { configuration: { adgroup_id: ref(groupId, '/result/adgroup_id'), creatives: [{ ad_name: adId, ad_format: 'CAROUSEL_ADS', identity_type: 'TT_USER', identity_id: identityId, dark_post_status: 'ON', music_id: musicId, call_to_action: 'LEARN_MORE', landing_page_url: destination, ad_text: copy, image_ids: [ref(`upload-${variant}`, '/media/id', 'tt-image')] }] } } });
        uses.push({ variant, targetId: 'tiktok', stepId: adId });
      }
    }
  }
  plan.targets.push({ id: 'tiktok', platform: 'tiktok_ads', accountId: advertiser, currency: 'EUR', formats: ['carousel'], steps: steps as any });
  for (const variant of variants) plan.creativeGroups!.push({ id: `tiktok-${variant}`, label: `${variant} on TikTok`, format: 'carousel', media: [{ assetId: variant, role: 'card', placement: 'PLACEMENT_TIKTOK', ratio: variant === 'square' ? '1:1' : '9:16' }], uses: uses.filter(u => u.variant === variant).map(({ variant: _, ...use }) => use) });
  return planSchema.parse({ ...plan, title: 'Same Figma originals on Meta and TikTok' });
}

describe.skipIf(!db)('Same Figma media across Meta + TikTok (real PostgreSQL, simulated providers)', () => {
  const owner = { orgId: crypto.randomUUID(), clerkUserId: `figma-cross-${crypto.randomUUID()}`, plan: 'pro', orgCreatedAt: '2026-01-01', dev: false } as BoundAccount;
  const key = 'd'.repeat(64), clientId = 'cross-platform-fixture'; let connection: string, userId: string;
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${owner.orgId},'Disposable cross-platform fixture','pro')`;
    const [user] = await sql`INSERT INTO users(clerk_user_id) VALUES(${owner.clerkUserId}) RETURNING id`; userId = user.id;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${owner.orgId},${userId},'owner')`;
    const encrypted = await encryptToken(JSON.stringify({ access_token: 'fixture-figma-token', expires_at: Date.now() + 3600000 }), key);
    const [created] = await sql`SELECT launcher_connect_figma_account(${owner.orgId},${owner.orgId},${clientId},${owner.clerkUserId},'Figma fixture',${encrypted},${JSON.stringify(CLOUD_SCOPES.figma)}::jsonb,${userId}) AS id`; connection = created.id;
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => { await sql`DELETE FROM orgs WHERE id=${owner.orgId}`; if (userId) await sql`DELETE FROM users WHERE id=${userId}`; await db!.close(); });

  it.each([{ outage: false, musicUnavailable: false }, { outage: true, musicUnavailable: false }, { outage: false, musicUnavailable: true }])('16 ads, approved copy and isolated edits; readback outage=$outage, music initially unavailable=$musicUnavailable', async ({ outage, musicUnavailable }) => {
    const storage = fixtureStorage(), provider = providers(outage, musicUnavailable); vi.stubGlobal('fetch', provider.request);
    const env = { TOKEN_ENCRYPTION_KEY: key, LAUNCHER_FIGMA_CLIENT_ID: clientId, LAUNCHER_MEDIA: storage.bucket, LAUNCHER_QUEUE: { send: vi.fn(async () => {}) } as unknown as Queue, LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ meta_ads: ['123'], tiktok_ads: [advertiser] }) } as Env;
    const store = launchStore(sql, owner), native = [...collect('meta_ads', { accessToken: 'fixture-meta-token' }), ...collect('tiktok_ads', { accessToken: 'fixture-tiktok-token', tiktokEnvironment: 'sandbox', sandboxAdvertiserId: advertiser })];
    const deps = { store, account: owner, env, accessible: async (target: LaunchPlan['targets'][number]) => { expect(target.accountId).toBe(target.platform === 'meta_ads' ? '123' : advertiser); },
      call: async (name: string, args: Row) => { const tool = native.find(t => t.name === name); expect(tool).toBeDefined(); return await tool!.handler(args) as any; },
      freeze: (plan: LaunchPlan, requestId: string) => freezeMedia(plan, sql, env, owner, requestId), reserve: (launch: Launch) => reserveLaunch(sql, env, owner, launch), hydrate: (plan: LaunchPlan, step: LaunchPlan['targets'][number]['steps'][number]) => hydrateStep(plan, step, sql, env, owner) };
    const invoke = async (name: Parameters<typeof launcherWorkspace>[0], args: Row): Promise<Row> => { const result = await launcherWorkspace(name, args, deps); if (['publish_campaign_launch', 'continue_campaign_launch', 'reconcile_campaign_launch_step'].includes(name)) await settleRun(sql, owner, args.id); return result; };
    const identity = (view: Row) => ({ id: view.id, revision: view.revision, approvalHash: view.approvalHash });
    const finish = async (view: Row) => { let next = view; for (let n = 0; next.needsContinuation && n < 24; n++) next = await invoke('continue_campaign_launch', identity(next)); return next; };
    const imports: string[] = [];
    const imported = async (selected: Variant[], version: string) => {
      const source = selected.map(v => ({ provider: 'figma' as const, connectionId: connection, fileId: `FileA:${nodeIds[v]}`, version })), requestId = crypto.randomUUID();
      const batch = await importSelection(sql, env, owner, requestId, source); expect((await importSelection(sql, env, owner, requestId, source)).import.id).toBe(batch.import.id);
      for (const f of batch.files) { await importOne(sql, env, f.id); await importOne(sql, env, f.id); }
      const ready = await importView(sql, owner, batch.import.id); imports.push(batch.import.id);
      for (const variant of selected) expect(ready.files.find(f => f.name === `${variant}.png`)).toMatchObject({ state: 'ready', sha256: digest(png(variant, version === 'v2' ? 2 : 1)) });
      expect(Number(ready.import.reserved_bytes)).toBe(0); expect(Number(ready.import.consumed_bytes)).toBe(selected.reduce((n, v) => n + png(v, version === 'v2' ? 2 : 1).length, 0));
      return Object.fromEntries(selected.map(v => [v, ready.files.find(f => f.name === `${v}.png`)!.id])) as Record<Variant, string>;
    };
    const media = await imported(variants, 'v1'), plan = multiPlatformPlan(media), requestId = crypto.randomUUID();
    const crossedReference = structuredClone(plan), crossedAd = crossedReference.targets[1].steps.find(s => s.tool === 'tiktok_create_ads')!;
    crossedReference.creativeGroups = undefined;
    (crossedAd.arguments.configuration as Row).creatives[0].image_ids = [ref('meta/upload-square', '/result/images/*/hash', 'meta-image')];
    await expect(invoke('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: crossedReference })).rejects.toThrow('earlier step of the same target');
    expect(provider.meta.writes).toHaveLength(0); expect(provider.writes).toHaveLength(0);
    const draft = await invoke('prepare_campaign_launch', { requestId, plan }); expect((await invoke('prepare_campaign_launch', { requestId, plan })).id).toBe(draft.id);
    const saved = await store.read(draft.id); expect(saved.plan.assets.map(a => a.mediaId).sort()).toEqual(Object.values(media).sort()); expect(saved.plan.assets).toHaveLength(2);
    expect(saved.plan.creativeGroups!.flatMap(g => g.uses)).toHaveLength(16);
    await expect(invoke('continue_campaign_launch', identity(draft))).rejects.toThrow('approve'); expect(provider.meta.writes).toHaveLength(0); expect(provider.writes).toHaveLength(0);
    let done = await invoke('publish_campaign_launch', { ...identity(draft), confirm: true });
    done = await invoke('publish_campaign_launch', { ...identity(draft), confirm: true });
    if (musicUnavailable) {
      for (let n = 0; n < 16 && !done.targets.find((t: Row) => t.id === 'meta').steps.every((s: Row) => s.status === 'succeeded'); n++) done = await invoke('continue_campaign_launch', identity(done));
      expect((await store.read(done.id)).steps['tiktok/music-square'].status).toBe('waiting');
      expect(provider.meta.writes.filter(w => w.endpoint === 'ads')).toHaveLength(8);
      expect(provider.writes.filter(w => w.endpoint === 'ad/create/')).toHaveLength(0);
      expect(provider.writes.filter(w => w.endpoint === 'file/image/ad/upload/')).toHaveLength(1);
      const before = [provider.meta.writes.length, provider.writes.length];
      await invoke('continue_campaign_launch', identity(done)); expect([provider.meta.writes.length, provider.writes.length]).toEqual(before);
      const [pendingMusicQuota] = await sql`SELECT confirmed_ads,reserved_ads FROM launcher_runs WHERE launch_id=${done.id}`;
      expect(pendingMusicQuota).toEqual({ confirmed_ads: 8, reserved_ads: 8 });
      provider.faults.musicAvailable = true;
    }
    done = await finish(done);
    if (outage) {
      expect(done.status).toBe('needs_attention'); expect(provider.meta.writes.filter(w => w.endpoint === 'ads')).toHaveLength(8); expect(provider.writes.filter(w => w.endpoint === 'ad/create/')).toHaveLength(1);
      const [partialQuota] = await sql`SELECT confirmed_ads,reserved_ads FROM launcher_runs WHERE launch_id=${done.id}`;
      expect(partialQuota).toEqual({ confirmed_ads: 8, reserved_ads: 8 });
      const interrupted = await store.read(done.id), key = Object.keys(interrupted.steps).find(k => k.startsWith('tiktok/') && interrupted.steps[k].status === 'unknown')!;
      expect(key).toBeDefined(); const before = [provider.meta.writes.length, provider.writes.length];
      await invoke('continue_campaign_launch', identity(done)); expect([provider.meta.writes.length, provider.writes.length]).toEqual(before);
      provider.faults.blockReadback = false;
      done = await invoke('reconcile_campaign_launch_step', { ...identity(done), targetId: 'tiktok', stepId: key.slice('tiktok/'.length) });
      expect([provider.meta.writes.length, provider.writes.length]).toEqual(before);
      done = await finish(done); expect(provider.meta.writes).toHaveLength(before[0]);
    }
    expect(done.status, progress(done)).toBe('created_paused');
    for (const [endpoint, expected] of [['adimages', 2], ['campaigns', 2], ['adsets', 4], ['adcreatives', 8], ['ads', 8]] as const) expect(provider.meta.writes.filter(w => w.endpoint === endpoint)).toHaveLength(expected);
    for (const [endpoint, expected] of [['file/image/ad/upload/', 2], ['campaign/create/', 2], ['adgroup/create/', 4], ['ad/create/', 8]] as const) expect(provider.writes.filter(w => w.endpoint === endpoint)).toHaveLength(expected);
    if (!musicUnavailable) expect(provider.recommendations).toHaveLength(2);
    expect(new Set(provider.recommendations.map(urls => urls[0])).size).toBe(2);
    for (const campaign of provider.meta.writes.filter(w => w.endpoint === 'campaigns')) expect(provider.meta.writes.filter(w => w.endpoint === 'adsets' && String(w.body.campaign_id) === campaign.id)).toHaveLength(2);
    for (const group of provider.meta.writes.filter(w => w.endpoint === 'adsets')) expect(provider.meta.writes.filter(w => w.endpoint === 'ads' && String(w.body.adset_id) === group.id)).toHaveLength(2);
    for (const campaign of provider.writes.filter(w => w.endpoint === 'campaign/create/')) expect(provider.writes.filter(w => w.endpoint === 'adgroup/create/' && w.body.campaign_id === campaign.id)).toHaveLength(2);
    for (const group of provider.writes.filter(w => w.endpoint === 'adgroup/create/')) expect(provider.writes.filter(w => w.endpoint === 'ad/create/' && w.body.adgroup_id === group.id)).toHaveLength(2);
    for (const variant of variants) {
      expect(provider.meta.writes.filter(w => w.endpoint === 'adimages' && w.body.bytes === png(variant).toString('base64'))).toHaveLength(1);
      expect(provider.writes.filter(w => w.endpoint === 'file/image/ad/upload/' && w.body.bytesBase64 === png(variant).toString('base64'))).toHaveLength(1);
    }
    for (const ad of provider.meta.writes.filter(w => w.endpoint === 'ads')) {
      const variant = ad.body.name.endsWith('square') ? 'square' : 'story', creative = provider.meta.entities.get(String(ad.body.creative.creative_id))!;
      expect(creative).toMatchObject(nativeSpec('separate-ads', variant, digest(png('square')), digest(png('story')))); expect(provider.entities.has(ad.id)).toBe(false);
    }
    for (const ad of provider.writes.filter(w => w.endpoint === 'ad/create/')) {
      const variant = ad.body.creatives[0].ad_name.endsWith('square') ? 'square' : 'story'; expect(ad.body.creatives[0].image_ids).toEqual([tikImage(variant)]); expect(provider.meta.entities.has(ad.id)).toBe(false);
    }
    const initial = { meta: provider.meta.writes.slice(), tiktok: provider.writes.slice() };
    await invoke('publish_campaign_launch', { ...identity(done), confirm: true }); await invoke('continue_campaign_launch', identity(done));
    expect(provider.meta.writes).toEqual(initial.meta); expect(provider.writes).toEqual(initial.tiktok);
    const [charged] = await sql`SELECT confirmed_ads,reserved_ads FROM launcher_runs WHERE launch_id=${done.id}`; expect(charged).toEqual({ confirmed_ads: 16, reserved_ads: 0 });

    const duplicateId = crypto.randomUUID(), duplicate = await invoke('duplicate_campaign_launch', { id: done.id, requestId: duplicateId, title: 'Explicitly approved second campaign graph' });
    expect((await invoke('duplicate_campaign_launch', { id: done.id, requestId: duplicateId, title: duplicate.title })).id).toBe(duplicate.id);
    const copied = await store.read(duplicate.id); expect(copied.plan.assets).toEqual(saved.plan.assets); expect(copied.approvedAt).toBeNull(); expect(Object.values(copied.steps).every(s => s.status === 'pending')).toBe(true);
    await expect(invoke('continue_campaign_launch', identity(duplicate))).rejects.toThrow('approve'); expect(storage.objects.size).toBe(2);
    const [unapprovedCopy] = await sql`SELECT count(*)::int AS n FROM launcher_runs WHERE launch_id=${duplicate.id}`; expect(unapprovedCopy.n).toBe(0);
    const copiedDone = await finish(await invoke('publish_campaign_launch', { ...identity(duplicate), confirm: true }));
    expect(copiedDone.status, progress(copiedDone)).toBe('created_paused');
    expect(provider.meta.writes.filter(w => w.endpoint === 'ads')).toHaveLength(16); expect(provider.writes.filter(w => w.endpoint === 'ad/create/')).toHaveLength(16);
    expect(provider.meta.writes.filter(w => w.endpoint === 'adimages')).toHaveLength(4); expect(provider.writes.filter(w => w.endpoint === 'file/image/ad/upload/')).toHaveLength(4);
    expect(new Set(provider.writes.filter(w => w.endpoint === 'file/image/ad/upload/').map(w => w.body.file_name)).size).toBe(4);
    const beforeCopyRetry = [provider.meta.writes.length, provider.writes.length]; await invoke('publish_campaign_launch', { ...identity(copiedDone), confirm: true }); expect([provider.meta.writes.length, provider.writes.length]).toEqual(beforeCopyRetry);
    const originalImport = await importView(sql, owner, imports[0]); expect(originalImport.files).toHaveLength(2); expect(Number(originalImport.import.consumed_bytes)).toBe(png('square').length + png('story').length); expect(storage.objects.size).toBe(2);

    const replacement = await imported(['square'], 'v2'), snapshots = { meta: structuredClone(provider.meta.entities), tiktok: structuredClone(provider.entities) };
    const selectedTikTok = initial.tiktok.find(w => w.endpoint === 'ad/create/' && w.body.creatives[0].ad_name.endsWith('square'))!;
    const selectedMeta = initial.meta.find(w => w.endpoint === 'ads' && w.body.name.endsWith('square'))!;
    const editedIds: string[] = [];
    for (const platform of ['tiktok_ads', 'meta_ads'] as const) {
      const isMeta = platform === 'meta_ads', target = isMeta ? 'meta' : 'tiktok', selected = isMeta ? selectedMeta : selectedTikTok;
      const editPlan = planSchema.parse({ title: `Replace one square on ${target}`, brief: 'Preserve all other ads, other platform, story, text, CTA, URL and delivery status.', intent: 'edit', assets: [{ id: 'square', name: 'square-v2.png', mimeType: 'image/png', mediaId: replacement.square }],
        creativeGroups: [{ id: 'replacement', label: 'Selected square', format: isMeta ? 'image' : 'carousel', media: [{ assetId: 'square', role: isMeta ? 'variant' : 'card', ratio: '1:1' }], uses: [{ targetId: target, stepId: 'replace' }] }],
        targets: [{ id: target, platform, accountId: isMeta ? '123' : advertiser, currency: 'EUR', formats: [isMeta ? 'image' : 'carousel'], steps: [
          { id: 'upload-square', label: 'Upload replacement once', tool: isMeta ? 'meta_upload_ad_image' : 'tiktok_upload_ad_image', arguments: { bytesBase64: { $asset: 'square', field: 'bytesBase64' }, ...(!isMeta ? { fileName: `replacement-${crypto.randomUUID()}.png` } : {}) } },
          ...(isMeta ? [{ id: 'creative', label: 'Preserve copy', tool: 'meta_create_adcreative', arguments: { name: 'Selected replacement', spec: nativeSpec('separate-ads', 'square') } }] : [{ id: 'music-square', label: 'Verify approved music for replacement', tool: 'tiktok_get_carousel_music', phase: 'check', arguments: { imageIds: [ref('upload-square', '/media/id', 'tt-image')] }, ready: { path: '/musics/0/music_id', equals: musicId } }]),
          { id: 'replace', label: 'Update selected existing ad', tool: isMeta ? 'meta_update_ad_creative' : 'tiktok_update_ads', arguments: isMeta ? { adId: selected.id, creativeId: ref('creative') } : { configuration: { adgroup_id: selectedTikTok.body.adgroup_id, creatives: [{ ad_id: selected.id, image_ids: [ref('upload-square', '/media/id', 'tt-image')], music_id: musicId }] } } },
        ] }] });
      const before = { meta: provider.meta.writes.length, tiktok: provider.writes.length }, edit = await invoke('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: editPlan });
      editedIds.push(edit.id); await expect(invoke('continue_campaign_launch', identity(edit))).rejects.toThrow('approve');
      expect([provider.meta.writes.length, provider.writes.length]).toEqual([before.meta, before.tiktok]);
      const edited = await finish(await invoke('publish_campaign_launch', { ...identity(edit), confirm: true })); expect(edited.status, progress(edited)).toBe('completed');
      if (isMeta) {
        expect(provider.writes).toHaveLength(before.tiktok); expect(provider.entities).toEqual(snapshots.tiktok); expect(provider.meta.writes.slice(before.meta).map(w => w.endpoint)).toEqual(['adimages', 'adcreatives', selected.id]);
        const creative = provider.meta.writes[before.meta + 1]; expect(creative.body).toMatchObject(nativeSpec('separate-ads', 'square', digest(png('square', 2))));
        for (const [id, value] of snapshots.meta) expect(provider.meta.entities.get(id)).toEqual(id === selected.id ? { ...value, creative: { creative_id: creative.id } } : value);
      } else {
        expect(provider.meta.writes).toHaveLength(before.meta); expect(provider.meta.entities).toEqual(snapshots.meta);
        expect(provider.writes.slice(before.tiktok).map(w => w.endpoint)).toEqual(['file/image/ad/upload/', 'ad/update/']);
        for (const [id, value] of snapshots.tiktok) expect(provider.entities.get(id)).toEqual(id === selected.id ? { ...value, image_ids: [tikImage('square', 2)] } : value);
        snapshots.tiktok = structuredClone(provider.entities);
      }
      const after = [provider.meta.writes.length, provider.writes.length]; await invoke('publish_campaign_launch', { ...identity(edited), confirm: true }); await invoke('continue_campaign_launch', identity(edited)); expect([provider.meta.writes.length, provider.writes.length]).toEqual(after);
    }
    expect(storage.objects.size).toBe(3); expect(imports).toHaveLength(2);
    const charges = await sql`SELECT confirmed_ads,reserved_ads FROM launcher_runs WHERE launch_id IN (${done.id}::uuid,${copiedDone.id}::uuid,${editedIds[0]}::uuid,${editedIds[1]}::uuid)`;
    expect(charges).toHaveLength(4); expect(charges.reduce((n, row) => n + row.confirmed_ads, 0)).toBe(32); expect(charges.every(row => row.reserved_ads === 0)).toBe(true);
  }, 30000);
});
