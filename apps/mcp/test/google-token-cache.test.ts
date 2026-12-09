import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedGoogleToken, forgetGoogleToken, resetGoogleTokenCache } from "@get-mcp-ads/db/google-oauth";
import { GoogleAdsClient } from "../src/sources/google_ads/platforms/google-ads/client";
import { GA4Client } from "../src/sources/ga4/platforms/ga4/client";
import { GSCClient } from "../src/sources/search_console/platforms/gsc/gscClient";

type Hit = { url: string; auth?: string };
function google(answers: { token?: (n: number) => Response; api?: (auth: string, n: number) => Response } = {}) {
  const hits: Hit[] = [];
  let tokens = 0, apis = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const auth = new Headers(init?.headers).get("authorization") ?? undefined;
    hits.push({ url, auth });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      tokens++;
      return answers.token?.(tokens) ?? Response.json({ access_token: `access-${tokens}`, expires_in: 3599, token_type: "Bearer" });
    }
    apis++;
    return answers.api?.(auth ?? "", apis) ?? Response.json(url.includes("searchStream") ? [{ results: [] }] : url.includes("accountSummaries") ? { accountSummaries: [] } : { siteEntry: [] });
  }));
  return { hits, tokenCalls: () => hits.filter((h) => h.url.startsWith("https://oauth2.googleapis.com/token")).length };
}
const adsConfig = (refreshToken = "refresh-a", onRefreshFailure?: (e: unknown) => Promise<void>) => ({ developerToken: "dev", clientId: "client", clientSecret: "secret", refreshToken, ...(onRefreshFailure ? { onRefreshFailure } : {}) });

describe("Google access tokens", () => {
  beforeEach(() => resetGoogleTokenCache());
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); resetGoogleTokenCache(); });

  it("are requested once for many tool calls, each with a new client, on every Google source", async () => {
    const g = google();
    for (let i = 0; i < 5; i++) await new GoogleAdsClient(adsConfig() as never).searchStream("1234567890", "SELECT customer.id FROM customer");
    for (let i = 0; i < 5; i++) await new GA4Client({ clientId: "client", clientSecret: "secret", refreshToken: "refresh-a" }).listProperties();
    expect(g.tokenCalls()).toBe(1);
    expect(g.hits.filter((h) => !h.url.includes("oauth2")).every((h) => h.auth === "Bearer access-1")).toBe(true);
  });

  it("are reused by every call after the first parallel batch", async () => {
    const g = google();
    await Promise.all(Array.from({ length: 3 }, () => new GoogleAdsClient(adsConfig() as never).searchStream("1234567890", "SELECT customer.id FROM customer")));
    const cold = g.tokenCalls();
    expect(cold).toBeLessThanOrEqual(3);
    for (let i = 0; i < 5; i++) await new GoogleAdsClient(adsConfig() as never).searchStream("1234567890", "SELECT customer.id FROM customer");
    expect(g.tokenCalls()).toBe(cold);
  });

  it("never make a call wait on another call's refresh", async () => {
    let first = true;
    const stuck = cachedGoogleToken("client", "refresh-a", () => new Promise<{ access_token: string }>(() => {}));
    void stuck;
    first = false;
    await expect(cachedGoogleToken("client", "refresh-a", async () => ({ access_token: "fresh", expires_in: 3599 }))).resolves.toMatchObject({ access_token: "fresh" });
    expect(first).toBe(false);
  });

  it("do not ask Google twice when the refresh itself is refused with 401", async () => {
    const g = google({ token: () => new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 }) });
    await expect(new GoogleAdsClient(adsConfig() as never).searchStream("1", "SELECT customer.id FROM customer")).rejects.toThrow();
    expect(g.tokenCalls()).toBe(1);
    vi.unstubAllGlobals();
    const g4 = google({ token: () => new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 }) });
    await expect(new GA4Client({ clientId: "client", clientSecret: "secret", refreshToken: "refresh-a" }).listProperties()).rejects.toThrow();
    expect(g4.tokenCalls()).toBe(1);
  });

  it("never cross from one connection to another", async () => {
    const g = google();
    await new GoogleAdsClient(adsConfig("refresh-a") as never).searchStream("1", "SELECT customer.id FROM customer");
    await new GoogleAdsClient(adsConfig("refresh-b") as never).searchStream("1", "SELECT customer.id FROM customer");
    await new GoogleAdsClient({ ...adsConfig("refresh-a"), clientId: "other-client" } as never).searchStream("1", "SELECT customer.id FROM customer");
    expect(g.tokenCalls()).toBe(3);
    expect(new Set(g.hits.filter((h) => !h.url.includes("oauth2")).map((h) => h.auth)).size).toBe(3);
  });

  it("are renewed before expiry", async () => {
    let now = Date.parse("2026-12-08T10:00:00Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const g = google();
    await new GoogleAdsClient(adsConfig() as never).searchStream("1", "SELECT customer.id FROM customer");
    now += 50 * 60_000;
    await new GoogleAdsClient(adsConfig() as never).searchStream("1", "SELECT customer.id FROM customer");
    expect(g.tokenCalls()).toBe(1);
    now += 6 * 60_000;
    await new GoogleAdsClient(adsConfig() as never).searchStream("1", "SELECT customer.id FROM customer");
    expect(g.tokenCalls()).toBe(2);
  });

  it("are dropped and asked again when Google refuses a cached one, on each source", async () => {
    const refusedOnce = (auth: string) => auth === "Bearer access-1" ? new Response(JSON.stringify({ error: { code: 401, status: "UNAUTHENTICATED", message: "invalid" } }), { status: 401 }) : undefined;
    const g = google({ api: (auth) => refusedOnce(auth) ?? Response.json([{ results: [] }]), token: () => Response.json({ access_token: "access-2", expires_in: 3599 }) });
    await cachedGoogleToken("client", "refresh-a", async () => ({ access_token: "access-1", expires_in: 3599 }));
    await expect(new GoogleAdsClient(adsConfig() as never).searchStream("1", "SELECT customer.id FROM customer")).resolves.toEqual([]);
    expect(g.tokenCalls()).toBe(1);
    resetGoogleTokenCache();
    await cachedGoogleToken("client", "refresh-a", async () => ({ access_token: "access-1", expires_in: 3599 }));
    vi.unstubAllGlobals();
    const g4 = google({ api: (auth) => refusedOnce(auth) ?? Response.json({ accountSummaries: [] }), token: () => Response.json({ access_token: "access-2", expires_in: 3599 }) });
    await expect(new GA4Client({ clientId: "client", clientSecret: "secret", refreshToken: "refresh-a" }).listProperties()).resolves.toEqual([]);
    expect(g4.tokenCalls()).toBe(1);
    vi.unstubAllGlobals();
    let renewed = 0;
    const gsc = google({ api: (auth) => refusedOnce(auth) ?? Response.json({ siteEntry: [] }) });
    await expect(new GSCClient("access-1", undefined, async () => { renewed++; return "access-2"; }).listSites()).resolves.toEqual([]);
    expect(renewed).toBe(1);
    expect(gsc.hits.map((h) => h.auth)).toEqual(["Bearer access-1", "Bearer access-2"]);
  });

  it("still report a revoked connection through its own hook, and keep nothing", async () => {
    const failures: unknown[] = [];
    const g = google({ token: () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 }) });
    for (let i = 0; i < 2; i++) await expect(new GoogleAdsClient(adsConfig("refresh-a", async (e) => { failures.push(e); }) as never).searchStream("1", "SELECT customer.id FROM customer")).rejects.toThrow(/revoked/);
    expect(failures).toHaveLength(2);
    expect(g.tokenCalls()).toBe(2);
  });

});
