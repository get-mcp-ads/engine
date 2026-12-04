import { NO_REDIRECT } from "../../redirects";
export type Row = Record<string, unknown>;
export type RedditConfig = {
  beforeRequest?: () => Promise<void>; jobSigningKey?: string; accessToken: string; refreshToken?: string; clientId?: string; clientSecret?: string;
  onTokenRefresh?: (tokens: { jobSigningKey?: string; accessToken: string; refreshToken?: string; expiresIn?: number }) => Promise<void>;
};
export const BASE = "https://ads-api.reddit.com/api/v3";
export const USER_AGENT = "web:get-mcp-ads-engine:v1.0";
export const row = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
export const nativeId = (v: unknown) => {
  if (typeof v !== "string" || !/^[\w.-]{1,128}$/.test(v) || v.includes("..")) throw new Error("Invalid Reddit identifier.");
  return v;
};
export class RedditClient {
  constructor(readonly config: RedditConfig) {}
  private redact(value: string) {
    for (const secret of [this.config.accessToken, this.config.refreshToken, this.config.clientSecret]) if (secret) value = value.replaceAll(secret, "[redacted]");
    return value.slice(0, 1200);
  }
  async request(path: string, method = "GET", data?: unknown, retry = true): Promise<Row> {
    if (!path.startsWith("/") || path.includes("..") || path.includes("://") || path.includes("\\")) throw new Error("Invalid Reddit API path.");
    const url = new URL(BASE + path);
    if (url.origin !== "https://ads-api.reddit.com" || !url.pathname.startsWith("/api/v3/") || url.hash) throw new Error("Invalid Reddit API origin.");
    await this.config.beforeRequest?.();
    const response = await fetch(url, { method, headers: { authorization: `Bearer ${this.config.accessToken}`, "user-agent": USER_AGENT, "content-type": "application/json", accept: "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify({ data }) }), redirect: NO_REDIRECT, signal: AbortSignal.timeout(30_000) });
    if (response.status >= 300 && response.status < 400) throw new Error("Reddit redirect refused; credentials were not forwarded.");
    if (response.status === 401 && retry && this.config.refreshToken && this.config.clientId && this.config.clientSecret) {
      const refreshed = await fetch("https://www.reddit.com/api/v1/access_token", {
        method: "POST", headers: { authorization: `Basic ${btoa(`${this.config.clientId}:${this.config.clientSecret}`)}`, "user-agent": USER_AGENT, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: this.config.refreshToken }), redirect: NO_REDIRECT, signal: AbortSignal.timeout(20_000),
      });
      if (refreshed.status >= 300 && refreshed.status < 400) throw new Error("Reddit OAuth redirect refused.");
      const token = row(await refreshed.json());
      if (!refreshed.ok || typeof token.access_token !== "string" || typeof token.expires_in !== "number" || token.expires_in <= 0) throw new Error("Reddit authorization expired. Reconnect Reddit Ads.");
      const tokens = { accessToken: token.access_token, refreshToken: typeof token.refresh_token === "string" ? token.refresh_token : this.config.refreshToken, expiresIn: token.expires_in };
      await this.config.onTokenRefresh?.(tokens);
      Object.assign(this.config, tokens);
      return this.request(path, method, data, false);
    }
    if (response.status === 204) return {};
    const body = row(await response.json().catch(() => ({})));
    if (!response.ok) {
      const error = row(body.error);
      const fields = Array.isArray(error.fields) ? error.fields.slice(0, 6).map(f => `${row(f).field}: ${row(f).message}`).join("; ") : "";
      throw Object.assign(new Error(this.redact(`Reddit API ${response.status}: ${String(error.message ?? "request_failed")} ${fields}${response.status === 429 ? `; Retry-After=${response.headers.get("retry-after") ?? "unspecified"}` : ""}`)), { status: response.status });
    }
    return body;
  }
  async list(path: string, limit = 100, cursor?: string): Promise<{ data: Row[]; next_cursor: string | null; truncated: boolean }> {
    const target = new URL(BASE + path);
    target.searchParams.set("page.size", String(limit));
    if (cursor) target.searchParams.set("page.token", cursor);
    const body = await this.request(target.pathname.slice("/api/v3".length) + target.search);
    if (!Array.isArray(body.data)) throw new Error("Reddit returned an invalid list.");
    const next = row(body.pagination).next_url;
    let nextCursor: string | null = null;
    if (next) {
      const u = new URL(String(next), BASE);
      if (u.origin !== target.origin || u.pathname !== target.pathname || u.username || u.password || u.hash) throw new Error("Unsafe Reddit pagination URL.");
      nextCursor = u.searchParams.get("page.token") ?? u.searchParams.get("page_token");
      if (!nextCursor) throw new Error("Reddit pagination cursor missing.");
    }
    return { data: body.data.map(row), next_cursor: nextCursor, truncated: Boolean(next) };
  }
  async all(path: string): Promise<Row[]> {
    const result: Row[] = [], seen = new Set<string>();
    let cursor: string | undefined;
    do {
      if (seen.size >= 30 || cursor && seen.has(cursor)) throw new Error("Reddit ownership lookup incomplete; narrow the scope.");
      if (cursor) seen.add(cursor);
      const page = await this.list(path, 100, cursor); result.push(...page.data); cursor = page.next_cursor ?? undefined;
    } while (cursor);
    return result;
  }
  async account(account: string): Promise<Row> {
    const entity = row((await this.request(`/ad_accounts/${nativeId(account)}`)).data);
    if (entity.id !== account) throw new Error("Reddit account not returned.");
    return entity;
  }
  async profile(profile: string, account: string) {
    if (!(await this.all(`/ad_accounts/${nativeId(account)}/profiles`)).some(p => p.id === profile)) throw new Error("Reddit profile is not attached to the selected account.");
  }
  async business(business: string, account: string) {
    if ((await this.account(account)).business_id !== business) throw new Error("Reddit business does not own the selected account.");
  }
  async entity(kind: string, id: string, account: string): Promise<Row> {
    if (kind === "creative_assets") {
      nativeId(id);
      for (const profile of await this.all(`/ad_accounts/${nativeId(account)}/profiles`)) {
        const assets = await this.all(`/profiles/${nativeId(profile.id)}/creative_assets?creative_asset_ids=${encodeURIComponent(id)}`);
        const found = assets.map(a => row(a.result ?? a)).find(a => a.id === id);
        if (found) return {...found, profile_id:profile.id};
      }
      throw new Error("Creative asset is not in an authorized account profile library.");
    }
    const value = row((await this.request(`/${kind}/${nativeId(id)}`)).data);
    if (value.id !== id) throw new Error("Reddit entity identity mismatch.");
    if (["product_catalogs"].includes(kind)) await this.business(String(value.business_id), account);
    else if (kind === "product_sets") await this.entity("product_catalogs", String(value.catalog_id ?? value.product_catalog_id), account);
    else if (["structured_posts", "creative_assets"].includes(kind)) await this.profile(String(value.profile_id), account);
    else if (value.ad_account_id !== account) throw new Error("Reddit entity does not belong to the selected ad account.");
    return value;
  }
}

export async function jobReceipt(config: RedditConfig, scope: Row): Promise<string> {
  if (!config.jobSigningKey) throw new Error("Reddit job signing key unavailable.");
  const payload = btoa(JSON.stringify(scope));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(config.jobSigningKey), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return payload + "." + btoa(String.fromCharCode(...signature));
}
export async function verifyJobReceipt(config: RedditConfig, receipt: string, account: string): Promise<Row> {
  if (!config.jobSigningKey) throw new Error("Reddit job signing key unavailable.");
  try {
    const [payload, signature, extra] = receipt.split(".");
    if (extra || !payload || !signature) throw new Error();
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(config.jobSigningKey), {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, Uint8Array.from(atob(signature), c => c.charCodeAt(0)), new TextEncoder().encode(payload))) throw new Error();
    const scope = row(JSON.parse(atob(payload)));
    if (scope.account !== account || typeof scope.expires !== "number" || scope.expires < Date.now()) throw new Error();
    return scope;
  } catch { throw new Error("Invalid or expired Reddit job receipt for this account."); }
}
