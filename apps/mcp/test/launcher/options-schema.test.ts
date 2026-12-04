import { afterEach, describe, expect, it, vi } from 'vitest';
import { callTool } from '../../src/gateway';
import { allTools } from '../../src/registry';
import { allowedTools, launcherOptions, validatePlan } from '../../src/launcher/policy';
import { LAUNCHER_TOOLS, launcherSchemas, platforms } from '../../src/launcher/schema';
import { launcherWorkspace } from '../../src/launcher/workspace';
import type { BoundAccount } from '../../src/types';
import { memoryStore, metaPlan, ref, tiktokPlan } from './fixtures';

const account: BoundAccount = { orgId: 'org', clerkUserId: 'user', plan: 'pro', orgCreatedAt: '2026-01-01', permission: 'read' };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('targeted native Launcher schema discovery', () => {
  it('keeps summary/list discovery compact and returns the exact registered schema only for the selected tool', () => {
    expect(launcherOptions({}).platforms.map(p => p.platform)).toEqual(platforms);
    for (const platform of platforms) {
      const list = launcherOptions({}, undefined, platform);
      expect(list.tool).toBeUndefined();
      expect(list.platforms[0].tools).toEqual(allowedTools(platform).map(({ name, description, write }) => ({ name, description, write })));
      for (const descriptor of allowedTools(platform)) {
        const result = launcherOptions({}, undefined, platform, descriptor.name);
        expect(result.tool, descriptor.name).toEqual({ name: descriptor.name, platform, description: descriptor.description, write: descriptor.write, inputSchema: descriptor.inputSchema });
        expect(result.tool!.inputSchema).toEqual(allTools().find(t => t.name === descriptor.name)!.inputSchema);
        expect(result.platforms).toHaveLength(1);
        expect(result.platforms[0].tools).toBeUndefined();
      }
    }
    const result = launcherOptions({}, undefined, 'tiktok_ads', 'tiktok_create_adgroup');
    expect(JSON.stringify(result.tool!.inputSchema).length).toBeGreaterThan(8_000);
    expect(result.tool!.inputSchema).toHaveProperty('required');
  });

  it.each([
    ['meta_ads', 'meta_get_pages'],
    ['meta_ads', 'tiktok_create_ads'],
    ['tiktok_ads', 'meta_create_campaign'],
    ['tiktok_ads', 'tiktok_get_read_endpoint'],
    ['meta_ads', 'run_tool'],
    ['meta_ads', 'not_registered'],
  ] as const)('refuses %s/%s outside the platform Launcher allowlist', (platform, name) => {
    expect(() => launcherOptions({}, undefined, platform, name)).toThrow('outside');
  });

  it('requires an explicit platform and preserves platform-endpoint scoping', () => {
    expect(() => launcherOptions({}, undefined, undefined, 'meta_create_ad')).toThrow('Choose a platform');
    expect(() => launcherOptions({}, 'meta_ads', 'tiktok_ads', 'tiktok_create_ads')).toThrow('only serves meta_ads');
    expect(launcherOptions({}, 'meta_ads', 'meta_ads', 'meta_create_ad').tool?.platform).toBe('meta_ads');
  });

  it.each([
    { platform: 'meta_ads', toolName: '' },
    { platform: 'meta_ads', toolName: 'x'.repeat(101) },
    { platform: 'meta_ads', toolName: 1 },
    { platform: 'meta_ads', toolName: 'meta_create_ad', arguments: { confirm: true } },
  ])('rejects malformed or executable discovery input: %j', args => {
    expect(launcherSchemas.get_launcher_options.safeParse(args).success).toBe(false);
  });

  it('passes toolName through the workspace path without provider reads or saved proposal changes', async () => {
    const { store, launch } = await memoryStore(metaPlan());
    const call = vi.fn(), accessible = vi.fn();
    const result = await launcherWorkspace('get_launcher_options', { platform: 'meta_ads', toolName: 'meta_create_adcreative' }, { store, account, env: {}, accessible, call });
    expect(result).toMatchObject({ tool: { name: 'meta_create_adcreative', inputSchema: allTools().find(t => t.name === 'meta_create_adcreative')!.inputSchema } });
    expect(call).not.toHaveBeenCalled(); expect(accessible).not.toHaveBeenCalled();
    expect(await store.read(launch.id)).toEqual(launch);
  });

  it('works on the complete Codex gateway without restoring routers or granting native access', async () => {
    const fetcher = vi.fn(() => { throw new Error('Discovery must not contact a provider'); });
    vi.stubGlobal('fetch', fetcher);
    const invoke = (name: string, args: Record<string, unknown>) => callTool(name, args, account, null, {}, undefined, { ui: false }, { catalog: 'complete', hostBudget: true });
    for (const [platform, toolName] of [['meta_ads', 'meta_create_adcreative'], ['tiktok_ads', 'tiktok_create_adgroup']]) {
      const result = await invoke('get_launcher_options', { platform, toolName });
      expect(result.isError).not.toBe(true);
      const payload = JSON.parse((result.content[0] as { text: string }).text);
      expect(payload.tool.inputSchema).toEqual(allTools().find(t => t.name === toolName)!.inputSchema);
    }
    expect((await invoke('get_launcher_options', { platform: 'meta_ads', toolName: 'meta_get_pages' })).isError).toBe(true);
    expect((await invoke('get_launcher_options', { toolName: 'meta_create_ad' })).isError).toBe(true);
    expect((await invoke('describe_tool', { name: 'meta_create_ad' })).isError).toBe(true);
    expect((await invoke('run_tool', { name: 'meta_create_ad', arguments: {} })).isError).toBe(true);
    expect((await invoke('meta_create_ad', {})).isError).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('guides Launcher callers to its callable discovery instead of describe_tool', () => {
    expect(JSON.stringify(LAUNCHER_TOOLS)).not.toContain('describe_tool');
    const options = launcherOptions({}, undefined, 'meta_ads');
    expect(JSON.stringify(options)).not.toContain('describe_tool');
    expect(options.discovery).toContain('tool.inputSchema');
    expect(options.discovery).toContain('do not verify account access');
  });
});

describe('the exact TikTok carousel music readiness check', () => {
  function plan() {
    const value = tiktokPlan();
    value.targets[0].steps.splice(1, 0, { id: 'music', label: 'Verify approved music', tool: 'tiktok_get_carousel_music', phase: 'check', arguments: { imageIds: [ref('image', '/media/id', 'image-id')] }, ready: { path: '/musics/0/music_id', equals: 'approved-music' } });
    return value;
  }
  it('allows only the registered read-only operation as a check for these uploaded images', () => {
    expect(allTools().find(t => t.name === 'tiktok_get_carousel_music')?.write).toBe(false);
    expect(launcherOptions({}, undefined, 'tiktok_ads', 'tiktok_get_carousel_music').tool).toMatchObject({ write: false });
    expect(() => validatePlan(plan())).not.toThrow();
    const invalid = plan(); invalid.targets[0].steps[1].phase = 'build';
    expect(() => validatePlan(invalid)).toThrow('Readiness checks');
    expect(allowedTools('tiktok_ads').some(t => t.name === 'tiktok_get_read_endpoint')).toBe(false);
  });
  it('does not add the TikTok read to another platform', () => {
    const invalid = metaPlan(); invalid.targets[0].steps.splice(1, 0, plan().targets[0].steps[1]);
    expect(() => validatePlan(invalid)).toThrow('outside the meta_ads Launcher surface');
    expect(() => launcherOptions({}, undefined, 'meta_ads', 'tiktok_get_carousel_music')).toThrow('outside');
  });
});
