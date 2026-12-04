import type { AvailableAccount } from "@/lib/platform-accounts";
import { credentialsFor, PROVIDERS } from "@/lib/oauth/providers";
import type { TokenSet } from "@/lib/oauth/flow";

const BASE = "https://ads-api.reddit.com/api/v3";
const USER_AGENT = PROVIDERS.reddit_ads.userAgent!;
type Named = { id: string; name?: string };
type AdAccount = Named & { currency?: string; time_zone_id?: string; business_id?: string };

async function request(url: string, token: string): Promise<Record<string, unknown>> {
  const target = new URL(url);
  if (target.origin !== "https://ads-api.reddit.com" || !target.pathname.startsWith("/api/v3/") || target.username || target.password || target.hash) {
    throw new Error("reddit_unsafe_url");
  }
  const response = await fetch(target, {
    headers: { authorization: `Bearer ${token}`, "user-agent": USER_AGENT, accept: "application/json" },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`reddit_http_${response.status}`);
  try {
    const body = await response.json();
    if (!body || typeof body !== "object") throw new Error();
    return body;
  } catch { throw new Error("reddit_invalid_response"); }
}

async function pages<T extends Named>(path: string, token: string): Promise<T[]> {
  let next: string | null = BASE + path;
  const initialPath = new URL(next).pathname;
  const visited = new Set<string>();
  const result: T[] = [];
  while (next) {
    if (visited.has(next) || visited.size >= 50) throw new Error("reddit_pagination_limit");
    if (new URL(next).pathname !== initialPath) throw new Error("reddit_unsafe_pagination");
    visited.add(next);
    const body = await request(next, token);
    if (!Array.isArray(body.data) || body.data.some((row) => !row || typeof row.id !== "string" || !row.id)) {
      throw new Error("reddit_invalid_response");
    }
    result.push(...body.data as T[]);
    const pagination = body.pagination as { next_url?: unknown } | undefined;
    const value = pagination?.next_url;
    if (value != null && typeof value !== "string") throw new Error("reddit_invalid_pagination");
    next = value ? value as string : null;
  }
  return result;
}

export async function listRedditAccounts(token: string): Promise<AvailableAccount[]> {
  const businesses = await pages<Named>("/me/businesses", token);
  const accounts = new Map<string, AvailableAccount>();
  for (const business of businesses) {
    const rows = await pages<AdAccount>(`/businesses/${encodeURIComponent(business.id)}/ad_accounts`, token);
    for (const row of rows) {
      accounts.set(row.id, {
        id: row.id, label: row.name || row.id, currency: row.currency,
        detail: [business.name, row.currency, row.time_zone_id].filter(Boolean).join(" · "),
      });
    }
  }
  return [...accounts.values()];
}

export async function refreshRedditToken(refreshToken: string): Promise<TokenSet> {
  const config = PROVIDERS.reddit_ads;
  const credentials = credentialsFor(config);
  if (!credentials) throw new Error("reddit_credentials_missing");
  const response = await fetch(config.tokenUrl, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000),
    headers: {
      authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT,
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
  });
  if (!response.ok) throw new Error(`reddit_refresh_http_${response.status}`);
  let body;
  try { body = await response.json(); } catch { throw new Error("reddit_refresh_invalid"); }
  if (!body || typeof body.access_token !== "string" || !body.access_token ||
      typeof body.expires_in !== "number" || !Number.isFinite(body.expires_in) || body.expires_in <= 0) {
    throw new Error("reddit_refresh_invalid");
  }
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : refreshToken,
    expiresIn: body.expires_in, scope: typeof body.scope === "string" ? body.scope : null, raw: {},
  };
}
