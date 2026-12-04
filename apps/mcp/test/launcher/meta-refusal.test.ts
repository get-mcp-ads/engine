import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../../src/registry';
import { executeLaunch, launchView, type ExecuteTool } from '../../src/launcher/engine';
import { conclusiveRejection } from '../../src/launcher/meta-destination';
import { launcherWorkspace } from '../../src/launcher/workspace';
import { planSchema, type LaunchPlan } from '../../src/launcher/schema';
import { memoryStore, ref } from './fixtures';

const ACCOUNT = '990000000000001', CAMPAIGN = '120251560398460185';
const SAME_GOAL = 'The same optimization for ad delivery selection is required if the campaign bid strategy is lowest cost.';
const LEGACY = { error: SAME_GOAL, code: 100, subcode: 1885760, httpStatus: 400, fbtrace_id: 'trace', outcome: 'not_applied', retrySafe: false };
const targeting = { geo_locations: { countries: ['FR'] }, targeting_automation: { advantage_audience: 0 } };
const adset = (id: string, goal: string, destination = 'WEBSITE') => ({ id, label: 'Ad set ' + id, tool: 'meta_create_adset', arguments: { campaignId: CAMPAIGN, name: 'ISO ' + id, configuration: { optimization_goal: goal, billing_event: 'IMPRESSIONS', destination_type: destination, targeting } } });
function plan(steps = [adset('clicks', 'LINK_CLICKS'), adset('lpv', 'LANDING_PAGE_VIEWS'), adset('messenger', 'LINK_CLICKS', 'MESSENGER')]): LaunchPlan {
  return planSchema.parse({ title: 'ISO', brief: 'Paused ad sets in an existing CBO campaign.', targets: [{ id: 'meta', platform: 'meta_ads', accountId: 'act_' + ACCOUNT, currency: 'EUR', formats: ['image'], steps }] });
}
const out = (value: unknown, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
const env = { LAUNCHER_MODE: 'production' };
const accessible = async () => {};
const owner = { orgId: 'org', clerkUserId: 'user', plan: 'pro' as const, orgCreatedAt: '2026-01-01', permission: 'write' as const };

describe('A confirmed Meta write refused by Meta', () => {
  const run = async (n: string, a: Record<string, unknown>) => JSON.parse((await collect('meta_ads', { accessToken: 'private-token', apiVersion: 'v26.0' }).find(t => t.name === n)!.handler(a) as any).content[0].text);
  const args = { adAccountId: ACCOUNT, campaignId: CAMPAIGN, name: 'ISO lpv', configuration: plan().targets[0].steps[1].arguments.configuration };
  let post: { status: number; body: unknown };
  beforeEach(() => {
    post = { status: 400, body: { error: { code: 100, error_subcode: 1885760, message: SAME_GOAL, fbtrace_id: 'trace' } } };
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
      const node = new URL(String(url)).pathname.split('/').pop()!;
      const value = (init.method || 'GET') === 'POST' ? post.body : { id: node, account_id: ACCOUNT, currency: 'EUR', daily_budget: '800', lifetime_budget: '0' };
      return new Response(JSON.stringify(value), { status: (init.method || 'GET') === 'POST' ? post.status : 200, headers: { 'content-type': 'application/json' } });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is a conclusive rejection that created nothing', async () => {
    const result = await run('meta_create_adset', { ...args, confirm: true });
    expect(result).toMatchObject({ applied: false, outcome: 'rejected', code: 100, subcode: 1885760, httpStatus: 400, retrySafe: false });
    expect(result.recovery).toBeUndefined();
  });
  it('stays a plain validation refusal with validateOnly', async () => {
    const result = await run('meta_create_adset', { ...args, validateOnly: true });
    expect(result).toMatchObject({ outcome: 'not_applied', subcode: 1885760 });
    expect(result.applied).toBeUndefined();
  });
  it('stays uncertain when Meta fails on its side', async () => {
    post = { status: 500, body: { error: { code: 1, message: 'An unknown error occurred' } } };
    const result = await run('meta_create_adset', { ...args, confirm: true });
    expect(result.outcome).toBe('unknown');
    expect(result.applied).toBeUndefined();
  });
});

describe('The Launcher after a Meta refusal', () => {
  function provider(refusal?: Record<string, unknown>) {
    let next = 700;
    return vi.fn<ExecuteTool>(async (name, a) => {
      if (!a.confirm) return out({ applied: false, payload: a });
      if (refusal && name === 'meta_create_adset' && (a.configuration as any).optimization_goal === 'LANDING_PAGE_VIEWS') return out(refusal, true);
      return out({ applied: true, result: { id: String(next++) }, verification: { status: 'PAUSED', account_id: ACCOUNT, confirmed: true } });
    });
  }
  const confirmed = (call: ReturnType<typeof provider>) => call.mock.calls.filter(([, a]) => a.confirm === true).map(([, a]) => a.name);
  async function refused(receipt: Record<string, unknown>) {
    const setup = await memoryStore(plan()), call = provider(receipt);
    let launch = await setup.store.approve(setup.launch);
    for (let i = 0; i < 3 && launchView(launch).needsContinuation; i++) launch = (await executeLaunch(launch, setup.store, call, env, accessible)).launch;
    return { ...setup, launch, call };
  }

  it('blocks the refused step instead of leaving an uncertain outcome', async () => {
    const { launch, call } = await refused({ ...LEGACY, applied: false, outcome: 'rejected' });
    expect(launch.steps['meta/lpv']).toMatchObject({ status: 'blocked', result: { outcome: 'rejected', subcode: 1885760 } });
    expect(conclusiveRejection(launch.steps['meta/lpv'])).toBe(true);
    expect(launch.steps['meta/messenger'].status).toBe('pending');
    expect(confirmed(call)).toEqual(['ISO clicks', 'ISO lpv']);
  });
  it.each([['versioned refusal', { ...LEGACY, applied: false, outcome: 'rejected' }], ['legacy unknown receipt', LEGACY]])('revises after a %s and creates only what is missing', async (_name, receipt) => {
    const setup = await refused(receipt);
    if (receipt === LEGACY) setup.records.get(setup.launch.id)!.steps['meta/lpv'] = { status: 'unknown', result: receipt, error: SAME_GOAL, attempt: setup.launch.steps['meta/lpv'].attempt };
    const launch = await setup.store.read(setup.launch.id), call = provider();
    const deps = { store: setup.store, account: owner, env, accessible, call };
    const amended = plan([adset('clicks', 'LINK_CLICKS'), adset('messenger', 'LINK_CLICKS', 'MESSENGER'),
      { id: 'abo', label: 'ABO campaign', tool: 'meta_create_campaign', arguments: { name: 'ISO ABO', objective: 'OUTCOME_TRAFFIC', adsetBudgetSharing: false } } as any,
      { ...adset('lpv_abo', 'LANDING_PAGE_VIEWS'), arguments: { ...adset('lpv_abo', 'LANDING_PAGE_VIEWS').arguments, campaignId: ref('abo'), currency: 'EUR', dailyBudget: 1 } }]);
    const revised = await launcherWorkspace('revise_campaign_launch', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, plan: amended }, deps) as any;
    expect(revised).toMatchObject({ revision: launch.revision + 1, approvedAt: null, status: 'draft' });
    const saved = await setup.store.read(launch.id);
    await launcherWorkspace('publish_campaign_launch', { id: launch.id, revision: saved.revision, approvalHash: saved.hash, confirm: true }, deps);
    let finished = await setup.store.read(launch.id);
    for (let i = 0; i < 3 && launchView(finished).needsContinuation; i++) finished = (await executeLaunch(finished, setup.store, call, env, accessible)).launch;
    expect(launchView(finished).status).toBe('created_paused');
    expect(confirmed(call)).toEqual(['ISO messenger', 'ISO ABO', 'ISO lpv_abo']);
  });
  it('keeps uncertain Meta receipts unresolved', () => {
    expect(conclusiveRejection({ status: 'unknown', result: { ...LEGACY, httpStatus: 500 } })).toBe(false);
    expect(conclusiveRejection({ status: 'unknown', result: { ...LEGACY, outcome: 'unknown' } })).toBe(false);
    expect(conclusiveRejection({ status: 'unknown', result: { ...LEGACY, subcode: undefined } })).toBe(false);
    expect(conclusiveRejection({ status: 'unknown', result: { ...LEGACY, id: '900' } })).toBe(false);
    expect(conclusiveRejection({ status: 'unknown', result: { ...LEGACY, is_transient: true } })).toBe(false);
    expect(conclusiveRejection({ status: 'unknown', result: { error: 'Meta did not confirm the mutation.', outcome: 'unknown' } })).toBe(false);
  });
});
