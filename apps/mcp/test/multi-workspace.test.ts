import { afterEach, describe, expect, it, vi } from "vitest";
import { callTool, listTools, gatewayCatalogue } from "../src/gateway";
import { authenticateBearer, handleOAuthRoute } from "../src/oauth";
import { PLATFORM_SPECS, type PlatformKey } from "../src/registry";
import type { BoundAccount } from "../src/types";
import type { Sql } from "../src/db";
import * as crypto from "../src/crypto";
import Ajv from "ajv";
import { RESULT_SCHEMA } from "../src/tool-quality";
import { WORKSPACE_FREE_TOOLS } from "../src/chatgpt-tools";

const A="10000000-0000-4000-8000-000000000001", B="10000000-0000-4000-8000-000000000002";
const owner: BoundAccount = {orgId:"org",userId:"user",clerkUserId:"clerk",plan:"enterprise",orgCreatedAt:"2026-01-01",dev:false,
  workspaces:[{id:A,name:"Client A",permission:"write"},{id:B,name:"Client B",permission:"read"}]};
function setup(platform: PlatformKey = "meta_ads") {
  const selected = platform === "search_console" ? ["https://a.test/","https://b.test/"] : platform === "amazon_ads" ? ["EU:111","EU:222"] : ["111","222"];
  const assignments: Record<string,string[]> = {[A]:[selected[0]], [B]:[selected[1]]};
  const row = {platform,account_ids:[...selected,"999"],encrypted_access_token:"encrypted",encrypted_refresh_token:null,metadata:{available:[{id:selected[0],label:"Acquisition"},{id:selected[1],label:"Acquisition"},{id:"999",label:"Not authorized"}]}};
  const sql=vi.fn(async (parts:TemplateStringsArray,...values:unknown[]) => {
    const query=parts.join("?");
    if(query.includes("FROM ad_connections"))return [row];
    if(query.includes("FROM workspace_accounts"))return (assignments[String(values[1])]??[]).map(account_id=>({platform,account_id}));
    if(query.includes("INSERT INTO rate_windows"))return [{units:1}];
    return [];
  }) as unknown as Sql;
  const decrypt=vi.spyOn(crypto,"decryptToken").mockResolvedValue("token");
  const fetcher=vi.fn(async(input:RequestInfo|URL)=>{
    const url=String(input);
    if(url.includes("/me/adaccounts"))return Response.json({data:[{id:"act_111",name:"Acquisition A"},{id:"act_222",name:"Acquisition B"},{id:"act_999",name:"Not authorized"}]});
    throw new Error("Unexpected provider call");
  });vi.stubGlobal("fetch",fetcher);
  const run=(name:string,args:Record<string,unknown>={},only?:PlatformKey)=>callTool(name,args,owner,sql,{TOKEN_ENCRYPTION_KEY:"test",ADS_OPENAI_ENABLED:"true",ADS_SHOPIFY_CLIENT_ID:"client", },only);
  return {sql,run,fetcher,decrypt,selected,assignments,row};
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
const body=(r:Awaited<ReturnType<typeof callTool>>)=>JSON.parse((r.content[0] as {text:string}).text);
describe("multi-workspace selection for every source",()=>{
  it.each(["reddit_get_insights", "run_tool"])("%s preserves reporting errors in a schema-valid workspace response",async name=>{
    const {sql,fetcher}=setup("reddit_ads");
    fetcher.mockResolvedValue(Response.json({error:{message:"Invalid report date range"}},{status:400}));
    const args={adAccountId:"111",startsAt:"2026-09-27T22:00:00Z",endsAt:"2026-09-28T13:00:00Z",fields:["IMPRESSIONS","CLICKS","SPEND"]};
    const result=await callTool(name,{workspace_id:A,...(name==="run_tool"?{name:"reddit_get_insights",arguments:args}:args)},owner,sql,{TOKEN_ENCRYPTION_KEY:"test",ADS_REDDIT_MCP_ENABLED:"true"});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.isError).toBe(true);
    expect(new Ajv({strict:false}).compile(RESULT_SCHEMA)(result.structuredContent)).toBe(true);
    expect(result.structuredContent?.workspace).toMatchObject({id:A});
    expect(result.structuredContent?.result).toMatchObject({error:expect.stringContaining("Invalid report date range")});
    expect((result.content[0] as {text:string}).text).toContain("Invalid report date range");
  });
  it.each(Object.keys(PLATFORM_SPECS) as PlatformKey[])("%s groups only selected and authorized accounts",async platform=>{
    const {run,fetcher}=setup(platform);const data=body(await run("list_accounts",{platform}));
    expect(data.workspaces).toHaveLength(2);expect(data.connections.map((c:any)=>c.workspace_id)).toEqual([A,B]);
    expect(JSON.stringify(data)).not.toMatch(/999|Not authorized/);expect(fetcher).not.toHaveBeenCalled();
    const one=body(await run("list_accounts",{platform,workspace_id:B}));expect(one.workspaces).toHaveLength(1);expect(one.workspaces[0].permission).toBe("read");
  });
  it("ambiguous discovery asks one grouped clarification before calling the provider",async()=>{
    const {run,fetcher}=setup();const r=await run("meta_list_ad_accounts");expect(r.isError).toBe(true);expect(body(r).error.code).toBe("WORKSPACE_REQUIRED");expect(body(r).workspaces).toHaveLength(2);expect(fetcher).not.toHaveBeenCalled();
  });
  it("routes a unique account automatically and honors explicit workspaces via direct and router calls",async()=>{
    const {run}=setup();
    for(const [name,args] of [["meta_list_ad_accounts",{workspace_id:A}],["run_tool",{name:"meta_list_ad_accounts",workspace_id:A,arguments:{}}],["meta_list_ad_accounts",{adAccountId:"act_111"}]] as const){
      const r=await run(name,args);expect(r.isError).not.toBe(true);expect(JSON.stringify(r)).toContain("Acquisition A");expect(JSON.stringify(r)).not.toContain("Acquisition B");expect(r.structuredContent?.workspace).toMatchObject({id:A});
    }
  });
  it.each(Object.keys(PLATFORM_SPECS) as PlatformKey[])("%s rejects a cross-workspace account before credentials are opened",async platform=>{
    const {run,selected,decrypt,fetcher}=setup(platform);
    const tool=gatewayCatalogue().find(t=>t.platform===platform&&!t.write)!;
    const r=await run(tool.name,{workspace_id:A,[PLATFORM_SPECS[platform].accountParam]:selected[1]});
    expect(r.isError).toBe(true);expect(decrypt).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects foreign workspaces and conflicting nested scopes",async()=>{
    const {run,fetcher}=setup();
    expect((await run("list_accounts",{workspace_id:"foreign"})).isError).toBe(true);
    expect((await run("run_tool",{workspace_id:A,name:"meta_list_ad_accounts",arguments:{workspace_id:B}})).isError).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("enforces the selected workspace's write permission before any provider call",async()=>{
    const {run,fetcher,decrypt}=setup();const name=gatewayCatalogue().find(t=>t.platform==="meta_ads"&&t.write)!.name;
    expect(JSON.stringify(await run(name,{workspace_id:B,adAccountId:"222"}))).toContain("READ_ONLY");
    expect(JSON.stringify(await run("save_creative_view",{workspace_id:B}))).toContain("READ_ONLY");
    expect(fetcher).not.toHaveBeenCalled();expect(decrypt).not.toHaveBeenCalled();
  });
  it("does not share selected scope across concurrent requests or cache deselections",async()=>{
    const {run,assignments}=setup();const [a,b]=await Promise.all([run("meta_list_ad_accounts",{workspace_id:A}),run("meta_list_ad_accounts",{workspace_id:B})]);
    expect(JSON.stringify(a)).not.toContain("Acquisition B");expect(JSON.stringify(b)).not.toContain("Acquisition A");
    assignments[A]=[];expect((await run("meta_list_ad_accounts",{adAccountId:"111"})).isError).toBe(true);
  });
  it("passes the selected workspace to the Data export backend",async()=>{
    const {sql}=setup();const sheets=vi.fn(async()=>({data:{ok:true}}));
    await callTool("get_sheet_export_options",{workspace_id:B},owner,sql,{DATA_CONTROL:{sheets}});
    expect(sheets).toHaveBeenCalledWith(expect.objectContaining({workspaceId:B}));
  });
  it("keeps Launcher and media mutations behind the selected workspace's write permission",async()=>{
    const {run,fetcher,decrypt}=setup();
    for(const name of ['prepare_campaign_launch','publish_campaign_launch','continue_campaign_launch','import_launcher_media']){
      const result=await run(name,{workspace_id:B});
      expect(JSON.stringify(result)).toContain('READ_ONLY');
    }
    expect(fetcher).not.toHaveBeenCalled();expect(decrypt).not.toHaveBeenCalled();
  });
  it("dedicated endpoints never disclose accounts of other sources",async()=>{
    const {run}=setup("ga4");expect(body(await run("list_accounts",{},"meta_ads")).connections).toEqual([]);
    expect((await run("list_accounts",{platform:"ga4"},"meta_ads")).isError).toBe(true);
  });
  it("advertises workspace selection on direct tools and discoverable schemas",async()=>{
    const {sql}=setup();const tools=await listTools(sql,owner);
    expect(tools.some(t=>t.name==="list_workspaces")).toBe(true);
    for(const t of tools)if(!WORKSPACE_FREE_TOOLS.has(t.name))expect((t.inputSchema.properties as any).workspace_id,t.name).toBeDefined();
    for(const t of gatewayCatalogue())if(!WORKSPACE_FREE_TOOLS.has(t.name))expect((t.inputSchema.properties as any).workspace_id,t.name).toBeDefined();
  });
});

describe("OAuth grants remain explicit and revalidate live access",()=>{
  function authFixture(ids:string[]|null,live:string[]){
    const sql=vi.fn(async(parts:TemplateStringsArray,...values:unknown[])=>{
      const q=parts.join("?");
      if(q.includes("FROM mcp_tokens"))return [{id:"token",workspace_id:A,workspace_ids:ids,org_id:"org",user_id:"user",clerk_user_id:"clerk",plan:"enterprise",created_at:"2026-01-01"}];
      if(q.includes("FROM workspaces"))return live.filter(id=>q.includes("ANY(") ? (values[2] as string[]).includes(id) : values[2]===id).map(id=>({id,name:id===A?"Client A":"Client B",permission:id===A?"write":"read"}));
      return [];
    }) as unknown as Sql;
    return {sql,auth:()=>authenticateBearer(sql,new Request("https://mcp.test/mcp",{headers:{authorization:"Bearer test"}}),{MCP_ISSUER:"https://mcp.test"})};
  }
  it("does not widen existing tokens",async()=>{
    const {auth}=authFixture(null,[A,B]);const r=await auth();expect(r?.workspaceId).toBe(A);expect(r?.workspaces).toHaveLength(1);
  });
  it("drops revoked/archived workspaces and rejects a fully revoked grant",async()=>{
    const live=[A,B];const {auth}=authFixture([A,B],live);expect((await auth())?.workspaces).toHaveLength(2);
    live.splice(0,1);const r=await auth();expect(r?.workspaceId).toBe(B);expect(r?.permission).toBe("read");
    live.splice(0);expect(await auth()).toBeNull();
  });
  it("does not grant a newly created workspace or one omitted at consent",async()=>{
    const {auth}=authFixture([A],[A,B]);expect((await auth())?.workspaces?.map(w=>w.id)).toEqual([A]);
  });
  it.each([{ids:null,all:null},{ids:[A,B],all:null},{ids:[A],all:"true"}])("refresh preserves exact grant %j",async ({ids:workspace_ids,all:all_workspaces})=>{
    let inserted:unknown[]=[];let marked=false;
    const sql=(async(parts:TemplateStringsArray,...values:unknown[])=>{
      const q=parts.join("?");if(q.includes("FROM mcp_clients"))return [{token_endpoint_auth_method:"none",client_secret_hash:null}];if(q.includes("SELECT t.id"))return [{id:"token",workspace_id:A,workspace_ids,all_workspaces,org_id:"org",user_id:"user",client_id:"client",label:"Claude"}];
      if(q.includes("FROM workspaces"))return (all_workspaces?[A,B]:workspace_ids ?? [A]).map(id=>({id,name:id,permission:"write"}));
      if(q.includes("INSERT INTO mcp_tokens")){inserted=values;return [{id:"new-token"}];}if(q.includes("SET all_workspaces = true"))marked=values[0]==="new-token";return [];
    }) as unknown as Sql;
    const request=new Request("https://mcp.test/oauth/token",{method:"POST",body:new URLSearchParams({grant_type:"refresh_token",refresh_token:"refresh",client_id:"client"})});
    const response=await handleOAuthRoute(request,new URL(request.url),{MCP_ISSUER:"https://mcp.test"},sql);expect(response?.status).toBe(200);expect(marked).toBe(all_workspaces==="true");expect(inserted[1]).toEqual(workspace_ids);expect(inserted[2]).toBe(A);
  });
});
