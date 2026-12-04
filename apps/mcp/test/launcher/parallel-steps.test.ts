import { describe, expect, it } from 'vitest';
import { executeLaunch, withoutImageLinks, type ExecuteTool } from '../../src/launcher/engine';
import { planSchema } from '../../src/launcher/schema';
import { bytes, memoryStore, png, ref } from './fixtures';

const ADSET = '120249287720200372';
const out = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const env = { LAUNCHER_MODE: 'production' } as never;

function plan(images: number) {
  const steps: Record<string, unknown>[] = [];
  for (let i = 1; i <= images; i++) steps.push({ id: `image_${i}`, label: 'Upload image', tool: 'meta_upload_ad_image', arguments: { bytesBase64: bytes } });
  for (let i = 1; i <= images; i++) {
    steps.push({ id: `creative_${i}`, label: 'Create creative', tool: 'meta_create_adcreative', arguments: { name: `Creative ${i}`, spec: { object_story_spec: { page_id: '99', link_data: { image_hash: ref(`image_${i}`, '/result/images/*/hash', 'h'), link: 'https://example.test', message: 'Hello' } } } } });
    steps.push({ id: `ad_${i}`, label: 'Create ad', tool: 'meta_create_ad', arguments: { adSetId: ADSET, creativeId: ref(`creative_${i}`), name: `Ad ${i}` } });
  }
  return planSchema.parse({ title: 'Parallel', brief: 'Many independent ads.', assets: [{ id: 'hero', name: 'Hero.png', mimeType: 'image/png', bytesBase64: png }], targets: [{ id: 'meta', platform: 'meta_ads', accountId: '123', currency: 'EUR', formats: ['image'], steps }] });
}

function provider(refuse?: string) {
  let open = 0, ids = 0;
  const peak: Record<string, number> = {};
  const call: ExecuteTool = async (name, args) => {
    if (args.confirm !== true) return out({ preview: true });
    open++;
    peak[name] = Math.max(peak[name] ?? 0, open);
    await new Promise(resolve => setTimeout(resolve, 5));
    open--;
    if (refuse && args.name === refuse) return { ...out({ applied: false, outcome: 'rejected', error: 'Refused' }), isError: true };
    const id = String(++ids);
    if (name === 'meta_upload_ad_image') return out({ applied: true, result: { images: { bytes: { hash: `hash-${id}` } } } });
    return out({ applied: true, result: { id }, verification: { id, confirmed: true } });
  };
  return { call, peak };
}

async function run(images: number, refuse?: string) {
  const { store, launch } = await memoryStore(plan(images));
  const approved = await store.approve(launch);
  const native = provider(refuse);
  let state = approved;
  for (let pass = 0; pass < 40; pass++) {
    const { launch: next } = await executeLaunch(state, store, native.call, env, async () => {});
    state = next;
    const steps = Object.values(state.steps);
    if (steps.every(s => s.status === 'succeeded') || steps.some(s => s.status === 'blocked')) break;
  }
  return { state, peak: native.peak };
}

describe('Launcher runs independent Meta steps together', () => {
  it('sends the first upload alone, then the rest several at a time, and creates everything once', async () => {
    const { state, peak } = await run(12);
    expect(Object.values(state.steps).every(s => s.status === 'succeeded')).toBe(true);
    expect(peak.meta_upload_ad_image).toBeGreaterThan(6);
  });

  it('sends at most 20 Meta image uploads in one batch, and other steps 6 at a time', async () => {
    const { state, peak } = await run(26);
    expect(Object.values(state.steps).every(s => s.status === 'succeeded')).toBe(true);
    expect(peak.meta_upload_ad_image).toBeGreaterThan(12);
    expect(peak.meta_upload_ad_image).toBeLessThanOrEqual(20);
    expect(Math.max(peak.meta_create_adcreative ?? 0, peak.meta_create_ad ?? 0)).toBeLessThanOrEqual(6);
  });

  it('fills a batch across alternating creatives and ads', async () => {
    const { state, peak } = await run(8);
    expect(Object.values(state.steps).every(s => s.status === 'succeeded')).toBe(true);
    expect(Math.max(peak.meta_create_adcreative ?? 0, peak.meta_create_ad ?? 0)).toBeGreaterThan(1);
  });

  it('keeps the image hash and drops the signed Meta links from a saved upload', () => {
    const saved = withoutImageLinks({ applied: true, result: { images: { bytes: { hash: 'abc', name: 'bytes', width: 1080, height: 1350, url: 'https://scontent.example/a', url_128: 'https://scontent.example/b', url_256: 'https://scontent.example/c', url_256_width: '256' } } } });
    expect(saved).toEqual({ applied: true, result: { images: { bytes: { hash: 'abc', name: 'bytes', width: 1080, height: 1350 } } } });
  });

  it('stops at a refused first ad without creating the others', async () => {
    const { state } = await run(4, 'Ad 1');
    expect(state.steps['meta/ad_1'].status).toBe('blocked');
    expect(['meta/ad_2', 'meta/ad_3', 'meta/ad_4'].map(k => state.steps[k].status)).toEqual(['pending', 'pending', 'pending']);
  });

  it('runs TikTok video uploads together and never creates an ad before its video is ready', async () => {
    const videos = 5, steps: Record<string, unknown>[] = [
      { id: 'campaign', label: 'Create campaign', tool: 'tiktok_create_campaign_advanced', arguments: { currency: 'USD', configuration: { campaign_name: 'Video', objective_type: 'TRAFFIC', budget: 100, budget_mode: 'BUDGET_MODE_DAY' } } },
      { id: 'group', label: 'Create ad group', tool: 'tiktok_create_adgroup', arguments: { currency: 'USD', configuration: { campaign_id: ref('campaign', '/result/campaign_id'), adgroup_name: 'US', promotion_type: 'WEBSITE', optimization_goal: 'CLICK', billing_event: 'CPC', budget: 50, budget_mode: 'BUDGET_MODE_DAY', pacing: 'PACING_MODE_SMOOTH', location_ids: ['6252001'], schedule_type: 'SCHEDULE_FROM_NOW', schedule_start_time: '2027-01-01T10:00:00Z' } } },
    ];
    for (let i = 1; i <= videos; i++) steps.push(
      { id: `video_${i}`, label: 'Upload video', tool: 'tiktok_upload_ad_video', arguments: { bytesBase64: bytes, fileName: `Video_${i}.mp4` } },
      { id: `ready_${i}`, phase: 'check', label: 'Check video', tool: 'tiktok_get_uploaded_video', arguments: { videoId: ref(`video_${i}`, '/media/id') }, ready: { path: '/ready', equals: true } },
      { id: `ad_${i}`, label: 'Create video ad', tool: 'tiktok_create_ads', arguments: { configuration: { adgroup_id: ref('group', '/result/adgroup_id'), creatives: [{ ad_name: `Video ${i}`, ad_format: 'SINGLE_VIDEO', video_id: ref(`video_${i}`, '/media/id', 'video-id'), ad_text: 'Discover', identity_type: 'CUSTOM', display_name: 'Fixture', landing_page_url: 'https://example.com' }] } } },
    );
    const parsed = planSchema.parse({ title: 'TikTok video', brief: 'Several videos.', assets: [{ id: 'hero', name: 'Hero.mp4', mimeType: 'video/mp4', bytesBase64: png }], targets: [{ id: 'tiktok', platform: 'tiktok_ads', accountId: '456', currency: 'USD', formats: ['video'], steps }] });
    const { store, launch } = await memoryStore(parsed);
    let state = await store.approve(launch), open = 0, peak = 0, ads = 0, adPeak = 0;
    const checks = new Map<string, number>(), ready = new Set<string>(), early: string[] = [];
    const call: ExecuteTool = async (name, args) => {
      if (name === 'tiktok_get_uploaded_video') {
        const id = String(args.videoId), seen = (checks.get(id) ?? 0) + 1, slow = 1 + 2 * Number(id.match(/_(\d+)\./)?.[1] ?? 0);
        checks.set(id, seen);
        if (seen > slow) ready.add(id);
        return out({ ready: seen > slow });
      }
      if (args.confirm !== true) return out({ preview: true });
      open++; if (name === 'tiktok_upload_ad_video') peak = Math.max(peak, open);
      await new Promise(resolve => setTimeout(resolve, 5));
      open--;
      if (name === 'tiktok_upload_ad_video') return out({ applied: true, media: { id: `v-${String(args.fileName)}` } });
      if (name === 'tiktok_create_ads') {
        ads++; adPeak = Math.max(adPeak, ads); await new Promise(resolve => setTimeout(resolve, 5)); ads--;
        const video = String((args.configuration as { creatives: { video_id: string }[] }).creatives[0].video_id);
        if (!ready.has(video)) early.push(video);
        return out({ applied: true, result: { ad_ids: [video] } });
      }
      if (name === 'tiktok_create_campaign_advanced') return out({ applied: true, result: { campaign_id: 'c1' } });
      return out({ applied: true, result: { adgroup_id: 'g1' } });
    };
    for (let pass = 0; pass < 40; pass++) {
      state = (await executeLaunch(state, store, call, env, async () => {})).launch;
      const all = Object.values(state.steps);
      if (all.every(s => s.status === 'succeeded') || all.some(s => s.status === 'blocked')) break;
    }
    expect(Object.values(state.steps).every(s => s.status === 'succeeded')).toBe(true);
    expect(peak).toBeGreaterThan(1);
    expect(early).toEqual([]);
    expect(adPeak).toBe(1);
  });

  it('creates TikTok ads of different ad groups together, never two of one group', async () => {
    const steps: Record<string, unknown>[] = [{ id: 'image', label: 'Upload image', tool: 'tiktok_upload_ad_image', arguments: { bytesBase64: bytes, fileName: 'Hero.png' } }];
    for (const g of ['301', '302', '303']) for (const n of [1, 2]) steps.push({ id: `ad_${g}_${n}`, label: 'Create ad', tool: 'tiktok_create_ads', arguments: { configuration: { adgroup_id: g, creatives: [{ ad_name: `Ad ${g} ${n}`, ad_format: 'SINGLE_IMAGE', image_ids: [ref('image', '/media/id', 'image-id')], ad_text: 'Hello', identity_type: 'CUSTOMIZED_USER', identity_id: 'id-1', landing_page_url: 'https://example.com' }] } } });
    const parsed = planSchema.parse({ title: 'TikTok groups', brief: 'Ads in three groups.', assets: [{ id: 'hero', name: 'Hero.png', mimeType: 'image/png', bytesBase64: png }], targets: [{ id: 'tiktok', platform: 'tiktok_ads', accountId: '456', currency: 'USD', formats: ['image'], steps }] });
    const { store, launch } = await memoryStore(parsed);
    let state = await store.approve(launch), peak = 0;
    const open = new Map<string, number>();
    const call: ExecuteTool = async (name, args) => {
      if (args.confirm !== true) return out({ preview: true });
      if (name === 'tiktok_upload_ad_image') return out({ applied: true, media: { id: 'img-1' } });
      const group = String((args.configuration as { adgroup_id: string }).adgroup_id);
      open.set(group, (open.get(group) ?? 0) + 1);
      if (open.get(group)! > 1) throw new Error(`two ads at once in ${group}`);
      peak = Math.max(peak, [...open.values()].reduce((a, b) => a + b, 0));
      await new Promise(resolve => setTimeout(resolve, 5));
      open.set(group, open.get(group)! - 1);
      return out({ applied: true, result: { ad_ids: [String(Math.random())] } });
    };
    for (let pass = 0; pass < 40; pass++) {
      state = (await executeLaunch(state, store, call, env, async () => {})).launch;
      const all = Object.values(state.steps);
      if (all.every(s => s.status === 'succeeded') || all.some(s => ['blocked', 'unknown'].includes(s.status))) break;
    }
    expect(Object.values(state.steps).every(s => s.status === 'succeeded')).toBe(true);
    expect(peak).toBeGreaterThan(1);
  });
});
