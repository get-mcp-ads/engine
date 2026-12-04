import { describe, expect, it, vi } from 'vitest';
import { amendSteps } from '../../src/launcher/amend';
import { executeLaunch, type ExecuteTool } from '../../src/launcher/engine';
import { freezeMedia } from '../../src/launcher/frozen-media';
import { hashPlan } from '../../src/launcher/store';
import { type Asset, type Launch, type LaunchPlan } from '../../src/launcher/schema';
import { launcherWorkspace } from '../../src/launcher/workspace';
import type { Sql } from '../../src/db';
import { memoryStore, metaPlan, png, ref } from './fixtures';

const ORIGINAL = '11111111-1111-4111-8111-111111111111';
const REPLACEMENT = '22222222-2222-4222-8222-222222222222';
const owner = { orgId: 'org', clerkUserId: 'user', plan: 'pro' as const, orgCreatedAt: '2026-01-01', permission: 'write' as const };
const env = { LAUNCHER_MODE: 'production' };
const accessible = async () => {};
const out = (value: unknown, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
const refusal = { applied: false, outcome: 'rejected', error: 'Creative rejected.', code: 100 };
const replacementPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6bOQAAAAASUVORK5CYII=';
const hydrate = async (value: LaunchPlan): Promise<LaunchPlan> => ({ ...value, assets: value.assets.map(asset => ({ ...asset, bytesBase64: asset.mediaId === ORIGINAL ? png : replacementPng })) });

function input(plan: LaunchPlan): LaunchPlan {
  return { ...structuredClone(plan), assets: plan.assets.map(({ frozen: _frozen, nativeVerified: _verified, ...asset }) => ({ ...asset })) };
}
function plan(): LaunchPlan {
  const value = metaPlan();
  value.assets = [{ id: 'hero', name: 'Figma frame.png', mimeType: 'image/png', mediaId: ORIGINAL }];
  value.targets[0].steps = value.targets[0].steps.filter(s => ['image', 'creative', 'ad'].includes(s.id));
  value.targets[0].steps[2].arguments.adSetId = '321';
  value.creativeGroups = [{ id: 'hero_group', label: 'Figma creative', format: 'image', media: [{ assetId: 'hero', role: 'variant' }], uses: [{ targetId: 'meta', stepId: 'ad' }] }];
  return value;
}
const freeze = vi.fn(async (value: LaunchPlan): Promise<LaunchPlan> => ({
  ...value,
  assets: value.assets.map(asset => ({ ...asset, frozen: { sha256: (asset.mediaId === ORIGINAL ? 'a' : 'b').repeat(64), byteLength: 68, expiresAt: '2027-01-01T00:00:00.000Z' } })),
}));
function provider(reject = false) {
  return vi.fn<ExecuteTool>(async (name, args) => {
    if (name === 'meta_get_adset_configuration') return out({ adset: { id: '321', campaign_id: '654' } });
    if (!args.confirm) return out({ applied: false, payload: args });
    if (name === 'meta_create_ad' && reject) return out(refusal, true);
    return out({ applied: true, result: name === 'meta_upload_ad_image' ? { images: { hero: { hash: reject ? 'original-image' : 'replacement-image' } } } : { id: name === 'meta_create_adcreative' ? reject ? '800' : '900' : '901' } });
  });
}
async function refused(freezer: NonNullable<Parameters<typeof launcherWorkspace>[2]['freeze']> = freeze, proposed = plan()) {
  const setup = await memoryStore(proposed), call = provider(true);
  const preview = await launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: proposed }, { store: setup.store, account: owner, env, accessible, call, freeze: freezer }) as any;
  let launch = await setup.store.approve(await setup.store.read(preview.id));
  launch = (await executeLaunch(launch, setup.store, call, env, accessible, undefined, hydrate)).launch;
  expect(launch.steps['meta/image'].status).toBe('succeeded');
  expect(launch.steps['meta/creative'].status).toBe('succeeded');
  expect(launch.steps['meta/ad']).toMatchObject({ status: 'blocked', result: refusal });
  return { ...setup, launch };
}
const revise = (launch: Launch, next: LaunchPlan, deps: Parameters<typeof launcherWorkspace>[2]) => launcherWorkspace('revise_campaign_launch', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, plan: next }, deps);
function replacementPlan(launch: Launch): LaunchPlan {
  const next = input(launch.plan);
  next.assets[0] = { id: 'hero', name: 'Original Figma frame.png', mimeType: 'image/png', reuse: true };
  next.assets.push({ id: 'replacement', name: 'New Figma frame.png', mimeType: 'image/png', mediaId: REPLACEMENT });
  const steps = next.targets[0].steps;
  const image = { ...structuredClone(steps[0]), id: 'image_new', arguments: { bytesBase64: { $asset: 'replacement', field: 'bytesBase64' } } };
  const creative = structuredClone(steps[1]); creative.id = 'creative_new';
  (creative.arguments.spec as any).object_story_spec.link_data.image_hash = ref('image_new', '/result/images/*/hash', 'image-hash');
  steps.splice(2, 0, image, creative);
  steps.at(-1)!.arguments.creativeId = ref('creative_new');
  next.creativeGroups![0].media[0].assetId = 'replacement';
  return next;
}

describe('Amendments keep the media already consumed by native objects', () => {
  it('rejects replacing a ready Figma medium under the asset ID consumed by a successful upload and creative', async () => {
    const { store, launch } = await refused(), next = input(launch.plan), call = provider();
    next.assets[0].mediaId = REPLACEMENT;
    await expect(revise(launch, next, { store, account: owner, env, accessible, call, freeze })).rejects.toThrow(/Asset hero.*already consumed/);
    expect(await store.read(launch.id)).toEqual(launch);
    expect(call.mock.calls.filter(([, args]) => args.confirm === true)).toHaveLength(0);
  });

  it('allows a new asset and new upload/creative, keeps old receipts and requires approval before resuming only the new steps', async () => {
    const { store, launch } = await refused(), next = replacementPlan(launch), call = provider();
    const preview = await revise(launch, next, { store, account: owner, env, accessible, call, freeze }) as any;
    const saved = await store.read(launch.id);
    expect(preview).toMatchObject({ revision: launch.revision + 1, approvedAt: null });
    expect(saved.hash).not.toBe(launch.hash);
    expect(saved.steps['meta/image']).toEqual(launch.steps['meta/image']);
    expect(saved.steps['meta/creative']).toEqual(launch.steps['meta/creative']);
    expect(saved.plan.assets[0]).toMatchObject({ mediaId: ORIGINAL, frozen: launch.plan.assets[0].frozen });
    expect(saved.plan.assets[1]).toMatchObject({ mediaId: REPLACEMENT, frozen: { sha256: 'b'.repeat(64) } });
    await expect(launcherWorkspace('continue_campaign_launch', { id: saved.id, revision: saved.revision, approvalHash: saved.hash }, { store, account: owner, env, accessible, call })).rejects.toThrow('approve');
    expect(call.mock.calls.filter(([, args]) => args.confirm === true)).toHaveLength(0);

    const finished = (await executeLaunch(await store.approve(saved), store, call, env, accessible, undefined, hydrate)).launch;
    const writes = call.mock.calls.filter(([, args]) => args.confirm === true);
    expect(writes.map(([name]) => name)).toEqual(['meta_upload_ad_image', 'meta_create_adcreative', 'meta_create_ad']);
    expect(writes[0][1].bytesBase64).toBe(replacementPng);
    expect(writes[2][1].creativeId).toBe('900');
    expect(finished.steps['meta/image']).toEqual(launch.steps['meta/image']);
    expect(finished.steps['meta/creative']).toEqual(launch.steps['meta/creative']);
    expect(finished.steps['meta/ad'].status).toBe('succeeded');
  });

  it.each(['ready', 'expired'])('keeps a renamed %s original and its verified dimensions without freezing it again', async (state) => {
    const now = Date.now(), proposed = plan();
    proposed.creativeGroups![0].media[0].ratio = '1:1';
    const rows = new Map([ORIGINAL, REPLACEMENT].map(id => [id, {
      id, source: {}, state: 'ready', mime_type: 'image/png', object_key: id,
      sha256: (id === ORIGINAL ? 'a' : 'b').repeat(64), byte_length: Buffer.from(png, 'base64').length,
      expires_at: new Date(now + (id === ORIGINAL ? 60_000 : 86_400_000)).toISOString(),
    }]));
    const sql = vi.fn(async (_query: TemplateStringsArray, id: unknown) => [rows.get(String(id))]) as unknown as Sql;
    const get = vi.fn(async (key: string) => ({ body: new Response(Buffer.from(key === ORIGINAL ? png : replacementPng, 'base64')).body! }));
    const mediaEnv = { ...env, LAUNCHER_MEDIA: { get } as unknown as R2Bucket };
    const freezer = vi.fn((value: LaunchPlan, requestId: string) => freezeMedia(value, sql, mediaEnv, owner, requestId));
    const { store, launch } = await refused(freezer, proposed), next = replacementPlan(launch), call = provider();
    expect(launch.plan.assets[0].frozen?.dimensions).toEqual({ width: 1, height: 1 });
    freezer.mockClear(); get.mockClear(); vi.mocked(sql).mockClear();
    const clock = state === 'expired' ? vi.spyOn(Date, 'now').mockReturnValue(now + 120_000) : undefined;
    try {
      await revise(launch, next, { store, account: owner, env: mediaEnv, accessible, call, freeze: freezer });
      const saved = await store.read(launch.id);
      expect(freezer.mock.calls.map(([value]) => value.assets.map(asset => asset.id))).toEqual([['replacement']]);
      expect(vi.mocked(sql).mock.calls.map(([, id]) => id)).not.toContain(ORIGINAL);
      expect(get.mock.calls.map(([key]) => key)).toEqual([REPLACEMENT]);
      expect(saved.plan.assets[0]).toEqual({ ...launch.plan.assets[0], name: 'Original Figma frame.png' });
      expect(saved.plan.assets[1].frozen?.dimensions).toEqual({ width: 1, height: 1 });
      expect(saved.steps['meta/image']).toEqual(launch.steps['meta/image']);
      expect(saved.steps['meta/creative']).toEqual(launch.steps['meta/creative']);
      expect(saved.approvedAt).toBeNull();
      expect(call.mock.calls.filter(([, args]) => args.confirm === true)).toHaveLength(0);
    } finally { clock?.mockRestore(); }
  });

  it('allows display/provenance changes without changing the consumed media, with a different approval hash', async () => {
    const { launch } = await refused(), next = structuredClone(launch.plan);
    next.title = 'Reviewed amendment'; next.assets[0].name = 'Renamed original.png';
    next.provenance = { 'meta/creative/spec/object_story_spec/link_data/message': { source: 'user', reference: 'Copy confirmed' } };
    expect(amendSteps(launch, next)['meta/creative']).toEqual(launch.steps['meta/creative']);
    expect(await hashPlan(next)).not.toBe(launch.hash);
  });

  it.each([
    ['ID', (asset: Asset) => { asset.native!.id = 'different-image'; }],
    ['account', (asset: Asset) => { asset.native!.accountId = '456'; }],
    ['platform', (asset: Asset) => { asset.native!.platform = 'tiktok_ads'; }],
    ['signature', (asset: Asset) => { asset.nativeVerified!.signature = 'changed'; }],
  ])('keeps the %s of a native asset consumed by a successful creative', async (_name, change) => {
    const { launch } = await refused();
    launch.plan.assets[0] = { id: 'hero', name: 'Account image', mimeType: 'image/jpeg', native: { platform: 'meta_ads', accountId: '123', kind: 'image', id: 'approved-image' }, nativeVerified: { signature: 'original' } };
    launch.plan.targets[0].steps = launch.plan.targets[0].steps.filter(s => s.id !== 'image');
    (launch.plan.targets[0].steps[0].arguments.spec as any).object_story_spec.link_data.image_hash = { $asset: 'hero', field: 'nativeId' };
    const next = structuredClone(launch.plan); change(next.assets[0]);
    expect(() => amendSteps(launch, next)).toThrow(/Asset hero.*already consumed/);
  });

  it('protects assets reached transitively through a successful creative receipt', async () => {
    const { launch } = await refused(), next = structuredClone(launch.plan);
    launch.steps['meta/image'] = { status: 'pending' };
    next.assets[0].mediaId = REPLACEMENT;
    expect(() => amendSteps(launch, next)).toThrow(/Asset hero.*already consumed/);
  });
});

describe('Revisions after an amendment never reset created objects', () => {
  it('keeps the created steps through a second revision, then creates only the new ones', async () => {
    const { store, launch } = await refused(), call = provider();
    await revise(launch, replacementPlan(launch), { store, account: owner, env, accessible, call, freeze });
    const amended = await store.read(launch.id);
    expect(amended.approvedAt).toBeNull();
    const again = replacementPlan(launch); again.title = `${again.title} (renamed)`;
    await revise(amended, again, { store, account: owner, env, accessible, call, freeze });
    const twice = await store.read(launch.id);
    expect(twice.revision).toBe(launch.revision + 2);
    expect(twice.plan.title).toBe(again.title);
    expect(twice.steps['meta/image']).toEqual(launch.steps['meta/image']);
    expect(twice.steps['meta/creative']).toEqual(launch.steps['meta/creative']);
    const finished = (await executeLaunch(await store.approve(twice), store, call, env, accessible, undefined, hydrate)).launch;
    expect(call.mock.calls.filter(([, args]) => args.confirm === true).map(([name]) => name)).toEqual(['meta_upload_ad_image', 'meta_create_adcreative', 'meta_create_ad']);
    expect(finished.steps['meta/image']).toEqual(launch.steps['meta/image']);
  });

  it('refuses to change a created step in the second revision as in the first', async () => {
    const { store, launch } = await refused(), call = provider();
    await revise(launch, replacementPlan(launch), { store, account: owner, env, accessible, call, freeze });
    const amended = await store.read(launch.id), changed = replacementPlan(launch);
    (changed.targets[0].steps.find(s => s.id === 'creative')!.arguments as any).name = 'Changed after creation';
    await expect(revise(amended, changed, { store, account: owner, env, accessible, call, freeze })).rejects.toThrow(/already created its object/);
    expect(await store.read(launch.id)).toEqual(amended);
  });

  it('keeps the created steps when the activation choice is set again before approval', async () => {
    const { store, launch } = await refused(), call = provider();
    await revise(launch, replacementPlan(launch), { store, account: owner, env, accessible, call, freeze });
    const amended = await store.read(launch.id);
    await launcherWorkspace('set_campaign_launch_activation', { id: amended.id, revision: amended.revision, approvalHash: amended.hash, activate: amended.plan.activate }, { store, account: owner, env, accessible, call });
    const saved = await store.read(launch.id);
    expect(saved.revision).toBe(amended.revision + 1);
    expect(saved.steps['meta/image']).toEqual(launch.steps['meta/image']);
    expect(saved.steps['meta/creative']).toEqual(launch.steps['meta/creative']);
  });

  it('never lets the plain revision reset a launch with a created step', async () => {
    const { store, launch } = await refused(), unapproved = { ...launch, approvedAt: null };
    await expect(store.revise(unapproved, launch.plan)).rejects.toThrow();
  });
});

describe('A stuck readiness check can be corrected', () => {
  function withCheck(launch: Launch, state: Launch['steps'][string]) {
    launch.plan.targets[0].steps.push({ id: 'ready', label: 'Video ready', tool: 'meta_get_ad_videos', phase: 'check', arguments: {}, ready: { path: '/ready', equals: true } } as any);
    launch.steps['meta/ad'] = { status: 'succeeded', result: { applied: true, result: { id: '901' } } };
    launch.steps['meta/ready'] = state;
    return launch;
  }
  it.each([
    ['waiting forever', { status: 'waiting', result: { status: 'processing' } }],
    ['blocked by the provider', { status: 'blocked', result: { failed: true }, error: 'The provider could not process this medium.' }],
  ] as const)('amends an approved launch whose check is %s, keeping created steps', async (_name, state) => {
    const { launch } = await refused(), stuck = withCheck(launch, structuredClone(state) as any);
    const next = structuredClone(stuck.plan);
    (next.targets[0].steps.at(-1) as any).ready = { path: '/video/status', equals: 'ready' };
    const steps = amendSteps(stuck, next);
    expect(steps['meta/ready']).toEqual(state.status === 'waiting' ? { status: 'pending' } : expect.objectContaining({ status: 'pending', superseded: expect.objectContaining({ status: 'blocked' }) }));
    expect(steps['meta/ad']).toEqual(stuck.steps['meta/ad']);
    expect(steps['meta/creative']).toEqual(stuck.steps['meta/creative']);
  });

  it('still refuses an uncertain write', async () => {
    const { launch } = await refused();
    launch.steps['meta/ad'] = { status: 'unknown', error: 'Timeout after POST.' };
    expect(() => amendSteps(launch, launch.plan)).toThrow(/uncertain outcome/);
  });
});
