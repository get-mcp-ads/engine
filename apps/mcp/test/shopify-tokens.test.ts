import { describe, expect, it, vi } from "vitest";
import { ShopifyTokenError, type ShopifyTokens } from "@get-mcp-ads/db/shopify";
import { shopifyConnection, ShopifyConnectionError, type ShopifyTokenRow, type ShopifyTokenSql } from "@get-mcp-ads/db/shopify-tokens";

function store(initial: Partial<ShopifyTokenRow> & { status?: string }, clock: { now: number }) {
  const row = { id: "c1", status: "active", encrypted_access_token: "enc:access-old", encrypted_refresh_token: "enc:refresh-old", account_ids: ["my-store.myshopify.com"], metadata: { shop: "my-store.myshopify.com" } as Record<string, unknown>, ...initial };
  const statements: string[] = [];
  const copy = (): ShopifyTokenRow => ({ id: row.id, encrypted_access_token: row.encrypted_access_token, encrypted_refresh_token: row.encrypted_refresh_token, account_ids: row.account_ids, metadata: { ...row.metadata } });
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ");
    statements.push(text);
    if (text.startsWith("SELECT")) return row.status === "active" ? [copy()] : [];
    if (text.includes("'shopifyLeaseUntil', (now()")) {
      const [lease, id, refresh] = values as string[];
      const until = Date.parse(String(row.metadata.shopifyLeaseUntil ?? "")) || -Infinity;
      if (id !== row.id || row.status !== "active" || refresh !== row.encrypted_refresh_token || until >= clock.now) return [];
      row.metadata = { ...row.metadata, shopifyLease: lease, shopifyLeaseUntil: new Date(clock.now + 60_000).toISOString() };
      return [copy()];
    }
    if (text.includes("SET status = 'expired'")) {
      const [id, refresh, lease] = values as string[];
      if (id === row.id && refresh === row.encrypted_refresh_token && row.metadata.shopifyLease === lease) {
        const { shopifyLease: _l, shopifyLeaseUntil: _u, ...rest } = row.metadata;
        row.status = "expired"; row.metadata = { ...rest, expiredReason: "refresh_refused" };
      }
      return [];
    }
    if (text.includes("SET encrypted_access_token")) {
      const [access, refresh, expiresAt, refreshExpiresAt, scope, id, previous, lease] = values as string[];
      if (id !== row.id || row.status !== "active" || previous !== row.encrypted_refresh_token || row.metadata.shopifyLease !== lease) return [];
      const { shopifyLease: _l, shopifyLeaseUntil: _u, ...rest } = row.metadata;
      row.encrypted_access_token = access; row.encrypted_refresh_token = refresh; row.metadata = { ...rest, expiresAt, refreshExpiresAt, scope };
      return [copy()];
    }
    if (text.includes("SET metadata = metadata - 'shopifyLease'")) {
      const [id, lease] = values as string[];
      if (id === row.id && row.metadata.shopifyLease === lease) { const { shopifyLease: _l, shopifyLeaseUntil: _u, ...rest } = row.metadata; row.metadata = rest; }
      return [];
    }
    throw new Error(`Unexpected statement: ${text}`);
  }) as unknown as ShopifyTokenSql;
  return { row, sql, statements };
}

const fresh = (now: number): ShopifyTokens => ({ accessToken: "access-new", refreshToken: "refresh-new", expiresAt: new Date(now + 3_600_000).toISOString(), refreshExpiresAt: new Date(now + 90 * 86_400_000).toISOString(), scope: "read_products" });
const options = (clock: { now: number }, refresh: (...args: string[]) => Promise<ShopifyTokens>) => ({
  clientId: "client", clientSecret: "secret", now: () => clock.now,
  encrypt: (plain: string) => `enc:${plain}`, decrypt: (sealed: string) => sealed.replace(/^enc:/, ""), refresh,
});

describe("a store's access token", () => {
  it("is used as stored while it has more than two minutes left, without a call to Shopify", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now + 10 * 60_000).toISOString(), scope: "read_products" } }, clock);
    const refresh = vi.fn();
    expect(await shopifyConnection(db.sql, "org", options(clock, refresh))).toEqual({ shop: "my-store.myshopify.com", accessToken: "access-old", scope: "read_products" });
    expect(refresh).not.toHaveBeenCalled();
    expect(db.statements).toHaveLength(1);
  });

  it("is renewed when it is about to expire, and both new tokens replace the old ones", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now + 60_000).toISOString() } }, clock);
    const refresh = vi.fn(async () => fresh(clock.now));
    expect(await shopifyConnection(db.sql, "org", options(clock, refresh))).toMatchObject({ accessToken: "access-new" });
    expect(refresh).toHaveBeenCalledWith("my-store.myshopify.com", "client", "secret", "refresh-old");
    expect(db.row).toMatchObject({ encrypted_access_token: "enc:access-new", encrypted_refresh_token: "enc:refresh-new", status: "active" });
    expect(db.row.metadata).toMatchObject({ shop: "my-store.myshopify.com", scope: "read_products" });
    expect(db.row.metadata.shopifyLease).toBeUndefined();
  });

  it("takes the store from the saved connection, never from the caller", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "evil.com", expiresAt: new Date(clock.now + 10 * 60_000).toISOString() } }, clock);
    await expect(shopifyConnection(db.sql, "org", options(clock, vi.fn()))).rejects.toMatchObject({ reconnect: true });
  });

  it("renews once when two requests arrive together: the second uses what the first stored", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now + 60_000).toISOString() } }, clock);
    let release!: (tokens: ShopifyTokens) => void;
    const refresh = vi.fn(() => new Promise<ShopifyTokens>((resolve) => { release = resolve; }));
    const first = shopifyConnection(db.sql, "org", options(clock, refresh));
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(await shopifyConnection(db.sql, "org", options(clock, refresh))).toMatchObject({ accessToken: "access-old" });
    release(fresh(clock.now));
    expect(await first).toMatchObject({ accessToken: "access-new" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await shopifyConnection(db.sql, "org", options(clock, refresh))).toMatchObject({ accessToken: "access-new" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks to try again, without a second renewal, when the token is already dead and another request is renewing", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now - 1).toISOString(), shopifyLease: "other", shopifyLeaseUntil: new Date(clock.now + 30_000).toISOString() } }, clock);
    const refresh = vi.fn();
    const error = await shopifyConnection(db.sql, "org", options(clock, refresh)).catch((e) => e);
    expect(error).toBeInstanceOf(ShopifyConnectionError);
    expect(error.reconnect).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    clock.now += 61_000;
    expect(await shopifyConnection(db.sql, "org", options(clock, vi.fn(async () => fresh(clock.now))))).toMatchObject({ accessToken: "access-new" });
  });

  it("keeps the connection when Shopify fails for a moment: the same refresh token is good for the next try", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now - 1).toISOString() } }, clock);
    const down = vi.fn(async () => { throw new ShopifyTokenError("HTTP 503", false, 503); });
    await expect(shopifyConnection(db.sql, "org", options(clock, down))).rejects.toMatchObject({ reconnect: false });
    expect(db.row).toMatchObject({ status: "active", encrypted_refresh_token: "enc:refresh-old" });
    expect(db.row.metadata.shopifyLease).toBeUndefined();
    expect(await shopifyConnection(db.sql, "org", options(clock, vi.fn(async () => fresh(clock.now))))).toMatchObject({ accessToken: "access-new" });
  });

  it("marks the connection expired when Shopify refuses the refresh token for good", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now - 1).toISOString() } }, clock);
    const refused = vi.fn(async () => { throw new ShopifyTokenError("HTTP 400", true, 400); });
    await expect(shopifyConnection(db.sql, "org", options(clock, refused))).rejects.toMatchObject({ reconnect: true });
    expect(db.row.status).toBe("expired");
    expect(db.row.metadata.expiredReason).toBe("refresh_refused");
    await expect(shopifyConnection(db.sql, "org", options(clock, refused))).rejects.toMatchObject({ reconnect: true });
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("does not expire a store that was reconnected while the old refresh token was being refused", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now - 1).toISOString() } }, clock);
    const refused = vi.fn(async () => {
      db.row.encrypted_access_token = "enc:access-reconnected"; db.row.encrypted_refresh_token = "enc:refresh-reconnected";
      db.row.metadata = { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now + 3_600_000).toISOString() };
      throw new ShopifyTokenError("HTTP 400", true, 400);
    });
    await expect(shopifyConnection(db.sql, "org", options(clock, refused))).rejects.toMatchObject({ reconnect: true });
    expect(db.row).toMatchObject({ status: "active", encrypted_refresh_token: "enc:refresh-reconnected" });
    expect(await shopifyConnection(db.sql, "org", options(clock, refused))).toMatchObject({ accessToken: "access-reconnected" });
  });

  it("uses the reconnected tokens when the store was reconnected during a renewal that succeeded", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now - 1).toISOString() } }, clock);
    const refresh = vi.fn(async () => {
      db.row.encrypted_access_token = "enc:access-reconnected"; db.row.encrypted_refresh_token = "enc:refresh-reconnected";
      db.row.metadata = { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now + 3_600_000).toISOString() };
      return fresh(clock.now);
    });
    expect(await shopifyConnection(db.sql, "org", options(clock, refresh))).toMatchObject({ accessToken: "access-reconnected" });
    expect(db.row.encrypted_refresh_token).toBe("enc:refresh-reconnected");
  });

  it("says Shopify is not available, and touches nothing, where the app's credentials are not set", async () => {
    const clock = { now: 1_000_000 };
    const db = store({ metadata: { shop: "my-store.myshopify.com", expiresAt: new Date(clock.now - 1).toISOString() } }, clock);
    const error = await shopifyConnection(db.sql, "org", { ...options(clock, vi.fn()), clientId: "", clientSecret: "" }).catch((e) => e);
    expect(error).toMatchObject({ reconnect: false });
    expect(db.statements).toHaveLength(1);
  });

  it("asks to reconnect when no active connection is left", async () => {
    const clock = { now: 1_000_000 };
    await expect(shopifyConnection(store({ status: "expired" }, clock).sql, "org", options(clock, vi.fn()))).rejects.toMatchObject({ reconnect: true });
  });
});
