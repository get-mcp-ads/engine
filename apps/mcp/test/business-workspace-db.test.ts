import {beforeAll,afterAll,describe,it,expect,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {sqlClient} from "./sql-client";
import {businessWorkspace} from "../src/business-workspace";
import * as store from "../src/business-store";
import {finishBusinessSource} from "../src/business-review";
import type {BusinessReview,BusinessSource} from "../src/business-schema";
import type {Sql} from "../src/db";
import type {BoundAccount} from "../src/types";
const db=process.env.DATABASE_URL_TEST?sqlClient(process.env.DATABASE_URL_TEST):null,sql=db?.sql as unknown as Sql;
const owner:BoundAccount={orgId:randomUUID(),clerkUserId:"business-owner",plan:"free",orgCreatedAt:"2026-01-01",dev:true},other={...owner,clerkUserId:"business-other"};
let allowed=true;
const accessible=(s:BusinessSource)=>allowed&&["123","sc-domain:example.com"].includes(s.account_id);
const sourceCall=vi.fn(async(name:string,args:Record<string,unknown>)=>{
 if(name==="tiktok_get_advertiser_info")return {data:{list:[{advertiser_id:"123",currency:"EUR",timezone:"Europe/Paris"}]}};
 if(name==="tiktok_get_insights")return {data:[{campaign_id:"c1",campaign_name:"Real Campaign",spend:args.dataLevel==="AUCTION_CAMPAIGN"?25:100,impressions:1000,clicks:10,conversion:2}]};
 return {data:[{page:"https://example.com/",clicks:10,impressions:1000,ctr:1,position:4}]};
});
const run=(name:string,args:Record<string,unknown>,who=owner)=>businessWorkspace(name,args,sql,who,accessible,sourceCall);
let clientId:string,reviewId:string;const createId=randomUUID();
describe.skipIf(!db)("private multi-source workflow on real PostgreSQL",()=>{
 beforeAll(async()=>{await sql`INSERT INTO orgs(id,name,plan) VALUES (${owner.orgId},'Disposable business workflow','free')`;});
 afterAll(async()=>{await sql`DELETE FROM orgs WHERE id=${owner.orgId}`;await db!.close();});
 it("isolates clients, prevents duplicate creates and concurrent overwrite",async()=>{
 const args={request_id:randomUUID(),revision:0,profile:{name:"Client A",sources:[{platform:"tiktok_ads",account_id:"123"},{platform:"search_console",account_id:"sc-domain:example.com"}],notes:"PRIVATE"}};
 const a=await run("save_business_client",args);expect(a.isError).not.toBe(true);clientId=(a.structuredContent.client as any).id;
 expect((await run("save_business_client",args)).structuredContent.client).toEqual(a.structuredContent.client);
 expect((await run("list_business_clients",{},other)).structuredContent.clients).toEqual([]);
 const edits=await Promise.all(["One","Two"].map(name=>run("save_business_client",{...args,id:clientId,revision:1,profile:{...args.profile,name}})));
 expect(edits.filter(r=>!r.isError)).toHaveLength(1);
 });
 it("creates once, resumes one source per call and retains the snapshot without re-fetching",async()=>{
 const args={client_id:clientId,since:"2026-07-01",until:"2026-07-07",request_id:createId};
 const started=await run("create_business_review",args);expect(started.isError).not.toBe(true);reviewId=(started.structuredContent.review as BusinessReview).id;
 expect(sourceCall).not.toHaveBeenCalled();expect(started.content[0].text).toContain("continue_business_review");
 expect((await run("create_business_review",args)).structuredContent.review).toEqual(started.structuredContent.review);
 expect((await run("create_business_review",{...args,since:"2026-07-02"})).isError).toBe(true);
 const first=await run("continue_business_review",{id:reviewId});expect(first.isError).not.toBe(true);expect(first.structuredContent.progress).toEqual({completed:1,total:2,failed:0});expect(sourceCall).toHaveBeenCalledTimes(5);
 const second=await run("continue_business_review",{id:reviewId});expect(second.structuredContent.progress).toEqual({completed:2,total:2,failed:0});expect(second.structuredContent.nextAction).toBeNull();expect(sourceCall).toHaveBeenCalledTimes(9);
 expect((await run("open_business_review",{id:reviewId})).structuredContent.review).toEqual(second.structuredContent.review);
 await run("continue_business_review",{id:reviewId});expect(sourceCall).toHaveBeenCalledTimes(9);
 const evidence=await run("get_business_source_evidence",{id:reviewId,source_key:"tiktok_ads:123"});expect(evidence.isError).not.toBe(true);expect(evidence.content[0].text).toContain('Real Campaign');expect(sourceCall).toHaveBeenCalledTimes(9);
 expect((await run("get_business_source_evidence",{id:reviewId,source_key:"tiktok_ads:999"})).isError).toBe(true);
 expect((await run("open_business_review",{id:reviewId},other)).isError).toBe(true);
 });
 it("prevents duplicate API work and rejects stale lease writes",async()=>{
 const review=await store.readBusinessReview(sql,owner,reviewId),tokens=await Promise.all([store.claimBusinessStep(sql,owner,review),store.claimBusinessStep(sql,owner,review)]);
 expect(tokens.filter(Boolean)).toHaveLength(1);const old=tokens.find(Boolean)!;
 await sql`UPDATE business_reviews SET lock_until=now()-interval '1 second' WHERE id=${reviewId}`;
 const newer=await store.claimBusinessStep(sql,owner,review);expect(newer).toBeTruthy();
 await expect(store.persistBusinessStep(sql,owner,finishBusinessSource(review,review.sources[0]),old)).rejects.toThrow("changed");
 await store.releaseBusinessStep(sql,owner,reviewId,old);
 expect(await store.claimBusinessStep(sql,owner,review)).toBeNull();
 await store.releaseBusinessStep(sql,owner,reviewId,newer!);
 });
 it("records decisions idempotently with fixed evidence and honest follow-up semantics",async()=>{
 const args={review_id:reviewId,revision:0,request_id:randomUUID(),title:"Inspect landing pages",source_key:"tiktok_ads:123",metric_key:"cpc",hypothesis:"Traffic mix changed",action:"Compare pages",successCriterion:"Explain the change",follow_up_on:"2026-07-15"};
 const response=await run("save_business_decision",args);expect(response.isError).not.toBe(true);expect(response.structuredContent).toMatchObject({campaignsChanged:false,notificationScheduled:false});
 const decision=response.structuredContent.decision as any;expect(decision.baseline.metrics[0]).toMatchObject({key:"cpc",current:10});
 expect((await run("save_business_decision",args)).structuredContent.decision).toEqual(decision);
 const updates=await Promise.all(["Completed analysis","Paused analysis"].map(outcome=>run("save_business_decision",{...args,id:decision.id,revision:1,status:"completed",outcome})));
 expect(updates.filter(r=>!r.isError)).toHaveLength(1);
 const latest=updates.find(r=>!r.isError)!.structuredContent.decision as any;expect(latest.baseline).toEqual(decision.baseline);
 expect((await run("save_business_decision",{...args,id:decision.id,revision:2,metric_key:"spend"})).isError).toBe(true);
 expect((await run("list_business_decisions",{client_id:clientId},other)).isError).toBe(true);
 });
 it("locks entity evidence and currency to the selected row and original snapshot",async()=>{
 const args={review_id:reviewId,revision:0,request_id:randomUUID(),title:"Inspect campaign",source_key:"tiktok_ads:123",metric_key:"spend",entity_id:"c1"};
 const response=await run("save_business_decision",args);expect(response.isError).not.toBe(true);const d=response.structuredContent.decision as any;
 expect(d.baseline.metrics[0]).toMatchObject({key:"spend",current:25,previous:25,absolute:0});
 expect(d.baseline).toMatchObject({currency:"EUR",timezone:"Europe/Paris",entity:{id:"c1",name:"Real Campaign",dimension:"Campaign",current:{spend:25},previous:{spend:25}}});
 expect((await run("save_business_decision",{...args,id:d.id,revision:1,entity_id:null})).isError).toBe(true);
 expect((await run("save_business_decision",{...args,entity_id:"unknown",request_id:randomUUID()})).isError).toBe(true);
 expect((await run("open_business_review",{id:reviewId},{...owner,orgId:randomUUID()})).isError).toBe(true);
 const updated=await run("save_business_decision",{...args,id:d.id,revision:1,status:"completed",outcome:"Recorded by user"});expect((updated.structuredContent.decision as any).baseline).toEqual(d.baseline);
 });
 it("rechecks revoked account access for snapshots, history and mutations",async()=>{
 allowed=false;expect((await run("list_business_clients",{})).structuredContent.clients).toEqual([]);
 for(const [name,args] of [["open_business_review",{id:reviewId}],["continue_business_review",{id:reviewId}],["list_business_decisions",{client_id:clientId}],["list_business_reviews",{client_id:clientId}]] as const)expect((await run(name,args)).isError).toBe(true);
 allowed=true;
 });
 it("hides deleted clients and all associated history, and prevents stale processing",async()=>{
 const review=await store.readBusinessReview(sql,owner,reviewId),lease=await store.claimBusinessStep(sql,owner,review),client=await store.readBusinessClient(sql,owner,clientId);
 expect((await run("delete_business_client",{id:clientId,revision:client.revision})).isError).not.toBe(true);
 await expect(store.persistBusinessStep(sql,owner,finishBusinessSource(review,review.sources[0]),lease!)).rejects.toThrow("changed");
 expect((await run("open_business_review",{id:reviewId})).isError).toBe(true);expect((await run("list_business_decisions",{client_id:clientId})).isError).toBe(true);
 expect((await run("create_business_review",{client_id:clientId,since:"2026-07-01",until:"2026-07-07",request_id:createId})).isError).toBe(true);
 });
});
