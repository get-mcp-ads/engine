import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginAuthorization, consumeState, exchangeCode } from "./flow";
import { isPlatformId } from "./providers";
import { canTestReddit } from "../reddit/access";
import { listRedditAccounts, refreshRedditToken } from "../reddit/client";

beforeEach(() => {
  vi.stubEnv("ADS_REDDIT_CLIENT_ID", "client");
  vi.stubEnv("ADS_REDDIT_CLIENT_SECRET", "secret");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const token = { access_token: "access", refresh_token: "refresh", expires_in: 3600, scope: "adsread adsedit" };

describe("Reddit private OAuth", () => {
  it("requests permanent authorization and binds random state to Reddit", () => {
    const start = beginAuthorization("reddit_ads");
    const url = new URL(start.url);
    expect(url.origin + url.pathname).toBe("https://www.reddit.com/api/v1/authorize");
    expect(url.searchParams.get("duration")).toBe("permanent");
    expect(url.searchParams.get("scope")).toBe("adsread adsedit");
    expect(url.searchParams.get("redirect_uri")).toContain("/oauth/reddit_ads/callback");
    expect(start.cookies[0].options).toMatchObject({ httpOnly: true, sameSite: "lax", maxAge: 600 });
    expect(() => consumeState("reddit_ads", url.searchParams.get("state"), start.cookies[0].value, undefined)).not.toThrow();
    expect(() => consumeState("meta_ads", url.searchParams.get("state"), start.cookies[0].value, undefined)).toThrow();
    expect(() => consumeState("reddit_ads", "forged", start.cookies[0].value, undefined)).toThrow();
    expect(new URL(beginAuthorization("reddit_ads").url).searchParams.get("state")).not.toBe(url.searchParams.get("state"));
  });

  it("uses Basic auth and the required identifying User-Agent, without redirecting credentials", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(token)); vi.stubGlobal("fetch", fetcher);
    const result = await exchangeCode("reddit_ads", "once-only-code", "");
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://www.reddit.com/api/v1/access_token");
    expect(init.redirect).toBe("error");
    expect(init.headers.authorization).toBe(`Basic ${Buffer.from("client:secret").toString("base64")}`);
    expect(init.headers["user-agent"]).toContain("get-mcp-ads");
    expect(init.body.get("client_secret")).toBeNull();
    expect(init.body.get("code")).toBe("once-only-code");
    expect(result.refreshToken).toBe("refresh");
  });

  it.each([
    { access_token: "access", expires_in: 3600 },
    { ...token, expires_in: 0 },
    { ...token, access_token: {} },
  ])("rejects an unusable permanent authorization", async (body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
    await expect(exchangeCode("reddit_ads", "code", "")).rejects.toThrow("permanent authorization");
  });

  it("does not echo Reddit error bodies containing credentials", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "secret" }, { status: 401 })));
    await expect(exchangeCode("reddit_ads", "code", "")).rejects.toThrow("HTTP 401");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("secret", { status: 502 })));
    await expect(exchangeCode("reddit_ads", "code", "")).rejects.toThrow("invalid token response");
  });

  it("denies preview access by default, for other workspaces and for members", () => {
    vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "");
    expect(canTestReddit({ orgId: "own", role: "owner" })).toBe(false);
    vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "own, second");
    expect(canTestReddit({ orgId: "own", role: "owner" })).toBe(true);
    expect(canTestReddit({ orgId: "second", role: "admin" })).toBe(true);
    expect(canTestReddit({ orgId: "own", role: "member" })).toBe(false);
    expect(canTestReddit({ orgId: "other", role: "owner" })).toBe(false);
    expect(isPlatformId("constructor")).toBe(false);
    expect(isPlatformId("__proto__")).toBe(false);
  });
});

describe("Reddit account reads and renewal", () => {
  it("discovers businesses, paginates accounts and deduplicates IDs", async () => {
    const next = "https://ads-api.reddit.com/api/v3/businesses/b1/ad_accounts?page.token=next";
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: [{ id: "b1", name: "Business" }], pagination: {} }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: "a2_1", name: "Ads", currency: "EUR" }], pagination: { next_url: next } }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: "a2_1", name: "Ads", currency: "EUR" }, { id: "a2_2" }], pagination: {} }));
    vi.stubGlobal("fetch", fetcher);
    expect(await listRedditAccounts("access")).toEqual([
      { id: "a2_1", label: "Ads", currency: "EUR", detail: "Business · EUR" },
      { id: "a2_2", label: "a2_2", detail: "Business" },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, init] of fetcher.mock.calls) {
      expect(init.headers.authorization).toBe("Bearer access");
      expect(init.headers["user-agent"]).toContain("get-mcp-ads");
      expect(init.redirect).toBe("error");
    }
  });

  it.each([
    "https://evil.example/api/v3/me/businesses",
    "https://ads-api.reddit.com/api/v3/ad_accounts/other",
    "https://user:password@ads-api.reddit.com/api/v3/me/businesses",
  ])("refuses unsafe pagination without forwarding the token", async (next) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [], pagination: { next_url: next } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(listRedditAccounts("access")).rejects.toThrow(/reddit_unsafe/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("stops cyclic pagination and treats forbidden discovery as failure", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [], pagination: { next_url: "https://ads-api.reddit.com/api/v3/me/businesses" } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(listRedditAccounts("access")).rejects.toThrow("reddit_pagination_limit");
    fetcher.mockResolvedValue(new Response("sensitive details", { status: 403 }));
    await expect(listRedditAccounts("access")).rejects.toThrow("reddit_http_403");
  });

  it.each([undefined, "rotated"])("renews and preserves or rotates the refresh token", async (refresh_token) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ access_token: "new", expires_in: 3600, refresh_token }));
    vi.stubGlobal("fetch", fetcher);
    const result = await refreshRedditToken("previous");
    expect(result.refreshToken).toBe(refresh_token ?? "previous");
    expect(result.accessToken).toBe("new");
    const [, init] = fetcher.mock.calls[0];
    expect(init.body.get("grant_type")).toBe("refresh_token");
    expect(init.body.get("refresh_token")).toBe("previous");
    expect(init.body.get("client_secret")).toBeNull();
  });
});
