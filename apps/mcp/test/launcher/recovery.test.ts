import { expect, it, vi } from 'vitest';
import { executeLaunch, launchView, type ExecuteTool } from '../../src/launcher/engine';
import { retryRejectedStep } from '../../src/launcher/recovery';
import { launcherWorkspace } from '../../src/launcher/workspace';
import { launcherSchemas } from '../../src/launcher/schema';
import { preflight } from '../../src/gateway';
import { googlePlan, metaPlan, memoryStore, tiktokPlan } from './fixtures';
import type { LaunchPlan } from '../../src/launcher/schema';

const env = { LAUNCHER_MODE: 'production' };
const accessible = async () => {};
const owner = { orgId: 'org', clerkUserId: 'user', plan: 'pro' as const, orgCreatedAt: '2026-01-01', permission: 'write' as const };
const out = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const receipt = { applied: false, outcome: 'rejected', code: 31, subcode: 3858385, retrySafe: false, httpStatus: 400, fbtrace_id: 'checkpoint-trace', recovery: { type: 'meta_security_checkpoint', version: 1 } };
const native: ExecuteTool = async (name, args) => args.validateOnly ? out({applied:false,validatedByMeta:true}) : !args.confirm ? out({applied:false,payload:args}) : out({applied:true,result:name==='meta_upload_ad_image'?{images:{hero:{hash:'hash'}}}:{id:({meta_create_campaign:'200',meta_create_adset:'300',meta_create_adcreative:'400',meta_create_ad:'500'} as Record<string,string>)[name]??'600'}});

async function blocked(activate = false, rejection: Record<string, unknown> = receipt) {
  const plan = metaPlan(); plan.activate = activate;
  const setup = await memoryStore(plan);
  const calls = vi.fn<ExecuteTool>((name, args) => name === 'meta_create_ad' && args.confirm ? Promise.resolve({...out(rejection),isError:true}) : native(name,args));
  let launch = await setup.store.approve(setup.launch);
  for (let i=0;i<3 && launchView(launch).needsContinuation;i++) launch = (await executeLaunch(launch,setup.store,calls,env,accessible)).launch;
  return {...setup,launch,calls};
}
const review = (s: Awaited<ReturnType<typeof blocked>>) => ({id:s.launch.id,revision:s.launch.revision,approvalHash:s.launch.hash,targetId:'meta',stepId:'ad',attempt:s.launch.steps['meta/ad'].attempt!,confirm:true as const,noReplacementCreated:true as const});

it('stops at a conclusive rejection, validates explicitly and resumes only the rejected ad without repeating uploads or creative',async()=>{
  const s=await blocked(),before=structuredClone(s.launch.steps),request=review(s);
  expect(before['meta/ad']).toMatchObject({status:'blocked',result:receipt});
  await executeLaunch(s.launch,s.store,s.calls,env,accessible);
  expect(s.calls.mock.calls.filter(([name,args])=>name==='meta_create_ad'&&args.confirm)).toHaveLength(1);
  const validation=vi.fn<ExecuteTool>(native);
  const result=await launcherWorkspace('retry_campaign_launch_step',request,{store:s.store,account:owner,env,accessible,call:validation});
  expect(result).toMatchObject({needsContinuation:false,revision:s.launch.revision,approvalHash:s.launch.hash});
  expect(validation.mock.calls).toEqual([['meta_create_ad',{adAccountId:'123',adSetId:'300',creativeId:'400',name:'Autumn image',validateOnly:true}]]);
  const rearmed=await s.store.read(s.launch.id);
  for(const key of Object.keys(before).filter(key=>key!=='meta/ad'))expect(rearmed.steps[key]).toEqual(before[key]);
  expect(rearmed.approvedAt).toBe(s.launch.approvedAt);
  expect(rearmed.steps['meta/ad']).toMatchObject({status:'blocked',recovery:{attempt:request.attempt,rejection:receipt,awaitingContinuation:true}});
  const resumed=vi.fn<ExecuteTool>(native);
  const continuation={id:s.launch.id,revision:s.launch.revision,approvalHash:s.launch.hash};
  await executeLaunch(rearmed,s.store,resumed,env,accessible);
  await launcherWorkspace('continue_campaign_launch',continuation,{store:s.store,account:owner,env,accessible,call:resumed});
  expect(resumed).not.toHaveBeenCalled();
  await launcherWorkspace('continue_campaign_launch',continuation,{store:s.store,account:owner,env,accessible,call:resumed,explicitContinuation:true});
  const finished=await s.store.read(s.launch.id);
  expect(launchView(finished).status).toBe('created_paused');
  expect(resumed.mock.calls.filter(([,args])=>args.confirm).map(([name])=>name)).toEqual(['meta_create_ad']);
  expect(finished.steps['meta/ad']).toMatchObject({status:'succeeded',result:{result:{id:'500'}},recovery:{attempt:request.attempt,rejection:receipt}});
});

it.each([
  ['timeout',{outcome:'unknown'}],['legacy label',{outcome:'not_applied',code:31,subcode:3858385}],
  ['server error',{...receipt,httpStatus:500}],['transient error',{...receipt,is_transient:true}],
  ['acknowledged ID',{...receipt,result:{id:'500'}}],
])('cannot re-arm an ambiguous or unsupported %s',async(_name,rejection)=>{
  const s=await blocked(false,rejection),before=structuredClone(s.launch.steps),call=vi.fn<ExecuteTool>(native);
  await expect(retryRejectedStep(s.launch,'meta','ad',s.launch.steps['meta/ad'].attempt!,s.store,call)).rejects.toThrow(/no supported conclusive|reconcile_campaign_launch_step/);
  expect(call).not.toHaveBeenCalled();expect((await s.store.read(s.launch.id)).steps).toEqual(before);
});

it.each([undefined,{applied:false,validatedByMeta:false},{applied:true,validatedByMeta:true}])('retains the rejection when validation does not succeed (%j)',async validation=>{
  const s=await blocked(),before=structuredClone(s.launch.steps);
  const call:ExecuteTool=async()=>validation?out(validation):{...out(receipt),isError:true};
  await expect(retryRejectedStep(s.launch,'meta','ad',s.launch.steps['meta/ad'].attempt!,s.store,call)).rejects.toThrow();
  expect((await s.store.read(s.launch.id)).steps).toEqual(before);
});

it('allows only one concurrent re-arm of the same failed attempt',async()=>{
  const s=await blocked(),attempt=s.launch.steps['meta/ad'].attempt!,call=vi.fn<ExecuteTool>(native);
  const results=await Promise.allSettled([retryRejectedStep(s.launch,'meta','ad',attempt,s.store,call),retryRejectedStep(s.launch,'meta','ad',attempt,s.store,call)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(call.mock.calls.every(([,args])=>args.validateOnly===true&&args.confirm===undefined)).toBe(true);
});

it.each(['cancelled','revision','attempt'])('refuses a %s change occurring during validation',async change=>{
  const s=await blocked(),call:ExecuteTool=async()=>{const current=s.records.get(s.launch.id)!;if(change==='cancelled')current.cancelledAt=new Date().toISOString();else if(change==='revision')current.revision++;else current.steps['meta/ad'].attempt=crypto.randomUUID();return out({applied:false,validatedByMeta:true});};
  await expect(retryRejectedStep(s.launch,'meta','ad',s.launch.steps['meta/ad'].attempt!,s.store,call)).rejects.toThrow('Receipt changed');
  expect((await s.store.read(s.launch.id)).steps['meta/ad'].status).toBe('blocked');
});

it('requires explicit confirmation, current revision, exact failed attempt, write access and current account scope',async()=>{
  const s=await blocked(),args=review(s),call=vi.fn<ExecuteTool>(native),deps={store:s.store,account:owner,env,accessible,call};
  expect(launcherSchemas.retry_campaign_launch_step.safeParse({...args,confirm:false}).success).toBe(false);
  expect(launcherSchemas.retry_campaign_launch_step.safeParse({...args,noReplacementCreated:false}).success).toBe(false);
  await expect(launcherWorkspace('retry_campaign_launch_step',{...args,revision:99},deps)).rejects.toThrow('older proposal');
  await expect(launcherWorkspace('retry_campaign_launch_step',{...args,attempt:crypto.randomUUID()},deps)).rejects.toThrow('no supported');
  await expect(launcherWorkspace('retry_campaign_launch_step',args,{...deps,accessible:async()=>{throw new Error('No active connection');}})).rejects.toThrow('No active connection');
  expect(JSON.stringify(preflight('retry_campaign_launch_step',{...owner,permission:'read'},args,env))).toContain('READ_ONLY');
  expect(call).not.toHaveBeenCalled();
});

it('does not activate a partial batch before or during recovery and still stops if the checkpoint returns',async()=>{
  const s=await blocked(true),attempt=s.launch.steps['meta/ad'].attempt!;
  expect(s.calls.mock.calls.some(([name])=>name.startsWith('meta_update_'))).toBe(false);
  await retryRejectedStep(s.launch,'meta','ad',attempt,s.store,native);
  await launcherWorkspace('continue_campaign_launch',{id:s.launch.id,revision:s.launch.revision,approvalHash:s.launch.hash},{store:s.store,account:owner,env,accessible,call:s.calls,explicitContinuation:true});
  const again=await s.store.read(s.launch.id);
  expect(again.steps['meta/ad']).toMatchObject({status:'blocked',recovery:{attempt}});
  expect(again.steps['meta/ad'].attempt).not.toBe(attempt);
  expect(s.calls.mock.calls.some(([name])=>name.startsWith('meta_update_'))).toBe(false);
  await expect(retryRejectedStep(again,'meta','ad',attempt,s.store,native)).rejects.toThrow('no supported');
});

const certification = { applied: false, outcome: 'rejected', code: 3, subcode: 2859002, httpStatus: 400, retrySafe: false, error: 'Certification required' };
const tiktokOut = (name: string) => out({ applied: true, result: ({ tiktok_create_campaign_advanced: { campaign_id: 'c1' }, tiktok_create_adgroup: { adgroup_id: 'g1' }, tiktok_create_ads: { ad_ids: ['a1'] } } as Record<string, unknown>)[name] ?? {}, media: { id: 'image-id' } });
async function refusedAt(plan: LaunchPlan, tool: string, rejection: Record<string, unknown>, ok: ExecuteTool = native) {
  const setup = await memoryStore(plan);
  const calls = vi.fn<ExecuteTool>((name, args) => name === tool && args.confirm ? Promise.resolve({ ...out(rejection), isError: true }) : ok(name, args));
  let launch = await setup.store.approve(setup.launch);
  for (let i = 0; i < 4 && launchView(launch).needsContinuation; i++) launch = (await executeLaunch(launch, setup.store, calls, env, accessible)).launch;
  return { ...setup, launch, calls };
}
const step = (s: { launch: { steps: Record<string, { attempt?: string }> } }, key: string) => s.launch.steps[key].attempt!;

it('re-arms a Meta campaign refused for the non-discrimination certification after Meta validates it, then resumes from that step', async () => {
  const s = await refusedAt(metaPlan(), 'meta_create_campaign', certification);
  expect(s.launch.steps['meta/campaign']).toMatchObject({ status: 'blocked', result: certification });
  const validation = vi.fn<ExecuteTool>(native);
  const result = await launcherWorkspace('retry_campaign_launch_step', { id: s.launch.id, revision: s.launch.revision, approvalHash: s.launch.hash, targetId: 'meta', stepId: 'campaign', attempt: step(s, 'meta/campaign'), confirm: true, noReplacementCreated: true }, { store: s.store, account: owner, env, accessible, call: validation });
  expect(validation.mock.calls).toEqual([['meta_create_campaign', { adAccountId: '123', name: 'Autumn', objective: 'OUTCOME_TRAFFIC', validateOnly: true }]]);
  expect((result as { nextAction: string }).nextAction).toContain('passed Meta validation');
  const resumed = vi.fn<ExecuteTool>(native);
  await launcherWorkspace('continue_campaign_launch', { id: s.launch.id, revision: s.launch.revision, approvalHash: s.launch.hash }, { store: s.store, account: owner, env, accessible, call: resumed, explicitContinuation: true });
  for (let i = 0; i < 3; i++) await executeLaunch(await s.store.read(s.launch.id), s.store, resumed, env, accessible);
  const done = await s.store.read(s.launch.id);
  expect(launchView(done).status).toBe('created_paused');
  expect(resumed.mock.calls.filter(([, a]) => a.confirm).map(([n]) => n)).toEqual(['meta_create_campaign', 'meta_create_adset', 'meta_create_adcreative', 'meta_create_ad']);
});

it('re-arms the same certification refusal on a Meta ad without a versioned checkpoint', async () => {
  const s = await refusedAt(metaPlan(), 'meta_create_ad', certification);
  const call = vi.fn<ExecuteTool>(native);
  const { launch } = await retryRejectedStep(s.launch, 'meta', 'ad', step(s, 'meta/ad'), s.store, call);
  expect(call.mock.calls.map(([n, a]) => [n, a.validateOnly])).toEqual([['meta_create_ad', true]]);
  expect(launch.steps['meta/ad']).toMatchObject({ status: 'blocked', recovery: { rejection: certification, awaitingContinuation: true } });
});

it('keeps a Meta refusal blocked when Meta still refuses the validation', async () => {
  const s = await refusedAt(metaPlan(), 'meta_create_campaign', certification), before = structuredClone(s.launch.steps);
  const call: ExecuteTool = async () => ({ ...out(certification), isError: true });
  await expect(retryRejectedStep(s.launch, 'meta', 'campaign', step(s, 'meta/campaign'), s.store, call)).rejects.toThrow('Meta did not confirm validation');
  expect((await s.store.read(s.launch.id)).steps).toEqual(before);
});

it('re-arms a conclusively refused TikTok ad group without any provider call, and continues only after an explicit continuation', async () => {
  const refusal = { applied: false, outcome: 'rejected', code: 40002, error: 'Location not available', retrySafe: false };
  const s = await refusedAt(tiktokPlan(), 'tiktok_create_adgroup', refusal, async (name, args) => args.confirm ? tiktokOut(name) : out({ applied: false, payload: args }));
  expect(s.launch.steps['tiktok/group'].status).toBe('blocked');
  const call = vi.fn<ExecuteTool>(native);
  const result = await launcherWorkspace('retry_campaign_launch_step', { id: s.launch.id, revision: s.launch.revision, approvalHash: s.launch.hash, targetId: 'tiktok', stepId: 'group', attempt: step(s, 'tiktok/group'), confirm: true, noReplacementCreated: true }, { store: s.store, account: owner, env, accessible, call });
  expect(call).not.toHaveBeenCalled();
  expect((result as { nextAction: string }).nextAction).toContain('sent once more');
  const resumed = vi.fn<ExecuteTool>(async (name, args) => args.confirm ? tiktokOut(name) : out({ applied: false, payload: args }));
  await executeLaunch(await s.store.read(s.launch.id), s.store, resumed, env, accessible);
  expect(resumed).not.toHaveBeenCalled();
  await launcherWorkspace('continue_campaign_launch', { id: s.launch.id, revision: s.launch.revision, approvalHash: s.launch.hash }, { store: s.store, account: owner, env, accessible, call: resumed, explicitContinuation: true });
  for (let i = 0; i < 3; i++) await executeLaunch(await s.store.read(s.launch.id), s.store, resumed, env, accessible);
  expect(resumed.mock.calls.filter(([, a]) => a.confirm).map(([n]) => n)).toEqual(['tiktok_create_adgroup', 'tiktok_create_ads']);
  expect(launchView(await s.store.read(s.launch.id)).status).toBe('created_paused');
});

it('re-arms a Google step whose read-back showed the previous values after a platform error', async () => {
  const readBack = { applied: false, outcome: 'not_applied', retrySafe: true, httpStatus: 503, error: 'Google Ads returned an error; the previous values are still in place.', verification: { confirmed: true, mode: 'readback_after_error', notApplied: true, entities: [{ resourceName: 'customers/1234567890/campaigns/1', status: 'PAUSED' }] } };
  const s = await refusedAt(googlePlan(), 'google_ads_apply_plan', readBack);
  const call = vi.fn<ExecuteTool>(native);
  const { launch, validatedByMeta } = await retryRejectedStep(s.launch, 'google', 'build', step(s, 'google/build'), s.store, call);
  expect(validatedByMeta).toBe(false);
  expect(call).not.toHaveBeenCalled();
  expect(launch.steps['google/build'].recovery?.awaitingContinuation).toBe(true);
});

it.each([
  ['an unknown outcome', { outcome: 'unknown', error: 'Timeout' }],
  ['a generic not_applied label', { applied: false, outcome: 'not_applied', error: 'Refused' }],
  ['a server error', { ...certification, httpStatus: 500 }],
  ['a transient error', { ...certification, is_transient: true }],
  ['a receipt naming a created object', { ...certification, result: { campaign_id: 'c1' } }],
])('never re-arms %s', async (_name, rejection) => {
  const s = await refusedAt(tiktokPlan(), 'tiktok_create_adgroup', rejection, async (name, args) => args.confirm ? tiktokOut(name) : out({ applied: false, payload: args }));
  const before = structuredClone(s.launch.steps), call = vi.fn<ExecuteTool>(native);
  await expect(retryRejectedStep(s.launch, 'tiktok', 'group', step(s, 'tiktok/group'), s.store, call)).rejects.toThrow(/no supported conclusive|reconcile_campaign_launch_step/);
  expect(call).not.toHaveBeenCalled(); expect((await s.store.read(s.launch.id)).steps).toEqual(before);
});

it('re-arms a refused activation only once every creation step succeeded', async () => {
  const plan = metaPlan(); plan.activate = true;
  const s = await refusedAt(plan, 'meta_update_ad_status', certification);
  expect(s.launch.steps['meta/enable_ad'].status).toBe('blocked');
  const call = vi.fn<ExecuteTool>(native);
  await retryRejectedStep(s.launch, 'meta', 'enable_ad', step(s, 'meta/enable_ad'), s.store, call);
  expect(call.mock.calls.map(([n, a]) => [n, a.validateOnly])).toEqual([['meta_update_ad_status', true]]);
});
