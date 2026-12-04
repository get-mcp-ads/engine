import { afterEach, describe, expect, it, vi } from "vitest";
import { accountCheck, callTool } from "../src/gateway";
import { allTools, PLATFORM_SPECS, type PlatformKey } from "../src/registry";
import type { ConnectionRecord } from "../src/credentials";
import * as crypto from "../src/crypto";
import type { Sql } from "../src/db";
import type { BoundAccount, Env } from "../src/types";

const owner: BoundAccount = { orgId: "org-a", clerkUserId: "user-a", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
const env: Env = { ADS_SHOPIFY_CLIENT_ID: "client", ADS_SHOPIFY_CLIENT_SECRET: "secret", ADS_OPENAI_ENABLED:"true", TOKEN_ENCRYPTION_KEY: "test", ADS_GOOGLE_CLIENT_ID: "client", ADS_GOOGLE_CLIENT_SECRET: "secret", ADS_GOOGLE_DEVELOPER_TOKEN: "developer", ADS_TIKTOK_CLIENT_ID: "app", ADS_TIKTOK_CLIENT_SECRET: "secret", ADS_AMAZON_MCP_ENABLED: "true", ADS_REDDIT_MCP_ENABLED: "true", ADS_BING_MCP_ENABLED: "true", ADS_BING_ALLOWED_ORG_IDS: "org-a" };
const ids = (p: PlatformKey) => p === "openai_ads" ? ["adacct_selected", "adacct_hidden"] : p === "search_console" ? ["https://selected.test/", "https://hidden.test/"] : p === "amazon_ads" ? ["EU:111", "EU:999"] : ["111", "999"];
function setup(platform: PlatformKey, workspace = false) {
  const [selected, hidden] = ids(platform);
  const row: ConnectionRecord = { platform, account_ids: [selected], encrypted_access_token: "encrypted", encrypted_refresh_token: "encrypted-refresh", metadata: { environment: platform === "tiktok_ads" ? "production" : "sandbox",identityProvider:"Google",privatePreview:true,available: [{id: selected, label: "Selected client"}, {id: hidden, label: "Hidden client"}] } };
  const workspaceIds = [selected];
  const sql = vi.fn(async (strings: TemplateStringsArray) => {
    const query = strings.join("?");
    if (query.includes("FROM ad_connections")) return [row];
    if (query.includes("FROM workspace_accounts")) return workspaceIds.map(account_id => ({platform, account_id}));
    if (query.includes("INSERT INTO rate_windows")) return [{units: 1}];
    return [];
  }) as unknown as Sql;
  const decrypt = vi.spyOn(crypto, "decryptToken").mockResolvedValue("test-token");
  const requests: string[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); requests.push(url);
    if (url.includes("oauth2.googleapis.com/token")) return Response.json({access_token:"test-access", expires_in:3600});
    if (url.includes("debug_token")) return Response.json({data:{is_valid:true, scopes:["ads_read"]}});
    if (url.includes("/me/adaccounts")) return Response.json({data:[{id:"act_999",name:"Hidden client",account_status:1},{id:"act_111",name:"Selected client",account_status:1}]});
    if (url.includes("pinterest.com/v5/ad_accounts")) return Response.json({items:[{id:"999",name:"Hidden client"},{id:"111",name:"Selected client"}]});
    if (url.includes("pinterest.com/v5/resources/delivery_metrics")) return Response.json({items:[]});
    if (url.includes("oauth2/advertiser/get")) return Response.json({code:0,message:"OK",data:{list:[{advertiser_id:"999",advertiser_name:"Hidden client"},{advertiser_id:"111",advertiser_name:"Selected client"}]}});
    if (url.includes("/advertiser/info")) { expect(url).not.toContain("999"); return Response.json({code:0,message:"OK",data:{list:[{advertiser_id:"111",advertiser_name:"Selected client"}]}}); }
    if (url.includes("accountSummaries")) return Response.json({accountSummaries:[{account:"accounts/2",propertySummaries:[{property:"properties/999",displayName:"Hidden client"}]},{account:"accounts/1",propertySummaries:[{property:"properties/111",displayName:"Selected client"}]}]});
    if (url.includes("analyticsadmin.googleapis.com/v1beta/accounts")) return Response.json({accounts:[{name:"accounts/2",displayName:"Hidden client"},{name:"accounts/1",displayName:"Selected parent"}]});
    if (url.includes("/properties/111")) return Response.json({currencyCode:"EUR",timeZone:"Europe/Paris"});
    if (url.includes("/sites")) return Response.json({siteEntry:[{siteUrl:hidden,permissionLevel:"siteOwner"},{siteUrl:selected,permissionLevel:"siteOwner"}]});
    if (url.includes("/customers/111/googleAds:searchStream")) {
      const query = JSON.parse(String(init?.body)).query;
      if (query.includes("FROM customer_client")) return Response.json([{results:[{customerClient:{id:"999",descriptiveName:"Hidden client"}},{customerClient:{id:"111",descriptiveName:"Selected client"}}]}]);
      return Response.json([{results:[{customer:{id:"111",descriptiveName:"Selected client"}}]}]);
    }
    throw new Error(`Unexpected provider request: ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  const run = (name: string, args: Record<string,unknown> = {}, only?: PlatformKey) => callTool(name, args, workspace ? {...owner,workspaceId:"workspace-a"} : owner, sql, env, only);
  return { row, sql, requests, fetcher, decrypt, workspaceIds, run, selected, hidden };
}
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});
const inventories: [PlatformKey,string,string][] = [
  ["meta_ads","meta_list_ad_accounts","act_111"], ["pinterest_ads","pinterest_list_ad_accounts","111"],
  ["tiktok_ads","tiktok_list_advertisers","111"], ["search_console","gsc_list_sites","https://selected.test/"],
  ["ga4","ga4_list_properties","111"], ["ga4","ga4_list_accounts","accounts/1"],
  ["google_ads","google_ads_list_accounts","111"], ["google_ads","google_ads_get_account_hierarchy","111"],
];
describe("hosted provider discovery", () => {
  it.each(inventories)("%s %s returns only the selection, directly and via run_tool", async (platform,tool,selected) => {
    const {run,requests}=setup(platform);
    for (const [name,args] of [[tool,{}],["run_tool",{name:tool,arguments:{}}]] as const) {
      const result=await run(name,args);
      expect(result.isError).not.toBe(true);
      expect(JSON.stringify(result)).toContain(selected);
      expect(JSON.stringify(result)).not.toMatch(/Hidden client|999|hidden\.test/);
    }
    expect(requests.join("\n")).not.toMatch(/properties\/999|customers\/999|listAccessibleCustomers/);
  });
  it.each(["meta_ads","google_ads","tiktok_ads","pinterest_ads","ga4","search_console"] as PlatformKey[])("%s health checks do not leak or auto-select hidden accounts", async platform => {
    const {run}=setup(platform);
    const result=await run(`${PLATFORM_SPECS[platform].prefix}health_check`);
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/Hidden client|999|hidden\.test/);
  });
  it("filters hierarchy rows even when queried through raw GAQL", async () => {
    const {run}=setup("google_ads");
    const result=await run("google_ads_run_gaql",{customerId:"111",query:"SELECT customer_client.id FROM customer_client"});
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).toContain("111");
    expect(JSON.stringify(result)).not.toContain("999");
    expect((await run("google_ads_get_account_hierarchy",{managerCustomerId:"999"})).isError).toBe(true);
  });

  it("intersects organization and workspace selections on every request", async () => {
    const {run,row,workspaceIds}=setup("meta_ads",true); row.account_ids=["111","999"];
    expect(JSON.stringify(await run("meta_list_ad_accounts"))).not.toContain("Hidden client");
    workspaceIds.splice(0);
    expect((await run("meta_list_ad_accounts")).isError).toBe(true);
  });
  it("revokes a deselected account on the next request without reconnecting", async () => {
    const {run,row,requests}=setup("meta_ads");
    expect((await run("meta_list_ad_accounts")).isError).not.toBe(true);
    row.account_ids=[]; const before=requests.length;
    expect((await run("meta_list_ad_accounts")).isError).toBe(true);
    expect(requests).toHaveLength(before);
  });
});
describe("all platform boundaries", () => {
  it.each(Object.keys(PLATFORM_SPECS) as PlatformKey[])("%s denies hidden accounts before any provider access", async platform => {
    const {run,row,selected,hidden,decrypt,fetcher}=setup(platform);
    const param=PLATFORM_SPECS[platform].accountParam;
    expect(accountCheck(platform,row,{[param]:selected})).toBeNull();
    const tool=allTools().find(t=>t.platform===platform&&!t.write&&(t.inputSchema.properties as Record<string,unknown>)?.[param]);
    expect(tool).toBeDefined();
    const denied=await run("run_tool",{name:tool!.name,arguments:{[param]:hidden}});
    expect(JSON.stringify(denied)).toContain("ACCOUNT_NOT_ALLOWED");
    expect(decrypt).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
    const listed=JSON.stringify(await run("list_accounts"));
    expect(listed).toContain("Selected client"); expect(listed).not.toContain("Hidden client");
    row.account_ids=[]; expect(accountCheck(platform,row,{})).toContain("No ");
  });
  it("source endpoints do not disclose other platforms", async () => {
    const {run}=setup("meta_ads"); expect(JSON.stringify(await run("list_accounts",{},"google_ads"))).not.toContain("Selected client");
  });
  it("keeps distinct Search Console domains distinct", () => {
    expect(accountCheck("search_console",{account_ids:["https://my-site.test/"]} as ConnectionRecord,{siteUrl:"https://mysite.test/"})).toContain("not among");
  });
  it("refuses GA4 resource-name and deep nested ID bypasses", async () => {
    const {run,decrypt,fetcher}=setup("ga4");
    expect(JSON.stringify(await run("ga4_query_audience_export",{audienceExportName:"properties/999/audienceExports/1"}))).toContain("ACCOUNT_NOT_ALLOWED");
    expect(decrypt).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
    let nested: unknown={propertyId:"999"}; for(let n=0;n<12;n++) nested={nested};
    expect(accountCheck("ga4",{account_ids:["111"]} as ConnectionRecord,{nested})).toContain("not among");
  });
});
