import { afterEach, describe, expect, it, vi } from "vitest";
import { gzipSync } from "node:zlib";
import { AmazonAdsClient, refreshAmazonToken } from "@get-mcp-ads/db/amazon-ads";
import { collect, allTools } from "../src/registry";
import { accountCheck, callTool, listTools } from "../src/gateway";
import { downloadReport } from "../src/sources/amazon_ads/tools";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";
const config = { accessToken: "private-access", clientId: "client", allowedAccountIds: ["EU:123"], jobSigningKey: "a".repeat(64), orgId: "org-a", profiles: { "EU:123": { currency: "EUR", timezone: "Europe/Paris" } } };
const tool = (name: string, overrides = {}) => collect("amazon_ads", { ...config, ...overrides }).find(t => t.name === `amazon_ads_${name}`)!;
const data = (result: any) => JSON.parse(result.content[0].text);
const reply = (value: unknown, status = 200) => Response.json(value, { status });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("Amazon regional API", () => {
  it("discovers each region and keeps region-qualified profile IDs", async () => {
    const fetcher = vi.fn(async () => reply([{ profileId: 123, currencyCode: "EUR", countryCode: "FR", timezone: "Europe/Paris", accountInfo: { name: "Advertiser" } }])); vi.stubGlobal("fetch", fetcher);
    expect((await new AmazonAdsClient("access", "client").profiles()).map(p => p.id)).toEqual(["NA:123", "EU:123", "FE:123"]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("rejects partial discovery on a regional failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async url => String(url).includes("-eu.") ? reply({}, 403) : reply([])));
    await expect(new AmazonAdsClient("access", "client").profiles()).rejects.toThrow("403");
  });
  it("sends the exact scope to a fixed host and preserves pagination", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ campaigns: [{ campaignId: "7" }], nextToken: "next" })); vi.stubGlobal("fetch", fetcher);
    expect(data(await tool("get_campaigns").handler({ accountId: "EU:123", nextToken: "previous" }))).toMatchObject({ partial: true, nextToken: "next" });
    expect(fetcher.mock.calls[0]).toMatchObject(["https://advertising-api-eu.amazon.com/sp/campaigns/list", { method: "POST", redirect: "manual", headers: { "Amazon-Advertising-API-Scope": "123", "Amazon-Advertising-API-ClientId": "client", accept: "application/vnd.spCampaign.v3+json" } }]);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ nextToken: "previous", stateFilter: { include: ["ENABLED", "PAUSED", "ARCHIVED"] } });
  });
  it("rejects unselected profiles and extra arguments before HTTP", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    for (const accountId of ["NA:123", "EU:456", "EU:0123", "EU:../123"]) await expect(tool("get_campaigns").handler({ accountId })).rejects.toThrow();
    await expect(tool("get_campaigns").handler({ accountId: "EU:123", profileId: "456" })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects redirects and sanitizes provider/network failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(config.accessToken, { status: 302, headers: { location: "https://evil.example" } })));
    await expect(tool("get_profile").handler({ accountId: "EU:123" })).rejects.toThrow("302");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error(config.accessToken); }));
    await expect(tool("get_profile").handler({ accountId: "EU:123" })).rejects.not.toThrow(config.accessToken);
  });
  it("retains the refresh token when LWA omits it", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ access_token: "new", expires_in: 3600 })); vi.stubGlobal("fetch", fetcher);
    expect(await refreshAmazonToken("client", "secret", "refresh")).toMatchObject({ accessToken: "new", refreshToken: "refresh" });
    expect(fetcher.mock.calls[0][0]).toBe("https://api.amazon.com/auth/o2/token");
  });
});
describe("Amazon reports", () => {
  const args = { accountId: "EU:123", startDate: "2026-09-01", endDate: "2026-09-03", attributionDays: "7" };
  it("creates a bound job, polls once and downloads without credentials", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(reply({ reportId: "job-1" })).mockResolvedValueOnce(reply({ status: "PENDING" })).mockResolvedValueOnce(reply({ status: "COMPLETED", url: "https://reports.s3.eu-west-1.amazonaws.com/file?signature=private" })).mockResolvedValueOnce(new Response(gzipSync(JSON.stringify([{ cost: 12.5, sales7d: 100 }, { cost: 20 }]))));
    vi.stubGlobal("fetch", fetcher);
    const job = data(await tool("create_report").handler(args));
    expect(job.jobToken).not.toContain("job-1");
    expect(JSON.parse(fetcher.mock.calls[0][1].body).configuration).toMatchObject({ reportTypeId: "spCampaigns", groupBy: ["campaign"], columns: expect.arrayContaining(["sales7d", "purchases7d"]) });
    expect(data(await tool("get_report").handler({ accountId: "EU:123", jobToken: job.jobToken })).status).toBe("PENDING");
    expect(fetcher).toHaveBeenCalledTimes(2);
    const report = data(await tool("get_report").handler({ accountId: "EU:123", jobToken: job.jobToken, limit: 1 }));
    expect(report).toMatchObject({ rows: [{ cost: 12.5, sales7d: 100 }], partial: true, nextOffset: 1, attributionDays: "7", currency: "EUR", timezone: "Europe/Paris" });
    expect(fetcher.mock.calls[3][1]).not.toHaveProperty("headers"); expect(JSON.stringify(report)).not.toContain("signature");
  });
  it("rejects cross-tenant/profile and tampered report tokens", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ reportId: "job-1" })); vi.stubGlobal("fetch", fetcher);
    const { jobToken } = data(await tool("create_report").handler(args)); fetcher.mockClear();
    await expect(tool("get_report", { orgId: "org-b" }).handler({ accountId: "EU:123", jobToken })).rejects.toThrow("workspace/profile");
    await expect(tool("get_report", { allowedAccountIds: ["EU:456"] }).handler({ accountId: "EU:456", jobToken })).rejects.toThrow("workspace/profile");
    await expect(tool("get_report").handler({ accountId: "EU:123", jobToken: jobToken + "tamper" })).rejects.toThrow("Invalid");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects invalid ranges and download hosts before HTTP", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    for (const endDate of ["2026-08-31", "2026-10-02", "2026-02-30"]) await expect(tool("create_report").handler({ ...args, endDate })).rejects.toThrow();
    for (const url of ["http://reports.s3.amazonaws.com/f", "https://127.0.0.1/f", "https://reports.s3.amazonaws.com.evil.org/f", "https://user@reports.s3.amazonaws.com/f"]) await expect(downloadReport(url)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects redirected downloads and missing report IDs", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302 })));
    await expect(downloadReport("https://reports.s3.amazonaws.com/f")).rejects.toThrow("download failed");
    vi.stubGlobal("fetch", vi.fn(async () => reply({})));
    await expect(tool("create_report").handler(args)).rejects.toThrow("invalid report ID");
  });
});
describe("Amazon writes", () => {
  const args = { accountId: "EU:123", campaignId: "7", status: "PAUSED" };
  const current = { campaigns: [{ campaignId: "7", name: "Test", state: "ENABLED" }] };
  it("previews only and refuses stale confirmation", async () => {
    const fetcher = vi.fn().mockImplementation(async () => reply(current)); vi.stubGlobal("fetch", fetcher);
    expect(data(await tool("update_campaign_status").handler(args))).toMatchObject({ applied: false, change: { currentStatus: "ENABLED" } });
    await expect(tool("update_campaign_status").handler({ ...args, confirm: true, expectedStatus: "PAUSED" })).rejects.toThrow("stale");
    expect(fetcher.mock.calls.every(call => call[1].method === "POST")).toBe(true);
  });
  it("treats 207 item errors as failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(current)).mockResolvedValueOnce(reply({ campaigns: { error: [{ code: "FORBIDDEN" }], success: [] } }, 207)));
    const result = await tool("update_campaign_status").handler({ ...args, confirm: true, expectedStatus: "ENABLED" });
    expect(result).toHaveProperty("isError", true); expect(data(result).applied).toBe(false);
  });
  it("writes once and verifies readback", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(reply(current)).mockResolvedValueOnce(reply({ campaigns: { success: [{ campaignId: "7" }], error: [] } }, 207)).mockResolvedValueOnce(reply({ campaigns: [{ campaignId: "7", state: "PAUSED" }] })); vi.stubGlobal("fetch", fetcher);
    expect(data(await tool("update_campaign_status").handler({ ...args, confirm: true, expectedStatus: "ENABLED" }))).toMatchObject({ applied: true, verified: true });
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ campaigns: [{ campaignId: "7", state: "PAUSED" }] });
  });
  it("rejects foreign campaigns", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ campaigns: [{ campaignId: "8" }] })));
    await expect(tool("update_campaign_status").handler(args)).rejects.toThrow("not accessible");
  });
});
describe("Amazon gateway", () => {
  const owner: BoundAccount = { orgId: "org-a", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: false };
  const connection = { platform: "amazon_ads", account_ids: ["EU:123"], encrypted_access_token: "x", encrypted_refresh_token: null, metadata: null };
  const sql = vi.fn(async (s: TemplateStringsArray) => s.join("").includes("FROM ad_connections") ? [connection] : []) as unknown as Sql;
  it("fails closed while disabled", async () => {
    expect((await listTools(sql, owner)).some(t => t.name.startsWith("amazon_ads_"))).toBe(false);
    expect(JSON.stringify(await callTool("amazon_ads_get_profile", { accountId: "EU:123" }, owner, sql, {}))).toContain("not enabled");
  });
  it("requires exact accounts and hides writes on Free", async () => {
    expect(accountCheck("amazon_ads", connection, { accountId: "EU:123" })).toBeNull();
    expect(accountCheck("amazon_ads", connection, { accountId: "EU:1-23" })).not.toBeNull();
    expect(accountCheck("amazon_ads", connection, { accountId: "NA:123" })).not.toBeNull();
    const free = await listTools(sql, { ...owner, plan: "free" }, undefined, { ADS_AMAZON_MCP_ENABLED: "true" });
    expect(free.some(t => t.name === "amazon_ads_get_profile")).toBe(false);
    const capabilities = data(await callTool("get_capabilities", { platform: "amazon_ads" }, { ...owner, plan: "free" }, sql, { ADS_AMAZON_MCP_ENABLED: "true" }));
    expect(capabilities.tools.find((t: any) => t.name === "amazon_ads_get_profile").available).toBe(true);
    expect(free.some(t => t.name === "amazon_ads_update_campaign_status")).toBe(false);
    expect(allTools().find(t => t.name === "amazon_ads_update_campaign_status")?.write).toBe(true);
    expect(allTools().find(t => t.name === "amazon_ads_create_report")?.write).toBe(false);
  });
});
