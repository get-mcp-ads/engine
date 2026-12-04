import {afterEach,describe,expect,it,vi} from "vitest";
import {callTool,connectedPlatforms,type GatewayContext} from "../src/gateway";
import {ADAPTERS} from "../src/creative-performance";
import * as registry from "../src/registry";
import * as credentials from "../src/credentials";
import * as oauth from "../src/oauth";
import * as db from "../src/db";
import * as gateway from "../src/gateway";
import worker from "../src/index";
import type {Sql} from "../src/db";
import type {BoundAccount} from "../src/types";
const owner:BoundAccount={orgId:"org-a",clerkUserId:"user-a",plan:"enterprise",orgCreatedAt:"2026-01-01",dev:true,tokenId:"test-token"};
const query={platform:"tiktok_ads",account_id:"123",since:"2026-01-15",until:"2026-01-31",metrics:["ctr"]};
afterEach(()=>vi.restoreAllMocks());
describe("request-scoped gateway work",()=>{
  it('never refuses a customer call for rate: the gateway dispatches whatever its counters say',async()=>{
    const sql=vi.fn(async(strings:TemplateStringsArray)=>strings.join('?').includes('FROM ad_connections')?[{platform:'tiktok_ads',account_ids:['123']}]:[]) as unknown as Sql;
    const config=vi.spyOn(credentials,'configFor').mockRejectedValue(new Error('stop before the provider'));
    const result=await callTool('tiktok_get_insights',{advertiserId:'123'},owner,sql,{});
    expect(result._meta?.gatewayNotDispatched).toBeUndefined();
    expect(JSON.stringify(result.content)).not.toContain('RATE_LIMITED');
    expect(config).toHaveBeenCalled();
  });
  it("preserves platform failures without attaching unrelated catalog-change advice",async()=>{
    const sql=vi.fn(async()=>[]) as unknown as Sql;
    vi.spyOn(db,"sqlFor").mockReturnValue(sql);
    vi.spyOn(oauth,"authenticateBearer").mockResolvedValue({...owner,toolsSeen:"old-catalog"});
    vi.spyOn(oauth,"touchToken").mockResolvedValue();
    const failure={isError:true,content:[{type:"text" as const,text:"RTB House request failed"}]};
    vi.spyOn(gateway,"callTool").mockResolvedValue(failure);
    const discovery=vi.spyOn(gateway,"connectedPlatforms").mockResolvedValue(["rtb_house"]);
    const response=await worker.fetch(new Request("https://mcp.test/rtb-house/mcp",{method:"POST",headers:{authorization:"Bearer test","content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:42,method:"tools/call",params:{name:"run_tool",arguments:{name:"rtb_house_get_advertiser",arguments:{advertiserId:"advA"}}}})}),{});
    expect(await response.json()).toMatchObject({id:42,result:failure});
    expect(discovery).not.toHaveBeenCalled();
  });
  it("shares one connection read across nested parallel tools and the catalog hint, but rechecks the next request",async()=>{
    let allowed=["123"],reads=0,rates=0,events=0;
    const sql=vi.fn(async(strings:TemplateStringsArray)=>{
      const statement=strings.join("?");
      if(statement.includes("FROM ad_connections")){reads++;return [{platform:"tiktok_ads",account_ids:allowed}];}
      if(statement.includes("INSERT INTO rate_windows")){rates++;return [{units:1}];}
      if(statement.includes("INSERT INTO tool_events"))events++;
      return [];
    }) as unknown as Sql;
    vi.spyOn(credentials,"configFor").mockResolvedValue({} as never);
    vi.spyOn(registry,"collect").mockReturnValue([{name:"tiktok_get_insights",handler:async()=>({content:[{type:"text",text:'{"data":[]}'}]})}] as never);
    vi.spyOn(ADAPTERS,"tiktok_ads").mockImplementation(async(call)=>{
      await Promise.all([1,2,3].map(()=>call("tiktok_get_insights",{advertiserId:"123"})));
      return {creatives:[],warnings:[],coverage:{scope:"test",matchedAssets:0,returnedAssets:0,partial:false}};
    });
    const context:GatewayContext={};
    const result=await callTool("run_tool",{name:"get_creative_performance",arguments:query},owner,sql,{},undefined,{ui:true},context);
    expect(result.isError).not.toBe(true);
    expect(await connectedPlatforms(sql,owner.orgId,context)).toEqual(["tiktok_ads"]);
    expect(reads).toBe(1);expect(rates).toBeGreaterThanOrEqual(6);expect(events).toBe(3);
    allowed=[];
    const denied=await callTool("get_creative_performance",query,owner,sql,{},undefined,{ui:true});
    expect(denied.isError).toBe(true);expect(reads).toBe(2);expect(events).toBe(3);
  });
  it("keeps organisations, databases and failed authorization reads separate",async()=>{
    const context:GatewayContext={};let fail=true;
    const sql=vi.fn(async(_s:TemplateStringsArray,org:string)=>{if(fail){fail=false;throw Error("temporary database failure");}return [{platform:org==="org-a"?"tiktok_ads":"meta_ads"}];}) as unknown as Sql;
    await expect(connectedPlatforms(sql,"org-a",context)).rejects.toThrow("temporary");
    expect(await connectedPlatforms(sql,"org-a",context)).toEqual(["tiktok_ads"]);
    expect(await connectedPlatforms(sql,"org-b",context)).toEqual(["meta_ads"]);
    const other=vi.fn(async()=>[{platform:"google_ads"}]) as unknown as Sql;
    expect(await connectedPlatforms(other,"org-a",context)).toEqual(["google_ads"]);
  });
  it("returns a successfully saved review even when optional post-call discovery fails",async()=>{
    const sql=vi.fn(async()=>[]) as unknown as Sql;
    vi.spyOn(db,"sqlFor").mockReturnValue(sql);
    vi.spyOn(oauth,"authenticateBearer").mockResolvedValue(owner);
    vi.spyOn(oauth,"touchToken").mockResolvedValue();
    vi.spyOn(gateway,"callTool").mockResolvedValue({content:[{type:"text",text:'{"review":{"id":"already-saved"}}'}],structuredContent:{review:{id:"already-saved"}}});
    vi.spyOn(gateway,"connectedPlatforms").mockRejectedValue(Error("Too many subrequests by single Worker invocation"));
    vi.spyOn(console,"warn").mockImplementation(()=>{});
    const response=await worker.fetch(new Request("https://mcp.test/mcp",{method:"POST",headers:{authorization:"Bearer test","content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:42,method:"tools/call",params:{name:"create_creative_review",arguments:{}}})}),{});
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({id:42,result:{structuredContent:{review:{id:"already-saved"}}}});
    expect(gateway.callTool).toHaveBeenCalledTimes(1);
  });
});
