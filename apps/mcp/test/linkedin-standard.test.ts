import { afterEach, describe, expect, it, vi } from "vitest";
import { LinkedInAdsApi } from "../src/sources/linkedin_ads/native";
import { collect } from "../src/registry";
import { refreshLinkedInToken } from "@get-mcp-ads/db/linkedin-tokens";
import { renewLinkedInViaWeb } from "../src/linkedin-token-refresh";
import { encryptToken } from "../src/crypto";
import { createHmac } from "node:crypto";
const config = { accessToken: "private-token", allowedAccountIds: ["1"], jobSigningKey: "af".repeat(32), scope: "r_ads,r_ads_reporting,rw_ads,w_organization_social" };
const json = (value: unknown, status = 200) => Response.json(value, { status });
async function call(name: string, args: any, options = config) {
  const result: any = await collect("linkedin_ads", options).find(tool => tool.name === name)!.handler(args);
  return { result, data: JSON.parse(result.content[0].text) };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
describe("LinkedIn Standard account writes", () => {
  it("previews a real account without any mutation", async () => {
    const fetcher = vi.fn(async () => json({ id: 1, test: false })); vi.stubGlobal("fetch", fetcher);
    const { result, data } = await call("linkedin_create_campaign_group", { adAccountId: "1", name: "Draft", runSchedule: { start: 2000000000000 } });
    expect(result.isError).toBeUndefined(); expect(data.applied).toBe(false);
    expect(fetcher.mock.calls.every((call: any[]) => call[1].method === "GET")).toBe(true);
  });
  it("refuses a read-only OAuth grant before a provider call", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const { result, data } = await call("linkedin_create_campaign_group", { adAccountId: "1", name: "Draft", runSchedule: { start: 2000000000000 }, confirm: true }, { ...config, scope: "r_ads,r_ads_reporting" });
    expect(result.isError).toBe(true); expect(data.error).toContain("rw_ads"); expect(fetcher).not.toHaveBeenCalled();
  });
  it("refuses a production parent belonging to another account", async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith("/adAccounts/1") ? json({ id: 1, test: false }) : json({ account: "urn:li:sponsoredAccount:2" }));
    vi.stubGlobal("fetch", fetcher);
    const result = await new LinkedInAdsApi("private-token").create("1", "adCampaigns", { account: "urn:li:sponsoredAccount:1", status: "DRAFT", campaignGroup: "urn:li:sponsoredCampaignGroup:9" }).catch(error => error);
    expect(result.message).toBe("object_account_mismatch");
    expect(fetcher.mock.calls.every((call: any[]) => call[1].method === "GET")).toBe(true);
  });
  it.each(["CANCELED", "REMOVED", "PENDING_DELETION"])("refuses %s accounts before mutation", async status => {
    const fetcher = vi.fn(async () => json({ id: 1, test: false, status })); vi.stubGlobal("fetch", fetcher);
    await expect(new LinkedInAdsApi("private-token").create("1", "adCampaignGroups", { account: "urn:li:sponsoredAccount:1", status: "DRAFT" })).rejects.toThrow("account_unavailable_for_writes");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("refuses a mismatched account returned by LinkedIn", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: 2, test: false })));
    await expect(new LinkedInAdsApi("private-token").requireWriteAccount("1")).rejects.toThrow("account_mismatch");
  });
  it("does not retry a provider permission refusal on a confirmed write", async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => init.method === "GET" ? json({ id: 1, test: false }) : json({ message: "Not enough permissions" }, 403));
    vi.stubGlobal("fetch", fetcher);
    const { result, data } = await call("linkedin_create_campaign_group", { adAccountId: "1", name: "Draft", runSchedule: { start: 2000000000000 }, confirm: true });
    expect(result.isError).toBe(true); expect(data.outcome).toBe("verify_before_retry");
    expect(fetcher.mock.calls.filter((call: any[]) => call[1].method === "POST")).toHaveLength(1);
  });
});
describe("LinkedIn renewable authorization", () => {
  it("renews using the pinned HTTPS endpoint and preserves the remaining refresh TTL", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-13T12:00:00Z"));
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://www.linkedin.com/oauth/v2/accessToken"); expect(init.redirect).toBe("manual");
      expect(Object.fromEntries((init.body as URLSearchParams).entries())).toEqual({ grant_type: "refresh_token", client_id: "client", client_secret: "secret", refresh_token: "old-refresh" });
      return json({ access_token: "new-access", refresh_token: "same-refresh", expires_in: 3600, refresh_token_expires_in: 7200, scope: "r_ads,rw_ads" });
    }); vi.stubGlobal("fetch", fetcher);
    expect(await refreshLinkedInToken("client", "secret", "old-refresh")).toMatchObject({ accessToken: "new-access", refreshToken: "same-refresh", expiresAt: "2026-10-13T13:00:00.000Z", refreshExpiresAt: "2026-10-13T14:00:00.000Z" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([{ access_token: true, expires_in: 3600 }, { access_token: "new", expires_in: "3600" }, { access_token: "new", expires_in: 0 }, { access_token: "new", expires_in: 3600, refresh_token_expires_in: -1 }])("rejects invalid token responses", async payload => {
    vi.stubGlobal("fetch", vi.fn(async () => json(payload)));
    await expect(refreshLinkedInToken("client", "secret", "old-refresh")).rejects.toThrow("invalid renewal response");
  });
  it("does not expose provider error payloads or secrets", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "secret old-refresh access-token" }, 400)));
    await expect(refreshLinkedInToken("client", "secret", "old-refresh")).rejects.toThrow("HTTP 400");
    await expect(refreshLinkedInToken("client", "secret", "old-refresh")).rejects.not.toThrow("old-refresh");
  });
  it("delegates with a signed tenant-bound body and receives only ciphertext", async () => {
    const key = "af".repeat(32), encrypted = await encryptToken("fresh-access", key);
    const fetcher = vi.fn(async (url: URL, init: RequestInit) => {
      expect(url.href).toBe("https://app.example.com/api/internal/linkedin-token");
      const headers = init.headers as Record<string, string>;
      expect(JSON.parse(String(init.body))).toEqual({ orgId: "org", connectionId: "connection" });
      expect(headers["x-gma-signature"]).toBe(createHmac("sha256", Buffer.from(key, "hex")).update(`linkedin-token-refresh:v1:${headers["x-gma-timestamp"]}:${init.body}`).digest("hex"));
      expect(String(init.body)).not.toContain("access");
      return json({ encryptedAccessToken: encrypted, allowedAccountIds: ["1"], scope: "r_ads,rw_ads" });
    }); vi.stubGlobal("fetch", fetcher);
    expect(await renewLinkedInViaWeb("org", "connection", key, "https://app.example.com")).toEqual({ accessToken: "fresh-access", allowedAccountIds: ["1"], scope: "r_ads,rw_ads" });
  });
  it.each(["http://app.example.com", "https://user:pass@app.example.com", undefined])("refuses unsafe renewal origin %s", async url => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(renewLinkedInViaWeb("org", "connection", "key", url)).rejects.toThrow("origin"); expect(fetcher).not.toHaveBeenCalled();
  });
});
