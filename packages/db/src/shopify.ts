export const SHOPIFY_API_VERSION = "2026-10";

export const SHOPIFY_SCOPES = [
  "read_products", "write_products",
  "read_inventory", "write_inventory",
  "read_locations",
  "read_orders",
  "read_customers",
  "read_discounts", "write_discounts",
] as const;

const SHOP = /^[a-z0-9][a-z0-9-]{0,59}\.myshopify\.com$/;

export function shopifyShopDomain(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const shop = value.trim().toLowerCase();
  return SHOP.test(shop) ? shop : null;
}

export type ShopifyErrorCode = "unauthorized" | "forbidden" | "throttled" | "unavailable" | "invalid" | "network" | "store_unavailable";

export class ShopifyError extends Error {
  constructor(message: string, readonly code: ShopifyErrorCode, readonly status?: number, readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "ShopifyError";
  }
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

async function hmacSha256(secret: string, message: string | ArrayBuffer): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, typeof message === "string" ? new TextEncoder().encode(message) : message);
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function shopifyQueryIsSigned(params: URLSearchParams, clientSecret: string, options: { maxAgeSeconds?: number; now?: number } = {}): Promise<boolean> {
  const given = params.get("hmac");
  if (!clientSecret || !given || !/^[0-9a-f]{64}$/i.test(given)) return false;
  const message = [...params.entries()].filter(([key]) => key !== "hmac" && key !== "signature")
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`).join("&");
  if (!sameText(hex(await hmacSha256(clientSecret, message)), given.toLowerCase())) return false;
  if (options.maxAgeSeconds !== undefined) {
    const stamp = Number(params.get("timestamp"));
    const now = (options.now ?? Date.now()) / 1000;
    if (!Number.isFinite(stamp) || Math.abs(now - stamp) > options.maxAgeSeconds) return false;
  }
  return true;
}

export async function shopifyWebhookIsSigned(rawBody: ArrayBuffer, header: string | null, clientSecret: string): Promise<boolean> {
  if (!clientSecret || !header) return false;
  return sameText(base64(await hmacSha256(clientSecret, rawBody)), header.trim());
}

export function shopifyAuthorizeUrl(shop: string, clientId: string, redirectUri: string, state: string): string {
  const host = shopifyShopDomain(shop);
  if (!host) throw new ShopifyError("This is not a Shopify store domain.", "invalid");
  const url = new URL(`https://${host}/admin/oauth/authorize`);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", SHOPIFY_SCOPES.join(","));
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

export type ShopifyTokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  refreshExpiresAt: string | null;
  scope: string;
};

export class ShopifyTokenError extends Error {
  constructor(message: string, readonly terminal: boolean, readonly status?: number) {
    super(message);
    this.name = "ShopifyTokenError";
  }
}

async function tokenRequest(shop: string, body: Record<string, string>, fetcher: typeof fetch, now: number): Promise<ShopifyTokens> {
  const host = shopifyShopDomain(shop);
  if (!host) throw new ShopifyTokenError("This is not a Shopify store domain.", true);
  let response: Response;
  try {
    response = await fetcher(`https://${host}/admin/oauth/access_token`, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(body),
    });
  } catch {
    throw new ShopifyTokenError("Shopify did not answer the token request.", false);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ShopifyTokenError(`Shopify refused the token request (HTTP ${response.status}).`, response.status === 400 || response.status === 401, response.status);
  }
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  const accessToken = data?.access_token, refreshToken = data?.refresh_token, expiresIn = Number(data?.expires_in);
  if (typeof accessToken !== "string" || !accessToken || typeof refreshToken !== "string" || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0)
    throw new ShopifyTokenError("Shopify returned an incomplete token response.", false);
  const refreshIn = Number(data?.refresh_token_expires_in);
  return {
    accessToken, refreshToken,
    expiresAt: new Date(now + expiresIn * 1000).toISOString(),
    refreshExpiresAt: Number.isFinite(refreshIn) && refreshIn > 0 ? new Date(now + refreshIn * 1000).toISOString() : null,
    scope: typeof data?.scope === "string" ? data.scope : "",
  };
}

export function exchangeShopifyCode(shop: string, clientId: string, clientSecret: string, code: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<ShopifyTokens> {
  return tokenRequest(shop, { client_id: clientId, client_secret: clientSecret, code, expiring: "1" }, fetcher, now);
}

export function refreshShopifyToken(shop: string, clientId: string, clientSecret: string, refreshToken: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<ShopifyTokens> {
  return tokenRequest(shop, { client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: refreshToken }, fetcher, now);
}

export function shopifyMissingScopes(granted: string): string[] {
  const have = new Set(granted.split(",").map(s => s.trim()).filter(Boolean));
  return SHOPIFY_SCOPES.filter(scope => !have.has(scope) && !(scope.startsWith("read_") && have.has(`write_${scope.slice(5)}`)));
}

export type ShopifyCost = { requested: number | null; actual: number | null; available: number | null; restoreRate: number | null };
type GraphqlError = { message?: string; extensions?: { code?: string } };

function costOf(extensions: unknown): ShopifyCost | undefined {
  const cost = (extensions as { cost?: Record<string, unknown> } | undefined)?.cost;
  if (!cost) return undefined;
  const throttle = (cost.throttleStatus ?? {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { requested: n(cost.requestedQueryCost), actual: n(cost.actualQueryCost), available: n(throttle.currentlyAvailable), restoreRate: n(throttle.restoreRate) };
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export type ShopifyClientOptions = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<unknown> };

export class ShopifyClient {
  readonly shop: string;
  private readonly fetcher: typeof fetch;
  private readonly wait: (ms: number) => Promise<unknown>;
  constructor(shop: string, private readonly accessToken: string, options: ShopifyClientOptions = {}) {
    const host = shopifyShopDomain(shop);
    if (!host) throw new ShopifyError("This is not a Shopify store domain.", "invalid");
    this.shop = host;
    this.fetcher = options.fetch ?? fetch.bind(globalThis);
    this.wait = options.sleep ?? sleep;
  }

  async graphql<T = Record<string, unknown>>(query: string, variables: Record<string, unknown> = {}, options: { write?: boolean } = {}): Promise<{ data: T; cost?: ShopifyCost }> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(query, variables, options.write === true);
      } catch (error) {
        const retry = error instanceof ShopifyError && error.code === "throttled" ? error.retryAfterSeconds ?? 2 : null;
        if (retry === null || attempt > 0 || retry > 5) throw error;
        await this.wait(retry * 1000);
      }
    }
  }

  private async once<T>(query: string, variables: Record<string, unknown>, write: boolean): Promise<{ data: T; cost?: ShopifyCost }> {
    let response: Response;
    try {
      response = await this.fetcher(`https://${this.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(25_000),
        headers: { "X-Shopify-Access-Token": this.accessToken, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query, variables }),
      });
    } catch {
      throw new ShopifyError(write
        ? "Shopify did not answer. The change may or may not have been applied: read the current values before trying again."
        : "Shopify did not answer in time. Try again.", "network");
    }
    if (!response.ok) {
      await response.body?.cancel();
      const status = response.status;
      if (status === 429) {
        const after = Number(response.headers.get("retry-after"));
        throw new ShopifyError("Shopify is rate limiting this store. Nothing was changed; try again shortly.", "throttled", status, Number.isFinite(after) && after > 0 ? Math.ceil(after) : 2);
      }
      throw new ShopifyError(
        status === 401 ? "Shopify no longer accepts this store's authorization. Reconnect Shopify."
          : status === 402 ? "This Shopify store is frozen until its bill is paid. Shopify refuses API requests for it."
          : status === 403 ? "Shopify refused this request for this store."
          : status === 404 ? "This Shopify store no longer exists or has moved."
          : status === 423 ? "This Shopify store is locked. Shopify refuses API requests for it."
          : status >= 500 ? `Shopify is temporarily unavailable (HTTP ${status}).${write ? " The change may or may not have been applied: read the current values before trying again." : ""}`
          : `Shopify returned HTTP ${status}.`,
        status === 401 ? "unauthorized" : status === 403 ? "forbidden" : status === 402 || status === 404 || status === 423 ? "store_unavailable" : status >= 500 ? "unavailable" : "invalid", status);
    }
    const body = await response.json().catch(() => null) as { data?: T; errors?: GraphqlError[] | string; extensions?: unknown } | null;
    if (!body) throw new ShopifyError("Shopify returned an unreadable response.", "unavailable");
    const cost = costOf(body.extensions);
    const errors = Array.isArray(body.errors) ? body.errors : body.errors ? [{ message: String(body.errors) }] : [];
    if (errors.length) {
      const codes = errors.map(e => e.extensions?.code);
      if (codes.includes("THROTTLED")) {
        const missing = cost?.requested != null && cost.available != null && cost.restoreRate ? Math.ceil((cost.requested - cost.available) / cost.restoreRate) : 2;
        throw new ShopifyError("Shopify is rate limiting this store. Nothing was changed; try again shortly.", "throttled", 200, Math.max(1, missing));
      }
      const text = errors.map(e => String(e.message ?? "")).filter(Boolean).slice(0, 3).join(" ").slice(0, 600);
      if (codes.includes("ACCESS_DENIED")) throw new ShopifyError(`Shopify denied access: ${text || "the store did not grant this permission."}`, "forbidden", 200);
      if (codes.includes("MAX_COST_EXCEEDED")) throw new ShopifyError("This request is too large for Shopify. Ask for fewer items.", "invalid", 200);
      throw new ShopifyError(`Shopify refused the request: ${text || "unknown error."}`, "invalid", 200);
    }
    if (body.data === undefined || body.data === null) throw new ShopifyError("Shopify returned no data.", "unavailable");
    return { data: body.data, cost };
  }
}
