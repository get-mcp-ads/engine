import {beforeAll,afterAll,describe,it,expect,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {sqlClient} from "./sql-client";
import {businessWorkspace} from "../src/business-workspace";
import type {Sql} from "../src/db";
import type {BoundAccount} from "../src/types";
const db=process.env.DATABASE_URL_TEST?sqlClient(process.env.DATABASE_URL_TEST):null,sql=db?.sql as unknown as Sql;
const owner:BoundAccount={orgId:randomUUID(),clerkUserId:"landing-owner",plan:"free",orgCreatedAt:"2026-01-01",dev:true};
let allowed=true,clientId:string,reviewId:string,decisionId:string;
const call=vi.fn(async(name:string,args:any):Promise<any>=>{
 if(name==="ga4_get_property_configuration")return {property:{currencyCode:"EUR",timeZone:"Europe/Paris"}};
 if(name!=="ga4_batch_run_reports")throw Error("Unexpected source call");
 return {reports:args.reports.map((q:any)=>{
  const old=q.dateRanges[0].startDate==="2026-05-31",base={sessions:1000,engagedSessions:600,keyEvents:old?80:40,ecommercePurchases:old?80:40,purchaseRevenue:800,sessionKeyEventRate:old?.08:.04};
  if(q.dimensions.includes("landingPagePlusQueryString"))return {data:["/shoes","/bags","/hats"].map(path=>({...base,landingPagePlusQueryString:path})),rowCount:2000000};
  if(q.dimensions.length)return {data:[{...base,sessions:800,deviceCategory:"mobile",sessionSourceMedium:"google / cpc"}],rowCount:1};
  return {data:[base],rowCount:1};
 })};
});
const run=(name:string,args:Record<string,unknown>,who=owner)=>businessWorkspace(name,args,sql,who,()=>allowed,call);
const input={request_id:randomUUID(),site_origin:"https://shop.example",since:"2026-07-01",until:"2026-07-31",page_limit:3};
describe.skipIf(!db)("private resumable landing diagnosis on PostgreSQL",()=>{
 beforeAll(async()=>{
  await sql`INSERT INTO orgs(id,name,plan) VALUES (${owner.orgId},'Disposable landing workflow','free')`;
  const result=await run("save_business_client",{request_id:randomUUID(),revision:0,profile:{name:"Landing QA",sources:[{platform:"ga4",account_id:"123"}]}});
  clientId=(result.structuredContent.client as any).id;
 });
 afterAll(async()=>{await sql`DELETE FROM orgs WHERE id=${owner.orgId}`;await db!.close();});
 it("starts without upstream requests and isolates idempotent review types/configurations",async()=>{
  const out=await run("create_landing_page_review",{...input,client_id:clientId});expect(out.isError).not.toBe(true);
  reviewId=(out.structuredContent.review as any).id;expect(call).not.toHaveBeenCalled();
  expect(out.structuredContent).toMatchObject({displayMode:"landing_page_review",nextAction:{tool:"continue_landing_page_review"},review:{landingConfig:{page_limit:3}}});
  expect((await run("create_landing_page_review",{...input,client_id:clientId})).structuredContent).toEqual(out.structuredContent);
  expect((await run("create_landing_page_review",{...input,client_id:clientId,page_limit:2})).isError).toBe(true);
  expect((await run("create_business_review",{client_id:clientId,since:input.since,until:input.until,request_id:input.request_id})).isError).toBe(true);
 });
 it("resumes two exact pages per call and delivers compact overview with complete saved detail on demand",async()=>{
  const first=await run("continue_landing_page_review",{id:reviewId});expect(first.isError).not.toBe(true);
  const a=first.structuredContent as any;expect(a.review.status).toBe("running");expect(a.landingPages.pages).toHaveLength(2);expect(a.nextAction).toMatchObject({tool:"continue_landing_page_review",retryAfterSeconds:0});
  expect(JSON.stringify(a)).not.toContain("nextIndex");expect(a.landingPages.pages[0].detailsLoaded).toBe(false);expect(a.landingPages.pages[0].sources[0].devices).toEqual([]);expect(a.review.sources[0].landing.records).toEqual([]);
  const before=call.mock.calls.length,second=await run("continue_business_review",{id:reviewId}),b=second.structuredContent as any;
  expect(b.review.status).toBe("partial");expect(b.review.sources[0].warnings.join(" ")).toContain("do not reconcile");expect(b.landingPages.pages).toHaveLength(3);expect(b.nextAction).toBeNull();expect(call.mock.calls.length-before).toBe(2);
  const savedCalls=call.mock.calls.length,evidence=await run("get_landing_page_evidence",{id:reviewId,page_id:"https://shop.example/shoes"});
  expect(evidence.isError).not.toBe(true);expect((evidence.structuredContent as any).page).toMatchObject({detailsLoaded:true,sources:[{devices:[{name:"mobile"}]}]});
  expect((evidence.structuredContent as any).page.sources[0].records.some((r:any)=>r.scope==="segment")).toBe(true);
  expect((await run("open_business_review",{id:reviewId})).structuredContent).toEqual(second.structuredContent);expect(call).toHaveBeenCalledTimes(savedCalls);
  expect((await run("get_landing_page_evidence",{id:reviewId,page_id:"https://other.example/"})).isError).toBe(true);
  expect((await run("get_landing_page_evidence",{id:reviewId,page_id:"https://shop.example/shoes",source_key:"tiktok_ads:456"})).isError).toBe(true);
 });
 it("locks the selected page, source, definitions and configuration into the decision baseline",async()=>{
  const args={review_id:reviewId,request_id:randomUUID(),revision:0,title:"Check mobile journey",page_id:"https://shop.example/shoes",source_key:"ga4:123",metric_key:"sessionKeyEventRate",successCriterion:"Improve on comparable traffic",action:"Inspect measurement before preparing an experiment"};
  const out=await run("save_business_decision",args);expect(out.isError).not.toBe(true);const d=out.structuredContent.decision as any;decisionId=d.id;
  expect(d.baseline).toMatchObject({landingConfig:{site_origin:input.site_origin,min_sessions:100,page_limit:3},metrics:[{key:"sessionKeyEventRate",current:4,previous:8}],page:{id:args.page_id},entity:{id:args.page_id}});
  expect((await run("save_business_decision",args)).structuredContent.decision).toEqual(d);
  expect((await run("save_business_decision",{...args,id:decisionId,revision:1,page_id:"https://shop.example/bags"})).isError).toBe(true);
  const changed=await run("save_business_decision",{...args,id:decisionId,revision:1,status:"in_progress"});expect((changed.structuredContent.decision as any).baseline).toEqual(d.baseline);
  expect((await run("save_business_decision",{...args,request_id:randomUUID(),entity_id:"https://shop.example/bags"})).isError).toBe(true);
 });
 it("rechecks scope and user isolation for snapshots, detailed reads and the decision journal",async()=>{
  const other={...owner,clerkUserId:"other"};
  expect((await run("open_landing_page_review",{id:reviewId},other)).isError).toBe(true);
  expect((await run("get_landing_page_evidence",{id:reviewId,page_id:"https://shop.example/shoes"},other)).isError).toBe(true);
  allowed=false;
  for(const name of ["open_landing_page_review","continue_landing_page_review"])expect((await run(name,{id:reviewId})).isError).toBe(true);
  expect((await run("list_business_decisions",{client_id:clientId})).isError).toBe(true);allowed=true;
 });
 it("rejects landing tools for overview reviews and removes access after deletion",async()=>{
  const business=await run("create_business_review",{client_id:clientId,since:input.since,until:input.until,request_id:randomUUID()});
  expect((await run("open_landing_page_review",{id:(business.structuredContent.review as any).id})).isError).toBe(true);
  await run("delete_business_review",{id:reviewId});
  expect((await run("get_landing_page_evidence",{id:reviewId,page_id:"https://shop.example/shoes"})).isError).toBe(true);
  expect((await run("list_business_decisions",{client_id:clientId})).structuredContent.decisions).toEqual([]);
 });
});
