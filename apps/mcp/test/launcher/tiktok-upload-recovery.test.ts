import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeLaunch, type ExecuteTool } from '../../src/launcher/engine';
import { reconcileStep } from '../../src/launcher/reconcile';
import { planSchema } from '../../src/launcher/schema';
import { bytes, memoryStore, png, ref } from './fixtures';

const out = (value: unknown, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
const env = { LAUNCHER_MODE: 'production' } as never;
const FILE = 'GMA_TEST_V01_0868fe4b.mp4', SIZE = 11_873_447;

function plan() {
  const parsed = planSchema.parse({ title: 'TikTok video', brief: 'One video ad.', assets: [{ id: 'hero', name: 'Hero.mp4', mimeType: 'video/mp4', bytesBase64: png }], targets: [{ id: 'tiktok', platform: 'tiktok_ads', accountId: '456', currency: 'USD', formats: ['video'], steps: [
    { id: 'video', label: 'Upload video', tool: 'tiktok_upload_ad_video', arguments: { bytesBase64: bytes, fileName: FILE } },
    { id: 'ready', phase: 'check', label: 'Check video', tool: 'tiktok_get_uploaded_video', arguments: { videoId: ref('video', '/media/id') }, ready: { path: '/ready', equals: true } },
  ] }] });
  parsed.assets[0] = { ...parsed.assets[0], frozen: { sha256: 'x', byteLength: SIZE, expiresAt: '2027-01-01T00:00:00Z' } } as never;
  return parsed;
}
const row = (id: string, at: number, over: Record<string, unknown> = {}) => ({ video_id: id, file_name: FILE, size_bytes: SIZE, create_time: new Date(at).toISOString().replace(/\.\d+Z$/, 'Z'), ...over });

function tiktok(library: (now: number) => Record<string, unknown>[]) {
  const calls: string[] = [];
  const call: ExecuteTool = async (name, args) => {
    calls.push(name);
    if (name === 'tiktok_list_ad_videos') return out({ videos: library(Date.now()), count: 1, pageInfo: { page: 1, total_page: 1 }, warnings: [] });
    if (name === 'tiktok_get_uploaded_video') return out({ ready: args.videoId === 'v-found' });
    if (args.confirm !== true) return out({ preview: true });
    return out({ error: 'TikTok did not confirm the write. Reconcile the advertiser before retrying to avoid duplicates.', outcome: 'unknown', retrySafe: false }, true);
  };
  return { call, calls };
}

async function run(library: (now: number) => Record<string, unknown>[], passes = 60) {
  const { store, launch } = await memoryStore(plan());
  let state = await store.approve(launch);
  const native = tiktok(library);
  for (let pass = 0; pass < passes; pass++) {
    state = (await executeLaunch(state, store, native.call, env, async () => {})).launch;
    const all = Object.values(state.steps);
    if (all.every(s => s.status === 'succeeded') || all.some(s => ['blocked', 'unknown'].includes(s.status))) break;
    vi.setSystemTime(Date.now() + 20_000);
  }
  return { state, calls: native.calls, store };
}

describe('TikTok upload whose reply was lost', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse('2026-11-18T16:08:18Z')); });
  afterEach(() => vi.useRealTimers());
  const start = Date.parse('2026-11-18T16:08:18Z');

  it('finds the exact file in the library and continues without uploading again', async () => {
    const { state, calls } = await run(now => now > start + 30_000 ? [row('v-found', start + 36_000)] : []);
    expect(state.steps['tiktok/video'].status).toBe('succeeded');
    expect((state.steps['tiktok/video'].result as { media: { id: string } }).media.id).toBe('v-found');
    expect(state.steps['tiktok/ready'].status).toBe('succeeded');
    expect(calls.filter(n => n === 'tiktok_upload_ad_video').length).toBe(2);
  });

  it('stays unknown after ten minutes without the file, never uploading again', async () => {
    const { state, calls } = await run(() => []);
    expect(state.steps['tiktok/video'].status).toBe('unknown');
    expect(calls.filter(n => n === 'tiktok_upload_ad_video').length).toBe(2);
  });

  it('attaches nothing when two files of this attempt match', async () => {
    const { state } = await run(() => [row('v-a', start + 30_000), row('v-b', start + 40_000)]);
    expect(state.steps['tiktok/video'].status).toBe('unknown');
    expect(state.steps['tiktok/video'].error).toMatch(/2 files/);
  });

  it('ignores a file of another size or from before the attempt', async () => {
    const { state } = await run(() => [row('v-size', start + 30_000, { size_bytes: SIZE - 1 }), row('v-old', start - 3_600_000)]);
    expect(state.steps['tiktok/video'].status).toBe('unknown');
  });

  it('reconciles an upload already left unknown from the library', async () => {
    const { store, launch } = await memoryStore(plan());
    const approved = await store.approve(launch);
    const native = tiktok(() => [row('v-found', start + 36_000)]);
    const key = 'tiktok/video', attempt = crypto.randomUUID();
    await store.claim(approved, key, attempt);
    await store.finish(approved, key, attempt, { status: 'unknown', settledAt: new Date(start + 30_000).toISOString(), result: { error: 'TikTok did not confirm the write.', outcome: 'unknown' }, error: 'TikTok did not confirm the write.' });
    const after = await reconcileStep(await store.read(launch.id), 'tiktok', 'video', store, native.call);
    expect(after.steps[key].status).toBe('succeeded');
    expect((after.steps[key].result as { media: { id: string } }).media.id).toBe('v-found');
    expect(native.calls).not.toContain('tiktok_upload_ad_video');
  });
});
