import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { metaStudyAdsPlan } from '../src/launcher/duplicate';
import { validatePlan } from '../src/launcher/policy';
import { planSchema } from '../src/launcher/schema';

const config = { accessToken: 'private-token', apiVersion: 'v26.0' };
const run = async (a: Record<string, unknown>) => JSON.parse((await collect('meta_ads', config).find(t => t.name === 'meta_create_ad_study')!.handler(a) as any).content[0].text);
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
let posts: { path: string; body: URLSearchParams }[];
beforeEach(() => {
  posts = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
    const u = new URL(String(url)), node = u.pathname.split('/').pop()!;
    if ((init.method ?? 'GET') === 'POST') { posts.push({ path: u.pathname, body: new URLSearchParams(init.body) }); return Response.json({ id: '7001' }); }
    if (node === 'act_990000000000001') return Response.json({ id: 'act_990000000000001', currency: 'EUR', business: { id: '555' } });
    if (node === '7001') return Response.json({ id: '7001', name: 'GMA A/B test', type: 'SPLIT_TEST' });
    return Response.json({ id: node, account_id: node === '999' ? '1' : '990000000000001' });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const study = { adAccountId: 'act_990000000000001', name: 'GMA A/B test', level: 'campaigns', startTime: future(1), endTime: future(8), cells: [{ name: 'A', treatmentPercentage: 50, ids: ['101'] }, { name: 'B', treatmentPercentage: 50, ids: ['102'] }] };

describe('meta_create_ad_study', () => {
  it('previews locally, then creates the A/B test of the account\'s campaigns on its Business', async () => {
    const preview = await run(study);
    expect(preview.applied).toBe(false);
    expect(posts).toHaveLength(0);
    const done = await run({ ...study, confirm: true });
    expect(done.applied).toBe(true);
    expect(posts).toHaveLength(1);
    expect(posts[0].path).toBe('/v26.0/555/ad_studies');
    expect(posts[0].body.get('type')).toBe('SPLIT_TEST');
    expect(JSON.parse(posts[0].body.get('cells')!)).toEqual([{ name: 'A', treatment_percentage: 50, campaigns: ['101'] }, { name: 'B', treatment_percentage: 50, campaigns: ['102'] }]);
    expect(Number(posts[0].body.get('end_time')) - Number(posts[0].body.get('start_time'))).toBe(7 * 86_400);
  });
  it('refuses shares not summing to 100, an entity in two cells, a past start and a campaign of another account', async () => {
    for (const bad of [
      { ...study, cells: [{ ...study.cells[0], treatmentPercentage: 60 }, study.cells[1]] },
      { ...study, cells: [study.cells[0], { ...study.cells[1], ids: ['101'] }] },
      { ...study, startTime: future(-1) },
      { ...study, cells: [study.cells[0], { ...study.cells[1], ids: ['999'] }] },
    ]) expect(JSON.stringify(await run({ ...bad, confirm: true }))).toMatch(/Nothing was (created|changed)/);
    expect(posts).toHaveLength(0);
  });
});

describe('ads added to a study in progress', () => {
  const ACT = 'act_990000000000001';
  const reply = (data: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
  const ad = (id: string, adset: string) => ({ id, name: `GMA_${id}`, status: 'PAUSED', adset_id: adset, creative: { object_story_spec: { video_data: { video_id: '1' } } } });
  function meta(o: { type?: string; end?: string; full?: boolean; byAdSet?: boolean } = {}) {
    const calls: { name: string; args: any }[] = [];
    const call = async (name: string, args: any) => {
      calls.push({ name, args });
      if (name === 'meta_interpret_experiment_results') return reply({ result: { studies: [{ id: '7001', name: 'GMA A/B test', type: o.type ?? 'SPLIT_TEST', end_time: o.end ?? future(5),
        cells: [{ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }],
        cell_entities: args.cellEntityType === 'adsets' ? { c1: [{ id: '301', campaign_id: '101' }], c2: [{ id: '302', campaign_id: '102' }] } : o.byAdSet ? {} : { c1: [{ id: '101' }], c2: [{ id: '102' }] } }] } });
      if (name === 'meta_get_campaigns') return reply({ data: [{ id: '101' }, { id: '102' }], paging: {} });
      if (name === 'meta_get_account_details') return reply({ currency: 'EUR' });
      if (name === 'meta_get_adsets') return reply({ data: args.campaignId === '101' ? [{ id: '301', name: 'A_SET', status: 'PAUSED', campaign_id: '101' }] : [{ id: '302', name: 'B_SET', status: 'PAUSED', campaign_id: '102' }], paging: {} });
      if (name === 'meta_get_ads') return reply({ data: [ad('901', '301'), ad('902', '301'), ...(o.full ? Array.from({ length: 49 }, (_, i) => ad(String(1000 + i), '302')) : [])], paging: {} });
      throw new Error(`unexpected ${name}`);
    };
    return { call, calls };
  }
  it('copies the new ads into the ad sets of every cell, leaving out the ad set they come from', async () => {
    const { call } = meta();
    const plan = await metaStudyAdsPlan({ accountId: ACT, studyId: '7001', adIds: ['901', '902'], skipSourceAdSet: true }, call as never);
    validatePlan(planSchema.parse(plan) as never);
    expect(plan.targets[0].steps.map(s => [s.tool, s.arguments.adId, s.arguments.adSetId])).toEqual([['meta_copy_ad', '901', '302'], ['meta_copy_ad', '902', '302']]);
    expect(plan.brief).toMatch(/created paused/);
    expect(plan.brief).toMatch(/^2 copies of 2 ads, into 1 ad set of 1 cell of Meta study/);
  });
  it('reads ad set cells, and refuses a creative test, an ended study and an ad set past 50 ads', async () => {
    const sets = await metaStudyAdsPlan({ accountId: ACT, studyId: '7001', adIds: ['901'], skipSourceAdSet: false }, meta({ byAdSet: true }).call as never);
    expect(sets.targets[0].steps.map(s => s.arguments.adSetId)).toEqual(['301', '302']);
    await expect(metaStudyAdsPlan({ accountId: ACT, studyId: '7001', adIds: ['901'], skipSourceAdSet: true }, meta({ type: 'SPLIT_TEST_V2' }).call as never)).rejects.toThrow(/creative test/);
    await expect(metaStudyAdsPlan({ accountId: ACT, studyId: '7001', adIds: ['901'], skipSourceAdSet: true }, meta({ end: future(-2) }).call as never)).rejects.toThrow(/ended/);
    await expect(metaStudyAdsPlan({ accountId: ACT, studyId: '7001', adIds: ['901', '902'], skipSourceAdSet: true }, meta({ full: true }).call as never)).rejects.toThrow(/prepare_ad_rotation/);
  });
});

describe('a Page of the ad account Business', () => {
  it('is promotable when the Business owning the ad account owns it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
      const u = new URL(String(url)), node = u.pathname.split('/').pop()!;
      if ((init.method ?? 'GET') === 'POST') return Response.json({ id: '17841400000000000' });
      if (node === 'promote_pages') return Response.json({ data: [] });
      if (node === 'act_9900000000000002') return Response.json({ id: 'act_9900000000000002', currency: 'USD', business: { id: '4244423009109638' } });
      if (node === '9900000000000101') return Response.json({ id: '9900000000000101', business: { id: '4244423009109638' }, access_token: 'page-token' });
      if (node === '999') return Response.json({ id: '999', business: { id: '1' }, access_token: 'page-token' });
      return Response.json({ id: node, page_backed_instagram_accounts: { data: [] } });
    }));
    const tool = collect('meta_ads', config).find(t => t.name === 'meta_create_page_backed_instagram_account')!;
    const own = JSON.parse((await tool.handler({ adAccountId: 'act_9900000000000002', pageId: '9900000000000101', confirm: true }) as any).content[0].text);
    expect(JSON.stringify(own)).not.toMatch(/not promotable/);
    const other = JSON.parse((await tool.handler({ adAccountId: 'act_9900000000000002', pageId: '999', confirm: true }) as any).content[0].text);
    expect(other.error).toMatch(/not promotable/);
  });
});

describe('Conversion Lift results', () => {
  it('reads the results on each objective when the study list leaves them out', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      const u = new URL(String(url)); urls.push(u.pathname + '?' + u.searchParams.get('fields'));
      if (u.pathname.endsWith('/cells')) return Response.json({ data: [{ id: 'c1', name: 'BAU' }] });
      if (u.pathname.endsWith('/objectives')) return u.searchParams.get('fields')!.split(',').includes('results')
        ? Response.json({ error: { message: '(#3) User must be on whitelist', code: 3 } }, { status: 400 })
        : Response.json({ data: [{ id: '797134519535841', name: 'Purchase (Web)', type: 'CONVERSIONS', is_primary: true }] });
      if (u.pathname.endsWith('/797134519535841')) return Response.json({ id: '797134519535841', results: [JSON.stringify({ cell_id: 'c1', spend: 54659.74, conversions_test: 4518, conversions_incremental: 812, conversions_incremental_lower: 560, conversions_incremental_upper: 1063, conversions_confidence: 0.999999944677, conversions_CPiC: 67.31, sales_incremental: 184940.15, sales_ROAS: 3.38, conversions_multicell_rank: 1 })] });
      if (u.pathname.endsWith('/1287313769296439')) return Response.json({ id: '1287313769296439', name: 'Conversion Lift MultiCell', type: 'LIFT' });
      return Response.json({ id: 'x' });
    }));
    const tool = collect('meta_ads', config).find(t => t.name === 'meta_get_study_results')!;
    const out = JSON.parse((await tool.handler({ studyId: '1287313769296439' }) as any).content[0].text);
    expect(out.objectives[0]).toMatchObject({ id: '797134519535841', results_source: 'objective', results_by_cell: [{ cell_id: 'c1', conversions_incremental: 812 }] });
    const read = JSON.parse((await collect('meta_ads', config).find(t => t.name === 'meta_interpret_experiment_results')!.handler({ studyId: '1287313769296439' }) as any).content[0].text);
    expect(read.studies?.[0]?.objectives?.[0]?.interpretation?.cells?.[0] ?? read).toMatchObject({ cell_id: 'c1', cell_name: 'BAU', incremental_conversions: 812, incremental_conversions_interval: [560, 1063], lift_percentage: 21.91, cost_per_incremental_conversion: 67.31, incremental_roas: 3.38, conversions_confidence: 100, confidence_read: { band: 'statistically_significant' } });
    expect(urls.some(x => x.includes('custom_attributes'))).toBe(false);
  });
});
