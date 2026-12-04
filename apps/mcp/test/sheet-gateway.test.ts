import { describe, it, expect, vi } from "vitest";
import { callTool, listTools } from "../src/gateway";
import type { Env } from "../src/types";
const account = {
  orgId: crypto.randomUUID(),
  clerkUserId: "clerk-sheets",
  plan: "free" as const,
  orgCreatedAt: "2026-01-01",
};
describe("Sheets private control gateway", () => {
  it("binds workspace/user/platform on the server and rejects identity overrides", async () => {
    const sheets = vi.fn(async () => ({ data: { exports: [] } })),
      env = { DATA_CONTROL: { sheets } } as Env;
    const r = await callTool(
      "list_sheet_exports",
      {},
      account,
      null,
      env,
      "meta_ads",
    );
    expect(r.isError).not.toBe(true);
    expect(sheets).toHaveBeenCalledWith({
      orgId: account.orgId,
      clerkUserId: account.clerkUserId,
      only: "meta_ads",
      name: "list_sheet_exports",
      args: {},
    });
    const invalid = await callTool(
      "list_sheet_exports",
      { orgId: crypto.randomUUID() },
      account,
      null,
      env,
    );
    expect(invalid.isError).toBe(true);
    expect(sheets).toHaveBeenCalledTimes(1);
  });
  it("uses the same tools in text clients and does not query source tools for configuration", async () => {
    const sheets = vi.fn(async () => ({
      data: { export: { id: "export" }, jobs: [] },
    }));
    const result = await callTool(
      "open_sheet_export",
      { id: crypto.randomUUID() },
      account,
      null,
      { DATA_CONTROL: { sheets } } as Env,
      undefined,
      { ui: false },
    );
    expect(result.structuredContent).toHaveProperty("export.id", "export");
    expect(result._meta).toBeUndefined();
  });
  it("does not allow development accounts or missing backend bindings to start jobs", async () => {
    const sheets = vi.fn();
    expect(
      (
        await callTool(
          "list_sheet_exports",
          {},
          { ...account, dev: true },
          null,
          { DATA_CONTROL: { sheets } } as Env,
        )
      ).isError,
    ).toBe(true);
    expect(
      (await callTool("list_sheet_exports", {}, account, null, {})).isError,
    ).toBe(true);
    expect(sheets).not.toHaveBeenCalled();
  });
});

it('finds the native hourly Sheets workflow even when search is scoped to an ad platform', async () => {
 const result=await callTool('search_tools',{platform:'meta_ads',query:'export sheets hourly sync'},account,null,{});
 const body=JSON.parse((result.content[0] as {text:string}).text);
 expect(body.tools.some((t:{name:string})=>t.name==='prepare_sheet_export')).toBe(true);
 expect(body.sheetExports.tools).toContain('open_sheet_export');
});
it('advertises and returns the same App resource for a direct hourly export draft',async()=>{
 const id=crypto.randomUUID();
 const config={name:'Meta today',query:{source:'meta_ads',account_ids:['act_1'],level:'account',dimensions:['date','hour'],metrics:['spend']},period:{type:'today'},schedule:{type:'hourly',timezone:'Europe/Paris'}};
 const sheets=vi.fn(async()=>({data:{export:{id,revision:1,config},jobs:[],missing:[]}}));
 const tools=await listTools(null,account);
 const tool=tools.find(t=>t.name==='prepare_sheet_export')!;
 expect((tool as any)._meta.ui.resourceUri).toContain('sheet-export');
 const result=await callTool('prepare_sheet_export',{request_id:crypto.randomUUID(),config},account,null,{DATA_CONTROL:{sheets}} as Env,undefined,{ui:true});
 expect(result.isError).not.toBe(true);
 expect(result._meta).toEqual((tool as any)._meta);
 expect(result.structuredContent).toHaveProperty('export.config.schedule.type','hourly');
 expect(sheets.mock.calls[0]).toBeDefined();
});

it('passes ad-level period totals and returns useful nested validation errors without transport failures', async () => {
 const sheets=vi.fn(async()=>({data:{export:{id:'draft'}}}));
 const env={DATA_CONTROL:{sheets}} as Env;
 const config={name:'Meta — Ads actives ROAS 7j (spend ≥ 200 €)',query:{source:'meta_ads',account_ids:['act_1'],level:'ad',dimensions:['campaign_name','adset_name','ad_id','ad_name','ad_effective_status'],metrics:['spend','impressions','clicks','ctr','cpm','purchases','purchase_value','roas','cpa'],purchase_event:'omni_purchase',filters:[{field:'spend',operator:'gte',value:200},{field:'ad_effective_status',operator:'eq',value:'ACTIVE'}]},period:{type:'rolling',days:7},schedule:{type:'daily',time:'08:00',timezone:'Europe/Paris'},target:{type:'new',title:'Ads',sheet_name:'Ads 7j'},google_connection_id:crypto.randomUUID()};
 for(const name of ['prepare_sheet_export','update_sheet_export']) {
  const args=name==='prepare_sheet_export'?{request_id:crypto.randomUUID(),config}:{id:crypto.randomUUID(),revision:1,config};
  const result=await callTool(name,args,account,null,env,'meta_ads');
  expect(result.isError).not.toBe(true);
  const invalid=await callTool(name,{...args,config:{...config,query:{...config.query,metrics:['spend','spend']}}},account,null,env,'meta_ads');
  expect(invalid.isError).toBe(true);
  expect(JSON.stringify(invalid.content)).toContain('INVALID_REQUEST');
  expect(JSON.stringify(invalid.content)).toContain('config.query');
  expect(JSON.stringify(invalid.content)).toContain('Fields must be unique');
 }
 expect(sheets).toHaveBeenCalledTimes(2);
});
