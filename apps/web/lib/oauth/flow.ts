import { withMetaPagePosts } from "./meta-page-posts";
import { withGoogleDataManager } from "./google-data-manager";
import { appleTokens, appleSigningConfig, AppleAdsClient } from "@get-mcp-ads/db/apple-ads";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { oauthRedirectUri } from "@/lib/app-url";
import type { OAuthPlatformId } from "@/lib/platforms";
import { credentialsFor, PROVIDERS, type ProviderConfig } from "./providers";
import { ROUND_TRIP_COOKIE_PATH, roundTripCookieName } from "./round-trip-cookies";
import {
  googleOAuthCredentials,
  isGoogleOAuthPlatform,
  parseGoogleOAuthClient,
  preferredGoogleOAuthClient,
  type GoogleOAuthClient,
} from "@get-mcp-ads/db/google-oauth";

const MAX_AGE_SECONDS = 600;

function base64url(buffer: Buffer): string {
  return buffer.toString("base64url");
}

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export type TokenSet = {
  oauthClient?: GoogleOAuthClient;
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  scope: string | null;
  raw: Record<string, unknown>;
};

export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export type SessionCookie = {
  name: string;
  value: string;
  options: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: "lax";
    path: string;
    maxAge: number;
  };
};

export type Authorization = { url: string; cookies: SessionCookie[] };

function roundTripCredentials(platform: OAuthPlatformId, config: ProviderConfig, googleClient?: GoogleOAuthClient) {
  if (!isGoogleOAuthPlatform(platform)) return credentialsFor(config);
  return googleOAuthCredentials(process.env, googleClient ?? preferredGoogleOAuthClient(process.env));
}

export function beginAuthorization(platform: OAuthPlatformId, request: { metaPagePosts?: boolean; googleDataManager?: boolean } = {}): Authorization {
  if (platform === "amazon_ads" && process.env.ADS_AMAZON_MCP_ENABLED !== "true") throw new OAuthError("source_unavailable", "Amazon Ads is not enabled on this deployment.", 503);
  const config = PROVIDERS[platform];
  const googleClient = isGoogleOAuthPlatform(platform) ? preferredGoogleOAuthClient(process.env) : undefined;
  const credentials = roundTripCredentials(platform, config, googleClient);
  if (!credentials) {
    throw new OAuthError(
      "credentials_missing",
      `Identifiants absents : renseignez ${config.clientIdEnv} et ${config.clientSecretEnv}.`,
      501,
    );
  }

  const state = base64url(randomBytes(32));
  const dialect = config.dialect ?? {};
  const params = new URLSearchParams({
    [dialect.clientIdParam ?? "client_id"]: credentials.clientId,
    redirect_uri: oauthRedirectUri(platform),
    ...(dialect.sendResponseType === false ? {} : { response_type: "code" }),
    state,
    ...(config.extraAuthParams ?? {}),
  });
  if (config.scopes.length > 0 && !(config.provider === "meta" && params.has("config_id"))) {
    params.set("scope", config.scopes.map((s) => s.value).join(" "));
  }
  if (request.metaPagePosts && platform === "meta_ads") withMetaPagePosts(params);
  if (request.googleDataManager && platform === "google_ads") withGoogleDataManager(params);

  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: ROUND_TRIP_COOKIE_PATH,
    maxAge: MAX_AGE_SECONDS,
  };

  const jar: SessionCookie[] = [
    { name: roundTripCookieName("state", platform), value: `${platform}:${state}`, options },
  ];

  if (config.usesPkce) {
    const verifier = base64url(randomBytes(48));
    const challenge = base64url(createHash("sha256").update(verifier).digest());
    params.set("code_challenge", challenge);
    params.set("code_challenge_method", "S256");
    jar.push({ name: roundTripCookieName("verifier", platform), value: verifier, options });
  }
  if (googleClient && googleClient !== "legacy") jar.push({ name: roundTripCookieName("googleClient", platform), value: googleClient, options });

  return { url: `${config.authorizeUrl}?${params.toString()}`, cookies: jar };
}

export function consumeState(
  platform: OAuthPlatformId,
  received: string | null,
  storedState: string | undefined,
  storedVerifier: string | undefined,
): string {
  if (!received) throw new OAuthError("state_missing", "Missing state parameter.");
  if (!storedState) {
    throw new OAuthError("state_expired", "Authorization session expired. Start the connection again.");
  }

  const separator = storedState.indexOf(":");
  const storedPlatform = storedState.slice(0, separator);
  const storedValue = storedState.slice(separator + 1);

  if (storedPlatform !== platform || !storedValue || !safeEquals(storedValue, received)) {
    throw new OAuthError("state_mismatch", "State is invalid. Start the connection again.");
  }

  return storedVerifier ?? "";
}

export async function exchangeCode(
  platform: OAuthPlatformId,
  code: string,
  verifier: string,
  googleClientCookie?: string,
): Promise<TokenSet> {
  if (platform === "amazon_ads" && process.env.ADS_AMAZON_MCP_ENABLED !== "true") throw new OAuthError("source_unavailable", "Amazon Ads is not enabled on this deployment.", 503);
  const config = PROVIDERS[platform];
  const googleClient = isGoogleOAuthPlatform(platform) ? parseGoogleOAuthClient(googleClientCookie) : undefined;
  const credentials = roundTripCredentials(platform, config, googleClient);
  if (!credentials) {
    throw new OAuthError("credentials_missing", "Identifiants absents.", 501);
  }

  if (platform === "apple_ads") {
    try {
      const payload = await appleTokens(appleSigningConfig(process.env), { code, redirectUri: oauthRedirectUri(platform) });
      const me = await new AppleAdsClient(payload.access_token).request<{ userId: number; orgId: number }>("/me");
      return { accessToken: payload.access_token, refreshToken: payload.refresh_token!, expiresIn: payload.expires_in, scope: payload.scope ?? "searchads", raw: { appleUserId: String(me.result.userId), appleOrgId: String(me.result.orgId) } };
    } catch { throw new OAuthError("apple_exchange_failed", "Apple authorization failed. Start a new connection."); }
  }

  const dialect = config.dialect ?? {};
  const names = dialect.tokenFields ?? {};

  const fields: Record<string, string> = {
    grant_type: names.grantType ?? "authorization_code",
    [names.code ?? "code"]: code,
    ...(dialect.tokenAuth === "basic" ? {} : {
      [names.clientId ?? "client_id"]: credentials.clientId,
      [names.clientSecret ?? "client_secret"]: credentials.clientSecret,
    }),
  };
  if (names.redirectUri !== null) {
    fields[names.redirectUri ?? "redirect_uri"] = oauthRedirectUri(platform);
  }
  if (config.usesPkce && verifier) {
    fields.code_verifier = verifier;
  }

  const basic = config.tokenAuthMethod === "client_secret_basic" || dialect.tokenAuth === "basic";
  if (basic) delete fields[names.clientSecret ?? "client_secret"];
  const asJson = dialect.tokenBody === "json";
  const response = await fetch(config.tokenUrl, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": asJson ? "application/json" : "application/x-www-form-urlencoded",
      accept: "application/json",
      ...(config.userAgent ? { "user-agent": config.userAgent } : {}),
      ...(basic ? { authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}` } : {}),
    },
    body: asJson ? JSON.stringify(fields) : new URLSearchParams(fields),
  });

  const text = await response.text();
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new OAuthError("token_response_invalid", (config.provider === "reddit" || config.provider === "x" || config.provider === "amazon" || config.provider === "linkedin") ? `${config.provider === "x" ? "X" : config.provider === "amazon" ? "Amazon" : config.provider === "linkedin" ? "LinkedIn" : "Reddit"} returned an invalid token response.` : `Unreadable provider response: ${text.slice(0, 200)}`);
  }

  if (!response.ok) {
    const detail =
      (payload.error_description as string) ?? (payload.error as string) ?? response.statusText;
    throw new OAuthError("token_exchange_failed", (config.provider === "reddit" || config.provider === "x" || config.provider === "amazon" || config.provider === "linkedin") ? `${config.provider === "x" ? "X" : config.provider === "amazon" ? "Amazon" : config.provider === "linkedin" ? "LinkedIn" : "Reddit"} token exchange failed (HTTP ${response.status}).` : `Exchange refused: ${detail}`);
  }

  const tokens = normalizeTokens(config, payload);
  if (googleClient) tokens.oauthClient = googleClient;
  if (platform === "linkedin_ads" && (typeof tokens.accessToken !== "string" || !tokens.accessToken || typeof tokens.expiresIn !== "number" || !Number.isFinite(tokens.expiresIn) || tokens.expiresIn <= 0 ||
    payload.refresh_token !== undefined && (typeof payload.refresh_token !== "string" || !payload.refresh_token) ||
    payload.refresh_token_expires_in !== undefined && (typeof payload.refresh_token_expires_in !== "number" || !Number.isFinite(payload.refresh_token_expires_in) || payload.refresh_token_expires_in <= 0)))
    throw new OAuthError("token_response_invalid", "LinkedIn did not return a valid authorization. Reconnect LinkedIn Ads.");
  if (platform === "x_ads" && (!tokens.accessToken || !tokens.refreshToken || (!Number.isFinite(tokens.expiresIn) || Number(tokens.expiresIn) <= 0) || !tokens.scope?.split(" ").includes("ads.read"))) {
    throw new OAuthError("token_response_invalid", "X did not grant a renewable Ads authorization. Reconnect X Ads.");
  }
  if (platform === "amazon_ads" && (typeof tokens.accessToken !== "string" || !tokens.accessToken || typeof tokens.refreshToken !== "string" || !tokens.refreshToken || !Number.isFinite(tokens.expiresIn) || Number(tokens.expiresIn) <= 0)) throw new OAuthError("token_response_invalid", "Amazon did not grant renewable access. Reconnect Amazon Ads.");
  return tokens;
}

function normalizeTokens(config: ProviderConfig, payload: Record<string, unknown>): TokenSet {
  if (config.provider === "tiktok") {
    const code = payload.code;
    if (code !== undefined && code !== 0) {
      throw new OAuthError("token_exchange_failed", `TikTok : ${String(payload.message ?? code)}`);
    }
    payload = (payload.data as Record<string, unknown>) ?? payload;
  }

  if (config.provider === "reddit" && (
    typeof payload.access_token !== "string" || !payload.access_token ||
    typeof payload.refresh_token !== "string" || !payload.refresh_token ||
    typeof payload.expires_in !== "number" || !Number.isFinite(payload.expires_in) || payload.expires_in <= 0
  )) throw new OAuthError("reddit_token_invalid", "Reddit did not return a permanent authorization.");

  const accessToken = (payload.access_token as string) ?? null;
  if (!accessToken) {
    throw new OAuthError("token_missing", "The provider did not return an access token.");
  }

  const expires = payload.expires_in ?? payload.access_token_expire_in;

  return {
    accessToken,
    refreshToken: (payload.refresh_token as string) ?? null,
    expiresIn: typeof expires === "number" ? expires : null,
    scope: (payload.scope as string) ?? null,
    raw: payload,
  };
}
