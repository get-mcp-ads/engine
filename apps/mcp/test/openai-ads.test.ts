import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAIAdsClient, OPENAI_ADS_METRICS } from "@get-mcp-ads/db/openai-ads";
import { reportSchema } from "@get-mcp-ads/data";
import { validateReportFields } from "@get-mcp-ads/data/catalog";
import { extractSourceReport } from "../src/data-reports";
import { allTools, collect, writeToolNames } from "../src/registry";
import { configFor } from "../src/credentials";
import { encryptToken } from "../src/crypto";
import { callTool, listTools, listResources, readResource } from "../src/gateway";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const id = "adacct_test123", key = "synthetic-ads-management-key";
const account = { id, name: "Synthetic advertiser", currency_code: "EUR", timezone: "Europe/Paris", review: { status: "approved" } };
const config = { accessToken: key, verifiedAccountId: id, allowedAccountIds: [id] };
const response = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const page = (data: Record<string, unknown>[], more = false, last = "cursor") => ({ data, has_more: more, last_id: last });
const query = { adAccountId: id, since: "2026-09-01", until: "2026-09-07", level: "campaign" as const, metrics: ["spend", "impressions", "clicks", "ctr"] as (typeof OPENAI_ADS_METRICS)[number][], timeGranularity: "daily" as const };
const owner: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "team", orgCreatedAt: "2026-01-01", dev: true };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("ChatGPT Ads client and isolation", () => {
  it('hydrates a listed chat card without image_url from its exact account-scoped ad read',async()=>{
    const ad={id:'ad_image',name:'Visible native ad',status:'paused',creative:{type:'chat_card',file_id:'file_image',title:'Title',body:'Copy',target_url:'https://example.com/'}};
    const fetcher=vi.fn(async(url:any)=>new URL(url).pathname==='/v1/ads'?response(page([ad])):response({...ad,creative:{...ad.creative,image_url:'https://cdn.example.com/native-image.png'}}));
    const tools=collect('openai_ads',{...config,fetch:fetcher});
    const result:any=await tools.find(t=>t.name==='openai_ads_list_ad_creatives')!.handler({adAccountId:id});
    expect(JSON.parse(result.content[0].text)).toMatchObject({assets:[{id:'ad_image',thumbnail:'https://cdn.example.com/native-image.png',nativeAssetId:'file_image'}],partial:false,nativeAdCount:1});
    expect(fetcher.mock.calls.map(([u])=>new URL(u).pathname)).toEqual(['/v1/ads','/v1/ads/ad_image']);
  });
  it("verifies account identity with exactly one documented onboarding GET", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response(account));
    expect(await new OpenAIAdsClient(key, { fetch: fetcher }).account()).toEqual(account);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe("https://api.ads.openai.com/v1/ad_account");
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", redirect: "manual", cache: "no-store", headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } });
  });
  it.each([{}, { verifiedAccountId: id, allowedAccountIds: [] }, { verifiedAccountId: "adacct_other", allowedAccountIds: [id] }])("rejects an unverified or unselected account before networking (%j)", async scope => {
    const fetcher = vi.fn();
    await expect(new OpenAIAdsClient(key, { ...scope, fetch: fetcher }).list(id, "campaigns")).rejects.toMatchObject({ code: "ACCOUNT_NOT_SELECTED" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("refuses an account response inconsistent with the encrypted connection", async () => {
    const client = new OpenAIAdsClient(key, { ...config, fetch: async () => response({ ...account, id: "adacct_other" }) });
    await expect(client.account(id)).rejects.toMatchObject({ code: "ACCOUNT_MISMATCH" });
  });
  it("does not retry Cloudflare and never returns its raw response or key", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ error_code: 1010, error_name: "browser_signature_banned", detail: key }, 403, { "cf-ray": "synthetic-CDG" }));
    const error = await new OpenAIAdsClient(key, { ...config, fetch: fetcher }).list(id, "campaigns").catch(e => e);
    expect(error).toMatchObject({ code: "CLOUDFLARE_BLOCKED", status: 403, retryable: false, requestId: "synthetic-CDG" });
    expect(String(error)).not.toContain(key); expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each([401, 403, 429, 503])("makes one attempt for HTTP %i", async status => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ error: { message: key } }, status));
    await expect(new OpenAIAdsClient(key, { ...config, fetch: fetcher }).list(id, "campaigns")).rejects.toMatchObject({ status, retryable: false });
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("never follows a redirect or forwards credentials to the destination", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 302, headers: { Location: "https://untrusted.invalid/" } }));
    await expect(new OpenAIAdsClient(key, { ...config, fetch: fetcher }).list(id, "campaigns")).rejects.toMatchObject({ status: 302, retryable: false });
    expect(fetcher).toHaveBeenCalledOnce(); expect(fetcher.mock.calls[0][1]?.redirect).toBe("manual");
  });
  it("paginates with last_id and keeps inclusive account-local dates and native fractions", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(page([{ campaign_id: "cmpn_1", spend: 12.5, ctr: 0.04 }], true, "next"))).mockResolvedValueOnce(response(page([{ campaign_id: "cmpn_2", spend: null, ctr: null }])));
    const result = await new OpenAIAdsClient(key, { ...config, fetch: fetcher }).insights(query);
    expect(result).toMatchObject({ truncated: false, rows: [{ spend: 12.5, ctr: 0.04 }, { spend: null, ctr: null }] });
    const first = new URL(fetcher.mock.calls[0][0]), second = new URL(fetcher.mock.calls[1][0]);
    expect(JSON.parse(first.searchParams.get("time_ranges[]")!)).toEqual({ type: "date_range", since: query.since, until: query.until });
    expect(first.searchParams.getAll("fields[]")).toContain("campaign.spend");
    expect(first.searchParams.get("attribution_window_days")).toBe("30");
    expect(second.searchParams.get("after")).toBe("next");
    expect(fetcher.mock.calls.every(c => c[1].method === "GET")).toBe(true);
  });
  it("exposes truncation instead of passing a display limit off as a complete export", async () => {
    const result = await new OpenAIAdsClient(key, { ...config, fetch: async () => response(page([{ spend: 1 }], true)) }).insights({ ...query, maxRows: 1 });
    expect(result).toMatchObject({ truncated: true, rows: [{ spend: 1 }] });
  });
  it("stops repeated pagination cursors", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response(page([{ spend: 1 }], true, "repeated")));
    await expect(new OpenAIAdsClient(key, { ...config, fetch: fetcher }).insights(query)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects incomplete pagination and impossible dates", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ data: [], has_more: true }));
    await expect(new OpenAIAdsClient(key, { ...config, fetch: fetcher }).list(id, "campaigns")).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    fetcher.mockClear();
    await expect(new OpenAIAdsClient(key, { ...config, fetch: fetcher }).insights({ ...query, since: "2026-02-31" })).rejects.toMatchObject({ code: "INVALID_DATES" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("ChatGPT Ads MCP, credentials and exports", () => {
  it("registers native reads and writes without a provider call", () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(collect("openai_ads", config)).toHaveLength(64);
    expect(writeToolNames("openai_ads")).toContain("openai_ads_create_campaign");
    expect(allTools().filter(t => t.platform === "openai_ads" && !t.write).every(t => t.annotations.readOnlyHint)).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("carries the non-retryable support diagnostic through a tool response", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response({ error_code: 1010 }, 403, { "cf-ray": "synthetic-CDG" })); vi.stubGlobal("fetch", fetcher);
    const tool = collect("openai_ads", config).find(t => t.name === "openai_ads_get_account")!;
    const result = await tool.handler({ adAccountId: id }) as any;
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).error).toMatchObject({ code: "CLOUDFLARE_BLOCKED", requestId: "synthetic-CDG", retryable: false, recoverable: false });
    expect(JSON.stringify(result)).not.toContain(key); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("keeps the disabled source out of discovery, inventory and direct execution", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const sql = vi.fn(async () => [{ platform: "openai_ads", account_ids: [id], metadata: { available: [{ id, label: "Synthetic" }] } }]) as unknown as Sql;
    const tools = await listTools(sql, owner, undefined, {});
    expect(tools.some(t => t.name.startsWith("openai_ads_"))).toBe(false);
    expect(JSON.stringify(tools.find(t => t.name === "connect_source")?.inputSchema)).not.toContain('"openai_ads"');
    expect(JSON.stringify(await callTool("list_accounts", {}, owner, sql, {}))).not.toContain('"platform":"openai_ads"');
    expect((await callTool("openai_ads_get_account", { adAccountId: id }, owner, sql, {})).isError).toBe(true);
    expect((await listResources(sql, owner)).some(r => r.uri === "openai-ads://guide")).toBe(false);
    expect(await readResource(sql, owner, "openai-ads://guide", {})).toBeNull();
    expect((await listResources(sql, owner, { ADS_OPENAI_ENABLED: "true" })).some(r => r.uri === "openai-ads://guide")).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("decrypts only the selected verified account and refuses missing binding metadata", async () => {
    const encryptionKey = "9".repeat(64), env = { TOKEN_ENCRYPTION_KEY: encryptionKey, ADS_OPENAI_ENABLED: "true" };
    const row = { platform: "openai_ads", account_ids: [id], encrypted_access_token: await encryptToken(key, encryptionKey), encrypted_refresh_token: null, metadata: { openaiAdAccountId: id } };
    expect(await configFor("openai_ads", row, env)).toMatchObject({ ...config, writesEnabled: false, activationEnabled: false });
    await expect(configFor("openai_ads", { ...row, metadata: {} }, env)).rejects.toThrow("verified ad account");
    await expect(configFor("openai_ads", row, { ...env, ADS_OPENAI_ENABLED: "false" })).rejects.toThrow("not enabled");
  });
  it("routes an enabled gateway read through encrypted credentials and refuses a foreign account", async () => {
    const encryptionKey = "8".repeat(64), row = { platform: "openai_ads", account_ids: [id], encrypted_access_token: await encryptToken(key, encryptionKey), encrypted_refresh_token: null, metadata: { openaiAdAccountId: id, currency: "EUR", timezone: "Europe/Paris", available: [{ id, label: "Synthetic", currency: "EUR" }] } };
    const sql = vi.fn(async (strings: TemplateStringsArray) => strings.join("?").includes("FROM ad_connections") ? [row] : []) as unknown as Sql;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response(account)); vi.stubGlobal("fetch", fetcher);
    const env = { ADS_OPENAI_ENABLED: "true", TOKEN_ENCRYPTION_KEY: encryptionKey };
    const result = await callTool("openai_ads_get_account", { adAccountId: id }, owner, sql, env);
    expect(result.isError).not.toBe(true); expect(JSON.stringify(result)).toContain("Synthetic advertiser");
    expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({ Authorization: `Bearer ${key}` });
    expect((await callTool("openai_ads_get_account", { adAccountId: "adacct_foreign" }, owner, sql, env)).isError).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("normalizes CTR once, preserves nulls, EUR and Paris through the export pipeline", async () => {
    const call = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ rows: [{ readable_time: "2026-09-01", campaign_id: "cmpn_1", campaign_name: "Campaign", spend: 12.5, impressions: 1000, clicks: 40, ctr: 0.04, cpc: null }], truncated: false }));
    const result = await extractSourceReport(call, { source: "openai_ads", account_ids: [id], date_range: { start: "2026-09-01", end: "2026-09-01" }, metrics: ["spend", "ctr", "cpc"] }, id, "2026-09-01", { currency: "EUR", timezone: "Europe/Paris" });
    expect(result.rows[0]).toMatchObject({ source: "openai_ads", account_id: id, currency: "EUR", timezone: "Europe/Paris", date: "2026-09-01", spend: 12.5, ctr: 4, cpc: null });
    expect(call.mock.calls[0][0]).toBe("openai_ads_get_insights");
    expect(call.mock.calls[0][1]).toMatchObject({ level: "campaign", timeGranularity: "daily", maxRows: 10000 });
  });
  it("refuses truncated exports and mismatched entity dimensions", async () => {
    const q = reportSchema.parse({ source: "openai_ads", account_ids: [id], date_range: { start: "2026-09-01", end: "2026-09-01" } });
    await expect(extractSourceReport(async () => ({ rows: [], truncated: true }), q, id, "2026-09-01", {})).rejects.toMatchObject({ code: "INCOMPLETE_EXTRACTION" });
    expect(() => validateReportFields({ ...q, level: "ad" })).toThrow("At ad level");
    expect(() => validateReportFields({ ...q, account_ids: ["123"] })).toThrow("adacct_");
  });
});
