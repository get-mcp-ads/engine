import { afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, verify } from "node:crypto";
import { AppleAdsClient, appleClientSecret, appleTokens } from "@get-mcp-ads/db/apple-ads";
import { allTools, collect } from "../src/registry";
import { accountCheck, callTool, listTools } from "../src/gateway";
import { validateAppleReport } from "../src/sources/apple_ads/tools";
import type { BoundAccount } from "../src/types";
import type { Sql } from "../src/db";

const token = "secret-test-token-never-log";
const account = "24000001";
const campaign = { id: 11, adAccountId: Number(account), name: "Test", status: "PAUSED", dailyBudget: { value: { amount: "1.00", currency: "EUR" } } };
const response = (result: unknown, pagination?: unknown) => Response.json({ result, ...(pagination ? { pagination } : {}) });
const tool = (name: string) => collect("apple_ads", { accessToken: token }).find(t => t.name === `apple_ads_${name}`)!;
const data = (result: any) => JSON.parse(result.content[0].text);
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const signing = { clientId: "SEARCHADS.test", teamId: "SEARCHADS.team", keyId: "key", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Apple third-party OAuth", () => {
  it("signs a valid ES256 assertion bound to Apple, client, issuer and a five-minute expiry", async () => {
    const jwt = await appleClientSecret(signing, 1000);
    const [header, payload, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: "key" });
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({ iss: "SEARCHADS.team", sub: "SEARCHADS.test", aud: "https://appleid.apple.com", iat: 1000, exp: 1300 });
    expect(verify("SHA256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
  });
  it("uses distinct code-exchange and refresh endpoints from the service-provider guide", async () => {
    const fetcher = vi.fn(async () => Response.json({ access_token: token, refresh_token: "refresh", expires_in: 3600 })); vi.stubGlobal("fetch", fetcher);
    await appleTokens(signing, { code: "once", redirectUri: "https://app.example.com/oauth/apple_ads/callback" });
    await appleTokens(signing, { refreshToken: "refresh" });
    expect(fetcher.mock.calls[0][0]).toBe("https://appleid.apple.com/auth/oauth2/token");
    expect(fetcher.mock.calls[1][0]).toBe("https://appleid.apple.com/auth/token");
    const codeBody = fetcher.mock.calls[0][1].body as URLSearchParams;
    expect(codeBody.get("redirect_uri")).toBe("https://app.example.com/oauth/apple_ads/callback");
    expect(codeBody.get("scope")).toBeNull();
    expect((fetcher.mock.calls[1][1].body as URLSearchParams).get("grant_type")).toBe("refresh_token");
  });
  it("does not retry a code or leak provider error bodies", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: "invalid_grant", error_description: token }, { status: 400 })); vi.stubGlobal("fetch", fetcher);
    await expect(appleTokens(signing, { code: token, redirectUri: "https://example.com/callback" })).rejects.toThrow("INVALID_GRANT");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("Apple native API and mutation boundaries", () => {
  it("rejects foreign URLs and uses the v1 adAccountId context", async () => {
    const fetcher = vi.fn(async () => response(campaign)); vi.stubGlobal("fetch", fetcher);
    const api = new AppleAdsClient(token);
    await expect(api.request("//attacker.test", account)).rejects.toThrow("Invalid");
    await api.request("/campaigns/11", account);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]).toMatchObject(["https://api.ads.apple.com/v1/campaigns/11", { headers: { "X-AP-Context": `adAccountId=${account}` }, redirect: "manual" }]);
  });
  it.each([401, 403, 429, 500])("redacts HTTP %s bodies and never retries writes", async status => {
    const fetcher = vi.fn().mockResolvedValue(new Response(token, { status })); vi.stubGlobal("fetch", fetcher);
    const error = await new AppleAdsClient(token).request("/campaigns", account, {}, "POST", true).catch(e => e);
    expect(error.message).not.toContain(token);
    expect(error.uncertain).toBe(status >= 500);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("flags a timed-out creation as uncertain without replay", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("network")); vi.stubGlobal("fetch", fetcher);
    await expect(new AppleAdsClient(token).request("/campaigns", account, {}, "POST", true)).rejects.toThrow("may have completed");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])("refuses a foreign parent before any mutation, confirm=%s", async confirm => {
    const fetcher = vi.fn().mockResolvedValue(response({ ...campaign, adAccountId: 999 })); vi.stubGlobal("fetch", fetcher);
    await expect(tool("create_adgroup").handler({ adAccountId: account, campaignId: "11", name: "Test", bid: { amount: "1", currency: "EUR" }, confirm })).rejects.toThrow("does not belong");
    expect(fetcher.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
  });
  it("previews creation without a write and forces PAUSED when confirmed", async () => {
    const fetcher = vi.fn(async () => response({ id: Number(account), currency: "EUR" })); vi.stubGlobal("fetch", fetcher);
    const args = { adAccountId: account, name: "Test", adamId: "123", dailyBudget: { amount: "1.00", currency: "EUR" }, countries: ["FR"] };
    expect(data(await tool("create_campaign").handler(args))).toMatchObject({ applied: false, preview: { status: "PAUSED" } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await tool("create_campaign").handler({ ...args, confirm: true });
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({ status: "PAUSED", dailyBudget: { value: args.dailyBudget } });
    await expect(tool("create_campaign").handler({ ...args, status: "ENABLED" })).rejects.toThrow();
  });
  it("binds confirmation to resource state and exact requested change", async () => {
    const fetcher = vi.fn(async () => response(campaign)); vi.stubGlobal("fetch", fetcher);
    const args = { adAccountId: account, entityId: "11", name: "Renamed" };
    const preview = data(await tool("update_campaign").handler(args));
    await expect(tool("update_campaign").handler({ ...args, name: "Changed", confirm: true, expectedSnapshot: preview.expectedSnapshot })).rejects.toThrow("stale");
    expect(fetcher.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
    expect(data(await tool("update_campaign").handler({ ...args, confirm: true, expectedSnapshot: preview.expectedSnapshot })).applied).toBe(true);
    expect(fetcher.mock.calls.filter(([, init]) => init.method === "PUT")).toHaveLength(1);
  });
  it("creates an ad account only in the anchor organization, without a context header", async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith("/me") ? response({ orgId: 42 }) : url.endsWith("/acls") ? response({ acls: [{ adAccount: { id: Number(account), orgId: 42, name: "GetMCPAds" }, roles: ["Admin"] }] }) : response({ id: 999 })); vi.stubGlobal("fetch", fetcher);
    await tool("create_account").handler({ adAccountId: account, name: "Test account", confirm: true });
    const last = (fetcher.mock.calls as any[]).at(-1);
    expect(last[0]).toBe("https://api.ads.apple.com/v1/ad-accounts");
    expect(last[1].headers["X-AP-Context"]).toBeUndefined();
    expect(JSON.parse(last[1].body)).toEqual({ name: "Test account", productFeatures: ["APPSTORE_APP_MANUAL"] });
  });
  it("rejects cross-organization account creation", async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith("/me") ? response({ orgId: 42 }) : response({ acls: [{ adAccount: { id: Number(account), orgId: 99 }, roles: ["Admin"] }] })); vi.stubGlobal("fetch", fetcher);
    await expect(tool("create_account").handler({ adAccountId: account, name: "Test", confirm: true })).rejects.toThrow("anchor");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("preserves native report currency, attribution metrics, grand totals and pagination", async () => {
    const native = { rows: [{ metadata: { campaignId: 11 }, totalMetrics: { localSpend: { amount: "1.25", currency: "EUR" }, tapInstalls: 1, viewInstalls: 2 } }], summary: { grandTotal: { localSpend: { amount: "9.99", currency: "EUR" } } } };
    const pagination = { totalResults: 10, startIndex: 0, itemsPerPage: 1 };
    const fetcher = vi.fn().mockResolvedValueOnce(response(campaign)).mockResolvedValueOnce(response(native, pagination)); vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("get_report").handler({ adAccountId: account, campaignIds: ["11"], startDate: "2025-01-01", endDate: "2025-01-31", limit: 1 }));
    expect(result.result).toEqual(native); expect(result.pagination).toEqual(pagination);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ filters: [{ field: "id", operator: "IN", value: ["11"] }], timeRange: { timeZone: "ORTZ" }, options: { includeRows: ["GRAND_TOTAL"] } });
  });
  it.each(["adgroups", "ads", "keywords", "searchterms"])("uses a scalar campaign parent for %s and rejects multiple campaigns before HTTP", async level => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(campaign)).mockResolvedValueOnce(response({ rows: [] })); vi.stubGlobal("fetch", fetcher);
    const args = { adAccountId: account, campaignIds: ["11"], level, startDate: "2026-01-01", endDate: "2026-09-15" };
    await tool("get_report").handler(args);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).filters).toEqual([{ field: "campaignId", operator: "EQUALS", value: "11" }]);
    fetcher.mockClear();
    await expect(tool("get_report").handler({ ...args, campaignIds: ["11", "12"] })).rejects.toThrow("exactly one campaignId");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("exposes validation codes and paths without echoing provider messages or values", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: { code: "VALIDATION_ERROR", message: token, details: [
      { code: "INVALID_FIELD_ATTRIBUTE", message: token, info: { fields: ["filters[0].field", token], invalidFields: [token] } },
      { code: token, info: { field: token } },
      { code: "INVALID_VALUE_FIELD", info: { field: "timeRange.granularity" } },
    ] } }, { status: 400 })));
    const error = await new AppleAdsClient(token).request("/reports/apps/campaigns/query", account, {}).catch(e => e);
    expect(error.message).toContain("VALIDATION_ERROR");
    expect(error.message).toContain("INVALID_FIELD_ATTRIBUTE at filters[0].field");
    expect(error.message).toContain("INVALID_VALUE_FIELD at timeRange.granularity");
    expect(error.message).not.toContain(token);
  });
  it("accepts live-verified historical granularity and rejects invalid ranges", () => {
    const now = Date.parse("2026-09-15");
    for (const granularity of ["DAILY", "WEEKLY", "MONTHLY"]) expect(() => validateAppleReport({ startDate: "2026-01-01", endDate: "2026-09-15", granularity }, now)).not.toThrow();
    expect(() => validateAppleReport({ startDate: "2026-03-01", endDate: "2026-03-31", granularity: "DAILY" }, now)).not.toThrow();
    expect(() => validateAppleReport({ startDate: "2026-09-16", endDate: "2026-09-15" }, now)).toThrow("ordered date");
    expect(() => validateAppleReport({ startDate: "2026-09-15", endDate: "2026-09-16" }, now)).toThrow("ordered date");
    expect(() => validateAppleReport({ startDate: "2026-09-01", endDate: "2026-09-02", level: "searchterms", timeZone: "UTC" }, now)).toThrow("ORTZ");
    expect(() => validateAppleReport({ startDate: "2025-01-01", endDate: "2025-01-31" }, now)).not.toThrow();
  });
});

describe("Apple gateway isolation and plans", () => {
  const connection = { platform: "apple_ads", account_ids: [account], encrypted_access_token: "x", encrypted_refresh_token: null, metadata: null };
  const sql = vi.fn(async (strings: TemplateStringsArray) => strings.join("").includes("FROM ad_connections") ? [connection] : []) as unknown as Sql;
  const owner: BoundAccount = { orgId: "org-test", clerkUserId: "user-test", plan: "free", orgCreatedAt: "2026-01-01", dev: false };
  it("treats account IDs exactly and rejects an unselected account", () => {
    expect(accountCheck("apple_ads", connection, { adAccountId: account })).toBeNull();
    expect(accountCheck("apple_ads", connection, { adAccountId: "24-000001" })).toContain("not among");
    expect(accountCheck("apple_ads", connection, { adAccountId: "999" })).toContain("not among");
  });
  it("marks all mutations as writes and keeps them off the starter list", async () => {
    const writes = allTools().filter(t => t.platform === "apple_ads" && t.write);
    expect(writes).toHaveLength(11);
    const listed = await listTools(sql, owner, "apple_ads");
    expect(listed.some(t => writes.some(w => w.name === t.name))).toBe(false);
  });
});
