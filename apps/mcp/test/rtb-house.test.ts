import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeRtbBasicCredentials, RtbHouseClient } from "@get-mcp-ads/db/rtbhouse";
import { decryptToken as nodeDecrypt, encryptToken as nodeEncrypt } from "@get-mcp-ads/db/crypto";
import { decryptToken, encryptToken } from "../src/crypto";
import { configFor } from "../src/credentials";
import { allTools, collect } from "../src/registry";
import { accountCheck, callTool, listTools } from "../src/gateway";
import type { BoundAccount, Sql } from "../src/types";

const token = "test-token-do-not-log";
const advertiser = { hash: "advA", name: "Advertiser A", status: "PAUSED", currency: "EUR" };
const campaign = { hash: "campaignA", name: "Campaign A", status: "PAUSED", isEditable: true };
const owner: BoundAccount = { orgId: "org-a", clerkUserId: "user-a", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: false };
const response = (data: unknown) => Response.json({ status: "ok", data });
function tool(name: string) { return collect("rtb_house", { accessToken: token }).find(t => t.name === name)!; }
function data(result: unknown) { return JSON.parse((result as { content: { text: string }[] }).content[0].text); }
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("RTB House native reads and writes", () => {
  it("returns supported monthly metrics, calculates disabled ratios and identifies unavailable visits", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response({ ...advertiser, features: { enabled: ["SHOW_CAMPAIGN_COST_COLUMN", "SHOW_IMPS_COUNT_COLUMN", "SHOW_CLICKS_COUNT_COLUMN", "SHOW_CONVERSIONS_COUNT_COLUMN"] } }))
      .mockResolvedValueOnce(response([{month:"2026-06",campaignCost:100,impsCount:10000,clicksCount:200,conversionsCount:4}]));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("rtb_house_get_insights").handler({advertiserId:"advA",dayFrom:"2026-06-01",dayTo:"2026-08-31",groupBy:["month"],metrics:["campaignCost","ecpc","ecpm","ecpa","visitsCount","cpvisit"],countConvention:"ATTRIBUTED"}));
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("metrics")).toBe("campaignCost-clicksCount-impsCount-conversionsCount");
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("countConvention")).toBe("ATTRIBUTED");
    expect(result).toMatchObject({rows:[{month:"2026-06",campaignCost:100,ecpc:0.5,ecpm:10,ecpa:25}],partial:true,unavailableMetrics:["visitsCount","cpvisit"],calculatedMetrics:{ecpc:"campaignCost / clicksCount",ecpm:"1000 * campaignCost / impsCount",ecpa:"campaignCost / conversionsCount"}});
    expect(result.rows[0]).not.toHaveProperty("clicksCount");
    expect(result.rows[0]).not.toHaveProperty("visitsCount");
  });
  it("omits irrelevant attribution and returns null for a ratio with zero or missing denominator", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response({ ...advertiser, features: { enabled: ["SHOW_CAMPAIGN_COST_COLUMN", "SHOW_CLICKS_COUNT_COLUMN"] } }))
      .mockResolvedValueOnce(response([{day:"2026-06-01",campaignCost:10,clicksCount:0},{day:"2026-06-02",campaignCost:5}]));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("rtb_house_get_insights").handler({advertiserId:"advA",dayFrom:"2026-06-01",dayTo:"2026-06-02",metrics:["ecpc"],countConvention:"POST_VIEW"}));
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.has("countConvention")).toBe(false);
    expect(result).toMatchObject({countConvention:null,requestedCountConvention:"POST_VIEW",rows:[{day:"2026-06-01",ecpc:null},{day:"2026-06-02",ecpc:null}]});
  });
  it("does not derive from unavailable inputs or send an empty metrics query", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response({ ...advertiser, features: { enabled: ["SHOW_CLICKS_COUNT_COLUMN"] } }));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("rtb_house_get_insights").handler({advertiserId:"advA",dayFrom:"2026-06-01",dayTo:"2026-06-02",metrics:["ecpc","visitsCount"]}));
    expect(result).toMatchObject({partial:true,unavailableMetrics:["ecpc","visitsCount"],rows:[],calculatedMetrics:{}});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("authenticates the preview, confirmed write and verification with encrypted-login credentials", async () => {
    const credential = encodeRtbBasicCredentials("client@example.com", " secret:\u00e9 ");
    const fetcher = vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response({})).mockResolvedValueOnce(response({ ...advertiser, status: "ACTIVE" }));
    vi.stubGlobal("fetch", fetcher);
    const write = collect("rtb_house", { accessToken: credential }).find(t => t.name === "rtb_house_update_advertiser_status")!;
    const result = data(await write.handler({ advertiserId: "advA", status: "ACTIVE", expectedStatus: "PAUSED", confirm: true }));
    expect(result).toMatchObject({ applied: true, verified: true });
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, init] of fetcher.mock.calls) expect(init.headers.Authorization).toBe(`Basic ${Buffer.from("client@example.com: secret:\u00e9 ").toString("base64")}`);
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("rejects malformed saved login data without sending it to RTB House", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(new RtbHouseClient("rtb-basic-v1:broken-secret").advertisers()).rejects.toThrow("saved credentials could not be read");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("previews advertiser-wide impact without any PUT", async () => {
    const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) => response(advertiser)); vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("rtb_house_update_advertiser_status").handler({ advertiserId: "advA", status: "ACTIVE" }));
    expect(result).toMatchObject({ applied: false, change: { currentStatus: "PAUSED", scope: "All campaigns of this advertiser", activationMaySpend: true } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[1]?.method).not.toBe("PUT");
  });
  it.each([false, true])("rejects a foreign campaign, confirm=%s", async confirm => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response([campaign]));
    vi.stubGlobal("fetch", fetcher);
    await expect(tool("rtb_house_update_campaign_status").handler({ advertiserId: "advA", campaignId: "foreign", status: "ACTIVE", expectedStatus: "PAUSED", confirm })).rejects.toThrow("does not belong");
    expect(fetcher.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
  });
  it.each([undefined, "ACTIVE"])("rejects missing or stale expectedStatus=%s", async expectedStatus => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response([campaign])); vi.stubGlobal("fetch", fetcher);
    await expect(tool("rtb_house_update_campaign_status").handler({ advertiserId: "advA", campaignId: "campaignA", status: "ACTIVE", expectedStatus, confirm: true })).rejects.toThrow("expected status");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("refuses non-editable campaigns", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response([{ ...campaign, isEditable: false }])));
    await expect(tool("rtb_house_update_campaign_status").handler({ advertiserId: "advA", campaignId: "campaignA", status: "ACTIVE", expectedStatus: "PAUSED", confirm: true })).rejects.toThrow("not editable");
  });
  it("sends the native boolean status body and verifies the result", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response([campaign])).mockResolvedValueOnce(response({})).mockResolvedValueOnce(response([{ ...campaign, status: "ACTIVE" }]));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("rtb_house_update_campaign_status").handler({ advertiserId: "advA", campaignId: "campaignA", status: "ACTIVE", expectedStatus: "PAUSED", confirm: true }));
    expect(String(fetcher.mock.calls[2][0])).toBe("https://api.panel.rtbhouse.com/v5/advertisers/advA/campaigns/campaignA/status");
    expect(fetcher.mock.calls[2][1]).toMatchObject({ method: "PUT", body: '{"isActive":true}' });
    expect(result).toMatchObject({ applied: true, verified: true, observedStatus: "ACTIVE" });
  });
  it("does not replay an acknowledged PUT if verification fails", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response({})).mockRejectedValueOnce(new Error("network"));
    vi.stubGlobal("fetch", fetcher);
    expect(data(await tool("rtb_house_update_advertiser_status").handler({ advertiserId: "advA", status: "ACTIVE", expectedStatus: "PAUSED", confirm: true }))).toMatchObject({ applied: true, verified: false });
    expect(fetcher.mock.calls.filter(([, init]) => init.method === "PUT")).toHaveLength(1);
  });
  it("preserves attribution, currency, offset and truncation in reports", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response([{ conversionsCount: 5 }, { conversionsCount: 7 }])); vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("rtb_house_get_insights").handler({ advertiserId: "advA", dayFrom: "2026-08-01", dayTo: "2026-08-31", metrics: ["conversionsCount"], countConvention: "POST_VIEW", utcOffsetHours: 2, limit: 1 }));
    expect(result).toMatchObject({ currency: "EUR", countConvention: "POST_VIEW", utcOffsetHours: 2, totalRows: 2, truncated: true, rows: [{ conversionsCount: 5 }] });
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("countConvention")).toBe("POST_VIEW");
  });
  it("rejects missing attribution and impossible dates before HTTP", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(tool("rtb_house_get_insights").handler({ advertiserId: "advA", dayFrom: "2026-08-01", dayTo: "2026-08-31", metrics: ["roas"] })).rejects.toThrow("countConvention");
    await expect(tool("rtb_house_get_insights").handler({ advertiserId: "advA", dayFrom: "2026-02-30", dayTo: "2026-03-01" })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("omits the default UTC offset as required by the live API", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(advertiser)).mockResolvedValueOnce(response([])); vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("rtb_house_get_insights").handler({ advertiserId: "advA", dayFrom: "2026-08-01", dayTo: "2026-08-02" }));
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.has("utcOffsetHours")).toBe(false);
    expect(result.utcOffsetHours).toBe(0);
  });
  it("never includes provider error bodies or tokens in errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(token, { status: 403 })));
    await expect(new RtbHouseClient(token).advertisers()).rejects.toThrow("permission");
    await expect(new RtbHouseClient(token).advertisers()).rejects.not.toThrow(token);
  });
});

describe("RTB House gateway isolation and plan controls", () => {
  const connection = { platform: "rtb_house", account_ids: ["advA"], encrypted_access_token: "x", encrypted_refresh_token: null, metadata: null };
  const sql = vi.fn(async (strings: TemplateStringsArray) => strings.join("").includes("FROM ad_connections") ? [connection] : []) as unknown as Sql;
  it("does not expose database error payloads while loading credentials", async () => {
    const failingSql = vi.fn().mockRejectedValue(new Error(`query failed: ${token}`)) as unknown as Sql;
    await expect(configFor("rtb_house", connection, {}, { advertiserId: "advA" }, "org-a", failingSql)).rejects.toThrow("credentials could not be loaded");
    await expect(configFor("rtb_house", connection, {}, { advertiserId: "advA" }, "org-a", failingSql)).rejects.not.toThrow(token);
  });
  it("marks exactly both status operations as writes", () => {
    expect(allTools().filter(t => t.platform === "rtb_house" && t.write).map(t => t.name).sort()).toEqual(["rtb_house_update_advertiser_status", "rtb_house_update_campaign_status"]);
  });
  it("treats hashes as exact identifiers", () => {
    expect(accountCheck("rtb_house", connection, { advertiserId: "advA" })).toBeNull();
    for (const advertiserId of ["adva", "adv-A", "foreign"]) expect(accountCheck("rtb_house", connection, { advertiserId })).toContain("not among");
  });
  it("refuses foreign advertisers and wrong dedicated endpoints before HTTP", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const denied = await callTool("rtb_house_get_advertiser", { advertiserId: "foreign" }, owner, sql, {});
    expect(denied.isError).toBe(true);
    const wrong = await callTool("rtb_house_get_advertiser", { advertiserId: "advA" }, owner, sql, {}, "meta_ads");
    expect(wrong.isError).toBe(true); expect(fetcher).not.toHaveBeenCalled();
  });
  it("round-trips encryption across Next.js and Worker runtimes", async () => {
    const key = "ab".repeat(32);
    expect(await decryptToken(nodeEncrypt(token, key), key)).toBe(token);
    expect(nodeDecrypt(await encryptToken(token, key), key)).toBe(token);
  });
});
