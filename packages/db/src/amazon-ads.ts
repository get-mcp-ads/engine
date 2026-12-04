export const AMAZON_REGIONS = {
  NA: "https://advertising-api.amazon.com",
  EU: "https://advertising-api-eu.amazon.com",
  FE: "https://advertising-api-fe.amazon.com",
} as const;
export type AmazonRegion = keyof typeof AMAZON_REGIONS;
export type AmazonProfile = {
  profileId: number | string; countryCode: string; currencyCode: string; timezone: string;
  accountInfo: { id: string; name?: string; type?: string; marketplaceStringId?: string };
};
export type AmazonAccount = { id: string; label: string; detail: string; currency: string; region: AmazonRegion; profileId: string; timezone: string };

export function amazonAccount(id: string): { region: AmazonRegion; profileId: string } {
  const match = /^(NA|EU|FE):([1-9]\d{0,19})$/.exec(id);
  if (!match) throw new Error("Use the exact Amazon account ID from list_accounts, including its region (EU:123…).");
  return { region: match[1] as AmazonRegion, profileId: match[2] };
}

export class AmazonAdsError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null = null, readonly detail = "") {
    super(`Amazon Ads request failed (HTTP ${status}).${detail ? ` ${detail}` : ""}${status === 401 ? " Reconnect Amazon Ads." : status === 429 ? " Retry after the provider delay." : detail ? "" : " Check the application's Ads scope and this profile's permissions."}`);
  }
}
export async function amazonErrorDetail(response: Response): Promise<string> {
  const text = (await response.text().catch(() => "")).slice(0, 4000);
  let body: any;
  try { body = JSON.parse(text); } catch { return ""; }
  const items = [body, ...(Array.isArray(body?.errors) ? body.errors : []), ...(Array.isArray(body?.error) ? body.error : []), ...(Array.isArray(body) ? body : [])];
  const parts = items.flatMap((item: any) => [item?.code, item?.errorType, item?.message ?? item?.details ?? item?.description].filter((v: unknown) => typeof v === "string" && v.trim())) as string[];
  return [...new Set(parts)].join(" ").replace(/\s+/g, " ").slice(0, 500);
}

export function parseAmazonJson(text: string): any {
  return JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, token => {
    if (token.startsWith('"') || !/^-?\d+$/.test(token)) return token;
    return Number.isSafeInteger(Number(token)) ? token : JSON.stringify(token);
  }));
}
export class AmazonInteger {
  constructor(readonly value: string) {
    if (!/^[1-9]\d{0,19}$/.test(value)) throw new Error("Invalid native Amazon integer ID.");
  }
}
export function stringifyAmazonJson(value: any): string {
  if (value instanceof AmazonInteger) return value.value;
  if (Array.isArray(value)) return `[${value.map(v => v === undefined ? "null" : stringifyAmazonJson(v)).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([,v])=>v!==undefined).map(([k,v])=>`${JSON.stringify(k)}:${stringifyAmazonJson(v)}`).join(",")}}`;
  if (typeof value === "number" && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))) throw new Error("Unsafe numeric Amazon value; supply IDs as strings.");
  return JSON.stringify(value);
}

export class AmazonAdsClient {
  constructor(private accessToken: string, private clientId: string) {}

  async request<T>(region: AmazonRegion, path: string, profileId?: string, method = "GET", body?: unknown, mediaType = "application/json", acceptType = mediaType): Promise<T> {
    const pathname = path.split("?")[0];
    const allowed = /^\/(v2\/profiles(?:\/[1-9]\d*)?|sp\/(campaigns|adGroups|productAds|keywords|targets|negativeKeywords|negativeTargets|campaignNegativeKeywords|campaignNegativeTargets)(\/list)?|sp\/campaigns\/delete|sb\/v4\/(campaigns|adGroups|ads)(\/(list|delete|productCollection|productCollectionExtended|video|brandVideo|storeSpotlight|autoCollection|manualCollection))?|sb\/ads\/creatives\/(list|productCollection|productCollectionExtended|video|brandVideo|storeSpotlight|autoCollection|manualCollection)|sb\/(keywords|negativeKeywords|targets|negativeTargets)(\/(list|[1-9]\d*))?|brands|sd\/(campaigns|adGroups|productAds|targets|negativeTargets|creatives)(\/[1-9]\d*)?|assets(?:\/(search|upload|register))?|product\/metadata|reporting\/reports(?:\/[a-zA-Z0-9-]+)?)$/;
    if (!Object.hasOwn(AMAZON_REGIONS, region) || path.includes("#") || !allowed.test(pathname)) throw new Error("Unsupported Amazon Ads endpoint.");
    if (path.includes("?") && !/^\/(assets|brands|sd\/(campaigns|adGroups|productAds|targets|negativeTargets|creatives)|sb\/(keywords|negativeKeywords))$/.test(pathname)) throw new Error("Unsupported Amazon Ads query.");
    if (profileId && !/^[1-9]\d{0,19}$/.test(profileId)) throw new Error("Invalid Amazon profile ID.");
    if (!this.accessToken || !this.clientId) throw new Error("Amazon Ads credentials are missing.");
    const response = await fetch(`${AMAZON_REGIONS[region]}${path}`, {
      method, redirect: "manual", signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${this.accessToken}`, "Amazon-Advertising-API-ClientId": this.clientId,
        ...(profileId ? { "Amazon-Advertising-API-Scope": profileId } : {}), accept: acceptType,
        ...(body !== undefined ? { "content-type": mediaType } : {}) },
      ...(body !== undefined ? { body: stringifyAmazonJson(body) } : {}),
    }).catch(() => { throw new Error("Amazon Ads request interrupted. The outcome of any mutation is unknown; read the entity before retrying."); });
    if (!response.ok) throw new AmazonAdsError(response.status, response.headers.get("retry-after"), response.status === 401 ? "" : await amazonErrorDetail(response));
    if (response.status === 204) return {} as T;
    return response.text().then(parseAmazonJson).catch(() => { throw new Error("Amazon Ads returned an invalid JSON response."); }) as Promise<T>;
  }

  async profiles(): Promise<AmazonAccount[]> {
    const groups = await Promise.all((Object.keys(AMAZON_REGIONS) as AmazonRegion[]).map(async region => {
      const profiles = await this.request<AmazonProfile[]>(region, "/v2/profiles");
      if (!Array.isArray(profiles)) throw new Error("Invalid Amazon profile response.");
      return profiles.map(profile => {
        if (typeof profile.profileId === "number" && !Number.isSafeInteger(profile.profileId)) throw new Error("Amazon returned an unsafe numeric profile ID.");
        const profileId = String(profile.profileId);
        const id = `${region}:${profileId}`;
        amazonAccount(id);
        return { id, label: profile.accountInfo?.name || profileId, region, profileId, currency: profile.currencyCode,
          timezone: profile.timezone, detail: [region, profile.countryCode, profile.currencyCode, profile.timezone, profileId].filter(Boolean).join(" · ") };
      });
    }));
    return groups.flat();
  }
}

export async function refreshAmazonToken(clientId: string, clientSecret: string, refreshToken: string) {
  const response = await fetch("https://api.amazon.com/auth/o2/token", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }),
  });
  if (!response.ok) throw new AmazonAdsError(response.status);
  const value = await response.json() as Record<string, unknown>;
  if (typeof value.access_token !== "string" || !value.access_token || typeof value.expires_in !== "number" || value.expires_in <= 0 || !Number.isFinite(value.expires_in)) throw new Error("Amazon returned an invalid token response.");
  return { accessToken: value.access_token, refreshToken: typeof value.refresh_token === "string" && value.refresh_token ? value.refresh_token : refreshToken,
    expiresAt: new Date(Date.now() + value.expires_in * 1000).toISOString() };
}
