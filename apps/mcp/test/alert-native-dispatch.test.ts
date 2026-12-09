import { expect, it, vi } from "vitest";
import type { Sql } from "@get-mcp-ads/data";
const mocked = vi.hoisted(() => ({ principal: vi.fn(), call: vi.fn() }));
vi.mock("@get-mcp-ads/data/keys", async original => ({ ...await original<typeof import("@get-mcp-ads/data/keys")>(), dashboardPrincipal: mocked.principal }));
vi.mock("../src/gateway", () => ({ callTool: mocked.call }));
import { readAlertMeta } from "../src/alert-internal";
import { parseNativeArguments } from "../src/registry";

it.each(["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads"])("preserves native default parsing and dispatch for %s alerts", async source => {
  const orgId = crypto.randomUUID(), userId = crypto.randomUUID(), workspaceId = crypto.randomUUID();
  mocked.principal.mockResolvedValue({ admin: true, permission: "write", orgId, userId, workspaceId, plan: "enterprise", accounts: [{ source, account_id: "1" }] });
  mocked.call.mockImplementation(async (name: string) => {
    const bodies: Record<string, unknown> = {
      meta_get_account_details: { currency: "EUR", timezone_name: "Europe/Paris" },
      meta_get_insights: { data: [{ account_id: "1", spend: "120" }], reporting_context: { pagination_exhausted: true } },
      google_ads_get_account_details: { currencyCode: "EUR", timeZone: "Europe/Paris" },
      google_ads_run_gaql: { data: [{ customer: { id: "1" }, metrics: { costMicros: "120000000" } }] },
      tiktok_get_advertiser_info: { data: { list: [{ advertiser_id: "1", currency: "EUR", timezone: "Europe/Paris" }] } },
      tiktok_get_report_raw: { data: { list: [{ dimensions: { advertiser_id: "1" }, metrics: { spend: "120" } }], page_info: { total_page: 1, total_number: 1 } } },
      pinterest_get_account_entities: { data: { id: "1", currency: "EUR" } },
      pinterest_run_report: { success: true, truncated: false, rowCount: 1, rows: [{ SPEND_IN_DOLLAR: 120 }] },
    };
    if (!bodies[name]) throw new Error(`Unexpected ${name}`);
    return { content: [{ type: "text", text: JSON.stringify(bodies[name]) }] };
  });
  const result = await readAlertMeta(vi.fn(async () => [{ max_active: 100 }]) as unknown as Sql, {}, { orgId, userId, workspaceId, at: "2026-09-21T20:00:00Z", config: { source, name: "Spend", account_id: "1", level: "account", metric: "spend", period: "last_7_complete_days", comparison: "above", threshold: 100 } });
  expect(result).toMatchObject({ source_calls: 2, result: { state: "breach", value: 120 } });
});

it("dispatches a Microsoft alert through schema parsing, authorized gateway reads and evaluation", async () => {
  const orgId = crypto.randomUUID(), userId = crypto.randomUUID(), workspaceId = crypto.randomUUID();
  mocked.principal.mockResolvedValue({ kind: "dashboard", role: "owner", admin: true, permission: "write", orgId, userId, workspaceId, plan: "enterprise", accounts: [{ source: "bing_ads", account_id: "1" }] });
  mocked.call.mockImplementation(async (name: string) => ({ content: [{ type: "text", text: JSON.stringify(name === "bing_health_check" ? { Account: { Id: "1", CurrencyCode: "EUR", TimeZone: "BrusselsCopenhagenMadridParis" } } : name === "bing_get_insights" ? { status: "Submitted", receipt: "signed-fixture" } : { status: "Success", rowCount: 1, truncated: false, rows: [{ AccountId: "1", Spend: "120", CurrencyCode: "EUR" }] }) }] }));
  const sql = vi.fn(async () => [{ max_active: 100 }]) as unknown as Sql;
  const result = await readAlertMeta(sql, {}, { orgId, userId, workspaceId, at: "2026-09-21T20:00:00Z", config: { source: "bing_ads", name: "Spend", account_id: "1", level: "account", metric: "spend", period: "last_7_complete_days", comparison: "above", threshold: 100 } });
  expect(result).toMatchObject({ source_calls: 3, result: { state: "breach", value: 120, current: { timezone: "Europe/Paris" } } });
  expect(mocked.call).toHaveBeenCalledWith("bing_get_insights", expect.objectContaining({ aggregation: "Summary", reportTimeZone: "BrusselsCopenhagenMadridParis", returnOnlyCompleteData: true }), expect.objectContaining({ orgId, workspaceId, userId, permission: "read" }), sql, {});
});
it("parses native defaults without network activity or real credentials", () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  try {
    expect(parseNativeArguments("bing_get_insights", { accountId: "1", reportType: "AccountPerformanceReportRequest", since: "2026-09-01", until: "2026-09-07", columns: ["Spend"] })).toMatchObject({ aggregation: "Daily", returnOnlyCompleteData: false });
    expect(parseNativeArguments("pinterest_run_report", { adAccountId: "1", startDate: "2026-09-01", endDate: "2026-09-07" })).toMatchObject({ limit: 500, reportingTimezone: "PINTEREST_TIME_ZONE" });
    expect(fetcher).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});


it.each(["x_ads", "apple_ads"])("dispatches %s alerts through authorized native schema/gateway/evaluator", async source => {
  const {xFixture,appleFixture}=await import("./fixtures/alert-x-store");
  const orgId=crypto.randomUUID(),userId=crypto.randomUUID(),workspaceId=crypto.randomUUID();
  const account_id=source==="x_ads"?"abc1":"1",campaign_id=source==="x_ads"?"cmp2":"2";
  mocked.principal.mockResolvedValue({admin:true,permission:"write",orgId,userId,workspaceId,plan:"enterprise",accounts:[{source,account_id}]});
  const native=source==="x_ads"?xFixture():appleFixture();
  mocked.call.mockImplementation(async(name:string,args:any)=>({content:[{type:"text",text:JSON.stringify(await native(name,args))}]}));
  const result=await readAlertMeta(vi.fn(async()=>[{max_active:100}]) as unknown as Sql,{}, {orgId,userId,workspaceId,at:"2026-09-21T20:00:00Z",config:{source,name:"Spend",account_id,campaign_id,level:"campaign",metric:"spend",period:"last_7_complete_days",comparison:"above",threshold:100}});
  expect(result).toMatchObject({result:{state:"breach",value:120}});
  expect(native.mock.calls.every(([name])=>!/(create|update|activate)/.test(name))).toBe(true);
});

it.each(['rtb_house','reddit_ads','snapchat_ads'])('dispatches %s via private authorized gateway and evaluator',async source=>{
 const {rrsFixture,rrsAccount,rrsCampaign}=await import('./fixtures/alert-rrs');
 const orgId=crypto.randomUUID(),userId=crypto.randomUUID(),workspaceId=crypto.randomUUID(),account_id=rrsAccount(source);
 mocked.principal.mockResolvedValue({admin:true,permission:'write',orgId,userId,workspaceId,plan:'enterprise',accounts:[{source,account_id}]});
 const native=rrsFixture();mocked.call.mockImplementation(async(name:string,args:any)=>({content:[{type:'text',text:JSON.stringify(await native(name,args))}]}));
 const result=await readAlertMeta(vi.fn(async()=>[{max_active:100}]) as unknown as Sql,{}, {orgId,userId,workspaceId,at:'2026-09-21T20:00:00Z',config:{source,name:'Spend',account_id,campaign_id:rrsCampaign(source),level:'campaign',metric:'spend',period:'last_7_complete_days',comparison:'above',threshold:100}});
 expect(result).toMatchObject({result:{state:'breach',value:120}});
 expect(native.mock.calls.every(([name])=>!/(create|update|activate)/.test(name))).toBe(true);
});
