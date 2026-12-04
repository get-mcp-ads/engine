import type { BingIdentity } from "./client";

const PROVIDERS = {
  Microsoft: {
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "https://ads.microsoft.com/msads.manage offline_access",
  },
  Google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope: "openid email profile",
  },
} as const;
export type BingOAuthCredentials = { identityProvider: BingIdentity; clientId: string; clientSecret: string };
export type BingTokens = { accessToken: string; refreshToken: string; expiresIn: number; scope: string | null };
function provider(credentials: BingOAuthCredentials) {
  if (!Object.hasOwn(PROVIDERS, credentials.identityProvider) || !credentials.clientId || !credentials.clientSecret) throw new Error("Microsoft Advertising OAuth client is not configured.");
  return PROVIDERS[credentials.identityProvider];
}
function redirect(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) throw new Error("Microsoft Advertising requires a registered HTTPS callback.");
  return url.href;
}
export async function bingAuthorizationUrl(credentials: BingOAuthCredentials, redirectUri: string, state: string, verifier: string): Promise<string> {
  const config = provider(credentials);
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(state) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new Error("Strong OAuth state and PKCE verifier required.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const query = new URLSearchParams({ client_id: credentials.clientId, response_type: "code", redirect_uri: redirect(redirectUri), state, scope: config.scope, code_challenge: challenge, code_challenge_method: "S256", ...(credentials.identityProvider === "Google" ? { access_type: "offline", prompt: "consent" } : {}) });
  return `${config.authorize}?${query}`;
}
async function tokenRequest(credentials: BingOAuthCredentials, fields: Record<string, string>, previousRefreshToken?: string): Promise<BingTokens> {
  const config = provider(credentials);
  const response = await fetch(config.token, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: credentials.clientId, client_secret: credentials.clientSecret, ...(credentials.identityProvider === "Microsoft" ? { scope: config.scope } : {}), ...fields }),
  });
  const raw = await response.json().catch(() => null);
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!response.ok || !value || typeof value.access_token !== "string" || !value.access_token || typeof value.expires_in !== "number" || !Number.isFinite(value.expires_in) || value.expires_in <= 0) throw new Error(`Microsoft Advertising OAuth failed (HTTP ${response.status}); reconnect if authorization expired.`);
  const refreshToken = typeof value.refresh_token === "string" && value.refresh_token ? value.refresh_token : previousRefreshToken;
  if (!refreshToken) throw new Error("Microsoft Advertising requires permanent consent; no refresh token was returned.");
  return { accessToken: value.access_token, refreshToken, expiresIn: value.expires_in, scope: typeof value.scope === "string" ? value.scope : null };
}
export function exchangeBingCode(credentials: BingOAuthCredentials, code: string, redirectUri: string, verifier: string): Promise<BingTokens> {
  if (!code || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new Error("Microsoft Advertising code and PKCE verifier required.");
  return tokenRequest(credentials, { grant_type: "authorization_code", code, redirect_uri: redirect(redirectUri), code_verifier: verifier });
}
export function refreshBingToken(credentials: BingOAuthCredentials, refreshToken: string): Promise<BingTokens> {
  if (!refreshToken) throw new Error("Microsoft Advertising refresh token missing.");
  return tokenRequest(credentials, { grant_type: "refresh_token", refresh_token: refreshToken }, refreshToken);
}
