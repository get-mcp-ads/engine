import { describe, expect, it, vi } from 'vitest';
import { executeLaunch, type ExecuteTool } from '../../src/launcher/engine';
import { googleStandardTestAllowed } from '../../src/launcher/policy';
import { googlePlan, memoryStore } from './fixtures';

const target = googlePlan().targets[0];
const env = {
  LAUNCHER_MODE: 'sandbox',
  LAUNCHER_TEST_ACCOUNTS: '{"google_ads":["1234567890"]}',
  LAUNCHER_GOOGLE_STANDARD_TEST_ACCOUNTS: '["123-456-7890"]',
};
describe('explicit standard Google acceptance account', () => {
  it('requires both account lists and never widens another platform', () => {
    expect(googleStandardTestAllowed(target, env)).toBe(true);
    expect(googleStandardTestAllowed(target, { ...env, LAUNCHER_TEST_ACCOUNTS: '{}' })).toBe(false);
    expect(googleStandardTestAllowed({ ...target, platform: 'meta_ads' }, env)).toBe(false);
    expect(googleStandardTestAllowed({ ...target, accountId: '9999999999' }, env)).toBe(false);
    for (const value of ['[]', '[1234567890]', 'null', '{}', 'invalid'])
      expect(googleStandardTestAllowed(target, { ...env, LAUNCHER_GOOGLE_STANDARD_TEST_ACCOUNTS: value })).toBe(false);
  });
  it.each([true, false])('enforces Google test-account mode unless explicitly opted in: %s', async enabled => {
    const { store, launch } = await memoryStore(googlePlan());
    const call = vi.fn<ExecuteTool>(async (_name, args) => ({ content: [{ type: 'text', text: JSON.stringify(args.confirm ? { applied: true } : { planHash: 'a'.repeat(64) }) }] }));
    await executeLaunch(await store.approve(launch), store, call, { ...env, LAUNCHER_GOOGLE_STANDARD_TEST_ACCOUNTS: enabled ? env.LAUNCHER_GOOGLE_STANDARD_TEST_ACCOUNTS : '[]' }, async () => {});
    expect(call).toHaveBeenCalledTimes(2);
    for (const [, args] of call.mock.calls) expect(args.testAccountOnly).toBe(!enabled);
  });
  it('blocks activation in standard-account acceptance before any native call', async () => {
    const plan = googlePlan(); plan.activate = true;
    const { store, launch } = await memoryStore(plan);
    const call = vi.fn<ExecuteTool>();
    const result = await executeLaunch(await store.approve(launch), store, call, env, async () => {});
    expect(call).not.toHaveBeenCalled();
    expect(Object.values(result.launch.steps).some(s => s.status === 'blocked' && s.error?.includes('paused proposals'))).toBe(true);
  });
  it('also blocks standalone activation of an existing campaign through the legacy status tool', async () => {
    const plan = googlePlan(); plan.activate = true;
    plan.targets[0].steps = [{ id: 'activate', label: 'Activate existing campaign', phase: 'activate', tool: 'google_ads_update_campaign_status', arguments: { campaignId: '456', status: 'ENABLED' } }];
    const { store, launch } = await memoryStore(plan);
    const call = vi.fn<ExecuteTool>();
    const result = await executeLaunch(await store.approve(launch), store, call, env, async () => {});
    expect(call).not.toHaveBeenCalled();
    expect(Object.values(result.launch.steps).some(s => s.status === 'blocked' && s.error?.includes('paused proposals'))).toBe(true);
  });
});
