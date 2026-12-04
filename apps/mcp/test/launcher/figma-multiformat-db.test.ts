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
import { variants, png, digest, fixtureStorage, simulatedProviders, creationPlan, nativeSpec, nodeIds, dimensions, type Mode, type Variant, type Row } from './figma-graph-fixtures';

const url = process.env.LAUNCHER_DATABASE_URL_TEST;
if (url && !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\w+_test$/.test(url))
  throw new Error('Dedicated local test database required.');
const db = url ? sqlClient(url) : null, sql = db?.sql as unknown as Sql;
describe.skipIf(!db)('Figma multi-format → durable READY → full Meta graph (simulated providers)', () => {
  const owner = { orgId: crypto.randomUUID(), clerkUserId: `figma-graph-${crypto.randomUUID()}`, plan: 'pro', orgCreatedAt: '2026-01-01', dev: false } as BoundAccount;
  let connection: string, userId: string;
  const encryptionKey = 'c'.repeat(64), clientId = 'graph-fixture-client';
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${owner.orgId},'Disposable Figma graph fixture','pro')`;
    const [user] = await sql`INSERT INTO users(clerk_user_id) VALUES(${owner.clerkUserId}) RETURNING id`; userId = user.id;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${owner.orgId},${userId},'owner')`;
    const encrypted = await encryptToken(JSON.stringify({ access_token: 'fixture-figma-token', expires_at: Date.now() + 3600000 }), encryptionKey);
    const [created] = await sql`SELECT launcher_connect_figma_account(${owner.orgId},${owner.orgId},${clientId},${owner.clerkUserId},'Figma fixture',${encrypted},${JSON.stringify(CLOUD_SCOPES.figma)}::jsonb,${userId}) AS id`; connection = created.id;
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${owner.orgId}`;
    if (userId) await sql`DELETE FROM users WHERE id=${userId}`;
    await db!.close();
  });

  it.each<Mode>(['placement-adaptation', 'separate-ads'])('%s reuses two uploads across 2×2×2, preserves exact media/copy and safely replaces only one square', async mode => {
    const storage = fixtureStorage(), provider = simulatedProviders(); vi.stubGlobal('fetch', provider.request);
    const env = { TOKEN_ENCRYPTION_KEY: encryptionKey, LAUNCHER_FIGMA_CLIENT_ID: clientId, LAUNCHER_MEDIA: storage.bucket,
      LAUNCHER_QUEUE: { send: vi.fn(async () => {}) } as unknown as Queue, LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ meta_ads: ['123'] }) } as Env;
    const store = launchStore(sql, owner), tools = collect('meta_ads', { accessToken: 'fixture-meta-token' });
    const deps = { store, account: owner, env, accessible: async (target: LaunchPlan['targets'][number]) => { expect(target.platform).toBe('meta_ads'); expect(target.accountId).toBe('123'); },
      call: async (name: string, args: Row) => { const tool = tools.find(t => t.name === name); expect(tool).toBeDefined(); return await tool!.handler(args) as any; },
      freeze: (plan: LaunchPlan, requestId: string) => freezeMedia(plan, sql, env, owner, requestId),
      reserve: (launch: Launch) => reserveLaunch(sql, env, owner, launch),
      hydrate: (plan: LaunchPlan, step: LaunchPlan['targets'][number]['steps'][number]) => hydrateStep(plan, step, sql, env, owner) };
    const invoke = async (name: Parameters<typeof launcherWorkspace>[0], args: Row): Promise<Row> => {
      const result = await launcherWorkspace(name, args, deps);
      if (name === 'publish_campaign_launch' || name === 'continue_campaign_launch') await settleRun(sql, owner, args.id);
      return result;
    };
    const identity = (view: Row) => ({ id: view.id, revision: view.revision, approvalHash: view.approvalHash });
    const complete = async (view: Row) => {
      let next = await invoke('publish_campaign_launch', { ...identity(view), confirm: true });
      const [reserved] = await sql`SELECT confirmed_ads+reserved_ads AS total FROM launcher_runs WHERE launch_id=${view.id}`;
      expect(reserved.total).toBe(view.intent === 'edit' ? 0 : 8);
      if (next.needsContinuation) next = await invoke('publish_campaign_launch', { ...identity(view), confirm: true });
      for (let attempt = 0; next.needsContinuation && attempt < 20; attempt++) next = await invoke('continue_campaign_launch', identity(next));
      expect(next.status, JSON.stringify(next)).toBe(view.intent === 'edit' ? 'completed' : 'created_paused'); return next;
    };
    const importIds: string[] = [];
    const importSources = async (selected: Variant[], version: string) => {
      const files = selected.map(v => ({ provider: 'figma' as const, connectionId: connection, fileId: `FileA:${nodeIds[v]}`, version })), requestId = crypto.randomUUID();
      const batch = await importSelection(sql, env, owner, requestId, files);
      expect((await importSelection(sql, env, owner, requestId, files)).import.id).toBe(batch.import.id);
      for (const file of batch.files) { await importOne(sql, env, file.id); await importOne(sql, env, file.id); }
      const ready = await importView(sql, owner, batch.import.id);
      importIds.push(ready.import.id);
      expect(Number(ready.import.reserved_bytes)).toBe(0);
      expect(Number(ready.import.consumed_bytes)).toBe(selected.reduce((total, v) => total + png(v, version === 'v2' ? 2 : 1).length, 0));
      expect(ready.files).toHaveLength(selected.length);
      for (const variant of selected) {
        const file = ready.files.find(f => f.name === `${variant}.png`)!;
        expect(file).toBeDefined(); expect(file.state).toBe('ready'); expect(file.sha256).toBe(digest(png(variant, version === 'v2' ? 2 : 1)));
      }
      expect(JSON.stringify(ready)).not.toMatch(/figmaExport|fixture-figma-token|s3-alpha-sig/);
      return Object.fromEntries(selected.map(v => [v, ready.files.find(f => f.name === `${v}.png`)!.id])) as Record<Variant, string>;
    };
    const media = await importSources(variants, 'v1'); expect(storage.objects.size).toBe(2); expect(provider.writes).toHaveLength(0);
    const plan = creationPlan(mode, media), requestId = crypto.randomUUID();
    const wrongRatio = structuredClone(plan); wrongRatio.creativeGroups![0].media[0].ratio = '9:16';
    await expect(invoke('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: wrongRatio })).rejects.toThrow('ratio differs');
    const missingAsset = structuredClone(plan); missingAsset.assets = missingAsset.assets.filter(a => a.id !== 'square');
    await expect(invoke('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: missingAsset })).rejects.toThrow('must reference selected media');
    if (mode === 'placement-adaptation') {
      const wrongPlacements = structuredClone(plan);
      const spec = wrongPlacements.targets[0].steps.find(s => s.tool === 'meta_create_adcreative')!.arguments.spec as Row;
      spec.asset_feed_spec.asset_customization_rules[0].image_label.name = 'story';
      spec.asset_feed_spec.asset_customization_rules[1].image_label.name = 'square';
      await expect(invoke('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: wrongPlacements })).rejects.toThrow('placement is not bound');
    }
    expect(provider.writes).toHaveLength(0);
    const draft = await invoke('prepare_campaign_launch', { requestId, plan });
    expect((await invoke('prepare_campaign_launch', { requestId, plan })).id).toBe(draft.id);
    expect(draft.status).toBe('draft'); expect(draft.approvedAt).toBeNull();
    await expect(invoke('continue_campaign_launch', identity(draft))).rejects.toThrow('approve');
    await expect(invoke('publish_campaign_launch', { ...identity(draft), approvalHash: '0'.repeat(64), confirm: true })).rejects.toThrow();
    await expect(invoke('publish_campaign_launch', { ...identity(draft), confirm: false })).rejects.toThrow();
    expect(provider.writes).toHaveLength(0);
    const saved = await store.read(draft.id);
    expect(saved.plan.assets.map(a => a.frozen?.dimensions)).toEqual(variants.map(v => dimensions[v]));
    expect(saved.plan.creativeGroups?.flatMap(g => g.uses)).toHaveLength(8);
    const done = await complete(draft), initialWrites = provider.writes.slice();
    const byEndpoint = (endpoint: string) => initialWrites.filter(w => w.endpoint === endpoint);
    expect(byEndpoint('adimages')).toHaveLength(2); expect(byEndpoint('campaigns')).toHaveLength(2); expect(byEndpoint('adsets')).toHaveLength(4); expect(byEndpoint('adcreatives')).toHaveLength(8); expect(byEndpoint('ads')).toHaveLength(8);
    for (const variant of variants) expect(byEndpoint('adimages').filter(w => w.body.bytes === png(variant).toString('base64'))).toHaveLength(1);
    for (const campaign of byEndpoint('campaigns')) expect(byEndpoint('adsets').filter(w => String(w.body.campaign_id) === campaign.id)).toHaveLength(2);
    for (const group of byEndpoint('adsets')) expect(byEndpoint('ads').filter(w => String(w.body.adset_id) === group.id)).toHaveLength(2);
    for (const ad of byEndpoint('ads')) {
      const creative = provider.entities.get(String(ad.body.creative.creative_id))!;
      const variant = ad.body.name.endsWith('square') ? 'square' : 'story';
      expect(creative).toMatchObject(nativeSpec(mode, variant, digest(png('square')), digest(png('story'))));
      expect(ad.body.status).toBe('PAUSED');
    }
    const writesBeforeRetry = provider.writes.length;
    await invoke('continue_campaign_launch', identity(done)); await invoke('publish_campaign_launch', { ...identity(done), confirm: true });
    expect(provider.writes).toHaveLength(writesBeforeRetry); expect(storage.objects.size).toBe(2);
    const [charged] = await sql`SELECT confirmed_ads,reserved_ads FROM launcher_runs WHERE launch_id=${done.id}`;
    expect(charged).toEqual({ confirmed_ads: 8, reserved_ads: 0 });

    const readsBeforeCopy = provider.request.mock.calls.length, duplicateRequest = crypto.randomUUID();
    const duplicate = await invoke('duplicate_campaign_launch', { id: done.id, requestId: duplicateRequest, title: 'Reviewed copy' });
    expect((await invoke('duplicate_campaign_launch', { id: done.id, requestId: duplicateRequest, title: 'Reviewed copy' })).id).toBe(duplicate.id);
    const copied = await store.read(duplicate.id);
    expect(copied.plan.assets).toEqual(saved.plan.assets); expect(copied.approvedAt).toBeNull(); expect(copied.plan.activate).toBe(false);
    expect(Object.values(copied.steps).every(s => s.status === 'pending' && !s.result)).toBe(true);
    await expect(invoke('continue_campaign_launch', identity(duplicate))).rejects.toThrow('approve');
    expect(provider.request.mock.calls).toHaveLength(readsBeforeCopy); expect(provider.writes).toHaveLength(writesBeforeRetry);
    const revisedPlan = structuredClone(plan); revisedPlan.title = 'Renamed copy';
    revisedPlan.assets = variants.map(v => ({ id: v, name: `${v}.png`, mimeType: 'image/png', reuse: true }));
    const revised = await invoke('revise_campaign_launch', { ...identity(duplicate), plan: revisedPlan });
    expect(revised.revision).toBe(duplicate.revision + 1); expect(revised.approvalHash).not.toBe(duplicate.approvalHash); expect(revised.approvedAt).toBeNull();
    expect((await store.read(duplicate.id)).plan.assets).toEqual(saved.plan.assets);
    await expect(invoke('publish_campaign_launch', { ...identity(duplicate), confirm: true })).rejects.toThrow();
    await expect(invoke('continue_campaign_launch', identity(revised))).rejects.toThrow('approve');
    expect(provider.writes).toHaveLength(writesBeforeRetry); expect(storage.objects.size).toBe(2);
    const [unapproved] = await sql`SELECT count(*)::int AS n FROM launcher_runs WHERE launch_id=${duplicate.id}`;
    expect(unapproved.n).toBe(0);
    const originalImport = await importView(sql, owner, importIds[0]);
    expect(originalImport.files).toHaveLength(2); expect(Number(originalImport.import.reserved_bytes)).toBe(0);
    expect(Number(originalImport.import.consumed_bytes)).toBe(png('square').length + png('story').length);

    const replacement = await importSources(['square'], 'v2');
    const selectedAd = byEndpoint('ads').find(w => w.body.name.endsWith('square'))!, beforeEntities = structuredClone(provider.entities);
    const editPlan = planSchema.parse({ title: 'Replace selected square only', brief: 'Keep story, copy, CTA, URL, all other ads and statuses unchanged.', intent: 'edit',
      assets: [{ id: 'square', name: 'square-v2.png', mimeType: 'image/png', mediaId: replacement.square }, ...(mode === 'placement-adaptation' ? [{ id: 'story', name: 'story.png', mimeType: 'image/png', native: { platform: 'meta_ads', accountId: '123', kind: 'image', id: digest(png('story')) } }] : [])],
      creativeGroups: [{ id: 'replacement', label: 'Selected creative', format: 'image', media: [{ assetId: 'square', role: 'variant', ratio: '1:1' }, ...(mode === 'placement-adaptation' ? [{ assetId: 'story', role: 'variant', ratio: '9:16' }] : [])], uses: [{ targetId: 'meta', stepId: 'replace' }] }],
      targets: [{ id: 'meta', platform: 'meta_ads', accountId: '123', currency: 'EUR', formats: ['image'], steps: [
        { id: 'upload-square', label: 'Upload replacement square once', tool: 'meta_upload_ad_image', arguments: { bytesBase64: { $asset: 'square', field: 'bytesBase64' } } },
        { id: 'creative', label: 'Preserve copy and story', tool: 'meta_create_adcreative', arguments: { name: 'Selected creative replacement', spec: nativeSpec(mode, 'square', undefined, { $asset: 'story', field: 'nativeId' }) } },
        { id: 'replace', label: 'Replace only selected ad', tool: 'meta_update_ad_creative', arguments: { adId: selectedAd.id, creativeId: ref('creative') } },
      ] }] });
    const edit = await invoke('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: editPlan });
    await expect(invoke('continue_campaign_launch', identity(edit))).rejects.toThrow('approve'); expect(provider.writes).toHaveLength(writesBeforeRetry);
    const edited = await complete(edit), editWrites = provider.writes.slice(writesBeforeRetry);
    expect(editWrites.map(w => w.endpoint)).toEqual(['adimages', 'adcreatives', selectedAd.id]);
    expect(editWrites[0].body.bytes).toBe(png('square', 2).toString('base64'));
    expect(provider.entities.get(editWrites[1].id)).toMatchObject(nativeSpec(mode, 'square', digest(png('square', 2)), digest(png('story'))));
    for (const [id, entity] of beforeEntities) expect(provider.entities.get(id)).toEqual(id === selectedAd.id ? { ...entity, creative: { creative_id: editWrites[1].id } } : entity);
    await invoke('continue_campaign_launch', identity(edited)); await invoke('publish_campaign_launch', { ...identity(edited), confirm: true });
    expect(provider.writes).toHaveLength(writesBeforeRetry + 3); expect(storage.objects.size).toBe(3);
    const charges = await sql`SELECT launch_id,confirmed_ads,reserved_ads FROM launcher_runs WHERE launch_id IN (${done.id}::uuid,${edited.id}::uuid,${duplicate.id}::uuid)`;
    expect(charges).toHaveLength(2); expect(charges.reduce((total, row) => total + row.confirmed_ads + row.reserved_ads, 0)).toBe(8);
    expect((await store.read(done.id)).hash).toBe(saved.hash); expect((await store.read(duplicate.id)).approvedAt).toBeNull();
  }, 30000);
});
