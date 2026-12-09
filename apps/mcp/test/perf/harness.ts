import {vi} from "vitest";
import * as oauth from "../../src/oauth";
import * as db from "../../src/db";
import * as credentials from "../../src/credentials";
import worker from "../../src/index";
import type {Sql} from "../../src/db";

const ORG="11111111-1111-4111-8111-111111111111";
const DEMO="44444444-4444-4444-8444-444444444444";
const OTHERS=["55555555-5555-4555-8555-555555555551","55555555-5555-4555-8555-555555555552","55555555-5555-4555-8555-555555555553","55555555-5555-4555-8555-555555555554","55555555-5555-4555-8555-555555555555"];
const ACT="act_1000000000000001";
const phasing=(a:number[])=>[["2026-12-01","2026-12-06"],["2026-12-07","2026-12-13"],["2026-12-14","2026-12-20"],["2026-12-21","2026-12-27"],["2026-12-28","2026-12-31"]].map(([from,to],i)=>({from,to,amount:a[i]}));
const sheet="From the linked plan sheet \"Media plan December 2026\"";
const entry=(id:string,platform:string|null,account:string|null,text:string,target:Record<string,unknown>)=>({workspace_id:DEMO,id,platform,account_id:account,section:"objective",text,rule:null,target,source:"assistant",client_label:null,author:"planner",created_at:"2026-12-05 10:00:00+00",updated_at:"2026-12-05 10:00:00+00",plan_link_id:"66666666-6666-4666-8666-666666666666"});
const ENTRIES=[
  entry("77777777-7777-4777-8777-777777777770",null,null,`Monthly budget in 2026-12: 150000 EUR, planned over 5 periods. ${sheet}`,{metric:"budget_month",value:150000,direction:"exact",currency:"EUR",month:"2026-12",phasing:phasing([27000,39000,45000,24000,15000])}),
  entry("77777777-7777-4777-8777-777777777771",null,null,`Target Revenue in 2026-12: at least 900000 EUR. ${sheet}`,{metric:"revenue",value:900000,direction:"min",currency:"EUR",month:"2026-12"}),
  entry("77777777-7777-4777-8777-777777777772","google_ads","1234567890",`Monthly budget in 2026-12: 100000 EUR, planned over 5 periods. ${sheet}`,{metric:"budget_month",value:100000,direction:"exact",currency:"EUR",month:"2026-12",phasing:phasing([18000,26000,30000,16000,10000])}),
  entry("77777777-7777-4777-8777-777777777773","google_ads","1234567890",`Target Revenue in 2026-12: at least 700000 EUR. ${sheet}`,{metric:"revenue",value:700000,direction:"min",currency:"EUR",month:"2026-12"}),
  entry("77777777-7777-4777-8777-777777777774","meta_ads","1000000000000001",`Monthly budget in 2026-12: 40000 EUR, planned over 5 periods. ${sheet}`,{metric:"budget_month",value:40000,direction:"exact",currency:"EUR",month:"2026-12",phasing:phasing([7200,10400,12000,6400,4000])}),
  entry("77777777-7777-4777-8777-777777777775","meta_ads","1000000000000001",`Target Revenue in 2026-12: at least 160000 EUR. ${sheet}`,{metric:"revenue",value:160000,direction:"min",currency:"EUR",month:"2026-12"}),
  entry("77777777-7777-4777-8777-777777777776","tiktok_ads","7000000000000000001",`Monthly budget in 2026-12: 20000 EUR, planned over 5 periods. ${sheet}`,{metric:"budget_month",value:20000,direction:"exact",currency:"EUR",month:"2026-12",phasing:phasing([3600,5200,6000,3200,2000])}),
  entry("77777777-7777-4777-8777-777777777777","tiktok_ads","7000000000000000001",`Target Revenue in 2026-12: at least 60000 EUR. ${sheet}`,{metric:"revenue",value:60000,direction:"min",currency:"EUR",month:"2026-12"}),
];
const j=(id:string,summary:string,actor:string|null=null)=>({id,kind:"external",platform:"meta_ads",account_id:"1000000000000001",starts_on:"2026-12-07",ends_on:"2026-12-07",occurred_at:"2026-12-07 09:00:00+00",action:null,resource_id:null,resource_name:null,summary,reason:null,outcome:null,actor,client_label:null,audit_id:null});
const JOURNAL=[
  j("j1","Ad set budget updated \"Prospecting broad\" ({\"type\":\"payment_amount\",\"currency\":\"EUR\",\"old_value\":14000… → {\"type\":\"payment_amount\",\"currency\":\"EUR\",\"new_value\":17500…)"),
  j("j2","Ad set budget updated \"Retargeting engaged\" ({\"type\":\"payment_amount\",\"currency\":\"EUR\",\"old_value\":40000… → {\"type\":\"payment_amount\",\"currency\":\"EUR\",\"new_value\":50000…)"),
  j("j3","Ad set budget updated \"Retention customers\" ({\"type\":\"payment_amount\",\"currency\":\"EUR\",\"old_value\":20000… → {\"type\":\"payment_amount\",\"currency\":\"EUR\",\"new_value\":25000…)"),
  j("j4","Campaign budget updated \"Spring sale\" ({\"type\":\"payment_amount\",\"currency\":\"EUR\",\"old_value\":14000… → {\"type\":\"payment_amount\",\"currency\":\"EUR\",\"new_value\":15000…)"),
  j("j5","Custom audience updated \"Store customers 180 days\"","Team member"),
  j("j6","Ad updated \"Prospecting video\""),
];
const CONNECTION={id:"c1",platform:"meta_ads",account_ids:[ACT,"act_1000000000000002","act_1000000000000003"],encrypted_access_token:"x",encrypted_refresh_token:null,status:"active",metadata:{available:[{id:ACT,label:"Acquisition",currency:"EUR"},{id:"act_1000000000000002",label:"Brand",currency:"EUR"},{id:"act_1000000000000003",label:"Sandbox",currency:"USD"}]}};
const CAMPAIGNS=[["120000000000000001","Spring sale","1019.28","145597","3763"],["120000000000000002","Prospecting catalogue","871.78","116681","9850"],["120000000000000003","Catalogue all products","1819.88","313526","27845"],["120000000000000004","Catalogue geo test control","739.32","134122","11542"],["120000000000000005","Catalogue geo test variant","778.51","169937","4873"]];
function graph(url:string){
  const u=new URL(url);
  if(u.pathname.endsWith("/insights")&&(u.searchParams.get("action_breakdowns")||(u.searchParams.get("fields")??"").includes("actions"))){
    const rows=CAMPAIGNS.map(([id,name,spend])=>({account_id:"1000000000000001",date_start:"2026-12-01",date_stop:"2026-12-07",campaign_id:id,campaign_name:name,actions:[{action_type:"offsite_conversion.fb_pixel_purchase",value:String(Math.round(Number(spend)/40))}],action_values:[{action_type:"offsite_conversion.fb_pixel_purchase",value:String(Math.round(Number(spend)*4))}]}));
    return {data:u.searchParams.get("level")==="account"?[{account_id:"1000000000000001",date_start:"2026-12-01",date_stop:"2026-12-07",actions:[{action_type:"offsite_conversion.fb_pixel_purchase",value:"130"}],action_values:[{action_type:"offsite_conversion.fb_pixel_purchase",value:"21000"}]}]:rows};
  }
  if(u.pathname.endsWith("/insights")){
    if(u.searchParams.get("level")==="account")return {data:[{account_id:"1000000000000001",account_name:"Acquisition",date_start:"2026-12-07",date_stop:"2026-12-07",spend:"880.21"}]};
    return {data:CAMPAIGNS.map(([id,name,spend,imp,cl])=>({account_id:"1000000000000001",date_start:"2026-12-01",date_stop:"2026-12-07",clicks:cl,impressions:imp,spend,campaign_id:id,campaign_name:name}))};
  }
  if(u.pathname.endsWith("/campaigns"))return {data:CAMPAIGNS.slice(1).map(([id,name])=>({id,name,status:"ACTIVE",effective_status:"ACTIVE",objective:"OUTCOME_SALES",budget_remaining:"0",buying_type:"AUCTION",start_time:"2026-12-02T18:22:09+0100",advantage_state_info:{advantage_state:"DISABLED",advantage_budget_state:"DISABLED",advantage_audience_state:"ENABLED",advantage_placement_state:"ENABLED"}})),paging:{cursors:{before:"before-1",after:"after-1"}}};
  return {data:[]};
}
type Stat={queries:number;maxInFlight:number;statements:string[]};
function fakeSql(stat:Stat,lat:number):Sql{
  let inFlight=0;
  const answer=(s:string):unknown[]=>{
    if(s.includes("FROM pg_class WHERE relname IN ('client_memory_entries'"))return [{tables:3,reason:true,target:true,target_index:true,plan_link:true}];
    if(s.includes("FROM ad_connections"))return [CONNECTION];
    if(s.includes("FROM workspace_accounts"))return CONNECTION.account_ids.map(account_id=>({platform:"meta_ads",account_id,workspace_id:DEMO}));
    if(s.includes("FROM client_memory_entries"))return ENTRIES;
    if(s.includes("FROM client_journal"))return JOURNAL;
    if(s.includes("FROM plan_sheet_links"))return [{id:"66666666-6666-4666-8666-666666666666",workspace_id:DEMO,file_name:"Media plan December 2026",status:"ok",targets:8,last_checked_at:"2026-12-08 13:55:45.416086+00",error_message:null}];
    if(s.includes("rate_windows"))return [{units:1}];
    if(s.includes("usage_monthly"))return [{calls:10}];
    return [];
  };
  const run=async(strings:TemplateStringsArray|string)=>{
    const s=(typeof strings==="string"?strings:strings.join("?")).replace(/\s+/g," ").trim();
    stat.queries++;stat.statements.push(s.slice(0,90));inFlight++;stat.maxInFlight=Math.max(stat.maxInFlight,inFlight);
    if(lat)await new Promise(r=>setTimeout(r,lat));
    inFlight--;return answer(s);
  };
  const fn=vi.fn(run) as unknown as Sql;
  return Object.assign(fn,{query:(t:string)=>({lazy:t}),transaction:async(q:{lazy:string}[])=>{await run(`TX[${q.length}] `+q.map(x=>x.lazy).join(" ; "));return q.map(()=>[]);}});
}
const ACCOUNT={orgId:ORG,clerkUserId:"user_demo",userId:"22222222-2222-4222-8222-222222222222",plan:"enterprise",orgCreatedAt:"2026-01-01",dev:false,tokenId:"33333333-3333-4333-8333-333333333333",permission:"write",workspaces:[{id:DEMO,name:"Demo",permission:"write"},...OTHERS.map((id,i)=>({id,name:["Client A","Client B","Client C","Client D","Client E"][i],permission:"write"}))]};
const META={"io.modelcontextprotocol/clientInfo":{name:"Anthropic/ClaudeAI",version:"1.0.0"},"io.modelcontextprotocol/clientCapabilities":{extensions:{"io.modelcontextprotocol/ui":{mimeTypes:["text/html;profile=mcp-app"]}}}};
export const SCENARIOS:Record<string,{name:string;arguments:Record<string,unknown>}>={
  list_accounts:{name:"list_accounts",arguments:{platform:"meta_ads"}},
  insights_campaigns_7d:{name:"meta_get_insights",arguments:{adAccountId:ACT,level:"campaign",metrics:["spend","impressions","clicks"],datePreset:"last_7d",limit:20,workspace_id:DEMO}},
  campaigns_active:{name:"meta_get_campaigns",arguments:{adAccountId:ACT,limit:20,statusFilter:"ACTIVE",workspace_id:DEMO}},
  insights_account_yesterday:{name:"meta_get_insights",arguments:{adAccountId:ACT,level:"account",metrics:["spend"],datePreset:"yesterday",workspace_id:DEMO}},
};
export const graphCalls:string[]=[];
export async function call(name:string,args:Record<string,unknown>,lat:number){
  const stat:Stat={queries:0,maxInFlight:0,statements:[]};
  const sql=fakeSql(stat,lat);
  vi.spyOn(db,"sqlFor").mockReturnValue(sql);
  vi.spyOn(oauth,"authenticateBearer").mockImplementation(async(s)=>{await (s as Sql)`SELECT t.id FROM mcp_tokens t WHERE t.token_hash = ${"h"}`;return ACCOUNT as never;});
  vi.spyOn(credentials,"configFor").mockResolvedValue({accessToken:"x"} as never);
  vi.stubGlobal("fetch",vi.fn(async(u:string|URL|Request)=>{const url=String(u instanceof Request?u.url:u);graphCalls.push(url);return new Response(JSON.stringify(graph(url)),{headers:{"content-type":"application/json"}});}));
  vi.spyOn(console,"log").mockImplementation(()=>{});vi.spyOn(console,"warn").mockImplementation(()=>{});vi.spyOn(console,"info").mockImplementation(()=>{});vi.spyOn(console,"error").mockImplementation(()=>{});
  const deferred:Promise<unknown>[]=[];
  const t0=performance.now();
  const res=await worker.fetch(new Request("https://mcp.test/mcp",{method:"POST",headers:{authorization:"Bearer t","content-type":"application/json",accept:"application/json, text/event-stream","mcp-protocol-version":"2026-07-28"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args,_meta:META}})}),{} as never,{waitUntil:(w:Promise<unknown>)=>{deferred.push(w);},passThroughOnException:()=>{}} as never);
  const body=await res.text();
  const ms=performance.now()-t0;
  const before=stat.queries;
  await Promise.all(deferred);
  const afterQueries=stat.queries-before;
  vi.restoreAllMocks();vi.unstubAllGlobals();
  const rpc=JSON.parse(body);const result=rpc.result??{};
  const text=(result.content??[]).filter((c:{type:string})=>c.type==="text").map((c:{text:string})=>c.text).join("\n");
  return {ms,stat,afterQueries,wire:body.length,text:text.length,structured:result.structuredContent?JSON.stringify(result.structuredContent).length:0,isError:!!result.isError,result};
}

