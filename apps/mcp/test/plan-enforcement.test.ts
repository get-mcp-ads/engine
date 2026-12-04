import { afterEach, describe, expect, it, vi } from "vitest";
import { callTool, preflight } from "../src/gateway";
import * as gateway from "../src/gateway";
import * as database from "../src/db";
import * as oauth from "../src/oauth";
import worker from "../src/index";
import type { BoundAccount } from "../src/types";
import type { Sql } from "../src/db";
const account: BoundAccount = { orgId:"org-test", clerkUserId:"user-test", plan:"free", dev:false, orgCreatedAt:"2026-01-01" };
afterEach(() => vi.restoreAllMocks());
describe("self-hosted plan", () => {
  it.each(["get_creative_gallery", "create_creative_review", "create_business_review", "meta_create_campaign", "publish_campaign_launch"])("never refuses %s for a plan", (name) => {
    for (const plan of ["free", "pro", "team", "enterprise"] as const) {
      expect(JSON.stringify(preflight(name, { ...account, plan }) ?? {})).not.toMatch(/PLAN_REQUIRED|WRITE_NOT_ON_PLAN/);
      expect(JSON.stringify(preflight("run_tool", { ...account, plan }, { name, arguments: {} }) ?? {})).not.toMatch(/PLAN_REQUIRED|WRITE_NOT_ON_PLAN/);
    }
  });
  it("runs routed work without a call allowance", async () => {
    vi.spyOn(database,"sqlFor").mockReturnValue(vi.fn(async()=>[]) as unknown as Sql);
    vi.spyOn(oauth,"authenticateBearer").mockResolvedValue(account);
    vi.spyOn(oauth,"touchToken").mockResolvedValue();
    vi.spyOn(gateway,"callTool").mockResolvedValue({content:[{type:"text",text:"ok"}]});
    vi.spyOn(gateway,"connectedPlatforms").mockResolvedValue([]);
    for (const name of ["meta_get_insights", "get_creative_gallery"]) {
      const response = await worker.fetch(new Request("https://mcp.test/mcp",{method:"POST",headers:{authorization:"Bearer test","content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"run_tool",arguments:{name,arguments:{}}}})}),{});
      const body = await response.json() as {result:{isError?:boolean}};
      expect(body.result.isError).not.toBe(true);
    }
    expect(gateway.callTool).toHaveBeenCalledTimes(2);
  });
});

describe("workspace read-only enforcement",()=>{
 it.each(['meta_create_campaign','meta_update_campaign_status','prepare_sheet_export','start_sheet_export','manage_sheet_export','save_business_client','delete_creative_view','create_creative_review','create_business_review','continue_business_review','create_landing_page_review','continue_landing_page_review'])("blocks %s directly and through run_tool before any SQL or provider request",async name=>{
  const sql=vi.fn() as unknown as Sql;
  const readOnly={...account,plan:'enterprise' as const,permission:'read' as const};
  for(const [tool,args] of [[name,{}],['run_tool',{name,arguments:{confirm:true}}]] as const){
   const result=await callTool(tool,args,readOnly,sql,{});
   expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('READ_ONLY');
  }
  expect(sql).not.toHaveBeenCalled();
 });
 it('allows read-only discovery and export listings',()=>{
  const readOnly={...account,plan:'enterprise' as const,permission:'read' as const};
  expect(preflight('list_accounts',readOnly)).toBeNull();expect(preflight('list_sheet_exports',readOnly)).toBeNull();
 });
});
