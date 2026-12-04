import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIAdsClient, openaiAdsComparable } from '@get-mcp-ads/db/openai-ads';
import { OpenAIAdsMutations, type AdsMutationRow, type AdsMutationScope, type AdsMutationStore } from '@get-mcp-ads/db/openai-ads-mutations';
import { registerOpenAIAdsWrites } from '../src/sources/openai_ads/native-tools';
import { receiptDifferences } from '../src/native-receipt';
import { executeLaunch, launchView, type ExecuteTool } from '../src/launcher/engine';
import { launcherWorkspace } from '../src/launcher/workspace';
import { memoryStore, metaPlan } from './launcher/fixtures';

const id = 'adacct_test', scope: AdsMutationScope = { orgId: 'org', connectionId: 'connection', actor: 'user', grantHash: 'grant', workspaceId: 'workspace' };
const france = { id: '1000074', name: 'France', type: 'country', region_code: null, country_code: 'FR' };
function provider() {
  const rows = new Map<string, AdsMutationRow>(), entities = new Map<string, any>(), posts: any[] = [];
  const store: AdsMutationStore = {
    async preview(s, i) { const key = JSON.stringify(s) + i.requestId; let r = rows.get(key); if (!r) { r = { ...i, id: crypto.randomUUID(), state: 'PREVIEW', expiresAt: new Date(Date.now() + 1800000).toISOString() }; rows.set(key, r); } return r; },
    async read(s, rid) { return [...rows.entries()].find(([k, r]) => k.startsWith(JSON.stringify(s)) && r.id === rid)?.[1] ?? null; },
    async claim(s, rid) { const r = await this.read(s, rid); if (!r || r.state !== 'PREVIEW') return false; r.state = 'APPLYING'; return true; },
    async finish(s, rid, state, result) { const r = await this.read(s, rid); if (!r || r.state !== 'APPLYING') throw new Error('Store failed'); r.state = state; r.result = result; },
  };
  const fetch = vi.fn(async (url: any, init: any) => {
    const u = new URL(url), path = u.pathname.replace('/v1', '');
    if (init.method === 'GET') {
      if (path === '/ad_account') return new Response(JSON.stringify({ id, name: 'Test', currency_code: 'EUR', timezone: 'Europe/Paris', status: 'active' }));
      if (path === '/ad_groups' || path === '/ads') return new Response(JSON.stringify({ data: [...entities.values()].filter(e => e.parent === (u.searchParams.get('campaign_id') ?? u.searchParams.get('ad_group_id'))), has_more: false }));
      return new Response(JSON.stringify(entities.get(path) ?? {}));
    }
    const body = JSON.parse(init.body); posts.push({ path, body });
    if (path === '/campaigns') {
      const loc = body.targeting?.locations;
      const stored = { ...body, id: 'cmpn_1', targeting: { ...body.targeting, locations: { include: [...(loc.countries ?? []).map((c: string) => c === 'FR' ? france : { id: '1', name: c, type: 'country', region_code: null, country_code: c }), ...(loc.include ?? [])] } } };
      entities.set('/campaigns/cmpn_1', stored); return new Response(JSON.stringify(stored));
    }
    if (path === '/ads') {
      const { file_ids, ...creative } = body.creative;
      const stored = { ...body, id: 'ad_1', parent: body.ad_group_id, creative: { ...creative, images: file_ids.map((f: string, i: number) => ({ item_id: `item_${i}`, file_id: f, image_url: `https://cdn.example/${f}?sig=1` })) } };
      entities.set('/ads/ad_1', stored); return new Response(JSON.stringify(stored));
    }
    return new Response('{}');
  });
  const config = { accessToken: 'synthetic-ads-management-key', verifiedAccountId: id, allowedAccountIds: [id], writesEnabled: true, activationEnabled: false, fetch, mutations: new OpenAIAdsMutations({ scope, store, authorize: async () => {} }) };
  const tools: any[] = []; registerOpenAIAdsWrites({ tool: (name, _d, shape, handler) => tools.push({ name, shape, handler }) }, config);
  const call = async (name: string, args: any) => JSON.parse((await tools.find(t => t.name === name).handler({ adAccountId: id, ...args })).content[0].text);
  return { config, entities, posts, call, apply: async (name: string, args: any) => { const p = await call(name, args); return call(name, { ...args, confirm: true, confirmationToken: p.confirmationToken }); } };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('ChatGPT Ads read model versus write shapes', () => {
  it('confirms a campaign whose countries read back as location entries', async () => {
    const p = provider();
    const body = { name: 'ISO countries', status: 'paused', budget: { lifetime_spend_limit_micros: 1000000 }, targeting: { locations: { countries: ['FR'] }, platforms: { included: ['web'] } } };
    const result = await p.apply('openai_ads_create_campaign', { requestId: crypto.randomUUID(), body });
    expect(result).toMatchObject({ applied: true, verification: { confirmed: true } });
    expect(result.verification.current.targeting.locations).toEqual({ include: [france] });
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, { ...result.verification.current, targeting: { locations: { include: [{ ...france, country_code: 'BE' }] }, platforms: { included: ['web'] } } })) as [unknown, unknown])).toEqual(['/targeting/locations/0']);
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, { ...result.verification.current, targeting: { locations: { include: [france] } } })) as [unknown, unknown])).toEqual(['/targeting/platforms']);
  });
  it('compares regions and postal codes by native ID, as the reconciliation does', () => {
    const body = { targeting: { locations: { include: [{ id: '2000424', name: 'Ile-de-France', type: 'region', country_code: 'FR', region_code: 'FR-IDF' }] }, excluded_locations: { countries: ['BE'] } } };
    const read = { targeting: { locations: { include: [{ id: '2000424', name: 'Ile-de-France', type: 'region', country_code: 'FR', region_code: 'FR-IDF' }] }, excluded_locations: { include: [{ id: '1000019', name: 'Belgium', type: 'country', country_code: 'BE', region_code: null }] } } };
    const { expected, actual } = openaiAdsComparable(body, read);
    expect(receiptDifferences(expected, actual)).toEqual([]);
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, { targeting: { locations: { include: [] } } })) as [unknown, unknown])).toEqual(['/targeting/locations', '/targeting/excluded_locations']);
  });
  it('creates a multi-image chat card and confirms it from the ordered images', async () => {
    const p = provider();p.entities.set('/ad_groups/adgrp_1', { id: 'adgrp_1', status: 'paused' });
    const files = ['file_a', 'file_b', 'file_c', 'file_d'];
    const body = { ad_group_id: 'adgrp_1', name: 'ISO multi-image', status: 'paused', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Your ad accounts in your assistant.', target_url: 'https://www.example.com', file_ids: files } };
    const result = await p.apply('openai_ads_create_ad', { requestId: crypto.randomUUID(), body });
    expect(result).toMatchObject({ applied: true, verification: { confirmed: true, parentMembershipConfirmed: true } });
    expect(p.posts.at(-1).body.creative.file_ids).toEqual(files);
    const reordered = { ...result.verification.current, creative: { ...result.verification.current.creative, images: [...result.verification.current.creative.images].reverse() } };
    expect(receiptDifferences(...Object.values(openaiAdsComparable(body, reordered)) as [unknown, unknown])).toEqual(['/creative/file_ids/0', '/creative/file_ids/1', '/creative/file_ids/2', '/creative/file_ids/3']);
  });
  it('re-reads the parent inventory while it indexes a new child, without another POST', async () => {
    const p = provider();p.entities.set('/ad_groups/adgrp_1', { id: 'adgrp_1', status: 'paused' });
    (p.config as any).inventoryRetryMs = [1, 1];
    let reads = 0;const list = p.config.fetch.getMockImplementation()!;
    p.config.fetch.mockImplementation(async (url: any, init: any) => new URL(url).pathname === '/v1/ads' && init.method === 'GET' && ++reads < 3 ? new Response(JSON.stringify({ data: [], has_more: false })) : list(url, init));
    const body = { ad_group_id: 'adgrp_1', name: 'ISO indexed later', status: 'paused', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', file_ids: ['a', 'b', 'c', 'd'] } };
    expect(await p.apply('openai_ads_create_ad', { requestId: crypto.randomUUID(), body })).toMatchObject({ applied: true, verification: { confirmed: true, parentMembershipConfirmed: true } });
    expect(reads).toBe(3);expect(p.posts).toHaveLength(1);
  });
  it('lets OpenAI judge the size of a landscape image it accepts by URL, and still refuses what is not an image', async () => {
    const png = (width: number, height: number) => {
      const bytes = new Uint8Array(33), view = new DataView(bytes.buffer);
      bytes.set([137, 80, 78, 71, 13, 10, 26, 10]); view.setUint32(8, 13); bytes.set([73, 72, 68, 82], 12);
      view.setUint32(16, width); view.setUint32(20, height); bytes.set([8, 6, 0, 0, 0], 24);
      return btoa(String.fromCharCode(...bytes));
    };
    const p = provider();
    for (const [width, height] of [[1200, 628], [1200, 300]]) {
      const preview = await p.call('openai_ads_upload_image', { requestId: crypto.randomUUID(), bytesBase64: png(width, height), mimeType: 'image/png', filename: `iso_${width}x${height}.png` });
      expect(preview.error).toBeUndefined();
      expect(preview).toMatchObject({ applied: false });
      expect(typeof preview.confirmationToken).toBe('string');
    }
    expect((await p.call('openai_ads_upload_image', { requestId: crypto.randomUUID(), bytesBase64: btoa('not an image'), mimeType: 'image/png', filename: 'iso.png' })).error.code).toBe('INVALID_IMAGE');
    expect(p.posts).toHaveLength(0);
  });
  it('refuses creatives the provider would drop or reject before any request', async () => {
    const f = vi.fn(), client = new OpenAIAdsClient('synthetic', { verifiedAccountId: id, allowedAccountIds: [id], writesEnabled: true, fetch: f });
    const ad = (creative: Record<string, unknown>) => client.native(id, 'openai_ads_create_ad', { body: { ad_group_id: 'adgrp_1', name: 'ISO refused', status: 'paused', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', ...creative } } }, crypto.randomUUID());
    await expect(ad({ file_id: 'file_a', price: 'Free' })).rejects.toMatchObject({ code: 'INVALID_CREATIVE' });
    await expect(ad({ file_id: 'file_a', file_ids: ['a', 'b', 'c', 'd'] })).rejects.toMatchObject({ code: 'INVALID_CREATIVE' });
    await expect(ad({ file_ids: ['a', 'b', 'c', 'd'], image_crop: { x: 0, y: 0, width: 1, height: 1 } })).rejects.toMatchObject({ code: 'INVALID_CREATIVE' });
    await expect(ad({ file_ids: ['a', 'a', 'c', 'd'] })).rejects.toMatchObject({ code: 'INVALID_CREATIVE' });
    await expect(ad({ file_ids: ['a', 'b', 'c'] })).rejects.toThrow();
    await expect(ad({})).rejects.toMatchObject({ code: 'INVALID_CREATIVE' });
    const template = (creative: Record<string, unknown>) => client.native(id, 'openai_ads_create_ad', { body: { ad_group_id: 'adgrp_1', name: 'ISO template', status: 'paused', creative: { type: 'product_ad_template', title: '{{product.title}}', body: '{{product.body}}', ...creative } } }, crypto.randomUUID());
    await expect(template({})).rejects.toMatchObject({ code: 'INVALID_CREATIVE' });
    await expect(template({ file_ids: ['a', 'b', 'c', 'd'], price: '{{product.price}}' })).rejects.toMatchObject({ code: 'INVALID_CREATIVE' });
    expect(f).not.toHaveBeenCalled();
  });
});

const output = (v: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(v) }] });
function account() {
  let next = 0;
  const writes: { name: string; args: Record<string, any> }[] = [];
  const call = vi.fn<ExecuteTool>(async (name, args) => {
    switch (name) {
      case 'openai_ads_get_account': return output({ id: 'adacct_1', name: 'Northpeak Media', currency_code: 'EUR', timezone: 'Europe/Paris' });
      case 'openai_ads_get_campaign': return args.campaignId === 'cmpn_src' ? output({ id: 'cmpn_src', created_at: 1, status: 'paused', name: 'Source', description: null, mode: null, product_feed_id: null, business_agent_id: null, agent_destination_id: null, bidding_type: 'clicks', objective: 'clicks', billing_event_type: 'click', budget: { lifetime_spend_limit_micros: 1000000 }, start_time: 1793350000, end_time: 1793436400, targeting: { locations: { include: [{ id: '1000074', name: 'France', type: 'country', region_code: null, country_code: 'FR' }] }, platforms: { included: ['ios_app'] } }, landing_page_configuration: { query_string_template: 'utm_source=chatgpt' }, conversion_event_setting_ids: [], user_external_id: 'x' }) : output({ error: { code: 'NOT_FOUND' } });
      case 'openai_ads_get_ad_groups': return output({ data: [
        { id: 'adgrp_a', status: 'paused', name: 'Group A', description: null, context_hints: ['reporting'], hide_product_prices: false, bidding_config: { billing_event_type: 'click', custom_audience_bid_multipliers: [], max_bid_micros: 1000, strategy: 'fixed_bid' }, product_set: null, landing_page_configuration: null },
        { id: 'adgrp_old', status: 'archived', name: 'Archived', bidding_config: { billing_event_type: 'click', strategy: 'fixed_bid', max_bid_micros: 1000 } },
      ], has_more: false });
      case 'openai_ads_get_ads': return output({ data: [
        { id: 'ad_listed', status: 'paused', name: 'Card', review_status: 'approved', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', price: null }, landing_page_configuration: null },
        { id: 'ad_multi', status: 'paused', name: 'Multi', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', image_crop: { x: 0, y: 0, width: 1, height: 1 }, images: ['f1', 'f2', 'f3', 'f4'].map((f, i) => ({ item_id: `i${i}`, file_id: f, image_url: 'https://cdn.example/x' })) } },
        { id: 'ad_none', status: 'paused', name: 'No image', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com' } },
      ], has_more: false });
      case 'openai_ads_get_ad': return output(args.adId === 'ad_listed'
        ? { id: 'ad_listed', status: 'paused', name: 'Card', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', file_id: 'file_1', image_crop: { x: 0, y: 0, width: 1, height: 1 }, image_url: 'https://cdn.example/signed' }, landing_page_configuration: { query_string_template: 'utm_content={ad_id}' } }
        : { id: args.adId, status: 'paused', name: 'No image', creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com' } });
    }
    if (!args.confirm) return output({ applied: false, confirmationToken: crypto.randomUUID() });
    writes.push({ name, args });
    const prefix = name === 'openai_ads_create_campaign' ? 'cmpn' : name === 'openai_ads_create_ad_group' ? 'adgrp' : 'ad';
    return output({ applied: true, action: name, result: { id: `${prefix}_new${++next}`, status: 'paused' }, verification: { confirmed: true } });
  });
  return { call, writes };
}

describe('prepare_campaign_duplicate (ChatGPT Ads)', () => {
  it('recreates the campaign, its live groups and ads from their readback, paused and with fresh request IDs', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-30T10:00:00Z'));
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = account();
    const deps = { store, env: { LAUNCHER_MODE: 'production' }, account: { orgId: 'x', clerkUserId: 'u', plan: 'enterprise' as const, orgCreatedAt: '2026-01-01', dev: true }, accessible: vi.fn(async () => {}), call };
    const draft: any = await launcherWorkspace('prepare_campaign_duplicate', { requestId: crypto.randomUUID(), platform: 'openai_ads', accountId: 'adacct_1', campaignId: 'cmpn_src', name: 'ISO copy' }, deps);
    const steps = draft.targets[0].steps;
    expect(steps.map((s: any) => s.tool)).toEqual(['openai_ads_create_campaign', 'openai_ads_create_ad_group', 'openai_ads_create_ad', 'openai_ads_create_ad']);
    expect(draft.brief).toContain('Ads without a readable image not copied: No image');
    const [campaign, group, card, multi] = steps.map((s: any) => s.arguments);
    expect(new Set(steps.map((s: any) => s.arguments.requestId)).size).toBe(4);
    expect(campaign.body).toEqual({ name: 'ISO copy', status: 'paused', bidding_type: 'clicks', objective: 'clicks', billing_event_type: 'click', budget: { lifetime_spend_limit_micros: 1000000 }, start_time: 1793356200, end_time: 1793442600,
      targeting: { locations: { include: [{ id: '1000074', name: 'France', type: 'country', country_code: 'FR' }] }, platforms: { included: ['ios_app'] } }, landing_page_configuration: { query_string_template: 'utm_source=chatgpt' } });
    expect(group.body).toEqual({ campaign_id: { $ref: 'campaign#/result/id', sample: '1' }, name: 'Group A', status: 'paused', context_hints: ['reporting'], bidding_config: { billing_event_type: 'click', max_bid_micros: 1000, strategy: 'fixed_bid' } });
    expect(card.body).toEqual({ ad_group_id: { $ref: 'ad_group_1#/result/id', sample: '1' }, name: 'Card', status: 'paused', landing_page_configuration: { query_string_template: 'utm_content={ad_id}' }, creative: { type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', file_id: 'file_1', image_crop: { x: 0, y: 0, width: 1, height: 1 } } });
    expect(multi.body.creative).toEqual({ type: 'chat_card', title: 'Get MCP Ads', body: 'Copy', target_url: 'https://www.example.com', file_ids: ['f1', 'f2', 'f3', 'f4'] });
    expect(draft.targets[0]).toMatchObject({ platform: 'openai_ads', accountId: 'adacct_1', currency: 'EUR', formats: ['image'] });
    expect(writes).toHaveLength(0);

    let launch = await store.approve(await store.read(draft.id));
    for (let i = 0; i < 10 && launchView(launch).status !== 'created_paused'; i++) launch = (await executeLaunch(launch, store, call, { LAUNCHER_MODE: 'production' } as any, async () => {})).launch;
    expect(launchView(launch).status).toBe('created_paused');
    expect(writes[1].args.body.campaign_id).toBe('cmpn_new1');
    expect(writes.slice(2).every(w => w.args.body.ad_group_id === 'adgrp_new2' && w.args.body.status === 'paused')).toBe(true);
  });
  it('refuses a campaign the account cannot read', async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = account();
    const deps = { store, env: { LAUNCHER_MODE: 'production' }, account: { orgId: 'x', clerkUserId: 'u', plan: 'enterprise' as const, orgCreatedAt: '2026-01-01', dev: true }, accessible: vi.fn(async () => {}), call };
    await expect(launcherWorkspace('prepare_campaign_duplicate', { requestId: crypto.randomUUID(), platform: 'openai_ads', accountId: 'adacct_1', campaignId: 'cmpn_other', name: 'x' }, deps)).rejects.toThrow();
  });
});
