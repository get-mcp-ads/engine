import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../../src/registry";
import { executeLaunch, launchView, reviewed, type ExecuteTool } from "../../src/launcher/engine";
import { resolveArguments, validatePlan, pointer } from "../../src/launcher/policy";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { hashPlan } from "../../src/launcher/store";
import { metaPlan, tiktokPlan, googlePlan, memoryStore, ref } from "./fixtures";
import type { LaunchPlan } from "../../src/launcher/schema";
const env = { LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ meta_ads: ["123"], tiktok_ads: ["456"], google_ads: ["1234567890"] }) };
const accessible = vi.fn(async () => {});
const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
function mockNative() {
  let id = 100;
  return vi.fn<ExecuteTool>(async (name, args) => !args.confirm ? output({ applied: false, parameters: args }) : output({ applied: true, ...(name === "tiktok_upload_ad_image" ? { media: { kind: "image", id: "image-id" } } : {}), result: name === "meta_upload_ad_image" ? { images: { upload: { hash: "real-image-hash" } } } : { id: String(++id), campaign_id: String(id), adgroup_id: String(id), image_id: "image-id", ad_ids: [String(id)] } }));
}
async function finish(plan: LaunchPlan, call = mockNative()) {
  const { store, launch } = await memoryStore(plan);
  let current = await store.approve(launch);
  for (let i = 0; i < 10; i++) { current = (await executeLaunch(current, store, call, env, accessible)).launch; if (!launchView(current).needsContinuation) break; }
  return { store, launch: current, call };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("Launcher approval and durable execution", () => {
  it.each([false,true])('resumes a proven gateway refusal (confirm=%s) after reset without replaying prior writes', async confirm => {
    vi.useFakeTimers({toFake:['Date']}); vi.setSystemTime(new Date('2026-09-19T05:40:00Z'));
    const plan=metaPlan();plan.targets.push(tiktokPlan().targets[0]);
    const {store,launch}=await memoryStore(plan),native=mockNative();let throttled=false;
    const call=vi.fn<ExecuteTool>(async(name,args)=>{
      if(!throttled&&name==='meta_create_campaign'&&args.confirm===confirm){throttled=true;return {isError:true,content:[{type:'text',text:'Hourly allowance reached'}],_meta:{gatewayNotDispatched:true,gatewayRetryAt:'2026-09-19T06:00:00Z'}};}
      return native(name,args);
    });
    let current=(await executeLaunch(await store.approve(launch),store,call,env,accessible)).launch;
    expect(current.steps['meta/campaign']).toMatchObject({status:'waiting',retryAt:'2026-09-19T06:00:00Z'});
    expect(current.steps['tiktok/ad'].status).toBe('succeeded');
    expect(launchView(current)).toMatchObject({needsContinuation:true,nextRetryAt:'2026-09-19T06:00:00.000Z'});
    const calls=call.mock.calls.length;
    current=(await executeLaunch(current,store,call,env,accessible)).launch;
    expect(call).toHaveBeenCalledTimes(calls);
    vi.setSystemTime(new Date('2026-09-19T06:00:01Z'));
    for(let i=0;i<3;i++)current=(await executeLaunch(current,store,call,env,accessible)).launch;
    expect(launchView(current).status).toBe('created_paused');
    expect(native.mock.calls.filter(([name,a])=>name==='meta_upload_ad_image'&&a.confirm)).toHaveLength(1);
    expect(native.mock.calls.filter(([name,a])=>name==='meta_create_campaign'&&a.confirm)).toHaveLength(1);
  });
  it('never replays a provider throttle or a JSON claim of non-dispatch after a write',async()=>{
    const native=mockNative();const call=vi.fn<ExecuteTool>(async(name,args)=>name==='meta_create_campaign'&&args.confirm
      ?{...output({error:'429 quota exceeded',gatewayNotDispatched:true,gatewayRetryAt:'2026-09-19T06:00:00Z',providerNotApplied:'rate_limited',providerRetryAt:'2026-09-19T06:00:00Z'}),isError:true}:native(name,args));
    const {launch,store}=await finish(metaPlan(),call);
    expect(launch.steps['meta/campaign'].status).toBe('unknown');
    await executeLaunch(launch,store,call,env,accessible);
    expect(call.mock.calls.filter(([name,a])=>name==='meta_create_campaign'&&a.confirm)).toHaveLength(1);
  });
  it("validates the Meta graph and creates every object in dependency order, without activating by default", async () => {
    const plan = metaPlan(); validatePlan(plan);
    const { launch, call } = await finish(plan);
    expect(launchView(launch).status).toBe("created_paused");
    const writes = call.mock.calls.filter(([, a]) => a.confirm);
    expect(writes.map(([name]) => name)).toEqual(["meta_upload_ad_image", "meta_create_campaign", "meta_create_adset", "meta_create_adcreative", "meta_create_ad"]);
    expect(writes[2][1].campaignId).toBe(launch.steps["meta/campaign"].result && (launch.steps["meta/campaign"].result as any).result.id);
    expect((writes[3][1].spec as any).object_story_spec.link_data.image_hash).toBe("real-image-hash");
    expect(writes.every(([, a]) => a.adAccountId === "123")).toBe(true);
    expect(JSON.stringify(launchView(launch))).not.toContain(plan.assets[0].bytesBase64);
  });
  it("never repeats successful steps across concurrent continuations", async () => {
    const { store, launch } = await memoryStore(metaPlan()), call = mockNative();
    const approved = await store.approve(launch);
    await Promise.all(Array.from({ length: 4 }, () => executeLaunch(approved, store, call, env, accessible)));
    await executeLaunch(await store.read(launch.id), store, call, env, accessible);
    expect(call.mock.calls.filter(([, a]) => a.confirm).map(([n]) => n)).toHaveLength(5);
  });
  it("does not contact a provider without approval or a sandbox allowlist", async () => {
    const { store, launch } = await memoryStore(metaPlan()), call = mockNative();
    await expect(executeLaunch(launch, store, call, env, accessible)).rejects.toThrow("approve");
    const result = await executeLaunch(await store.approve(launch), store, call, {}, accessible);
    expect(result.errors[0]).toContain("allowlisted"); expect(call).not.toHaveBeenCalled();
  });
  it("preserves a timed-out write as unknown and finishes the independent TikTok target", async () => {
    const plan = metaPlan(); plan.targets.push(...tiktokPlan().targets);
    const native = mockNative();
    const call = vi.fn<ExecuteTool>(async (name, args) => { if (name === "meta_create_campaign" && args.confirm) throw new Error("timeout after provider commit"); return native(name, args); });
    const { launch, store } = await finish(plan, call);
    expect(launch.steps["meta/campaign"].status).toBe("unknown");
    expect(launch.steps["tiktok/ad"].status).toBe("succeeded");
    expect(launchView(launch).status).toBe("needs_attention");
    await executeLaunch(launch, store, call, env, accessible);
    expect(call.mock.calls.filter(([n, a]) => n === "meta_create_campaign" && a.confirm)).toHaveLength(1);
    expect(call.mock.calls.filter(([n]) => n === "meta_create_adset")).toHaveLength(0);
  });
  it("executes explicitly requested activation only after all builds succeeded", async () => {
    const plan = metaPlan(); plan.activate = true;
    const { launch, call } = await finish(plan);
    expect(launchView(launch).status).toBe("activation_submitted");
    expect(call.mock.calls.filter(([, a]) => a.confirm).slice(-3).map(([n]) => n)).toEqual(["meta_update_ad_status", "meta_update_adset_status", "meta_update_campaign_status"]);
  });
  it("does not activate a successful platform when another build failed", async () => {
    const plan = metaPlan(); plan.activate = true;
    const second = structuredClone(plan.targets[0]); second.id = "second"; plan.targets.push(second);
    const native = mockNative(); let failed = false;
    const call = vi.fn<ExecuteTool>(async (n, a) => { if (!failed && n === "meta_create_campaign" && a.confirm) { failed = true; throw new Error("unknown"); } return native(n, a); });
    const { launch } = await finish(plan, call);
    expect(launchView(launch).status).toBe("needs_attention");
    expect(call.mock.calls.some(([n]) => n.includes("update_"))).toBe(false);
  });
  it("waits for media readiness and resumes checks without replaying uploads", async () => {
    const plan = metaPlan(); plan.targets[0].steps.splice(1, 0, { id: "check", label: "Wait for media", phase: "check", tool: "meta_list_ad_images", arguments: {}, ready: { path: "/ready", equals: true } });
    const { store, launch } = await memoryStore(plan), native = mockNative(); let checks = 0;
    const call = vi.fn<ExecuteTool>((name, args) => name === "meta_list_ad_images" ? Promise.resolve(output({ ready: ++checks > 1 })) : native(name, args));
    let current = (await executeLaunch(await store.approve(launch), store, call, env, accessible)).launch;
    expect(current.steps["meta/check"].status).toBe("waiting");
    for (let i = 0; i < 3; i++) current = (await executeLaunch(current, store, call, env, accessible)).launch;
    expect(launchView(current).status).toBe("created_paused");
    expect(call.mock.calls.filter(([n, a]) => n === "meta_upload_ad_image" && a.confirm)).toHaveLength(1);
  });
  it.each(["image", "video", "carousel"] as const)("validates Demand Gen %s and sends one atomic paused plan with the native preview hash", async format => {
    const plan = googlePlan(format); validatePlan(plan);
    const requests: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "fixture" });
      if (url.endsWith("search")) return Response.json({ results: [{ customer: { id: "1234567890", currencyCode: "EUR", testAccount: true } }] });
      requests.push(JSON.parse(init.body)); return Response.json({ mutateOperationResponses: [{ campaignResult: { resourceName: "customers/1234567890/campaigns/99" } }] });
    }));
    const native = collect("google_ads", { clientId: "x", clientSecret: "x", refreshToken: "x", developerToken: "x" });
    const call = vi.fn<ExecuteTool>((name, args) => native.find(t => t.name === name)!.handler(args) as any);
    const { launch } = await finish(plan, call);
    expect(launchView(launch).status).toBe("created_paused"); expect(requests).toHaveLength(1);
    expect(requests[0].partialFailure).toBe(false);
    for (const operation of requests[0].mutateOperations) for (const [kind, body] of Object.entries(operation)) if (["campaignOperation", "adGroupOperation", "adGroupAdOperation"].includes(kind)) expect((body as any).create.status).toBe("PAUSED");
    expect(call.mock.calls[1][1].testAccountOnly).toBe(true); expect(call.mock.calls[1][1].expectedPlanHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("invalidates approval on edits, rejects stale approval and duplicates only as an unapproved paused draft", async () => {
    const { store, launch } = await memoryStore(metaPlan());
    const revised = await store.revise(launch, { ...launch.plan, title: "Changed" });
    expect(() => reviewed(revised, launch.revision, launch.hash)).toThrow("older");
    const deps = { store, env, account: { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true }, accessible, call: mockNative() };
    await store.approve(revised);
    const copied: any = await launcherWorkspace("duplicate_campaign_launch", { id: revised.id, requestId: crypto.randomUUID(), title: "Copy" }, deps);
    expect(copied.approvedAt).toBeNull(); expect(copied.activate).toBe(false); expect(copied.status).toBe("draft");
    expect(copied.targets[0].steps.every((s: any) => s.status === "pending")).toBe(true);
  });
  it("records a conclusive TikTok refusal as blocked so the approved launch can be revised", async () => {
    const native = mockNative();
    const call = vi.fn<ExecuteTool>(async (name, args) => name === "tiktok_create_adgroup" && args.confirm
      ? { isError: true, ...output({ error: "Only CPC is supported.", code: 40002, requestId: "fixture", applied: false, outcome: "rejected", retrySafe: false }) }
      : native(name, args));
    const { launch } = await finish(tiktokPlan(), call);
    expect(launch.steps["tiktok/group"]).toMatchObject({ status: "blocked", result: { outcome: "rejected", code: 40002 } });
    expect(launch.steps["tiktok/campaign"].status).toBe("succeeded");
    const { amendSteps } = await import("../../src/launcher/amend");
    const steps = amendSteps(launch, launch.plan);
    expect(steps["tiktok/campaign"]).toEqual(launch.steps["tiktok/campaign"]);
    expect(steps["tiktok/group"]).toMatchObject({ status: "pending", superseded: { status: "blocked" } });
  });
});
describe("Launcher records without provider calls", () => {
  it("opens a saved launch without the Launcher's write prerequisites, and always lets the owner close it", async () => {
    const { store, launch } = await memoryStore(metaPlan());
    const approved = await store.approve(launch);
    const writePrerequisites = vi.fn(async () => { throw new Error("The meta_ads Launcher requires a native sandbox connection."); });
    let stillAssigned = true;
    const assigned = vi.fn(async () => { if (!stillAssigned) throw new Error("This launch's meta_ads account is no longer selected in this workspace."); });
    const cancel = vi.fn(async (l: any) => ({ ...l, cancelledAt: "2026-10-09T12:00:00.000Z" }));
    const deps = { store, env: {}, account: { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true }, accessible: writePrerequisites, assigned, call: mockNative(), cancel };
    expect(((await launcherWorkspace("open_campaign_launch", { id: approved.id }, deps as any)) as any).id).toBe(approved.id);
    stillAssigned = false;
    await expect(launcherWorkspace("open_campaign_launch", { id: approved.id }, deps as any)).rejects.toThrow("no longer selected in this workspace");
    const closed: any = await launcherWorkspace("cancel_campaign_launch", { id: approved.id, revision: approved.revision, approvalHash: approved.hash, confirm: true }, deps as any);
    expect(closed.status).toBe("cancelled");
    expect(writePrerequisites).not.toHaveBeenCalled();
  });

  it("still rechecks full access for anything that can reach a provider", async () => {
    const { store, launch } = await memoryStore(metaPlan());
    const approved = await store.approve(launch);
    const refused = vi.fn(async () => { throw new Error("No active meta_ads connection."); });
    const deps = { store, env: {}, account: { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true }, accessible: refused, assigned: vi.fn(async () => {}), call: mockNative() };
    await expect(launcherWorkspace("continue_campaign_launch", { id: approved.id, revision: approved.revision, approvalHash: approved.hash }, deps as any)).rejects.toThrow("No active meta_ads connection.");
  });

  it("keeps a per-source endpoint to its own platform", async () => {
    const { store, launch } = await memoryStore(metaPlan());
    const deps = { store, env: {}, only: "tiktok_ads" as const, account: { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true }, accessible, call: mockNative() };
    await expect(launcherWorkspace("open_campaign_launch", { id: launch.id }, deps as any)).rejects.toThrow("only serves tiktok_ads");
  });
});
describe("Launcher argument boundaries", () => {
  it.each(["status", "dailyBudget", "adAccountId", "configuration"])("does not bind provider results into %s", field => {
    const plan = metaPlan(), target = plan.targets[0], step = target.steps[2]; step.arguments[field] = ref("campaign");
    expect(() => resolveArguments(step, target, plan)).toThrow();
  });
  it("binds an uploaded or account-owned TikTok image into a Smart+ image_info web_uri", () => {
    const p = tiktokPlan(), t = p.targets[0];
    p.assets.push({ id: "owned", name: "Owned.jpg", mimeType: "image/jpeg", native: { platform: "tiktok_ads", accountId: "456", kind: "image", id: "ad-site-i18n-sg/owned" } } as any);
    t.steps.push({ id: "smart", label: "Smart+ ad", tool: "tiktok_create_smart_plus_ad", phase: "build", arguments: { configuration: { adgroup_id: "300", ad_name: "Smart", creative_list: [
      { creative_info: { ad_format: "CAROUSEL_ADS", image_info: [{ web_uri: ref("image", "/media/id", "image-id") }, { web_uri: { $asset: "owned", field: "nativeId" } }], music_info: { music_id: "1" }, identity_type: "TT_USER", identity_id: "identity" } },
    ] } } });
    const step = t.steps.at(-1)!;
    expect(resolveArguments(step, t, p, { image: { media: { id: "uploaded-image" } } })).toMatchObject({ configuration: { creative_list: [{ creative_info: { image_info: [{ web_uri: "uploaded-image" }, { web_uri: "ad-site-i18n-sg/owned" }] } }] } });
    (step.arguments.configuration as any).creative_list[0].creative_info.ad_text = ref("image", "/media/id", "image-id");
    expect(() => resolveArguments(step, t, p)).toThrow("References cannot change ad_text");
  });
  it("rejects cross-platform, cyclic and unknown references", () => {
    const p = metaPlan(), t = p.targets[0];
    for (const value of ["ad#/result/id", "tiktok/campaign#/result/id", "missing#/id"]) { t.steps[2].arguments.campaignId = { $ref: value, sample: "1" }; expect(() => validatePlan(p)).toThrow("earlier"); }
  });
  it("refuses ambiguous wildcard results and prototype traversal", () => {
    expect(() => pointer({ a: [1, 2] }, "/a/*")).toThrow("exactly one");
    expect(() => pointer({}, "/__proto__/x")).toThrow();
  });
  it("rejects hidden activation, currency mismatches, delete tools and catalog-only creatives", () => {
    const p = metaPlan(); p.targets[0].steps[0].arguments.status = "ACTIVE"; expect(() => validatePlan(p)).toThrow("Activation");
    const c = metaPlan(); c.targets[0].currency = "USD"; expect(() => validatePlan(c)).toThrow("currency");
    const d = metaPlan(); d.targets[0].steps[0].tool = "meta_batch_catalog_items"; expect(() => validatePlan(d)).toThrow("outside");
    const catalog = metaPlan(); (catalog.targets[0].steps[3].arguments.spec as any).product_set_id = "555"; expect(() => validatePlan(catalog)).toThrow("Catalog-only");
    catalog.targets[0].formats = ["collection"]; expect(() => validatePlan(catalog)).not.toThrow();
  });
  it("hashes every budget, media, target and activation choice", async () => {
    const plan = metaPlan(), hash = await hashPlan(plan);
    for (const change of [{ activate: true }, { title: "Other" }, { brief: "Other" }, { assets: [] }]) expect(await hashPlan({ ...plan, ...change })).not.toBe(hash);
  });
});

it('retains acknowledged IDs and stops descendants after unconfirmed readback, without replay or activation',async()=>{
 const plan=metaPlan();plan.activate=true;plan.targets.push(tiktokPlan().targets[0]);
 const native=mockNative();
 const call=vi.fn<ExecuteTool>(async(name,args)=>name==='meta_create_campaign'&&args.confirm?output({applied:true,result:{id:'200'},verification:{confirmed:false,status:'ACTIVE'}}):native(name,args));
 const {store,launch}=await finish(plan,call);
 expect(launch.steps['meta/campaign']).toMatchObject({status:'unknown',result:{applied:true,result:{id:'200'},verification:{confirmed:false}}});
 expect(launch.steps['meta/group'].status).toBe('pending');expect(launch.steps['tiktok/ad'].status).toBe('succeeded');expect(launchView(launch).status).toBe('needs_attention');
 await executeLaunch(launch,store,call,env,accessible);
 expect(call.mock.calls.filter(([n,a])=>n==='meta_create_campaign'&&a.confirm)).toHaveLength(1);
 expect(call.mock.calls.some(([,a])=>a.confirm&&(a.status==='ACTIVE'||a.status==='ENABLE'))).toBe(false);
});
