import { afterEach, describe, expect, it, vi } from 'vitest';
import { openaiAdsComparable, openaiAdsWriteBidding } from '@get-mcp-ads/db/openai-ads';
import { receiptDifferences } from '../src/native-receipt';
import { executeLaunch, launchView, OPENAI_INDEX_WAIT_MS, type ExecuteTool } from '../src/launcher/engine';
import { planSchema, stepKey } from '../src/launcher/schema';
import { memoryStore } from './launcher/fixtures';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('ChatGPT Ads readback after deployment', () => {
  it('compares a multi-image destination read back with its root path as the same URL', () => {
    const body = { creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', file_ids: ['f1', 'f2', 'f3', 'f4'] } };
    const read = { creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', cta_label: 'Learn more', target_url: 'https://www.example.com/', images: ['f1', 'f2', 'f3', 'f4'].map(f => ({ item_id: f, file_id: f, image_url: null })) } };
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, read)) as [unknown, unknown])).toEqual([]);
    const elsewhere = { creative: { ...read.creative, target_url: 'https://www.example.com/pricing' } };
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, elsewhere)) as [unknown, unknown])).toEqual(['/creative/target_url']);
  });
  it('reads a fixed bid on a conversions campaign back from its target CPA read model', () => {
    const body = { name: 'Leads', status: 'paused', bidding_config: { strategy: 'fixed_bid', max_bid_micros: 1000, billing_event_type: 'click' } };
    const read = { id: 'adgrp_2', name: 'Leads', status: 'paused', bidding_config: { billing_event_type: 'click', target_micros: 1000, target_strategy: 'target_cpa' } };
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, read)) as [unknown, unknown])).toEqual([]);
    expect(openaiAdsWriteBidding({ billing_event_type: 'click', strategy: 'maximize_conversions' })).toEqual({ billing_event_type: 'click', strategy: 'maximize_conversions' });
    expect(openaiAdsWriteBidding(read.bidding_config)).toEqual({ billing_event_type: 'click', strategy: 'fixed_bid', max_bid_micros: 1000 });
  });
  it('reads a fixed click bid back from the target CPC read model of 18/11/2026', () => {
    const body = { name: 'FR', status: 'paused', bidding_config: { strategy: 'fixed_bid', max_bid_micros: 500000, billing_event_type: 'click' } };
    const read = { id: 'adgrp_1', name: 'FR', status: 'paused', bidding_config: { target_micros: 500000, target_strategy: 'target_cpc', billing_event_type: 'click' } };
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, read)) as [unknown, unknown])).toEqual([]);
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, { ...read, bidding_config: { ...read.bidding_config, target_micros: 400000 } })) as [unknown, unknown])).toEqual(['/bidding_config/max_bid_micros']);
    expect(receiptDifferences(...Object.values(openaiAdsComparable({ ...body, bidding_config: { strategy: 'maximize_clicks', billing_event_type: 'click' } }, read)) as [unknown, unknown])).toEqual(['/bidding_config/strategy']);
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, { ...read, bidding_config: { ...read.bidding_config, target_strategy: 'target_roas' } })) as [unknown, unknown])).not.toEqual([]);
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, { ...read, bidding_config: { ...read.bidding_config, billing_event_type: 'impression' } })) as [unknown, unknown])).not.toEqual([]);
  });
});

const output = (v: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(v) }] });
const ref = (step: string) => ({ $ref: `${step}#/result/id`, sample: 'x_1' });
function plan() {
  return planSchema.parse({ title: 'ISO_CHATGPT_REVAL', brief: 'Paused chat card.', targets: [{ id: 'chatgpt', platform: 'openai_ads', accountId: 'adacct_1', currency: 'EUR', formats: ['image'], steps: [
    { id: 'campaign', label: 'Campaign', tool: 'openai_ads_create_campaign', arguments: { requestId: crypto.randomUUID(), body: { name: 'ISO', status: 'paused', bidding_type: 'clicks', budget: { daily_spend_limit_micros: 15000000 } } } },
    { id: 'group', label: 'Group', tool: 'openai_ads_create_ad_group', arguments: { requestId: crypto.randomUUID(), body: { name: 'ISO group', status: 'paused', campaign_id: ref('campaign'), bidding_config: { strategy: 'fixed_bid', max_bid_micros: 1000, billing_event_type: 'click' } } } },
    { id: 'ad', label: 'Ad', tool: 'openai_ads_create_ad', arguments: { requestId: crypto.randomUUID(), body: { name: 'ISO ad', status: 'paused', ad_group_id: ref('group'), creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', file_id: 'file_1', target_url: 'https://www.example.com' } } } },
  ] }] });
}
function provider(fieldsConfirmed = true) {
  const state = { listed: false, reads: 0 }, writes: string[] = [];
  const call = vi.fn<ExecuteTool>(async (name, args) => {
    if (name === 'openai_ads_get_ads') { state.reads++; return output({ data: state.listed ? [{ id: 'ad_new', status: 'paused' }] : [], has_more: false }); }
    if (!args.confirm) return output({ applied: false, confirmationToken: crypto.randomUUID() });
    writes.push(name);
    const base = { applied: true, action: name, requestId: args.requestId, mutationId: crypto.randomUUID() };
    if (name === 'openai_ads_create_campaign') return output({ ...base, result: { id: 'cmpn_new' }, verification: { confirmed: true, fieldsConfirmed: true, parentMembershipConfirmed: null } });
    if (name === 'openai_ads_create_ad_group') return output({ ...base, result: { id: 'adgrp_new' }, verification: { confirmed: true, fieldsConfirmed: true, parentMembershipConfirmed: true } });
    return output({ ...base, result: { id: 'ad_new', status: 'paused' }, message: 'The provider acknowledged the write, but native verification is incomplete.', reconciliationRequired: true,
      verification: { confirmed: false, fieldsConfirmed, parentMembershipConfirmed: false, mode: 'native_readback' } });
  });
  return { state, writes, call };
}
const env = { LAUNCHER_MODE: 'production' } as any;

describe('a ChatGPT Ads child that its parent lists late', () => {
  it('waits, then succeeds from the parent inventory alone, without a second create', async () => {
    const { store, launch: draft } = await memoryStore(plan()), p = provider();
    let launch = (await executeLaunch(await store.approve(draft), store, p.call, env, async () => {})).launch;
    const key = stepKey(launch.plan.targets[0], launch.plan.targets[0].steps[2]);
    expect(launch.steps[key]).toMatchObject({ status: 'waiting', result: { result: { id: 'ad_new' } } });
    expect(launchView(launch)).toMatchObject({ status: 'in_progress', needsContinuation: true });
    launch = (await executeLaunch(launch, store, p.call, env, async () => {})).launch;
    expect(launch.steps[key].status).toBe('waiting');
    p.state.listed = true;
    launch = (await executeLaunch(launch, store, p.call, env, async () => {})).launch;
    expect(launchView(launch).status).toBe('created_paused');
    expect(launch.steps[key].result).toMatchObject({ result: { id: 'ad_new' }, verification: { confirmed: true, parentMembershipConfirmed: true }, reconciliationRequired: false });
    expect((launch.steps[key].result as Record<string, unknown>).message).toBeUndefined();
    expect(p.writes).toEqual(['openai_ads_create_campaign', 'openai_ads_create_ad_group', 'openai_ads_create_ad']);
    expect(p.state.reads).toBe(2);
  });

  it('turns unknown when the parent still omits it after the wait, and at once when a field differs', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-30T19:00:00Z'));
    const { store, launch: draft } = await memoryStore(plan()), p = provider();
    let launch = (await executeLaunch(await store.approve(draft), store, p.call, env, async () => {})).launch;
    const key = stepKey(launch.plan.targets[0], launch.plan.targets[0].steps[2]);
    vi.setSystemTime(Date.now() + OPENAI_INDEX_WAIT_MS + 1000);
    launch = (await executeLaunch(launch, store, p.call, env, async () => {})).launch;
    expect(launch.steps[key]).toMatchObject({ status: 'unknown', result: { result: { id: 'ad_new' } } });
    expect(launchView(launch).needsContinuation).toBe(false);
    expect(p.writes).toHaveLength(3);

    const second = await memoryStore(plan()), q = provider(false);
    const other = (await executeLaunch(await second.store.approve(second.launch), second.store, q.call, env, async () => {})).launch;
    expect(other.steps[stepKey(other.plan.targets[0], other.plan.targets[0].steps[2])].status).toBe('unknown');
    expect(q.state.reads).toBe(0);
  });
});
