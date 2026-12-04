import { describe, expect, it, vi } from 'vitest';
import { launcherWorkspace } from '../../src/launcher/workspace';
import { metaPlan, memoryStore, ref, tiktokPlan } from './fixtures';

describe('Duplicating TikTok uploads', () => {
  it('assigns new advertiser-unique filenames per copy, target and step, retaining the original graph', async () => {
    const plan = tiktokPlan();
    plan.targets[0].steps.unshift({ ...structuredClone(plan.targets[0].steps[0]), id: 'another_image' });
    const other = structuredClone(plan.targets[0]); other.id = 'second_tiktok';
    plan.targets.push(other, metaPlan().targets[0]);
    const { store, launch } = await memoryStore(plan);
    const call = vi.fn();
    const deps = { store, env: {}, account: { orgId: 'x', clerkUserId: 'u', plan: 'enterprise' as const, orgCreatedAt: '2026-01-01', dev: true }, accessible: async () => {}, call };
    const args = { id: launch.id, requestId: crypto.randomUUID(), title: 'Copy' };
    const copy = await launcherWorkspace('duplicate_campaign_launch', args, deps) as { id: string };
    const saved = await store.read(copy.id);
    const names = saved.plan.targets.flatMap(t => t.steps.filter(s => s.tool === 'tiktok_upload_ad_image').map(s => s.arguments.fileName as string));
    expect(new Set(names).size).toBe(4);
    expect(names.every(n => n !== 'Autumn.png' && n.endsWith('.png') && n.length <= 100)).toBe(true);
    expect(saved.approvedAt).toBeNull(); expect(saved.plan.activate).toBe(false);
    expect(Object.values(saved.steps).every(s => s.status === 'pending')).toBe(true);
    expect(saved.plan.assets).toEqual(plan.assets);
    expect(saved.plan.targets[2]).toEqual(plan.targets[2]);
    expect((await store.read(launch.id)).plan).toEqual(plan);
    expect(await launcherWorkspace('duplicate_campaign_launch', args, deps)).toMatchObject({ id: copy.id });
    const second = await launcherWorkspace('duplicate_campaign_launch', { ...args, requestId: crypto.randomUUID() }, deps) as { id: string };
    const secondNames = (await store.read(second.id)).plan.targets.flatMap(t => t.steps.filter(s => s.tool === 'tiktok_upload_ad_image').map(s => s.arguments.fileName));
    expect(secondNames.every(n => !names.includes(n as string))).toBe(true);
    expect(call).not.toHaveBeenCalled();
  });

  it.each(['Image.PNG', 'Movie.MP4', `${'😀'.repeat(47)}.png`, 'image_without_extension'])(
    'preserves valid extension and Unicode within the native length limit: %s', async fileName => {
      const plan = tiktokPlan();
      const step = plan.targets[0].steps[0]; step.arguments.fileName = fileName;
      if (fileName.endsWith('.MP4')) {
        step.tool = 'tiktok_upload_ad_video';
        plan.targets[0].steps = [step, { id: 'ready', phase: 'check', label: 'Check video', tool: 'tiktok_get_uploaded_video', arguments: { videoId: ref('image', '/media/id') }, ready: { path: '/ready', equals: true } }];
        plan.assets[0].mimeType = 'video/mp4';
        plan.targets[0].formats = ['video'];
      }
      const { store, launch } = await memoryStore(plan);
      const copy = await launcherWorkspace('duplicate_campaign_launch', { id: launch.id, requestId: crypto.randomUUID(), title: 'Copy' }, {
        store, env: {}, account: { orgId: 'x', clerkUserId: 'u', plan: 'enterprise', orgCreatedAt: '2026-01-01', dev: true }, accessible: async () => {}, call: vi.fn(),
      }) as { id: string };
      const name = (await store.read(copy.id)).plan.targets[0].steps[0].arguments.fileName as string;
      expect(name).not.toBe(fileName); expect(name.length).toBeLessThanOrEqual(100);
      expect(Array.from(name).every(c => c.codePointAt(0)! < 0xd800 || c.codePointAt(0)! > 0xdfff)).toBe(true);
      const extension = fileName.match(/\.[A-Za-z0-9]+$/)?.[0];
      if (extension) expect(name.endsWith(extension)).toBe(true);
    },
  );
});
