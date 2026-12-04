import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { launchContract } from '../src/launcher/contract';
import { planSchema } from '../src/launcher/schema';

const run = async (n: string, a: Record<string, unknown>) => JSON.parse((await collect('meta_ads', { accessToken: 'private-token', apiVersion: 'v26.0' }).find(t => t.name === n)!.handler(a) as any).content[0].text);
let campaign: Record<string, unknown>, posts: URLSearchParams[];
beforeEach(() => {
  campaign = { daily_budget: '1000', lifetime_budget: '0' }; posts = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
    const node = new URL(String(url)).pathname.split('/').pop()!;
    if ((init.method || 'GET') === 'POST') { posts.push(new URLSearchParams(init.body)); return Response.json({ id: '900' }); }
    return Response.json({ id: node, account_id: '123', currency: 'EUR', status: 'PAUSED', campaign_id: '200', ...campaign });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const base = { adAccountId: '123', name: 'ISO', objective: 'OUTCOME_TRAFFIC', currency: 'EUR' };
const set = { adAccountId: '123', campaignId: '200', name: 'ISO set', currency: 'EUR', configuration: { optimization_goal: 'LINK_CLICKS', billing_event: 'IMPRESSIONS', targeting: { geo_locations: { countries: ['FR'] } } } };

describe('Meta campaign budget controls', () => {
  it('sends a spend cap, high-demand schedules and special category countries in native units', async () => {
    await run('meta_create_campaign', { ...base, dailyBudget: 10, spendCap: 120, specialAdCategories: ['FINANCIAL_PRODUCTS_SERVICES'], specialAdCategoryCountry: ['FR'],
      budgetSchedules: [{ startTime: '2026-11-27T00:00:00+01:00', endTime: '2026-11-30T00:00:00+01:00', budgetValueType: 'ABSOLUTE', budgetValue: 5 }, { startTime: '2026-12-20T00:00:00+01:00', endTime: '2026-12-24T00:00:00+01:00', budgetValueType: 'MULTIPLIER', budgetValue: 2 }], confirm: true });
    expect(posts[0].get('spend_cap')).toBe('12000');
    expect(JSON.parse(posts[0].get('special_ad_categories')!)).toEqual(['FINANCIAL_PRODUCTS_SERVICES']);
    expect(JSON.parse(posts[0].get('special_ad_category_country')!)).toEqual(['FR']);
    expect(JSON.parse(posts[0].get('budget_schedule_specs')!)).toEqual([
      { time_start: '2026-11-27T00:00:00+01:00', time_end: '2026-11-30T00:00:00+01:00', budget_value_type: 'ABSOLUTE', budget_value: 500 },
      { time_start: '2026-12-20T00:00:00+01:00', time_end: '2026-12-24T00:00:00+01:00', budget_value_type: 'MULTIPLIER', budget_value: 2 }]);
  });
  it.each([
    ['countries without a special category', { specialAdCategoryCountry: ['FR'] }, 'requires a special ad category'],
    ['schedules without a campaign budget', { budgetSchedules: [{ startTime: '2026-11-27T00:00:00+01:00', endTime: '2026-11-30T00:00:00+01:00', budgetValueType: 'MULTIPLIER', budgetValue: 2 }] }, 'require a campaign daily or lifetime budget'],
    ['a schedule that ends first', { dailyBudget: 10, budgetSchedules: [{ startTime: '2026-11-30T00:00:00+01:00', endTime: '2026-11-27T00:00:00+01:00', budgetValueType: 'MULTIPLIER', budgetValue: 2 }] }, 'end after it starts'],
  ])('refuses %s before any request', async (_name, extra, message) => {
    expect((await run('meta_create_campaign', { ...base, ...extra, confirm: true })).error).toContain(message);
    expect(posts).toHaveLength(0);
  });
});

describe('Meta ad set spending limits', () => {
  it('sends daily limits under a daily campaign budget', async () => {
    await run('meta_create_adset', { ...set, dailyMinSpendTarget: 2, dailySpendCap: 5, confirm: true });
    expect(posts[0].get('daily_min_spend_target')).toBe('200');
    expect(posts[0].get('daily_spend_cap')).toBe('500');
  });
  it('refuses lifetime limits under a daily campaign budget, and a target above its cap', async () => {
    expect((await run('meta_create_adset', { ...set, lifetimeSpendCap: 5, confirm: true })).error).toContain('lifetime spending limits require a lifetime campaign budget');
    expect((await run('meta_create_adset', { ...set, dailyMinSpendTarget: 6, dailySpendCap: 5, confirm: true })).error).toContain('exceeds its spend cap');
    campaign = { daily_budget: '0', lifetime_budget: '0' };
    expect((await run('meta_update_adset_configuration', { adAccountId: '123', adSetId: '300', currency: 'EUR', dailySpendCap: 5, configuration: {}, confirm: true })).error).toContain('daily spending limits require a daily campaign budget');
    expect(posts).toHaveLength(0);
  });
  it('shows caps and targets as budget facts, not as allocations', () => {
    const { adAccountId: _account, ...args } = set;
    const plan = planSchema.parse({ title: 'ISO', brief: 'Paused.', targets: [{ id: 'meta', platform: 'meta_ads', accountId: '123', currency: 'EUR', formats: ['image'], steps: [{ id: 'set', label: 'Set', tool: 'meta_create_adset', arguments: { ...args, dailySpendCap: 5 } }] }] });
    const contract = launchContract(plan);
    expect(contract.facts.find(f => f.path === '/dailySpendCap')?.category).toBe('budget');
    expect(contract.budgets).toEqual([]);
  });
});
