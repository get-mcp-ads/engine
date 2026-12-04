import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHOPIFY_SCOPES } from "@get-mcp-ads/db/shopify";

const mocks = vi.hoisted(() => ({
  sql: vi.fn(), saveConnection: vi.fn(), autoSelect: vi.fn(), audit: vi.fn(), event: vi.fn(),
  auth: Object.assign(vi.fn(), { protect: vi.fn() }), requireWorkspace: vi.fn(),
}));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: (strings: TemplateStringsArray, ...values: unknown[]) => mocks.sql(strings.join("?"), values) }));
vi.mock("@/lib/connections", () => ({ saveConnection: mocks.saveConnection, autoSelectSingleAccount: mocks.autoSelect }));
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: mocks.audit }));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.requireWorkspace }));

import { GET as start } from "@/app/oauth/shopify/start/route";
import { GET as callback } from "@/app/oauth/shopify/callback/route";
import { GET as attach } from "@/app/oauth/shopify/attach/route";
import { POST as webhook } from "@/app/api/webhooks/shopify/route";
import { NextRequest } from "next/server";
import { readShopifyGrant, readShopifyState, SHOPIFY_GRANT_COOKIE, SHOPIFY_STATE_COOKIE, shopifyGrantCookie, shopifyStateCookie, type ShopifyGrant } from "./connect";

const SECRET = "shpss_test_only", SHOP = "my-store.myshopify.com", ORG = "11111111-1111-4111-8111-111111111111", OTHER_ORG = "22222222-2222-4222-8222-222222222222", USER = "33333333-3333-4333-8333-333333333333", ROW = "44444444-4444-4444-8444-444444444444";
const APP = "https://app.example.test";
const workspace = { orgId: ORG, userId: USER, role: "owner", workspaceId: "55555555-5555-4555-8555-555555555555", plan: "pro" };
const tokens = { accessToken: "shpat_access", refreshToken: "shprt_refresh", expiresAt: "2026-11-20T10:00:00.000Z", refreshExpiresAt: "2027-02-18T09:00:00.000Z", scope: SHOPIFY_SCOPES.join(",") };
const grant: ShopifyGrant = { shop: SHOP, name: "My Store", tokens };

function signed(path: string, params: Record<string, string>, secret = SECRET): string {
  const message = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  return `${APP}${path}?${new URLSearchParams({ ...params, hmac: createHmac("sha256", secret).update(message).digest("hex") })}`;
}
const request = (url: string, cookies: Record<string, string> = {}) =>
  new NextRequest(url, { headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") } });
const location = (response: Response) => new URL(response.headers.get("location")!);
const cookie = (response: Response, name: string) => (response as unknown as { cookies: { get(n: string): { value: string; maxAge?: number; httpOnly?: boolean; path?: string } | undefined } }).cookies.get(name);
const now = () => String(Math.floor(Date.now() / 1000));
function rows(found: Record<string, unknown>[]) {
  mocks.sql.mockImplementation(async (text: string) => (text.includes("SELECT id, org_id") ? found : text.includes("SELECT metadata->>'shop'") ? found : [{ id: ROW }]));
}
const statements = (word: string) => mocks.sql.mock.calls.filter(([text]) => (text as string).trimStart().startsWith(word));

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  Object.assign(process.env, { ADS_SHOPIFY_CLIENT_ID: "client-id", ADS_SHOPIFY_CLIENT_SECRET: SECRET, TOKEN_ENCRYPTION_KEY: "test-only-token-encryption-key-0123456789", NEXT_PUBLIC_APP_URL: APP });
  delete process.env.OAUTH_REDIRECT_BASE_URL;
  mocks.auth.mockResolvedValue({ userId: "user_clerk" });
  mocks.requireWorkspace.mockResolvedValue(workspace);
  mocks.saveConnection.mockResolvedValue(ROW);
  mocks.autoSelect.mockResolvedValue(SHOP);
  rows([]);
});

describe("the sealed cookies of a Shopify round trip", () => {
  it("come back as they were sealed, for their own purpose only, until they expire", () => {
    const state = "s".repeat(64);
    const sealed = shopifyStateCookie({ shop: SHOP, state, orgId: ORG });
    expect(sealed.options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/oauth", maxAge: 600 });
    expect(sealed.value).not.toContain(SHOP);
    expect(readShopifyState(sealed.value)).toEqual({ shop: SHOP, state, orgId: ORG });
    expect(readShopifyState(sealed.value, Date.now() + 601_000)).toBeNull();
    expect(readShopifyState(sealed.value.slice(0, -2) + "xx")).toBeNull();
    const parked = shopifyGrantCookie(grant);
    expect(parked.value).not.toContain("shpat_access");
    expect(readShopifyGrant(parked.value)).toEqual(grant);
    expect(readShopifyGrant(parked.value, Date.now() + 31 * 60_000)).toBeNull();
    expect(readShopifyGrant(sealed.value)).toBeNull();
    expect(readShopifyState(parked.value)).toBeNull();
    expect(readShopifyState(undefined)).toBeNull();
  });
});

describe("GET /oauth/shopify/start", () => {
  it("does not exist where the app has no credentials", async () => {
    delete process.env.ADS_SHOPIFY_CLIENT_SECRET;
    expect((await start(request(signed("/oauth/shopify/start", { shop: SHOP, timestamp: now() })))).status).toBe(404);
  });

  it("sends a store Shopify vouched for to that store's consent, and remembers it in this browser", async () => {
    const response = await start(request(signed("/oauth/shopify/start", { shop: SHOP, timestamp: now(), host: "abc" })));
    const to = location(response);
    expect(`${to.origin}${to.pathname}`).toBe(`https://${SHOP}/admin/oauth/authorize`);
    expect(to.searchParams.get("client_id")).toBe("client-id");
    expect(to.searchParams.get("redirect_uri")).toBe(`${APP}/oauth/shopify/callback`);
    expect(to.searchParams.get("scope")).toBe(SHOPIFY_SCOPES.join(","));
    expect(readShopifyState(cookie(response, SHOPIFY_STATE_COOKIE)!.value)).toEqual({ shop: SHOP, state: to.searchParams.get("state") });
    expect(mocks.auth.protect).not.toHaveBeenCalled();
  });

  it("follows no store domain Shopify did not sign, and no stale link", async () => {
    for (const url of [
      `${APP}/oauth/shopify/start?shop=${SHOP}`,
      signed("/oauth/shopify/start", { shop: SHOP, timestamp: now() }, "another-secret"),
      signed("/oauth/shopify/start", { shop: SHOP, timestamp: String(Math.floor(Date.now() / 1000) - 3600) }),
      signed("/oauth/shopify/start", { shop: "evil.example.com", timestamp: now() }),
      signed("/oauth/shopify/start", { shop: SHOP, timestamp: now() }) + "&shop=other.myshopify.com",
    ]) {
      const response = await start(request(url));
      expect(response.status, url).toBe(400);
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it("opens the dashboard for a store that is connected with every permission, and asks again when one is missing", async () => {
    rows([{ id: ROW, org_id: ORG, status: "active", created_by: USER, scope: SHOPIFY_SCOPES.join(",") }]);
    expect(location(await start(request(signed("/oauth/shopify/start", { shop: SHOP, timestamp: now() })))).href).toBe(`${APP}/dashboard/sources?source=shopify`);
    rows([{ id: ROW, org_id: ORG, status: "active", created_by: USER, scope: "read_products" }]);
    expect(location(await start(request(signed("/oauth/shopify/start", { shop: SHOP, timestamp: now() })))).host).toBe(SHOP);
    rows([{ id: ROW, org_id: ORG, status: "revoked", created_by: USER, scope: SHOPIFY_SCOPES.join(",") }]);
    expect(location(await start(request(signed("/oauth/shopify/start", { shop: SHOP, timestamp: now() })))).host).toBe(SHOP);
  });

  it("reconnects, from the dashboard, only a store the organisation already holds", async () => {
    rows([{ shop: SHOP }]);
    const response = await start(request(`${APP}/oauth/shopify/start?connection=${ROW}`));
    expect(mocks.auth.protect).toHaveBeenCalled();
    expect(location(response).host).toBe(SHOP);
    expect(readShopifyState(cookie(response, SHOPIFY_STATE_COOKIE)!.value)).toMatchObject({ shop: SHOP, orgId: ORG });
    rows([]);
    expect(location(await start(request(`${APP}/oauth/shopify/start`))).searchParams.get("reason")).toBe("shopify_install_from_admin");
    expect(location(await start(request(`${APP}/oauth/shopify/start?connection=not-a-uuid`))).searchParams.get("reason")).toBe("shopify_install_from_admin");
    mocks.requireWorkspace.mockResolvedValue({ ...workspace, role: "member", workspaceId: undefined });
    expect(location(await start(request(`${APP}/oauth/shopify/start`))).searchParams.get("reason")).toBe("forbidden");
  });
});

describe("GET /oauth/shopify/callback", () => {
  const state = "a".repeat(64);
  const trip = (extra: Record<string, string> = {}) => ({ [SHOPIFY_STATE_COOKIE]: shopifyStateCookie({ shop: SHOP, state, ...extra }).value });
  const back = (params: Record<string, string> = {}, secret = SECRET) => signed("/oauth/shopify/callback", { code: "the-code", shop: SHOP, state, timestamp: now(), ...params }, secret);
  const shopify = () => {
    const fetcher = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => String(url).endsWith("/admin/oauth/access_token")
      ? Response.json({ access_token: "shpat_access", refresh_token: "shprt_refresh", expires_in: 3600, refresh_token_expires_in: 7776000, scope: SHOPIFY_SCOPES.join(",") })
      : Response.json({ data: { shop: { name: "My Store" } } }));
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  };

  it("spends no code for a return this browser did not start, another store, or a link Shopify did not sign", async () => {
    const fetcher = shopify();
    for (const [url, cookies] of [
      [back(), {}],
      [back({ state: "b".repeat(64) }), trip()],
      [back({ shop: "other.myshopify.com" }), trip()],
      [back({}, "another-secret"), trip()],
      [signed("/oauth/shopify/callback", { shop: SHOP, state, timestamp: now() }), trip()],
    ] as const) {
      const response = await callback(request(url, cookies));
      expect(location(response).searchParams.get("connection"), url).toBe("failed");
      expect(cookie(response, SHOPIFY_STATE_COOKIE)?.value).toBe("");
    }
    expect(fetcher).not.toHaveBeenCalled();
    expect(mocks.saveConnection).not.toHaveBeenCalled();
  });

  it("connects the store to the organisation of the person signed in, and ticks it", async () => {
    const fetcher = shopify();
    const response = await callback(request(back(), trip()));
    expect(Object.fromEntries(new URLSearchParams(fetcher.mock.calls[0][1]!.body as URLSearchParams))).toEqual({ client_id: "client-id", client_secret: SECRET, code: "the-code", expiring: "1" });
    const [orgId, platform, saved, available, connectionId, label, owner] = mocks.saveConnection.mock.calls[0];
    expect([orgId, platform, connectionId, label, owner]).toEqual([ORG, "shopify", undefined, "My Store", { userId: USER, scoped: false }]);
    expect(saved).toMatchObject({ accessToken: "shpat_access", refreshToken: "shprt_refresh", raw: { shop: SHOP } });
    expect(available).toEqual([{ id: SHOP, label: "My Store", detail: SHOP }]);
    expect(mocks.autoSelect).toHaveBeenCalledWith(ORG, "shopify", available, ROW);
    expect(Object.fromEntries(location(response).searchParams)).toEqual({ source: "shopify", connection: "ok", platform: "shopify", accounts: "1", ticked: "1" });
    expect(cookie(response, SHOPIFY_STATE_COOKIE)?.value).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("records a member as the one who connected the store, and leaves the ticking to them", async () => {
    shopify();
    mocks.requireWorkspace.mockResolvedValue({ ...workspace, role: "member" });
    const response = await callback(request(back(), trip()));
    expect(mocks.saveConnection.mock.calls[0][6]).toEqual({ userId: USER, scoped: true });
    expect(mocks.autoSelect).not.toHaveBeenCalled();
    expect(location(response).searchParams.has("ticked")).toBe(false);
  });

  it("keeps the grant sealed in the browser of someone who is not signed in, and stores nothing", async () => {
    shopify();
    mocks.auth.mockResolvedValue({ userId: null });
    const response = await callback(request(back(), trip()));
    expect(location(response).href).toBe(`${APP}/oauth/shopify/attach`);
    const parked = cookie(response, SHOPIFY_GRANT_COOKIE)!;
    expect(parked).toMatchObject({ httpOnly: true, path: "/oauth", maxAge: 1800 });
    expect(readShopifyGrant(parked.value)).toMatchObject({ shop: SHOP, name: "My Store", tokens: { accessToken: "shpat_access", refreshToken: "shprt_refresh" } });
    expect(mocks.saveConnection).not.toHaveBeenCalled();
    expect(statements("UPDATE")).toEqual([]);
    expect(mocks.requireWorkspace).not.toHaveBeenCalled();
  });

  it("replaces the tokens of a store that is already connected, in the organisation it is in, whoever came back", async () => {
    shopify();
    rows([{ id: ROW, org_id: OTHER_ORG, status: "active", created_by: null, scope: "read_products" }]);
    const elsewhere = await callback(request(back(), trip()));
    expect(location(elsewhere).searchParams.get("reason")).toBe("shopify_store_elsewhere");
    expect(mocks.saveConnection).not.toHaveBeenCalled();
    const [[text, values]] = statements("UPDATE");
    expect(text).toContain("status = 'active'");
    expect(values).toContain(ROW);
    expect(values).not.toContain("shpat_access");
    expect(values).not.toContain("shprt_refresh");

    mocks.sql.mockClear();
    rows([{ id: ROW, org_id: ORG, status: "active", created_by: USER, scope: SHOPIFY_SCOPES.join(",") }]);
    const same = await callback(request(back(), trip()));
    expect(Object.fromEntries(location(same).searchParams)).toMatchObject({ connection: "ok", again: "1" });
    expect(statements("UPDATE")).toHaveLength(1);

    mocks.sql.mockClear();
    mocks.auth.mockResolvedValue({ userId: null });
    const anonymous = await callback(request(back(), trip()));
    expect(location(anonymous).href).toBe(`${APP}/dashboard/sources?source=shopify`);
    expect(cookie(anonymous, SHOPIFY_GRANT_COOKIE)?.value).toBe("");
    expect(statements("UPDATE")).toHaveLength(1);
  });

  it("brings back a connection this organisation had lost, with its ticked store, instead of a second one", async () => {
    shopify();
    rows([{ id: ROW, org_id: ORG, status: "revoked", created_by: USER, scope: "" }]);
    const response = await callback(request(back(), trip()));
    expect(Object.fromEntries(location(response).searchParams)).toMatchObject({ connection: "ok", again: "1" });
    expect(mocks.saveConnection).not.toHaveBeenCalled();
    expect(statements("UPDATE")).toHaveLength(1);
    expect(mocks.audit).toHaveBeenCalled();
  });

  it("stores nothing when the role cannot connect, a permission is missing, the organisation changed or Shopify refuses the code", async () => {
    shopify();
    mocks.requireWorkspace.mockResolvedValue({ ...workspace, role: "member", workspaceId: undefined });
    expect(location(await callback(request(back(), trip()))).searchParams.get("reason")).toBe("forbidden");
    mocks.requireWorkspace.mockResolvedValue(workspace);
    expect(location(await callback(request(back(), trip({ orgId: OTHER_ORG })))).searchParams.get("reason")).toBe("workspace_changed");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: "read_products" })));
    expect(location(await callback(request(back(), trip()))).searchParams.get("reason")).toBe("shopify_scopes_missing");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 400 })));
    expect(location(await callback(request(back(), trip()))).searchParams.get("reason")).toBe("echange_refuse");
    expect(mocks.saveConnection).not.toHaveBeenCalled();
    expect(statements("UPDATE")).toEqual([]);
  });
});

describe("GET /oauth/shopify/attach", () => {
  const parked = () => ({ [SHOPIFY_GRANT_COOKIE]: shopifyGrantCookie(grant).value });

  it("attaches the waiting store to the organisation the person signed in to, once", async () => {
    const response = await attach(request(`${APP}/oauth/shopify/attach`, parked()));
    expect(mocks.auth.protect).toHaveBeenCalled();
    expect(mocks.saveConnection.mock.calls[0].slice(0, 2)).toEqual([ORG, "shopify"]);
    expect(location(response).searchParams.get("connection")).toBe("ok");
    expect(cookie(response, SHOPIFY_GRANT_COOKIE)?.value).toBe("");
  });

  it("says the approval expired when nothing is waiting, and leaves a store connected meanwhile where it is", async () => {
    expect(location(await attach(request(`${APP}/oauth/shopify/attach`))).searchParams.get("reason")).toBe("shopify_grant_expired");
    rows([{ id: ROW, org_id: OTHER_ORG, status: "active", created_by: null, scope: "" }]);
    expect(location(await attach(request(`${APP}/oauth/shopify/attach`, parked()))).searchParams.get("reason")).toBe("shopify_store_elsewhere");
    expect(mocks.saveConnection).not.toHaveBeenCalled();
  });
});

describe("POST /api/webhooks/shopify", () => {
  const deliver = (topic: string, options: { secret?: string; body?: string; triggeredAt?: string } = {}) => {
    const body = options.body ?? JSON.stringify({ shop_domain: SHOP });
    return webhook(new Request(`${APP}/api/webhooks/shopify`, { method: "POST", body, headers: {
      "x-shopify-topic": topic, "x-shopify-shop-domain": SHOP, "x-shopify-triggered-at": options.triggeredAt ?? "2026-11-20T09:00:00.000Z",
      "x-shopify-hmac-sha256": createHmac("sha256", options.secret ?? SECRET).update(JSON.stringify({ shop_domain: SHOP })).digest("base64"),
    } }));
  };

  it("answers 401 to a delivery Shopify did not sign, and touches nothing", async () => {
    expect((await deliver("app/uninstalled", { secret: "another-secret" })).status).toBe(401);
    expect((await deliver("shop/redact", { body: JSON.stringify({ shop_domain: "other.myshopify.com" }) })).status).toBe(401);
    expect(mocks.sql).not.toHaveBeenCalled();
  });

  it("ends the connection and forgets its tokens when the app is uninstalled, unless the store came back since", async () => {
    expect((await deliver("app/uninstalled")).status).toBe(200);
    const [[text, values]] = statements("UPDATE");
    expect(text).toContain("status = 'revoked', encrypted_access_token = NULL, encrypted_refresh_token = NULL");
    expect(text).toContain("AND status = 'active'");
    expect(text).toContain("(metadata->>'connectedAt')::timestamptz, '-infinity') < ");
    expect(values).toEqual([SHOP, "2026-11-20T09:00:00.000Z"]);
  });

  it("erases what is left of an uninstalled store on shop/redact, and never a store in use", async () => {
    expect((await deliver("shop/redact")).status).toBe(200);
    const [[text, values]] = statements("DELETE");
    expect(text).toContain("status <> 'active'");
    expect(values).toEqual([SHOP]);
  });

  it("acknowledges the customer topics, about which nothing is kept, and asks for a new delivery after a failure", async () => {
    expect((await deliver("customers/data_request")).status).toBe(200);
    expect((await deliver("customers/redact")).status).toBe(200);
    expect((await deliver("orders/create")).status).toBe(200);
    expect(mocks.sql).not.toHaveBeenCalled();
    mocks.sql.mockRejectedValue(new Error("database away"));
    expect((await deliver("app/uninstalled")).status).toBe(500);
  });
});
