import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { collect } from "../../src/registry";
import { executeLaunch, launchView, nativePayload, type ExecuteTool } from "../../src/launcher/engine";
import { validatePlan } from "../../src/launcher/policy";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { memoryStore, metaPlan, tiktokPlan, png, ref, bytes } from "./fixtures";
const accessible = async () => {};
const response = (x: unknown) => ({ content: [{ type: "text", text: JSON.stringify(x) }] });
async function execute(plan: LaunchPlan, config: any) {
  validatePlan(plan);
  const { store, launch } = await memoryStore(plan), native = collect(plan.targets[0].platform, config);
  const call: ExecuteTool = (name, args) => native.find(t => t.name === name)!.handler(args) as any;
  let current = await store.approve(launch);
  for (let i = 0; i < 6; i++) {
    current = (await executeLaunch(current, store, call, { LAUNCHER_TEST_ACCOUNTS: JSON.stringify({ [plan.targets[0].platform]: [plan.targets[0].accountId] }) }, accessible)).launch;
    if (!launchView(current).needsContinuation) break;
  }
  expect(launchView(current).status, JSON.stringify(current.steps)).toBe(plan.intent === "create" ? "created_paused" : "completed");
  return current;
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it('stops before creating an ad when Meta silently substitutes the collection cover',async()=>{
 const writes:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(input,init:RequestInit={})=>{
  const node=new URL(String(input)).pathname.split('/').at(-1)!;
  if(init.method==='POST'){
   writes.push(node);
   return Response.json(node==='adimages'?{images:{hero:{hash:'requested-cover'}}}:{id:({campaigns:'200',adsets:'300',adcreatives:'400'}as any)[node]});
  }
  return Response.json({id:node,account_id:'123',currency:'EUR',status:'PAUSED',daily_budget:'0',lifetime_budget:'0',...(node==='400'?{object_story_spec:{link_data:{image_hash:'existing-canvas-cover'}}}:{})});
 }));
 const {store,launch}=await memoryStore(metaPlan()),native=collect('meta_ads',{accessToken:'fixture'});
 const call:ExecuteTool=(name,args)=>native.find(t=>t.name===name)!.handler(args)as any;
 const env={LAUNCHER_TEST_ACCOUNTS:'{"meta_ads":["123"]}'};
 const first=(await executeLaunch(await store.approve(launch),store,call,env,accessible)).launch;
 expect(launchView(first).status).toBe('needs_attention');
 expect(first.steps['meta/creative']).toMatchObject({status:'unknown',result:{applied:true,result:{id:'400'},verification:{confirmed:false}}});
 expect(first.steps['meta/ad'].status).toBe('pending');expect(writes).toEqual(['adimages','campaigns','adsets','adcreatives']);
 await executeLaunch(first,store,call,env,accessible);expect(writes).toHaveLength(4);
});
it("runs the complete Meta graph through registered handlers and exact native envelopes", async () => {
  const writes: { path: string; body: URLSearchParams }[] = [];
  const ids: Record<string, string> = { campaigns: "200", adsets: "300", adcreatives: "400", ads: "500" };
  vi.stubGlobal("fetch", vi.fn(async (input, init: RequestInit = {}) => {
    const url = new URL(String(input)), node = url.pathname.split("/").at(-1)!;
    if (init.method === "POST") {
      const body = new URLSearchParams(String(init.body)); writes.push({ path: node, body });
      return Response.json(node === "adimages" ? { images: { uploaded: { hash: "uploaded-hash" } } } : { id: ids[node], success: true });
    }
    return Response.json({ ...(node === "400" ? {object_story_spec: {page_id:"44",link_data:{image_hash:"uploaded-hash"}}} : {}), id: node, account_id: "123", currency: "EUR", campaign_id: "200", status: "PAUSED", daily_budget: "0", lifetime_budget: "0" });
  }));
  await execute(metaPlan(), { accessToken: "test-fixture" });
  expect(writes.map(w => w.path)).toEqual(["adimages", "campaigns", "adsets", "adcreatives", "ads"]);
  expect(writes[2].body.get("campaign_id")).toBe("200");
  expect(writes[4].body.get("adset_id")).toBe("300");
  expect(JSON.parse(writes[4].body.get("creative")!)).toEqual({ creative_id: "400" });
  for (const w of writes.filter(w => ["campaigns", "adsets", "ads"].includes(w.path))) expect(w.body.get("status")).toBe("PAUSED");
});
it('recovers a real registered Meta checkpoint receipt through validation only, without replaying earlier creations',async()=>{
  const writes:{node:string;body:URLSearchParams}[]=[];let cleared=false;
  vi.stubGlobal('fetch',vi.fn(async(input,init:RequestInit={})=>{
    const node=new URL(String(input)).pathname.split('/').at(-1)!;
    if(init.method==='POST'){
      const body=new URLSearchParams(String(init.body));writes.push({node,body});
      if(node==='ads'){
        if(!cleared)return Response.json({error:{code:31,error_subcode:3858385,message:'Authenticate your account',fbtrace_id:'native-checkpoint-trace'}},{status:400});
        if(body.has('execution_options'))return Response.json({success:true});
      }
      return Response.json(node==='adimages'?{images:{hero:{hash:'image-hash'}}}:{id:({campaigns:'200',adsets:'300',adcreatives:'400',ads:'500'} as Record<string,string>)[node]});
    }
    return Response.json({id:node,account_id:'123',currency:'EUR',status:'PAUSED',daily_budget:'0',lifetime_budget:'0',...(node==='400'?{object_story_spec:{page_id:'99',link_data:{image_hash:'image-hash'}}}:{})});
  }));
  const setup=await memoryStore(metaPlan()),native=collect('meta_ads',{accessToken:'fixture'});
  const call:ExecuteTool=(name,args)=>native.find(t=>t.name===name)!.handler(args)as any;
  const env={LAUNCHER_MODE:'production'},account={orgId:'org',clerkUserId:'user',plan:'pro' as const,orgCreatedAt:'2026-01-01'};
  let launch=await setup.store.approve(setup.launch);
  for(let i=0;i<2;i++)launch=(await executeLaunch(launch,setup.store,call,env,accessible)).launch;
  expect(launch.steps['meta/ad']).toMatchObject({status:'blocked',result:{applied:false,outcome:'rejected',code:31,subcode:3858385,httpStatus:400,fbtrace_id:'native-checkpoint-trace',recovery:{type:'meta_security_checkpoint',version:1}}});
  const args={id:launch.id,revision:launch.revision,approvalHash:launch.hash,targetId:'meta',stepId:'ad',attempt:launch.steps['meta/ad'].attempt!,confirm:true,noReplacementCreated:true};
  await expect(launcherWorkspace('retry_campaign_launch_step',args,{store:setup.store,account,env,accessible,call})).rejects.toThrow('Authenticate');
  cleared=true;
  await launcherWorkspace('retry_campaign_launch_step',args,{store:setup.store,account,env,accessible,call});
  expect((await setup.store.read(launch.id)).steps['meta/ad'].recovery?.awaitingContinuation).toBe(true);
  const originalObjects=writes.filter(w=>w.node!=='ads').length,priorRequests=writes.length;
  await launcherWorkspace('continue_campaign_launch',{id:launch.id,revision:launch.revision,approvalHash:launch.hash},{store:setup.store,account,env,accessible,call,explicitContinuation:false});
  expect(writes).toHaveLength(priorRequests);
  await launcherWorkspace('continue_campaign_launch',{id:launch.id,revision:launch.revision,approvalHash:launch.hash},{store:setup.store,account,env,accessible,call,explicitContinuation:true});
  expect(launchView(await setup.store.read(launch.id)).status).toBe('created_paused');
  expect(writes.filter(w=>w.node!=='ads')).toHaveLength(originalObjects);
  expect(writes.filter(w=>w.node==='ads'&&w.body.has('execution_options'))).toHaveLength(2);
  expect(writes.filter(w=>w.node==='ads'&&!w.body.has('execution_options'))).toHaveLength(2);
  expect(writes.filter(w=>w.node==='ads').every(w=>w.body.get('status')==='PAUSED'&&JSON.parse(w.body.get('creative')!).creative_id==='400')).toBe(true);
});
it.each(["image", "video"] as const)("runs the TikTok %s graph through native sandbox handlers and preserves generated identifiers", async kind => {
  const writes: any[] = [];
  const plan = tiktokPlan();
  if (kind === "video") {
    plan.assets[0] = { id: "hero", name: "Fixture.mp4", mimeType: "video/mp4", bytesBase64: readFileSync(new URL("../fixtures/tiktok-sandbox.mp4", import.meta.url)).toString("base64") };
    const target = plan.targets[0]; target.formats = ["video"];
    target.steps[0].tool = "tiktok_upload_ad_video"; target.steps[0].arguments.fileName = "Fixture.mp4";
    target.steps.splice(1, 0, { id: "ready", phase: "check", label: "Wait for uploaded video", tool: "tiktok_get_uploaded_video", arguments: { videoId: ref("image", "/media/id", "video-id") }, ready: { path: "/ready", equals: true } });
    const creative = (target.steps.at(-1)!.arguments.configuration as any).creatives[0];
    creative.ad_format = "SINGLE_VIDEO"; creative.video_id = ref("image", "/media/id", "video-id"); delete creative.image_ids;
  }
  vi.stubGlobal("fetch", vi.fn(async (input, init: RequestInit = {}) => {
    const url = new URL(String(input)); expect(url.hostname).toBe("sandbox-ads.tiktok.com");
    let data: any;
    if (init.method === "POST") {
      const body = init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(String(init.body));
      expect(body.advertiser_id).toBe("456"); writes.push({ path: url.pathname, body });
      data = url.pathname.includes("/image/") ? { image_id: "media-image" } : url.pathname.includes("/video/") ? [{ video_id: "media-video" }] : { campaign_id: "200", adgroup_id: "300", ad_ids: ["500"] };
    } else if (url.pathname.endsWith("advertiser/info/")) data = { list: [{ advertiser_id: "456", name: "Acme Company", currency: "USD", timezone: "Etc/GMT+5" }] };
    else if (url.pathname.endsWith("file/video/ad/info/")) {
      expect(JSON.parse(url.searchParams.get("video_ids")!)).toEqual(["media-video"]);
      data = { list: [{ video_id: "media-video", width: 600, height: 600, duration: 6, video_cover_url: "https://p16-sign.tiktokcdn-eu.com/cover.jpg" }] };
    }
    else data = { list: [{ advertiser_id: "456", campaign_id: "200", adgroup_id: "300", ad_id: "500", operation_status: "DISABLE", budget_optimize_on: false, budget: 50 }] };
    return Response.json({ code: 0, data });
  }));
  await execute(plan, { accessToken: "fixture", tiktokEnvironment: "sandbox", sandboxAdvertiserId: "456" });
  expect(writes).toHaveLength(kind === "video" ? 5 : 4);
  expect(writes[2].body.campaign_id).toBe("200");
  if (kind === "video") expect(writes[3].body).toMatchObject({ upload_type: "UPLOAD_BY_URL", image_url: "https://p16-sign.tiktokcdn-eu.com/cover.jpg" });
  expect(writes.at(-1).body).toMatchObject({ adgroup_id: "300", creatives: [{ ...(kind === "video" ? { video_id: "media-video" } : {}), image_ids: ["media-image"], operation_status: "DISABLE" }] });
});
it("bridges Amazon upload preparation, raw bytes and registration with digest-bound receipts", async () => {
  const accountId = "EU:123", assetId = "amzn1.assetlibrary.asset1.image", native = collect("amazon_ads", { accessToken: "private", clientId: "client", allowedAccountIds: [accountId], jobSigningKey: "a".repeat(64), orgId: "fixture" });
  const requests: [string, RequestInit][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    requests.push([String(url), init]);
    if (init.method === "PUT") return new Response(null, { status: 200 });
    return Response.json(String(url).endsWith("/upload") ? { url: "https://uploads.s3.eu-west-1.amazonaws.com/media.png?sig=fixture" } : { assetId, versionId: "v1" });
  }));
  const args = { accountId, fileName: "hero.png", contentType: "image/png" };
  const prepare = native.find(t => t.name === "amazon_ads_prepare_asset_upload")!, upload = native.find(t => t.name === "amazon_ads_upload_asset_bytes")!;
  const preview = nativePayload(await prepare.handler(args) as any);
  const prepared = nativePayload(await prepare.handler({ ...args, confirm: true, previewToken: preview.previewToken }) as any);
  const uploadArgs = { accountId, uploadToken: prepared.uploadToken, bytesBase64: png };
  const receipt = nativePayload(await upload.handler(uploadArgs) as any);
  await expect(upload.handler({ ...uploadArgs, bytesBase64: btoa("different"), confirm: true, previewToken: receipt.previewToken })).rejects.toThrow("changed");
  expect(requests).toHaveLength(1);
  const result = nativePayload(await upload.handler({ ...uploadArgs, confirm: true, previewToken: receipt.previewToken }) as any);
  expect(result.applied).toBe(true); expect(requests[1][1].headers).toEqual({ "content-type": "image/png" });
  expect(Buffer.from(requests[1][1].body as Uint8Array).toString("base64")).toBe(png);
});
it("forwards Apple's exact preview snapshot so approved edits remain stale-safe", async () => {
  const plan = planSchema.parse({ title: "Pause Apple", brief: "Pause this test campaign", intent: "pause", targets: [{ id: "apple", platform: "apple_ads", accountId: "1", currency: "EUR", formats: ["app_store"], steps: [{ id: "pause", label: "Pause campaign", tool: "apple_ads_update_campaign", arguments: { entityId: "2", status: "PAUSED" } }] }] });
  const updates: any[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
    if (init?.method === "PUT") updates.push(JSON.parse(String(init.body)));
    return Response.json({ result: { id: 2, adAccountId: 1, status: "ENABLED" } });
  }));
  await execute(plan, { accessToken: "fixture" });
  expect(updates).toEqual([{ status: "PAUSED" }]);
});
it("revises a saved proposal's media without returning or resending base64", async () => {
  const { store, launch } = await memoryStore(metaPlan());
  const plan = metaPlan(); plan.title = "Revised"; plan.assets = [{ id: "hero", name: "Renamed.png", mimeType: "image/png", reuse: true }];
  const updated: any = await launcherWorkspace("revise_campaign_launch", { id: launch.id, revision: launch.revision, approvalHash: launch.hash, plan }, { store, accessible, call: vi.fn(), env: {}, account: { orgId: "o", clerkUserId: "u", plan: "enterprise", dev: true, orgCreatedAt: "2026-01-01" } });
  expect(updated.revision).toBe(2); expect(JSON.stringify(updated)).not.toContain(png);
  expect((await store.read(launch.id)).plan.assets[0]).toMatchObject({ name: "Renamed.png", bytesBase64: png });
});
