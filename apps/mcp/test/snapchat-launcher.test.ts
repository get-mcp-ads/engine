import { afterEach, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { SnapClient } from '../src/sources/snapchat_ads/client';
import { validateSnapSquad } from '../src/sources/snapchat_ads/validation';
import { planSchema } from '../src/launcher/schema';
import { executeLaunch, nativePayload, launchView } from '../src/launcher/engine';
import { reconcileStep } from '../src/launcher/reconcile';
import { validatePlan } from '../src/launcher/policy';
import { launchContract, validateContract } from '../src/launcher/contract';
import { memoryStore } from './launcher/fixtures';
import { listAccountMedia, verifyNativeMedia } from '../src/launcher/native-media';

const account = 'e2388280-0000-4000-8000-000000000001', campaign = '7a544b38-3037-42ec-8514-464610058e8c';
const spec = { name: 'QA', start_time: '2027-01-01T10:00:00+01:00', end_time: '2027-01-02T10:00:00+01:00', daily_budget_micro: 20_000_000 };
const tools = collect('snapchat_ads', { accessToken: 'TEST' });
const out = (v: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(v) }] });
const call = async (tool: string, args: any) => tools.find(t => t.name === tool)!.handler({ adAccountId: account, ...args }) as any;
const native = (kind: string, value: object) => Response.json({ [kind === 'media' ? 'media' : kind + 's']: [{ [kind]: value }] });
const plan = () => planSchema.parse({ title: 'Snap QA', brief: 'France only, paused, 20 EUR/day', targets: [{ id: 'snap', platform: 'snapchat_ads', accountId: account, currency: 'EUR', formats: ['image'], steps: [{ id: 'campaign', label: 'Campaign', tool: 'snapchat_create_campaign', arguments: { spec: structuredClone(spec) } }] }], requirements: { dailyBudget: { maximum: 20, currency: 'EUR' } } });
afterEach(() => vi.unstubAllGlobals());

it('reports a plain-text expired authorization without a misleading JSON parser error or write retry', async () => {
  const fetcher = vi.fn(async () => new Response('unauthorized', { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(new SnapClient({ accessToken: 'expired' }).request('/campaigns/' + campaign)).rejects.toThrow('Reconnect Snapchat Ads');
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('preserves a non-JSON dispatched response as ambiguous rather than a known rejection', async () => {
  const fetcher = vi.fn(async () => new Response('upstream unavailable', { status: 502 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(new SnapClient({ accessToken: 'TEST' }).request('/adaccounts/' + account + '/campaigns', 'POST', { campaigns: [spec] })).rejects.toThrow('Preserve any dispatched write for reconciliation');
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  { start_time: '2027-01-01' }, { end_time: '2026-01-01T00:00:00Z' }, { daily_budget_micro: 0 },
  { daily_budget_micro: 1.1 }, { pacing_level: 'CAMPAIGN' }, { lifetime_spend_cap_micro: -1 },
])('rejects malformed schedule/budget settings before network: %j', async change => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  expect((await call('snapchat_create_campaign', { spec: { ...spec, ...change }, confirm: true })).isError).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
});
it('rejects free text in a Collection interaction-zone CTA before approval or network', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const zone = { name: 'QA Collection', headline: 'Our selection', creative_element_ids: [account, campaign, account, campaign] };
  const p = plan(); p.requirements = undefined;
  p.targets[0].steps = [{ id: 'zone', label: 'Collection', phase: 'build', tool: 'snapchat_create_interaction_zone', arguments: { spec: zone } }];
  expect(() => validatePlan(p)).toThrow('native Web View CTA');
  expect((await call('snapchat_create_interaction_zone', { spec: zone, confirm: true })).isError).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
  expect(nativePayload(await call('snapchat_create_interaction_zone', { spec: { ...zone, headline: 'MORE' } })).preview).toBe(true);
});
it('counts campaign lifetime caps in the approval contract and rejects them under a daily-only constraint', () => {
  const p = plan(); (p.targets[0].steps[0].arguments.spec as any).lifetime_spend_cap_micro = 100_000_000;
  expect(launchContract(p).budgets).toContainEqual(expect.objectContaining({ amount: 100, period: 'total' }));
  expect(() => validateContract(p)).toThrow('strict daily');
});
it('rejects combined squad budgets above the user cap', () => {
  const p = plan(); p.targets[0].steps.push({ ...p.targets[0].steps[0], id: 'extra', arguments: { spec: { daily_budget_micro: 1_000_000 } } });
  expect(() => validateContract(p)).toThrow('exceed');
});
it('keeps Smart Budgets shared fields exact and forbids extra squad budgets', () => {
  const parent = { pacing_level: 'CAMPAIGN', shared_properties: { shared_optimization_goal: 'IMPRESSIONS', shared_ad_squad_bid_strategy: 'AUTO_BID' } };
  const item = { optimization_goal: 'IMPRESSIONS', bid_strategy: 'AUTO_BID' };
  expect(() => validateSnapSquad(item, parent)).not.toThrow();
  expect(() => validateSnapSquad({ ...item, daily_budget_micro: 1_000_000 }, parent)).toThrow('omit independent');
  expect(() => validateSnapSquad({ ...item, optimization_goal: 'SWIPES' }, parent)).toThrow('optimization_goal');
  expect(() => validateSnapSquad(item, {})).toThrow('explicit budget');
});
it('refuses a different ID even when Snap returns the requested account owner', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => native('campaign', { id: account, ad_account_id: account })));
  await expect(new SnapClient({ accessToken: 'x' }).entity('campaign', campaign, account)).rejects.toThrow('different entity');
});
it('renames a campaign with native zero budget defaults without resetting them', async () => {
  const value = { id: campaign, ad_account_id: account, name: 'Before', daily_budget_micro: 0, lifetime_spend_cap_micro: 0, status: 'PAUSED' };
  const fetcher = vi.fn().mockResolvedValueOnce(native('campaign', value)).mockResolvedValueOnce(Response.json({ request_status: 'SUCCESS' })).mockResolvedValueOnce(native('campaign', { ...value, name: 'After' }));
  vi.stubGlobal('fetch', fetcher);
  expect(nativePayload(await call('snapchat_update_campaign', { entityId: campaign, spec: { name: 'After' }, confirm: true }))).toMatchObject({ applied: true, verification: { confirmed: true } });
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual([{ op: 'replace', path: '/name', value: 'After' }]);
});
it('reconciles an acknowledged pause after a failed read without another PATCH', async () => {
  const p = plan(); p.targets[0].steps = [{ id: 'pause', label: 'Pause ad', phase: 'build', tool: 'snapchat_update_status', arguments: { kind: 'campaign', entityId: campaign, status: 'PAUSED' } }];
  const s = await memoryStore(p), l = await s.store.approve(s.launch);
  await s.store.claim(l, 'snap/pause', 'attempt');
  await s.store.finish(l, 'snap/pause', 'attempt', { status: 'unknown', result: { applied: true, result: { request_status: 'SUCCESS' }, verification: { confirmed: false, entityId: campaign } } });
  const fetcher = vi.fn(async () => native('campaign', { id: campaign, ad_account_id: account, status: 'PAUSED' })); vi.stubGlobal('fetch', fetcher);
  expect((await reconcileStep(await s.store.read(l.id), 'snap', 'pause', s.store, call)).steps['snap/pause'].status).toBe('succeeded');
  expect(fetcher.mock.calls.every((args: any[]) => args[1]?.method === 'GET')).toBe(true);
});
it('verifies created campaign fields and retains the original envelope', async () => {
  const value = { ...spec, id: campaign, ad_account_id: account, status: 'PAUSED' };
  const fetcher = vi.fn().mockResolvedValueOnce(native('adaccount', { id: account })).mockResolvedValueOnce(native('campaign', value)).mockResolvedValueOnce(native('campaign', { ...value, start_time: '2027-01-01T09:00:00Z' }));
  vi.stubGlobal('fetch', fetcher);
  expect(nativePayload(await call('snapchat_create_campaign', { spec, confirm: true }))).toMatchObject({ applied: true, campaigns: [{ campaign: { id: campaign } }], verification: { confirmed: true } });
  expect(JSON.parse(fetcher.mock.calls[1][1].body).campaigns[0].status).toBe('PAUSED');
});
it('surfaces a native scheduling conflict without losing or replaying the successful receipt', async () => {
  const s = await memoryStore(plan()), l = await s.store.approve(s.launch);
  const envelope = { campaigns: [{ campaign: { id: campaign, status: 'PAUSED', delivery_status: [
    'INVALID_TEST_ACCOUNT', 'INVALID_NOT_ACTIVE', 'INVALID_START_TIME', 'INVALID_START_TIME_AFTER_END_TIME',
  ] } }] };
  await s.store.claim(l, 'snap/campaign', 'attempt');
  await s.store.finish(l, 'snap/campaign', 'attempt', { status: 'succeeded', result: { ...envelope, result: envelope, applied: true, verification: { confirmed: true } } });
  const current = await s.store.read(l.id), before = structuredClone(current.steps), view = launchView(current);
  expect(view.targets[0].steps[0].deliveryWarnings).toEqual(['Snap reported a conflicting effective schedule. Review the start and end dates before activation.']);
  expect(view.targets[0].steps[0].status).toBe('succeeded');
  expect(current.steps).toEqual(before);
  const runner = vi.fn();
  await executeLaunch(current, s.store, runner, {}, async () => {});
  expect(runner).not.toHaveBeenCalled();
});
it.each(['timeout', 'changed'])('preserves an acknowledged ID after %s readback without another POST', async failure => {
  const value = { ...spec, id: campaign, ad_account_id: account, status: 'PAUSED' };
  const fetcher = vi.fn().mockResolvedValueOnce(native('adaccount', { id: account })).mockResolvedValueOnce(native('campaign', value));
  if (failure === 'timeout') fetcher.mockRejectedValueOnce(new Error('timeout'));
  else fetcher.mockResolvedValueOnce(native('campaign', { ...value, status: 'ACTIVE', daily_budget_micro: 50_000_000 }));
  vi.stubGlobal('fetch', fetcher);
  const receipt = nativePayload(await call('snapchat_create_campaign', { spec, confirm: true }));
  expect(receipt).toMatchObject({ applied: true, result: { campaigns: [{ campaign: { id: campaign } }] }, verification: { confirmed: false } });
  expect(fetcher.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  const s = await memoryStore(plan()); const l = await s.store.approve(s.launch);
  await s.store.claim(l, 'snap/campaign', 'attempt'); await s.store.finish(l, 'snap/campaign', 'attempt', { status: 'unknown', result: receipt });
  vi.stubGlobal('fetch', vi.fn(async () => native('campaign', value)));
  const runner = vi.fn(async (name, args) => call(name, args));
  const resolved = await reconcileStep(await s.store.read(l.id), 'snap', 'campaign', s.store, runner);
  expect(resolved.steps['snap/campaign'].status).toBe('succeeded');
  expect(runner.mock.calls.every(([, args]) => args.confirm !== true)).toBe(true);
});
it.each([false, undefined, 'true'])('requires native test:true, not a label or allowlist alone (%s)', async flag => {
  const s = await memoryStore(plan()), l = await s.store.approve(s.launch);
  const runner = vi.fn(async () => out({ id: account, name: 'TEST QA', test: flag }));
  const result = await executeLaunch(l, s.store, runner, { LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ snapchat_ads: [account] }) }, async () => {});
  expect(result.errors[0]).toContain('test:true'); expect(runner).toHaveBeenCalledTimes(1);
  expect(result.launch.steps['snap/campaign'].status).toBe('pending');
});
it('resumes a 200-ad lot without repeating successful writes', async () => {
  const p = plan(); p.targets[0].steps = Array.from({ length: 200 }, (_, i) => ({ id: 'ad' + i, label: 'Ad ' + i, phase: 'build' as const, tool: 'snapchat_create_ad', arguments: { parentId: campaign, spec: { name: 'TEST_' + i, type: 'REMOTE_WEBPAGE', creative_id: campaign } } }));
  const s = await memoryStore(p); let l = await s.store.approve(s.launch); const writes: string[] = [];
  const runner = vi.fn(async (name, args) => {
    if (name === 'snapchat_health_check') return out({ id: account, test: true });
    if (args.confirm) writes.push(args.spec.name);
    return out(args.confirm ? { applied: true, result: { id: campaign }, verification: { confirmed: true } } : { preview: true });
  });
  for (let i = 0; i < 51; i++) l = (await executeLaunch(l, s.store, runner, { LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ snapchat_ads: [account] }) }, async () => {})).launch;
  expect(writes).toHaveLength(200); expect(new Set(writes).size).toBe(200); expect(Object.values(l.steps).every(v => v.status === 'succeeded')).toBe(true);
});
it('advertises Story explicitly and refuses a silent carousel substitution', () => {
  const p = plan(); p.targets[0].formats = ['story']; expect(() => validatePlan(p)).not.toThrow();
  p.targets[0].formats = ['carousel']; expect(() => validatePlan(p)).toThrow('does not create');
});
it('rejects an upload graph that skips native media readiness', () => {
  const p = plan(); p.targets[0].steps.push({ id: 'upload', label: 'Upload', phase: 'build', tool: 'snapchat_upload_media', arguments: { mediaId: campaign, fileName: 'test.jpg', mimeType: 'image/jpeg', base64: 'dGVzdA==' } });
  expect(() => validatePlan(p)).toThrow('ready:true');
});
it('browses only account-owned Snapchat media of the requested kind and retains pagination', async () => {
  const runner = vi.fn(async () => out({ media: [
    { media: { id: campaign, ad_account_id: account, type: 'IMAGE', media_status: 'READY', download_link: 'https://cdn.example/image.png' } },
    { media: { id: 'foreign', ad_account_id: campaign, type: 'IMAGE' } },
    { media: { id: 'video', ad_account_id: account, type: 'VIDEO' } },
  ], paging: { next_link: 'https://adsapi.snapchat.com/v1/adaccounts/' + account + '/media?cursor=next' } }));
  const result = await listAccountMedia({ platform: 'snapchat_ads', accountId: account, kind: 'image', limit: 25 }, runner);
  expect(result.files).toHaveLength(1); expect(result.files[0]).toMatchObject({ native: { id: campaign }, ready: true }); expect(result.cursor).toBe('next');
});
it.each([false, true])('revalidates a native Snapchat image before reuse (ready=%s)', async ready => {
  const asset: any = { id: 'hero', name: 'Existing image', mimeType: 'image/jpeg', native: { platform: 'snapchat_ads', accountId: account, kind: 'image', id: campaign } };
  const runner = vi.fn(async () => out({ ready, media: { id: campaign, ad_account_id: account, type: 'IMAGE', media_status: ready ? 'READY' : 'PENDING_UPLOAD' } }));
  if (ready) expect((await verifyNativeMedia([asset], runner)).size).toBe(1);
  else await expect(verifyNativeMedia([asset], runner)).rejects.toThrow('not ready');
  expect(runner.mock.calls).toHaveLength(1);
});
it('records an explicit single-create validation rejection as blocked, without guessing that it created an object',async()=>{
  const fetcher=vi.fn(async(_url:string,init:any)=>init.method==='GET'?native('adaccount',{id:account,test:true}):Response.json({request_status:'PARTIAL',campaigns:[{sub_request_status:'ERROR',sub_request_error_reason:'Error code: E1008, message: Request cannot be processed due to validation error : [below the minimum value]'}]}));
  vi.stubGlobal('fetch',fetcher);const setup=await memoryStore(plan()),launch=await setup.store.approve(setup.launch);
  const result=await executeLaunch(launch,setup.store,call,{LAUNCHER_TEST_ACCOUNTS:JSON.stringify({snapchat_ads:[account]})},async()=>{});
  expect(result.launch.steps['snap/campaign']).toMatchObject({status:'blocked',result:{applied:false,outcome:'rejected'}});
  expect(fetcher.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(1);
});
it.each([[200, true], [400, true], [500, false]])('classifies any coded single-create refusal (HTTP %i) as rejected unless the server failed', async (status, rejected) => {
  const fetcher = vi.fn(async (_url: string, init: any) => init.method === 'GET' ? native('adaccount', { id: account, test: true })
    : Response.json({ request_status: 'ERROR', campaigns: [{ sub_request_status: 'ERROR', sub_request_error_reason: 'Error code: E21005, message: You must use specific optimization goals with the chat-feed placement' }] }, { status }));
  vi.stubGlobal('fetch', fetcher);
  const body = JSON.parse((await call('snapchat_create_campaign', { spec, confirm: true })).content[0].text);
  if (rejected) expect(body).toMatchObject({ applied: false, outcome: 'rejected' });
  else expect(body).not.toHaveProperty('outcome');
});
it.each(['returned entity','timeout','mixed response'])('retains an uncertain %s without marking it safely rejected',async condition=>{
  const fetcher=vi.fn(async(_url:string,init:any)=>{
    if(init.method==='GET')return native('adaccount',{id:account,test:true});
    if(condition==='timeout')throw new Error('timeout');
    const failed:any={sub_request_status:'ERROR',sub_request_error_reason:'Error code: E1008, message: validation error'};
    if(condition==='returned entity')failed.campaign={id:campaign};
    return Response.json({request_status:'PARTIAL',campaigns:[failed,...(condition==='mixed response'?[{sub_request_status:'SUCCESS',campaign:{id:campaign}}]:[])]});
  });vi.stubGlobal('fetch',fetcher);
  const result=await call('snapchat_create_campaign',{spec,confirm:true});
  expect(JSON.parse(result.content[0].text)).not.toHaveProperty('outcome');
});
it('preflights the required public profile and native CTA before creating a creative', async()=>{
 const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 const creative={name:'Test',type:'WEB_VIEW',top_snap_media_id:campaign,web_view_properties:{url:'https://example.com'}};
 let result=await call('snapchat_create_creative',{spec:creative,confirm:true});expect(result.isError).toBe(true);expect(result.content[0].text).toContain('profile_properties.profile_id');
 result=await call('snapchat_create_creative',{spec:{...creative,profile_properties:{profile_id:campaign},call_to_action:'LEARN_MORE'},confirm:true});expect(result.isError).toBe(true);expect(result.content[0].text).toContain('native WEB_VIEW call_to_action');
 result=await call('snapchat_create_creative',{spec:{name:'Preview',type:'PREVIEW',preview_properties:{preview_media_id:campaign,logo_media_id:campaign,preview_headline:'Get MCP Ads'}},confirm:true});expect(result.isError).toBe(true);expect(result.content[0].text).toContain('profile_properties.profile_id');
 expect(fetcher).not.toHaveBeenCalled();
 expect(nativePayload(await call('snapchat_create_creative',{spec:{...creative,profile_properties:{profile_id:campaign},call_to_action:'MORE'},confirm:false}))).toMatchObject({preview:true});
});
