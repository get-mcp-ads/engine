import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  exchangeShopifyCode, refreshShopifyToken, ShopifyClient, ShopifyError, ShopifyTokenError, shopifyAuthorizeUrl, shopifyMissingScopes,
  shopifyQueryIsSigned, shopifyShopDomain, shopifyWebhookIsSigned, SHOPIFY_API_VERSION, SHOPIFY_SCOPES,
} from "@get-mcp-ads/db/shopify";

const SECRET = "shpss_test_secret";
const sign = (params: Record<string, string>) => {
  const message = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  return new URLSearchParams({ ...params, hmac: createHmac("sha256", SECRET).update(message).digest("hex") });
};
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("store domain", () => {
  it("accepts a myshopify.com domain only, whole and lower case", () => {
    expect(shopifyShopDomain("My-Store.myshopify.com ")).toBe("my-store.myshopify.com");
    for (const bad of ["my-store.com", "my-store.myshopify.com.evil.com", "evil.com/my-store.myshopify.com", "-store.myshopify.com", "a.b.myshopify.com", "my_store.myshopify.com", "", null, 12, "my-store.myshopify.com:443", "https://my-store.myshopify.com"])
      expect(shopifyShopDomain(bad), String(bad)).toBeNull();
  });
});

describe("signatures", () => {
  const base = { shop: "my-store.myshopify.com", timestamp: "1763625600", host: "YWRtaW4", code: "abc" };
  const now = 1763625600_000;

  it("accepts Shopify's signature and refuses any altered parameter", async () => {
    expect(await shopifyQueryIsSigned(sign(base), SECRET, { maxAgeSeconds: 300, now })).toBe(true);
    const moved = sign(base); moved.set("shop", "other.myshopify.com");
    expect(await shopifyQueryIsSigned(moved, SECRET)).toBe(false);
    const added = sign(base); added.set("state", "x");
    expect(await shopifyQueryIsSigned(added, SECRET)).toBe(false);
    expect(await shopifyQueryIsSigned(sign(base), "another secret")).toBe(false);
    expect(await shopifyQueryIsSigned(new URLSearchParams(base), SECRET)).toBe(false);
    expect(await shopifyQueryIsSigned(sign(base), "")).toBe(false);
  });

  it("refuses a signed link replayed after its time", async () => {
    expect(await shopifyQueryIsSigned(sign(base), SECRET, { maxAgeSeconds: 300, now: now + 301_000 })).toBe(false);
    expect(await shopifyQueryIsSigned(sign({ shop: base.shop }), SECRET, { maxAgeSeconds: 300, now })).toBe(false);
  });

  it("checks a webhook against its raw body", async () => {
    const body = new TextEncoder().encode('{"shop_domain":"my-store.myshopify.com"}');
    const header = createHmac("sha256", SECRET).update(body).digest("base64");
    expect(await shopifyWebhookIsSigned(body.buffer as ArrayBuffer, header, SECRET)).toBe(true);
    expect(await shopifyWebhookIsSigned(new TextEncoder().encode('{"shop_domain":"other.myshopify.com"}').buffer as ArrayBuffer, header, SECRET)).toBe(false);
    expect(await shopifyWebhookIsSigned(body.buffer as ArrayBuffer, null, SECRET)).toBe(false);
    expect(await shopifyWebhookIsSigned(body.buffer as ArrayBuffer, header, "")).toBe(false);
  });
});

describe("authorization", () => {
  it("sends the merchant to their own store with the scopes the tools need", () => {
    const url = new URL(shopifyAuthorizeUrl("my-store.myshopify.com", "client", "https://app.example/oauth/shopify/callback", "state-1"));
    expect(url.origin + url.pathname).toBe("https://my-store.myshopify.com/admin/oauth/authorize");
    expect(url.searchParams.get("scope")).toBe(SHOPIFY_SCOPES.join(","));
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.example/oauth/shopify/callback");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(() => shopifyAuthorizeUrl("evil.com", "client", "x", "y")).toThrow(ShopifyError);
  });

  it("asks for no scope that reads personal data, deletes or handles money", () => {
    expect(SHOPIFY_SCOPES.filter((s) => /write_(orders|customers)|all_orders|reports|refund|payment|fulfil|draft|gift|themes|users/.test(s))).toEqual([]);
  });

  it("counts a write scope as its read scope when checking what a store granted", () => {
    expect(shopifyMissingScopes("write_products,write_inventory,read_locations,read_orders,read_customers,write_discounts")).toEqual([]);
    expect(shopifyMissingScopes("read_products,read_orders")).toEqual(["write_products", "read_inventory", "write_inventory", "read_locations", "read_customers", "read_discounts", "write_discounts"]);
  });
});

describe("tokens", () => {
  const answer = { access_token: "shpat_new", refresh_token: "shprt_new", expires_in: 3600, refresh_token_expires_in: 7776000, scope: "read_products" };

  it("exchanges a code for an expiring token, on the store's own host", async () => {
    const fetcher = vi.fn(async () => json(answer));
    const tokens = await exchangeShopifyCode("my-store.myshopify.com", "client", SECRET, "code-1", fetcher as unknown as typeof fetch, 1_000);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://my-store.myshopify.com/admin/oauth/access_token");
    expect(init.redirect).toBe("manual");
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ client_id: "client", client_secret: SECRET, code: "code-1", expiring: "1" });
    expect(tokens).toEqual({ accessToken: "shpat_new", refreshToken: "shprt_new", expiresAt: new Date(3_601_000).toISOString(), refreshExpiresAt: new Date(7_776_001_000).toISOString(), scope: "read_products" });
  });

  it("renews with the refresh token", async () => {
    const fetcher = vi.fn(async () => json(answer));
    await refreshShopifyToken("my-store.myshopify.com", "client", SECRET, "shprt_old", fetcher as unknown as typeof fetch);
    expect(Object.fromEntries((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body as URLSearchParams)).toEqual({ client_id: "client", client_secret: SECRET, grant_type: "refresh_token", refresh_token: "shprt_old" });
  });

  it("tells a refusal for good from a failure worth trying again", async () => {
    const refused = (status: number) => refreshShopifyToken("my-store.myshopify.com", "c", SECRET, "r", (async () => json({ error: "invalid_request" }, status)) as unknown as typeof fetch).catch((e) => e);
    for (const status of [400, 401]) expect(await refused(status)).toMatchObject({ name: "ShopifyTokenError", terminal: true, status });
    for (const status of [429, 500, 503]) expect(await refused(status)).toMatchObject({ terminal: false, status });
    const down = await refreshShopifyToken("my-store.myshopify.com", "c", SECRET, "r", (async () => { throw new Error("network"); }) as unknown as typeof fetch).catch((e) => e);
    expect(down).toBeInstanceOf(ShopifyTokenError);
    expect(down.terminal).toBe(false);
    const partial = await exchangeShopifyCode("my-store.myshopify.com", "c", SECRET, "x", (async () => json({ access_token: "shpat_forever", scope: "" })) as unknown as typeof fetch).catch((e) => e);
    expect(partial).toMatchObject({ terminal: false });
    expect(await exchangeShopifyCode("evil.com", "c", SECRET, "x").catch((e) => e)).toMatchObject({ terminal: true });
  });

  it("never puts a secret or a token in an error message", async () => {
    const error = await refreshShopifyToken("my-store.myshopify.com", "client", SECRET, "shprt_old", (async () => json({ error: "invalid_request", error_description: "shprt_old" }, 400)) as unknown as typeof fetch).catch((e) => e);
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain("shprt_old");
  });
});

describe("GraphQL client", () => {
  const client = (fetcher: unknown, sleep = vi.fn(async () => undefined)) => ({ api: new ShopifyClient("my-store.myshopify.com", "shpat_token", { fetch: fetcher as typeof fetch, sleep }), sleep });

  it("posts to the store's versioned endpoint with the token in its header", async () => {
    const fetcher = vi.fn(async () => json({ data: { shop: { name: "My store" } }, extensions: { cost: { requestedQueryCost: 3, actualQueryCost: 2, throttleStatus: { currentlyAvailable: 1998, restoreRate: 100 } } } }));
    const { api } = client(fetcher);
    const result = await api.graphql("query { shop { name } }", { a: 1 });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://my-store.myshopify.com/admin/api/2026-10/graphql.json");
    expect((init.headers as Record<string, string>)["X-Shopify-Access-Token"]).toBe("shpat_token");
    expect(init.redirect).toBe("manual");
    expect(JSON.parse(init.body as string)).toEqual({ query: "query { shop { name } }", variables: { a: 1 } });
    expect(result).toEqual({ data: { shop: { name: "My store" } }, cost: { requested: 3, actual: 2, available: 1998, restoreRate: 100 } });
    expect(() => new ShopifyClient("evil.com", "t")).toThrow(ShopifyError);
  });

  it("calls the runtime's own fetch unbound from the client, as a Worker requires", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(json({ data: { ok: true } }));
    } as typeof fetch;
    try {
      expect((await new ShopifyClient("my-store.myshopify.com", "shpat_token").graphql("query { x }")).data).toEqual({ ok: true });
    } finally { globalThis.fetch = original; }
  });

  it("waits and sends a throttled request once more, since Shopify did not run it", async () => {
    const throttled = json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }], extensions: { cost: { requestedQueryCost: 500, throttleStatus: { currentlyAvailable: 200, restoreRate: 100 } } } });
    const fetcher = vi.fn().mockResolvedValueOnce(throttled).mockResolvedValueOnce(json({ data: { ok: true } }));
    const { api, sleep } = client(fetcher);
    expect((await api.graphql("mutation { x }", {}, { write: true })).data).toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("gives up on a throttle that lasts, or that needs a long wait", async () => {
    const limited = () => json({}, 429, { "retry-after": "2" });
    const twice = client(vi.fn().mockImplementation(async () => limited()));
    await expect(twice.api.graphql("query { x }")).rejects.toMatchObject({ code: "throttled" });
    expect(twice.sleep).toHaveBeenCalledTimes(1);
    const long = client(vi.fn().mockImplementation(async () => json({}, 429, { "retry-after": "30" })));
    await expect(long.api.graphql("query { x }")).rejects.toMatchObject({ code: "throttled", retryAfterSeconds: 30 });
    expect(long.sleep).not.toHaveBeenCalled();
  });

  it.each([[401, "unauthorized"], [402, "store_unavailable"], [403, "forbidden"], [404, "store_unavailable"], [423, "store_unavailable"], [503, "unavailable"]])("reads HTTP %i as %s, without sending again", async (status, code) => {
    const fetcher = vi.fn(async () => json({ errors: "x" }, status));
    await expect(client(fetcher).api.graphql("query { x }")).rejects.toMatchObject({ code, status });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("never builds on a partial answer: any GraphQL error is a refusal", async () => {
    const partial = async () => json({ data: { products: { nodes: [] } }, errors: [{ message: "Access denied for customers field.", extensions: { code: "ACCESS_DENIED" } }] });
    await expect(client(partial).api.graphql("query { x }")).rejects.toMatchObject({ code: "forbidden" });
    await expect(client(async () => json({ errors: [{ message: "Field 'nope' doesn't exist" }] })).api.graphql("query { nope }")).rejects.toThrow(/Field 'nope'/);
    await expect(client(async () => json({ errors: [{ extensions: { code: "MAX_COST_EXCEEDED" } }] })).api.graphql("query { x }")).rejects.toThrow(/too large/);
    await expect(client(async () => json({})).api.graphql("query { x }")).rejects.toMatchObject({ code: "unavailable" });
  });

  it("says a write may have gone through when Shopify stops answering", async () => {
    const down = async () => { throw new Error("socket"); };
    await expect(client(down).api.graphql("mutation { x }", {}, { write: true })).rejects.toThrow(/may or may not have been applied/);
    await expect(client(down).api.graphql("query { x }")).rejects.toThrow(/Try again/);
  });
});

describe("the app's configuration at Shopify", () => {
  const toml = readFileSync(new URL("../../../connectors/shopify/shopify.app.toml", import.meta.url), "utf8").replace(/^\s*#.*$/gm, "");
  const value = (key: string) => new RegExp(`^\\s*${key} = (.+)$`, "m").exec(toml)?.[1];

  it("asks for the scopes the code asks for, and no other", () => {
    expect(JSON.parse(value("scopes")!).split(",").sort()).toEqual([...SHOPIFY_SCOPES].sort());
  });

  it("starts and returns on the routes of the site, outside the Shopify admin", () => {
    expect(JSON.parse(value("application_url")!)).toBe("https://app.example.com/oauth/shopify/start");
    expect(JSON.parse(value("redirect_urls")!)).toEqual(["https://app.example.com/oauth/shopify/callback"]);
    expect(value("embedded")).toBe("false");
  });

  it("sends the uninstall and the three compliance topics to the webhook route, on the version the code speaks", () => {
    expect(JSON.parse(value("api_version")!)).toBe(SHOPIFY_API_VERSION);
    expect(JSON.parse(value("topics")!)).toEqual(["app/uninstalled"]);
    expect(JSON.parse(value("compliance_topics")!).sort()).toEqual(["customers/data_request", "customers/redact", "shop/redact"]);
    expect([...toml.matchAll(/^\s*uri = "(.+)"$/gm)].map(m => m[1])).toEqual(Array(2).fill("https://app.example.com/api/webhooks/shopify"));
  });

  it("holds no secret", () => {
    expect(toml).not.toMatch(/secret|shpss_|shpat_/i);
  });
});
