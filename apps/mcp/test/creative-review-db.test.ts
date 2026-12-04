import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {randomUUID} from "node:crypto";
import {sqlClient} from "./sql-client";
import {readBrief,saveBrief,deleteBrief,readReview,storeReview,findReviewRequest,listReviews,deleteReview,shareReview,revokeReviewShare,readSharedReview,readShareState} from "../src/creative-review-store";
import {clientProfile,createReviewArgs} from "../src/creative-review-schema";
import type {CreativeReview} from "../src/creative-review";
import type {Sql} from "../src/db";
import type {BoundAccount} from "../src/types";
import {handleCreativeReviewShare} from "../src/creative-review-http";

const client=process.env.DATABASE_URL_TEST?sqlClient(process.env.DATABASE_URL_TEST):null;
const sql=client?.sql as unknown as Sql;
const owner:BoundAccount={orgId:randomUUID(),clerkUserId:"creative-review-owner",plan:"free",dev:true,orgCreatedAt:"2026-01-01"};
const other={...owner,clerkUserId:"creative-review-other"},orgOther={...owner,orgId:randomUUID()};
const scope={platform:"tiktok_ads" as const,account_id:"123"};
const profile=clientProfile.parse({clientName:"Client A",primaryMetric:"ctr",direction:"higher",notes:"PRIVATE_NOTES"});
const input=createReviewArgs.parse({...scope,since:"2026-07-01",until:"2026-07-07",request_id:randomUUID()});
const review=():CreativeReview=>({id:randomUUID(),title:"Weekly review",createdAt:new Date().toISOString(),...scope,period:{since:input.since,until:input.until},comparisonPeriod:{since:"2026-06-24",until:"2026-06-30"},primaryMetric:"ctr",direction:"higher",metrics:["spend","ctr"],metricDefinitions:[],currency:"EUR",brief:{...profile,...scope,revision:1,updatedAt:new Date().toISOString()},coverage:{partial:false,scope:"Fixture scope",reviewedAssets:0,candidateAssets:0},warnings:[],methodology:[],items:[],summary:{improving:0,declining:0,stable:0,insufficient_data:0}});

describe.skipIf(!client)("creative client memory and review sharing against PostgreSQL",()=>{
  beforeAll(async()=>{
    await sql`INSERT INTO orgs(id,name,plan) VALUES (${owner.orgId},'Disposable review tests','free')`;
    await sql`INSERT INTO ad_connections(org_id,platform,account_ids,status) VALUES (${owner.orgId},'tiktok_ads','["123"]'::jsonb,'active')`;
  });
  afterAll(async()=>{await sql`DELETE FROM orgs WHERE id=${owner.orgId}`;await client!.close();});
  it("isolates client context and makes stale edits/deletes safe even after recreation",async()=>{
    const initial=await saveBrief(sql,owner,{...scope,revision:0,profile});expect(initial.revision).toBe(1);
    expect((await saveBrief(sql,owner,{...scope,revision:0,profile})).revision).toBe(1);
    expect(await readBrief(sql,other,scope)).toBeNull();expect(await readBrief(sql,orgOther,scope)).toBeNull();
    await expect(deleteBrief(sql,other,{...scope,revision:1})).rejects.toThrow("changed");
    const edits=await Promise.allSettled([saveBrief(sql,owner,{...scope,revision:1,profile:{...profile,objective:"A"}}),saveBrief(sql,owner,{...scope,revision:1,profile:{...profile,objective:"B"}})]);
    expect(edits.filter(e=>e.status==="fulfilled")).toHaveLength(1);
    await deleteBrief(sql,owner,{...scope,revision:2});expect(await readBrief(sql,owner,scope)).toBeNull();
    const recreated=await saveBrief(sql,owner,{...scope,revision:0,profile});expect(recreated.revision).toBe(4);
    await expect(deleteBrief(sql,owner,{...scope,revision:1})).rejects.toThrow("changed");
    expect((await readBrief(sql,owner,scope))?.revision).toBe(4);
  });
  it("persists a server snapshot and retries the same request without inventing another review",async()=>{
    const first=await storeReview(sql,owner,input,review());
    expect((await findReviewRequest(sql,owner,input))?.id).toBe(first.id);
    expect((await storeReview(sql,owner,input,review())).id).toBe(first.id);
    await expect(findReviewRequest(sql,owner,{...input,limit:3})).rejects.toThrow("different");
    expect(await listReviews(sql,other,scope)).toEqual([]);
    await expect(readReview(sql,other,first.id)).rejects.toThrow("unavailable");
    await expect(readReview(sql,orgOther,first.id)).rejects.toThrow("unavailable");
    expect(await listReviews(sql,owner,scope)).toHaveLength(1);
  });
  it("hashes tokens, excludes private notes, rotates/revokes/expires links and keeps the private report",async()=>{
    const saved=(await listReviews(sql,owner,scope))[0];
    const shared=await shareReview(sql,owner,saved.id,7,"https://mcp.example.com");
    const token=new URL(shared.url).pathname.split("/").pop()!;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    const row=(await sql`SELECT share_token_hash FROM creative_reviews WHERE id=${saved.id}`)[0];expect(row.share_token_hash).not.toBe(token);
    expect(JSON.stringify(await readSharedReview(sql,token))).not.toContain("PRIVATE_NOTES");
    const url=new URL(shared.url),response=await handleCreativeReviewShare(new Request(url),url,sql);
    expect(response?.status).toBe(200);expect(response?.headers.get("cache-control")).toContain("no-store");expect(response?.headers.get("content-security-policy")).toContain("default-src 'none'");
    const head=await handleCreativeReviewShare(new Request(url,{method:"HEAD"}),url,sql);expect(await head?.text()).toBe("");
    await expect(revokeReviewShare(sql,other,saved.id)).rejects.toThrow("unavailable");
    const rotated=await shareReview(sql,owner,saved.id,1,"https://mcp.example.com");
    expect(await readSharedReview(sql,token)).toBeNull();
    const newer=rotated.url.split("/").pop()!;expect(await readSharedReview(sql,newer)).not.toBeNull();
    await sql`UPDATE creative_reviews SET share_expires_at=now()-interval '1 second' WHERE id=${saved.id}`;
    expect(await readSharedReview(sql,newer)).toBeNull();
    const last=await shareReview(sql,owner,saved.id,1,"https://mcp.example.com");
    expect(await readShareState(sql,owner,saved.id)).toEqual({active:true,expiresAt:last.expiresAt});
    expect(await readShareState(sql,other,saved.id)).toEqual({active:false,expiresAt:null});
    expect(await revokeReviewShare(sql,owner,saved.id)).toEqual({revoked:true});expect(await readSharedReview(sql,last.url.split("/").pop()!)).toBeNull();
    expect(await revokeReviewShare(sql,owner,saved.id)).toEqual({revoked:false});
    expect(await readShareState(sql,owner,saved.id)).toEqual({active:false,expiresAt:null});
    expect((await readReview(sql,owner,saved.id)).id).toBe(saved.id);
  });
  it("invalidates public access when an account is removed, then when its report is deleted",async()=>{
    const saved=(await listReviews(sql,owner,scope))[0];
    const link=await shareReview(sql,owner,saved.id,7,"https://mcp.example.com"),token=link.url.split("/").pop()!;
    await sql`UPDATE ad_connections SET account_ids='[]'::jsonb WHERE org_id=${owner.orgId}`;
    expect(await readSharedReview(sql,token)).toBeNull();
    await sql`UPDATE ad_connections SET account_ids='["123"]'::jsonb WHERE org_id=${owner.orgId}`;
    expect(await readSharedReview(sql,token)).not.toBeNull();
    await deleteReview(sql,owner,saved.id);expect(await readSharedReview(sql,token)).toBeNull();
    await expect(readReview(sql,owner,saved.id)).rejects.toThrow("unavailable");
    expect(await listReviews(sql,owner,scope)).toEqual([]);
    await expect(findReviewRequest(sql,owner,input)).rejects.toThrow("deleted");
  });
  it("persists Amazon reviews while ignoring resumable job tokens in idempotency",async()=>{
    const amazon=createReviewArgs.parse({platform:"amazon_ads",account_id:"EU:123",adProduct:"SB",attributionDays:"14",since:"2026-09-01",until:"2026-09-02",request_id:randomUUID(),reportJobs:{current:"first-token"}});
    const stored=await storeReview(sql,owner,amazon,{...review(),platform:"amazon_ads",account_id:"EU:123"});
    expect((await findReviewRequest(sql,owner,{...amazon,reportJobs:{current:"other-token"}}))?.id).toBe(stored.id);
    await expect(findReviewRequest(sql,owner,{...amazon,adProduct:"SD"})).rejects.toThrow("different");
  });

});
