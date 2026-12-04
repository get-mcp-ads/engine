import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../../src/registry';
import { executeLaunch, launchView, type ExecuteTool } from '../../src/launcher/engine';
import { launcherWorkspace } from '../../src/launcher/workspace';
import { planSchema, type LaunchPlan } from '../../src/launcher/schema';
import { bytes, memoryStore, png, ref } from './fixtures';
import { namingSchema } from '../../src/media-plan/document';

const ACCOUNT = '99000000000000003', ADSET = '120249287720200372', CAMPAIGN = '120249287720190372';
const OMNI = { omnichannel_object: { app: [{ application_id: '333', custom_event_type: 'PURCHASE', object_store_urls: ['https://apps.apple.com/app/id1'] }], pixel: [{ pixel_id: '444', custom_event_type: 'PURCHASE' }] } };
const SPECS = [{ 'action.type': ['offsite_conversion'], fb_pixel: ['444'] }, { 'action.type': ['mobile_app_install'], application: ['333'] }, { 'action.type': ['app_custom_event'], application: ['333'] }];
const REFUSAL = { error: "When creating cross channel optimization ads, applink_treatment is required in ad's creative", code: 100, subcode: 2446455, httpStatus: 400, outcome: 'rejected', applied: false, retrySafe: false, recovery: { type: 'meta_creative_destination', version: 1, field: 'applink_treatment' } };
const LEGACY = { error: "When creating cross channel optimization ads, applink_treatment is required in ad's creative", code: 100, subcode: 2446455, httpStatus: 400, outcome: 'not_applied', retrySafe: false };

const creative = (id: string, image: string, spec: Record<string, unknown> = {}) => ({ id, label: 'Create ' + id, tool: 'meta_create_adcreative', arguments: { name: 'Ope Spe ' + id, spec: { object_story_spec: { page_id: '99', link_data: { image_hash: ref(image, '/result/images/*/hash', 'image-hash'), link: 'https://example.com/ope-spe', message: 'Offre speciale' } }, ...spec } } });
const ad = (id: string, creativeStep: string, extra: Record<string, unknown> = {}) => ({ id, label: 'Create ' + id, tool: 'meta_create_ad', arguments: { adSetId: ADSET, creativeId: ref(creativeStep), name: 'Ope Spe ' + id, ...extra } });
function incidentPlan(destination?: 'web' | 'web_and_app'): LaunchPlan {
  return planSchema.parse({ title: 'Ope Spe', brief: 'Three paused link ads in the existing web and app ad set.', assets: [{ id: 'hero', name: 'Hero.png', mimeType: 'image/png', bytesBase64: png }], targets: [{
    id: 'meta', platform: 'meta_ads', accountId: ACCOUNT, currency: 'EUR', formats: ['image'], ...(destination ? { destination } : {}), steps: [
      { id: 'image_1', label: 'Upload image', tool: 'meta_upload_ad_image', arguments: { bytesBase64: bytes } },
      { id: 'image_2', label: 'Upload image', tool: 'meta_upload_ad_image', arguments: { bytesBase64: bytes } },
      creative('creative_1', 'image_1'), ad('ad_1', 'creative_1'), creative('creative_2', 'image_2'), ad('ad_2', 'creative_2'),
    ] }] });
}
const out = (value: unknown, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
const env = { LAUNCHER_MODE: 'production' };
const accessible = async () => {};
const owner = { orgId: 'org', clerkUserId: 'user', plan: 'pro' as const, orgCreatedAt: '2026-01-01', permission: 'write' as const };
const configuration = (requirements: Record<string, unknown> | null = { crossChannel: true, applinkTreatment: { value: 'deeplink_with_appstore_fallback', source: 'reference_ad', adId: '777', creativeId: '888' }, trackingSpecs: { value: SPECS, source: 'reference_ad', adId: '777' }, advantageShopping: true, applicationIds: ['333'], pixelIds: ['444'] }) =>
  ({ adset: { id: ADSET, campaign_id: CAMPAIGN, promoted_object: requirements ? OMNI : { pixel_id: '444', custom_event_type: 'PURCHASE' } }, campaign: { id: CAMPAIGN }, ...(requirements ? { creativeRequirements: requirements } : {}) });
function provider(options: { refuseAd?: (args: Record<string, unknown>) => unknown; apps?: unknown[]; requirements?: Record<string, unknown> | null } = {}) {
  let next = 500;
  return vi.fn<ExecuteTool>(async (name, args) => {
    if (name === 'meta_get_adset_configuration') return out(configuration(options.requirements));
    if (name === 'meta_get_promotable_apps') return out({ apps: options.apps ?? [{ applicationId: '333', name: 'Shop app', objectStoreUrls: ['https://apps.apple.com/app/id1'] }] });
    if (!args.confirm) return out({ applied: false, payload: args });
    if (name === 'meta_create_ad' && options.refuseAd) { const refusal = options.refuseAd(args); if (refusal) return out(refusal, true); }
    return out({ applied: true, result: name === 'meta_upload_ad_image' ? { images: { hero: { hash: 'hash-' + next++ } } } : { id: String(next++) } });
  });
}
const confirmed = (call: ReturnType<typeof provider>) => call.mock.calls.filter(([, a]) => a.confirm === true).map(([name, a]) => [name, a] as const);
const specOf = (plan: LaunchPlan, step: string) => (plan.targets[0].steps.find(s => s.id === step)!.arguments.spec as Record<string, unknown>);
async function drive(launch: Awaited<ReturnType<typeof memoryStore>>['launch'], store: Awaited<ReturnType<typeof memoryStore>>['store'], call: ExecuteTool) {
  for (let i = 0; i < 4 && launchView(launch).needsContinuation; i++) launch = (await executeLaunch(launch, store, call, env, accessible)).launch;
  return launch;
}

describe('Meta native tools for website and app', () => {
  const tools = () => collect('meta_ads', { accessToken: 'private-token', apiVersion: 'v26.0' });
  const run = async (n: string, a: Record<string, unknown>) => JSON.parse((await tools().find(t => t.name === n)!.handler(a) as any).content[0].text);
  let overrides: Record<string, unknown>, requests: { url: URL; method: string }[];
  beforeEach(() => {
    overrides = {}; requests = [];
    vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
      const u = new URL(String(url)), method = init.method || 'GET'; requests.push({ url: u, method });
      const node = u.pathname.split('/').pop()!;
      const value = (overrides[`${method}:${node}`] as any) ?? (method === 'POST' ? { id: '900', success: true } : { id: node, account_id: ACCOUNT, currency: 'EUR', campaign_id: CAMPAIGN, status: 'PAUSED' });
      return new Response(JSON.stringify(value), { status: value.error ? 400 : 200, headers: { 'content-type': 'application/json' } });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());
  const base = { adAccountId: ACCOUNT, name: 'Ope Spe', spec: { object_story_spec: { page_id: '99', link_data: { image_hash: 'h', link: 'https://example.com/ope-spe' } } } };

  it('accepts applink_treatment and omnichannel_link_spec on a creative, at the top level of its payload', async () => {
    const omni = { web: { url: 'https://example.com/ope-spe' }, app: { application_id: '333', platform_specs: { android: { url: 'shop://ope' }, ios: { url: 'shop://ope' } } } };
    const preview = await run('meta_create_adcreative', { ...base, spec: { ...base.spec, applink_treatment: 'deeplink_with_web_fallback', omnichannel_link_spec: omni } });
    expect(preview.payload).toMatchObject({ applink_treatment: 'deeplink_with_web_fallback', omnichannel_link_spec: omni });
    expect(requests).toHaveLength(0);
  });
  it.each([
    [{ applink_treatment: 'open_app' }, 'applink_treatment'],
    [{ omnichannel_link_spec: { web: { url: 'https://example.com/ope-spe' } } }, 'requires applink_treatment'],
    [{ applink_treatment: 'web_only' }, 'applink_treatment'],
    [{ applink_treatment: 'automatic', omnichannel_link_spec: { web: { url: 'https://example.com/other' } } }, 'must equal the creative link'],
    [{ applink_treatment: 'deeplink_with_web_fallback', omnichannel_link_spec: { app: { application_id: '333', platform_specs: { ios: { url: 'a://' }, iphone: { url: 'a://' } } } } }, 'only one of ios'],
  ])('refuses an invalid web and app creative before any Graph call (%j)', async (patch, message) => {
    const result = await run('meta_create_adcreative', { ...base, spec: { ...base.spec, ...patch }, confirm: true });
    expect(result.error).toContain(message); expect(requests).toHaveLength(0);
  });
  it('validates a web and app ad set promoted_object with one event for pixel and app', async () => {
    const adset = { adAccountId: ACCOUNT, campaignId: CAMPAIGN, name: 'Web and app', currency: 'EUR', dailyBudget: 10, configuration: { optimization_goal: 'OFFSITE_CONVERSIONS', billing_event: 'IMPRESSIONS', destination_type: 'UNDEFINED', targeting: { geo_locations: { countries: ['FR'] } }, promoted_object: OMNI } };
    expect((await run('meta_create_adset', adset)).payload.promoted_object).toEqual(OMNI);
    const mixed = { omnichannel_object: { ...OMNI.omnichannel_object, pixel: [{ pixel_id: '444', custom_event_type: 'ADD_TO_CART' }] } };
    expect((await run('meta_create_adset', { ...adset, configuration: { ...adset.configuration, promoted_object: mixed } })).error).toContain('same event');
  });
  it('turns the 2446455 ad refusal into a conclusive, actionable rejection', async () => {
    overrides['POST:ads'] = { error: { code: 100, error_subcode: 2446455, message: "When creating cross channel optimization ads, applink_treatment is required in ad's creative" } };
    const refused = await run('meta_create_ad', { adAccountId: ACCOUNT, adSetId: ADSET, creativeId: '901', name: 'Ad', confirm: true });
    expect(refused).toMatchObject({ applied: false, outcome: 'rejected', code: 100, subcode: 2446455, retrySafe: false, missingCreativeFields: ['applink_treatment'], recovery: { type: 'meta_creative_destination', version: 1 } });
    expect(refused.nextAction).toContain('meta_get_adset_configuration');
    expect(refused.nextAction).toContain('revise_campaign_launch');
    const validated = await run('meta_create_ad', { adAccountId: ACCOUNT, adSetId: ADSET, creativeId: '901', name: 'Ad', validateOnly: true });
    expect(validated).toMatchObject({ outcome: 'not_applied', subcode: 2446455 }); expect(validated.recovery).toBeUndefined();
  });
  it('reads what a web and app ad set requires from its own delivering ads', async () => {
    overrides[`GET:${ADSET}`] = { id: ADSET, account_id: ACCOUNT, campaign_id: CAMPAIGN, promoted_object: OMNI, destination_type: 'UNDEFINED' };
    overrides[`GET:${CAMPAIGN}`] = { id: CAMPAIGN, account_id: ACCOUNT, objective: 'OUTCOME_SALES', smart_promotion_type: 'AUTOMATED_SHOPPING_ADS' };
    overrides['GET:ads'] = { data: [
      { id: '700', effective_status: 'PAUSED', creative: { id: '800', applink_treatment: 'web_only' } },
      { id: '701', effective_status: 'ACTIVE', tracking_specs: SPECS, creative: { id: '801', applink_treatment: 'deeplink_with_appstore_fallback', object_story_spec: { link_data: { link: 'https://example.com/ope-spe' } } } },
    ] };
    const result = await run('meta_get_adset_configuration', { adAccountId: ACCOUNT, adSetId: ADSET });
    expect(result.creativeRequirements).toMatchObject({ crossChannel: true, applicationIds: ['333'], pixelIds: ['444'], advantageShopping: true,
      applinkTreatment: { value: 'deeplink_with_appstore_fallback', source: 'reference_ad', adId: '701', creativeId: '801' }, trackingSpecs: { value: SPECS, source: 'reference_ad', adId: '701' } });
    expect(requests.every(r => r.method === 'GET')).toBe(true);
  });
  it('falls back to the documented default and promoted_object tracking when no ad exposes them', async () => {
    overrides[`GET:${ADSET}`] = { id: ADSET, account_id: ACCOUNT, campaign_id: CAMPAIGN, promoted_object: OMNI };
    overrides['GET:ads'] = { data: [] };
    const { creativeRequirements } = await run('meta_get_adset_configuration', { adAccountId: ACCOUNT, adSetId: ADSET });
    expect(creativeRequirements.applinkTreatment).toMatchObject({ value: 'deeplink_with_web_fallback', source: 'default' });
    expect(creativeRequirements.trackingSpecs).toEqual({ value: SPECS, source: 'promoted_object' });
  });
  it('keeps a website ad set read unchanged', async () => {
    overrides[`GET:${ADSET}`] = { id: ADSET, account_id: ACCOUNT, campaign_id: CAMPAIGN, promoted_object: { pixel_id: '444', custom_event_type: 'PURCHASE' } };
    expect((await run('meta_get_adset_configuration', { adAccountId: ACCOUNT, adSetId: ADSET })).creativeRequirements).toBeUndefined();
  });
  it('lists the apps an account can advertise with their store URLs', async () => {
    overrides['GET:advertisable_applications'] = { data: [{ id: '333', name: 'Shop app', object_store_urls: { itunes: 'https://apps.apple.com/app/id1', google_play: 'https://play.google.com/store/apps/details?id=shop' } }] };
    expect(await run('meta_get_promotable_apps', { adAccountId: ACCOUNT })).toEqual({ apps: [{ applicationId: '333', name: 'Shop app', objectStoreUrls: ['https://apps.apple.com/app/id1', 'https://play.google.com/store/apps/details?id=shop'] }] });
  });
});

describe('Launcher adapts Meta ads to a web and app ad set', () => {
  it('fills applink_treatment and tracking from the ad set’s own ads, shows them and hashes them', async () => {
    const { store } = await memoryStore(incidentPlan()), call = provider();
    const view = await launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: incidentPlan() }, { store, account: owner, env, accessible, call }) as any;
    const saved = await store.read(view.id);
    expect(saved.plan.targets[0].destination).toBe('web_and_app');
    for (const step of ['creative_1', 'creative_2']) expect(specOf(saved.plan, step).applink_treatment).toBe('deeplink_with_appstore_fallback');
    for (const step of ['ad_1', 'ad_2']) expect(saved.plan.targets[0].steps.find(s => s.id === step)!.arguments.trackingSpecs).toEqual(SPECS);
    expect(saved.plan.provenance?.['meta/creative_1/spec/applink_treatment']).toEqual({ source: 'provider', reference: `Ad 777 (creative 888) in ad set ${ADSET}` });
    expect(view.contract.destinations).toEqual([{ targetId: 'meta', platform: 'meta_ads', destination: 'web_and_app' }]);
    expect(view.contract.facts).toEqual(expect.arrayContaining([expect.objectContaining({ stepId: 'creative_1', path: '/spec/applink_treatment', category: 'destination', value: 'deeplink_with_appstore_fallback', source: 'provider' })]));
    expect(view.notes.join(' ')).toContain('website and app');
    expect(call.mock.calls.filter(([name]) => name === 'meta_get_adset_configuration')).toHaveLength(1);
    expect(confirmed(call)).toHaveLength(0);
  });
  it('uses the documented default when the ad set has no reference value, and keeps explicit values', async () => {
    const { store } = await memoryStore(incidentPlan()), call = provider({ requirements: { crossChannel: true, applinkTreatment: { value: 'deeplink_with_web_fallback', source: 'default' }, applicationIds: ['333'], pixelIds: ['444'] } });
    const plan = incidentPlan(); (plan.targets[0].steps[4].arguments.spec as any).applink_treatment = 'deeplink_with_appstore_fallback';
    const view = await launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan }, { store, account: owner, env, accessible, call }) as any;
    const saved = await store.read(view.id);
    expect(specOf(saved.plan, 'creative_1').applink_treatment).toBe('deeplink_with_web_fallback');
    expect(saved.plan.provenance?.['meta/creative_1/spec/applink_treatment']?.source).toBe('proposal');
    expect(specOf(saved.plan, 'creative_2').applink_treatment).toBe('deeplink_with_appstore_fallback');
  });
  it('refuses automatic in an Advantage+ shopping campaign and a website-only choice for a web and app ad set', async () => {
    const { store } = await memoryStore(incidentPlan()), call = provider();
    const automatic = incidentPlan(); (automatic.targets[0].steps[2].arguments.spec as any).applink_treatment = 'automatic';
    await expect(launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: automatic }, { store, account: owner, env, accessible, call })).rejects.toThrow('do not support applink_treatment "automatic"');
    await expect(launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: incidentPlan('web') }, { store, account: owner, env, accessible, call })).rejects.toThrow('optimizes for website and app');
    const webOnly = incidentPlan(); (webOnly.targets[0].steps[2].arguments.spec as any).applink_treatment = 'web_only';
    await expect(launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: webOnly }, { store, account: owner, env, accessible, call })).rejects.toThrow('no longer accepts applink_treatment "web_only"');
  });
  it('leaves a website ad set and existing proposals exactly as written', async () => {
    const { store } = await memoryStore(incidentPlan()), call = provider({ requirements: null });
    const view = await launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: incidentPlan() }, { store, account: owner, env, accessible, call }) as any;
    expect((await store.read(view.id)).plan).toEqual(incidentPlan());
    expect(view.contract.destinations).toBeUndefined();
  });
  it('refuses to publish a proposal saved without applink_treatment, before any write', async () => {
    const { store, launch } = await memoryStore(incidentPlan()), call = provider();
    await expect(launcherWorkspace('publish_campaign_launch', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, confirm: true }, { store, account: owner, env, accessible, call }))
      .rejects.toThrow(/creative_1 .*no applink_treatment.*"deeplink_with_appstore_fallback" \(Ad 777/);
    expect(confirmed(call)).toHaveLength(0);
    expect((await store.read(launch.id)).approvedAt).toBeNull();
  });
});

describe('An approved launch refused by Meta continues without duplicates', () => {
  async function refused(receipt: Record<string, unknown> = REFUSAL) {
    const setup = await memoryStore(incidentPlan());
    const call = provider({ refuseAd: () => ({ ...receipt }) });
    const launch = await drive(await setup.store.approve(setup.launch), setup.store, call);
    if (receipt === LEGACY) setup.records.get(launch.id)!.steps['meta/ad_1'] = { status: 'unknown', result: receipt, error: String(receipt.error), attempt: launch.steps['meta/ad_1'].attempt };
    return { ...setup, launch: await setup.store.read(launch.id), call };
  }
  function amended(): LaunchPlan {
    const plan = incidentPlan(), steps = plan.targets[0].steps;
    steps.splice(3, 0, creative('creative_1b', 'image_1'));
    steps.find(s => s.id === 'ad_1')!.arguments.creativeId = ref('creative_1b');
    return plan;
  }

  it('stops at the refused ad as blocked, after creating only the first creative', async () => {
    const { launch, call } = await refused();
    expect(launch.steps['meta/ad_1']).toMatchObject({ status: 'blocked', result: REFUSAL });
    expect(launch.steps['meta/creative_2'].status).toBe('pending');
    expect(confirmed(call).map(([name]) => name)).toEqual(['meta_upload_ad_image', 'meta_upload_ad_image', 'meta_create_adcreative', 'meta_create_ad']);
    expect(launchView(launch).status).toBe('needs_attention');
  });
  it.each([['versioned refusal', REFUSAL], ['legacy unknown receipt (launch be9782f2)', LEGACY]])('revises the approved launch after a %s, then creates only what is missing', async (_name, receipt) => {
    const { store, launch } = await refused(receipt), before = structuredClone(launch.steps), call = provider();
    const deps = { store, account: owner, env, accessible, call };
    const revised = await launcherWorkspace('revise_campaign_launch', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, plan: { ...amended(), assets: [{ id: 'hero', name: 'Hero.png', mimeType: 'image/png', reuse: true }] } }, deps) as any;
    expect(revised).toMatchObject({ revision: launch.revision + 1, approvedAt: null, status: 'draft' });
    expect(revised.nextAction).toContain('publish_campaign_launch');
    const saved = await store.read(launch.id);
    for (const key of ['meta/image_1', 'meta/image_2', 'meta/creative_1']) expect(saved.steps[key]).toEqual(before[key]);
    expect(saved.steps['meta/ad_1']).toMatchObject({ status: 'pending', superseded: { status: receipt === LEGACY ? 'unknown' : 'blocked', result: receipt, revision: launch.revision } });
    expect(specOf(saved.plan, 'creative_1b').applink_treatment).toBe('deeplink_with_appstore_fallback');
    expect(specOf(saved.plan, 'creative_1').applink_treatment).toBeUndefined();
    await expect(launcherWorkspace('publish_campaign_launch', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, confirm: true }, deps)).rejects.toThrow('older proposal');
    await launcherWorkspace('publish_campaign_launch', { id: launch.id, revision: saved.revision, approvalHash: saved.hash, confirm: true }, deps);
    const finished = await drive(await store.read(launch.id), store, call);
    expect(launchView(finished).status).toBe('created_paused');
    const writes = confirmed(call);
    expect(writes.map(([name]) => name).sort()).toEqual(['meta_create_ad', 'meta_create_ad', 'meta_create_adcreative', 'meta_create_adcreative']);
    expect(writes.find(([, a]) => a.name === 'Ope Spe creative_1b')![1]).toMatchObject({ spec: { applink_treatment: 'deeplink_with_appstore_fallback' } });
    const creative1b = (finished.steps['meta/creative_1b'].result as any).result.id;
    expect(writes.find(([name, a]) => name === 'meta_create_ad' && a.creativeId === creative1b)![1]).toMatchObject({ adSetId: ADSET, trackingSpecs: SPECS });
    expect(finished.steps['meta/creative_1']).toEqual(before['meta/creative_1']);
    expect(finished.steps['meta/ad_1']).toMatchObject({ status: 'succeeded', superseded: { result: receipt } });
  });
  it.each([
    ['changes a created step', (plan: LaunchPlan) => { (plan.targets[0].steps[2].arguments.spec as any).applink_treatment = 'automatic'; }, 'already created its object'],
    ['adds an ad', (plan: LaunchPlan) => { plan.targets[0].steps.push(ad('ad_3', 'creative_2')); }, 'cannot add ads'],
    ['removes a created step', (plan: LaunchPlan) => { plan.targets[0].steps = plan.targets[0].steps.filter(s => s.id !== 'creative_1'); }, 'already created its object'],
    ['keeps the refused ad on the created creative', (plan: LaunchPlan) => { plan.targets[0].steps.find(s => s.id === 'ad_1')!.arguments.creativeId = ref('creative_1'); }, 'cannot be edited: add a new meta_create_adcreative step'],
  ])('refuses an amendment that %s', async (_name, change, message) => {
    const { store, launch } = await refused(), plan = amended(); change(plan);
    await expect(launcherWorkspace('revise_campaign_launch', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, plan }, { store, account: owner, env, accessible, call: provider() })).rejects.toThrow(message);
    expect((await store.read(launch.id)).revision).toBe(launch.revision);
  });
  it('keeps an approved launch immutable without a conclusive refusal or with an uncertain write', async () => {
    const { store, launch, records } = await refused();
    records.get(launch.id)!.steps['meta/ad_1'] = { status: 'unknown', result: { error: 'Meta did not confirm the mutation.', outcome: 'unknown' } };
    await expect(launcherWorkspace('revise_campaign_launch', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, plan: amended() }, { store, account: owner, env, accessible, call: provider() })).rejects.toThrow('uncertain outcome');
    const clean = await memoryStore(incidentPlan()), approved = await clean.store.approve(clean.launch);
    await expect(launcherWorkspace('revise_campaign_launch', { id: approved.id, revision: approved.revision, approvalHash: approved.hash, plan: amended() }, { store: clean.store, account: owner, env, accessible, call: provider() })).rejects.toThrow('immutable');
  });
});

describe('The website and app choice', () => {
  function newCampaign(): LaunchPlan {
    return planSchema.parse({ title: 'Sales', brief: 'Purchases in France.', assets: [{ id: 'hero', name: 'Hero.png', mimeType: 'image/png', bytesBase64: png }], targets: [{ id: 'meta', platform: 'meta_ads', accountId: ACCOUNT, currency: 'EUR', formats: ['image'], steps: [
      { id: 'image_1', label: 'Upload image', tool: 'meta_upload_ad_image', arguments: { bytesBase64: bytes } },
      { id: 'campaign', label: 'Create campaign', tool: 'meta_create_campaign', arguments: { name: 'Sales', objective: 'OUTCOME_SALES' } },
      { id: 'group', label: 'Create ad set', tool: 'meta_create_adset', arguments: { campaignId: ref('campaign'), name: 'France', currency: 'EUR', dailyBudget: 20, configuration: { optimization_goal: 'OFFSITE_CONVERSIONS', billing_event: 'IMPRESSIONS', promoted_object: { pixel_id: '444', custom_event_type: 'PURCHASE' }, targeting: { geo_locations: { countries: ['FR'] } } } } },
      creative('creative_1', 'image_1'),
      { id: 'ad_1', label: 'Create ad', tool: 'meta_create_ad', arguments: { adSetId: ref('group'), creativeId: ref('creative_1'), name: 'Sales ad' } },
    ] }] });
  }
  const group = (plan: LaunchPlan) => plan.targets[0].steps.find(s => s.id === 'group')!.arguments.configuration as Record<string, any>;

  it('turns a draft into website and app with the account’s app, then back to website', async () => {
    const { store, launch } = await memoryStore(newCampaign()), call = provider();
    const deps = { store, account: owner, env, accessible, call };
    const both = await launcherWorkspace('set_campaign_launch_destination', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, targetId: 'meta', destination: 'web_and_app' }, deps) as any;
    let saved = await store.read(launch.id);
    expect(both.revision).toBe(launch.revision + 1);
    expect(group(saved.plan)).toMatchObject({ promoted_object: OMNI, destination_type: 'UNDEFINED', optimization_goal: 'OFFSITE_CONVERSIONS' });
    expect(specOf(saved.plan, 'creative_1').applink_treatment).toBe('deeplink_with_web_fallback');
    expect(saved.plan.targets[0].steps.find(s => s.id === 'ad_1')!.arguments.trackingSpecs).toEqual(SPECS);
    expect(both.contract.destinations).toEqual([{ targetId: 'meta', platform: 'meta_ads', destination: 'web_and_app' }]);
    expect(Object.keys(saved.plan.provenance ?? {}).sort()).toEqual(['meta/ad_1/trackingSpecs', 'meta/creative_1/spec/applink_treatment', 'meta/group/configuration/promoted_object']);
    const web = await launcherWorkspace('set_campaign_launch_destination', { id: launch.id, revision: saved.revision, approvalHash: saved.hash, targetId: 'meta', destination: 'web' }, deps) as any;
    saved = await store.read(launch.id);
    expect(web.contract.destinations).toEqual([{ targetId: 'meta', platform: 'meta_ads', destination: 'web' }]);
    expect(group(saved.plan).promoted_object).toEqual({ pixel_id: '444', custom_event_type: 'PURCHASE' });
    expect(group(saved.plan).destination_type).toBeUndefined();
    expect(specOf(saved.plan, 'creative_1').applink_treatment).toBeUndefined();
    expect(saved.plan.targets[0].steps.find(s => s.id === 'ad_1')!.arguments.trackingSpecs).toBeUndefined();
    expect(saved.plan.provenance ?? {}).toEqual({});
    expect(confirmed(call)).toHaveLength(0);
  });
  it('asks which app when the account can advertise several, and never changes an approved proposal', async () => {
    const { store, launch } = await memoryStore(newCampaign());
    const call = provider({ apps: [{ applicationId: '333', name: 'Shop app' }, { applicationId: '334', name: 'Club app' }] });
    await expect(launcherWorkspace('set_campaign_launch_destination', { id: launch.id, revision: launch.revision, approvalHash: launch.hash, targetId: 'meta', destination: 'web_and_app' }, { store, account: owner, env, accessible, call }))
      .rejects.toThrow('can advertise 2 apps (Shop app 333, Club app 334)');
    const approved = await store.approve(launch);
    await expect(launcherWorkspace('set_campaign_launch_destination', { id: approved.id, revision: approved.revision, approvalHash: approved.hash, targetId: 'meta', destination: 'web_and_app' }, { store, account: owner, env, accessible, call: provider() }))
      .rejects.toThrow('already approved');
  });
  it('accepts a plan that sets web and app itself, and checks its tracking', async () => {
    const plan = newCampaign(); plan.targets[0].destination = 'web_and_app';
    Object.assign(group(plan), { promoted_object: OMNI, destination_type: 'UNDEFINED' });
    const { store } = await memoryStore(plan), call = provider();
    const view = await launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan }, { store, account: owner, env, accessible, call }) as any;
    expect((await store.read(view.id)).plan.targets[0].steps.find(s => s.id === 'ad_1')!.arguments.trackingSpecs).toEqual(SPECS);
    expect(call.mock.calls.map(([name]) => name)).not.toContain('meta_get_promotable_apps');
    const partial = structuredClone(plan); partial.targets[0].steps.find(s => s.id === 'ad_1')!.arguments.trackingSpecs = [SPECS[0]];
    await expect(launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: partial }, { store, account: owner, env, accessible, call })).rejects.toThrow('must count pixel 444 and app 333');
  });
  it('is offered in the launcher options for Meta', async () => {
    const options = await launcherWorkspace('get_launcher_options', { platform: 'meta_ads' }, { store: (await memoryStore(newCampaign())).store, account: owner, env, accessible, call: provider() }) as any;
    expect(options.platforms[0]).toMatchObject({ platform: 'meta_ads', destinations: ['web', 'app', 'web_and_app'] });
    expect(options.platforms[0].tools.map((t: any) => t.name)).not.toContain('meta_get_promotable_apps');
  });
});

describe('a client naming convention on a direct launch', () => {
  const convention = (enforcement: 'block' | 'warn') => async () => () => ({ clientKey: 'Acme', naming: namingSchema.parse({ campaign: '{market}_{platformCode}', adSet: '{market}', ad: '{creativeCode}_{free}', separator: '_', enforcement, codes: { platform: { meta_ads: 'META' } } }) });
  it('refuses, before anything is frozen or saved, names the convention does not allow', async () => {
    const { store } = await memoryStore(incidentPlan()), call = provider();
    await expect(launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: incidentPlan() }, { store, account: owner, env, accessible, call, conventions: convention('block') }))
      .rejects.toThrow(/Names outside the naming convention of Acme: meta_ads ad: "Ope Spe ad_1" does not follow the template \{creativeCode\}_\{free\}/);
  });
  it('saves the proposal under "warn", with each name outside the convention reported in its provenance', async () => {
    const { store } = await memoryStore(incidentPlan()), call = provider();
    const view = await launcherWorkspace('prepare_campaign_launch', { requestId: crypto.randomUUID(), plan: incidentPlan() }, { store, account: owner, env, accessible, call, conventions: convention('warn') }) as any;
    const saved = await store.read(view.id);
    expect(saved.plan.provenance?.['meta/ad_1/name']).toMatchObject({ source: 'client_settings', reference: expect.stringContaining('Outside the naming convention of Acme') });
  });
});
