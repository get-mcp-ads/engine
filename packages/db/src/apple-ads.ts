export const APPLE_API = "https://api.ads.apple.com/v1";
export const APPLE_AUTHORIZE = "https://appleid.apple.com/auth/oauth2/v2/authorize";
export type AppleSigningConfig = { clientId: string; teamId: string; keyId: string; privateKey: string };
export type AppleTokens = { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
export type AppleEnvelope<T> = { result: T; pagination?: Record<string, unknown> };
export type AppleAcl = { adAccount: { id: number; name: string; orgId: number }; roles: string[] };

export class AppleAdsError extends Error {
  constructor(readonly status: number, readonly code: string, readonly uncertain = false, diagnostic = "") {
    super(`Apple Ads ${code} (HTTP ${status}).${diagnostic ? ` ${diagnostic}` : ""}${uncertain ? " The write may have completed. Read the resource before retrying." : ""}`);
  }
}

function validationDiagnostic(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const details = (error as { details?: unknown }).details;
  if (!Array.isArray(details)) return "";
  const codes = new Set(["INVALID_FIELD_ATTRIBUTE", "INVALID_VALUE_FIELD", "MISSING_REQUIRED_FIELD", "INVALID_DATE_RANGE"]);
  const safePath = /^(?:filters(?:\[\d{1,3}\])?(?:\.(?:field|operator|value|values))?|timeRange(?:\.(?:start|end|timeZone|granularity))?|pagination(?:\.(?:offset|pageSize))?|fields(?:\[\d{1,3}\])?|groupBy(?:\[\d{1,3}\])?|options(?:\.includeRows)?)$/;
  const issues = details.slice(0, 5).flatMap(detail => {
    if (!detail || !codes.has(detail.code)) return [];
    const paths = [...(Array.isArray(detail.info?.fields) ? detail.info.fields : []), detail.info?.field]
      .filter((path): path is string => typeof path === "string" && safePath.test(path));
    return [`${detail.code}${paths.length ? ` at ${[...new Set(paths)].join(", ")}` : ""}`];
  });
  return issues.length ? `${issues.join("; ")}. Review these request fields before retrying.` : "";
}

function b64url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, b => String.fromCharCode(b)).join("")).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
const encoded = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));

export async function appleClientSecret(config: AppleSigningConfig, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const pem = config.privateKey.replace(/\\n/g, "\n").replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const bytes = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", bytes, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const payload = `${encoded({ alg: "ES256", kid: config.keyId })}.${encoded({ iss: config.teamId, sub: config.clientId, aud: "https://appleid.apple.com", iat: now, exp: now + 300 })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(payload));
  return `${payload}.${b64url(new Uint8Array(signature))}`;
}

export async function appleTokens(config: AppleSigningConfig, grant: { code: string; redirectUri: string } | { refreshToken: string }): Promise<AppleTokens> {
  const refresh = "refreshToken" in grant;
  const fields = new URLSearchParams({ client_id: config.clientId, client_secret: await appleClientSecret(config),
    grant_type: refresh ? "refresh_token" : "authorization_code",
    ...(refresh ? { refresh_token: grant.refreshToken } : { code: grant.code, redirect_uri: grant.redirectUri }) });
  let response: Response;
  try {
    response = await fetch(refresh ? "https://appleid.apple.com/auth/token" : "https://appleid.apple.com/auth/oauth2/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: fields, signal: AbortSignal.timeout(20_000), redirect: "manual",
    });
  } catch { throw new AppleAdsError(0, "TOKEN_TRANSPORT_ERROR"); }
  const body = await response.json().catch(() => null) as (AppleTokens & { error?: string }) | null;
  if (!response.ok || !body || typeof body.access_token !== "string" || !body.access_token || !Number.isFinite(body.expires_in) || body.expires_in <= 0) {
    throw new AppleAdsError(response.status, body?.error === "invalid_grant" ? "INVALID_GRANT" : "TOKEN_EXCHANGE_FAILED");
  }
  if (!refresh && !body.refresh_token) throw new AppleAdsError(response.status, "REFRESH_TOKEN_MISSING");
  return body;
}

export function appleSigningConfig(env: Record<string, string | undefined>): AppleSigningConfig {
  const { ADS_APPLE_CLIENT_ID: clientId, ADS_APPLE_TEAM_ID: teamId, ADS_APPLE_KEY_ID: keyId, ADS_APPLE_PRIVATE_KEY: privateKey } = env;
  if (!clientId || !teamId || !keyId || !privateKey) throw new Error("Apple Ads OAuth signing credentials are not configured.");
  return { clientId, teamId, keyId, privateKey };
}

export class AppleAdsClient {
  constructor(private readonly accessToken: string) {}
  async request<T = Record<string, unknown>>(path: string, accountId?: string, body?: unknown, method: "GET" | "POST" | "PUT" = body === undefined ? "GET" : "POST", write = false): Promise<AppleEnvelope<T>> {
    if (!/^\/[a-z0-9/-]+$/.test(path) || path.includes("//") || accountId !== undefined && !/^[1-9]\d{0,14}$/.test(accountId)) throw new Error("Invalid Apple Ads request path or account.");
    let response: Response;
    try {
      response = await fetch(APPLE_API + path, {
        method, headers: { Authorization: `Bearer ${this.accessToken}`, Accept: "application/json", "Content-Type": "application/json",
          ...(accountId ? { "X-AP-Context": `adAccountId=${accountId}` } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25_000), redirect: "manual",
      });
    } catch { throw new AppleAdsError(0, "TRANSPORT_ERROR", write); }
    const payload = await response.json().catch(() => null) as (AppleEnvelope<T> & { error?: unknown }) | null;
    if (!response.ok || !payload || payload.error || !("result" in payload)) {
      const code = response.status === 400 ? "VALIDATION_ERROR" : response.status === 401 ? "AUTHORIZATION_EXPIRED" : response.status === 403 ? "PERMISSION_DENIED" : response.status === 429 ? "RATE_LIMITED" : "REQUEST_FAILED";
      throw new AppleAdsError(response.status, code, write && (response.status >= 500 || response.ok), response.status === 400 ? validationDiagnostic(payload?.error) : "");
    }
    return payload;
  }
  async acls(): Promise<AppleAcl[]> {
    const { result } = await this.request<{ acls: AppleAcl[] }>("/acls");
    if (!Array.isArray(result?.acls)) throw new AppleAdsError(200, "INVALID_ACLS");
    return result.acls;
  }
}
