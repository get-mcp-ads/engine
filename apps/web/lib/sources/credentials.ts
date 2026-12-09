import { AdjustError } from "@get-mcp-ads/db/adjust";
import { AppsFlyerError } from "@get-mcp-ads/db/appsflyer";
import { AppsFlyerDashboardClient } from "@get-mcp-ads/db/appsflyer-mcp";
import { OpenAIAdsClient, OpenAIAdsError } from "@get-mcp-ads/db/openai-ads";
import { encodeRtbBasicCredentials, RtbHouseClient, RtbHouseError } from "@get-mcp-ads/db/rtbhouse";
import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import type { TokenSet } from "@/lib/oauth/flow";
import { listAvailableAccounts, type AvailableAccount } from "@/lib/platform-accounts";
import { workspaceSql } from "@/lib/workspace-db";

export { CREDENTIAL_SOURCES, isCredentialSource, type CredentialSource } from "./credential-sources";

export type CredentialCheck =
  | { ok: true; tokens: TokenSet; available: AvailableAccount[]; connectionId?: string }
  | { ok: false; error: string; reason: "no_accounts" | "connection_failed" | "expired_token" };

export function adjustTokenProblem(token: string): string | null {
  return !token || token.length > 4096 || /\s/.test(token) ? "Paste your Adjust API token." : null;
}

export function openAIAdsTokenProblem(token: string): string | null {
  return !token || token.length > 4096 || /\s/.test(token)
    ? "Paste an Ads Management API key from this ad account's Ads Manager settings."
    : null;
}

export async function checkOpenAIAds(orgId: string, token: string, connectionTarget?: string | null, owner?: string): Promise<CredentialCheck> {
  if (process.env.ADS_OPENAI_ENABLED !== "true") return { ok: false, reason: "connection_failed", error: "ChatGPT Ads is not enabled on this deployment." };
  const problem = openAIAdsTokenProblem(token);
  if (problem) return { ok: false, reason: "connection_failed", error: problem };
  try {
    const connectionId = await validateConnectionTarget(orgId, "openai_ads", connectionTarget ?? "", owner);
    const account = await new OpenAIAdsClient(token).account();
    return {
      ok: true,
      connectionId,
      available: [{ id: account.id, label: account.account_name || account.name, currency: account.currency_code, detail: [account.id, account.currency_code, account.timezone].join(" · ") }],
      tokens: { accessToken: token, refreshToken: null, expiresIn: null, scope: "ads:management", raw: { openaiAdAccountId: account.id, currency: account.currency_code, timezone: account.timezone } },
    };
  } catch (error) {
    const message = error instanceof OpenAIAdsError
      ? `${error.message}${error.requestId ? ` Request reference: ${error.requestId}.` : ""}`
      : "ChatGPT Ads could not be connected. Try again later.";
    return { ok: false, reason: "connection_failed", error: message.split(token).join("[REDACTED]") };
  }
}

export async function checkAdjust(orgId: string, token: string, connectionTarget?: string | null, owner?: string): Promise<CredentialCheck> {
  try {
    const connectionId = await validateConnectionTarget(orgId, "adjust", connectionTarget ?? "", owner);
    let environment: "production" | "sandbox" = "production";
    if (connectionId) {
      const [stored] = await workspaceSql<{ environment: string }>`SELECT metadata->>'environment' AS environment FROM ad_connections WHERE org_id=${orgId}::uuid AND id=${connectionId}::uuid AND platform='adjust'`;
      if (!stored || stored.environment !== "production" && stored.environment !== "sandbox") throw new AdjustError(400, "This Adjust connection needs to be added again.");
      environment = stored.environment;
    }
    const apps = await listAvailableAccounts("adjust", token);
    if (!apps.length) return { ok: false, reason: "no_accounts", error: "No applications are accessible. Ask your Adjust administrator for reporting access to the applications you need." };
    return { ok: true, connectionId, available: apps, tokens: { accessToken: token, refreshToken: null, expiresIn: null, scope: null, raw: { environment } } };
  } catch (error) {
    return { ok: false, reason: "connection_failed", error: error instanceof AdjustError ? error.message : "Adjust could not be connected. Try again." };
  }
}

export function appsFlyerTokenProblem(token: string, mcpToken: string): string | null {
  if (!token || token.length > 16384 || /\s/.test(token)) return "Paste your AppsFlyer API V2 reporting token.";
  if (mcpToken && (mcpToken.length > 16384 || /\s/.test(mcpToken) || mcpToken === token)) return "Use a separate AppsFlyer token of type MCP for dashboard analytics.";
  return null;
}

let appsFlyerPlatformReady: Promise<unknown> | null = null;
function appsFlyerPlatform() {
  appsFlyerPlatformReady ??= workspaceSql`ALTER TYPE platform ADD VALUE IF NOT EXISTS 'appsflyer'`.catch(() => {
    appsFlyerPlatformReady = null;
  });
  return appsFlyerPlatformReady;
}

export async function checkAppsFlyer(orgId: string, token: string, mcpToken: string, connectionTarget?: string | null, owner?: string): Promise<CredentialCheck> {
  const problem = appsFlyerTokenProblem(token, mcpToken);
  if (problem) return { ok: false, reason: "connection_failed", error: problem };
  await appsFlyerPlatform();
  try {
    const connectionId = await validateConnectionTarget(orgId, "appsflyer", connectionTarget ?? "", owner);
    const apps = await listAvailableAccounts("appsflyer", token);
    if (!apps.length) return { ok: false, reason: "no_accounts", error: "No applications are accessible with this token. Ask your AppsFlyer administrator for API access to the applications you need." };
    if (mcpToken) {
      const dashboard = new AppsFlyerDashboardClient(mcpToken, { allowedAppIds: apps.map(app => app.id) });
      try { await dashboard.verify(); } finally { await dashboard.close(); }
    }
    return { ok: true, connectionId, available: apps, tokens: { accessToken: token, refreshToken: null, expiresIn: null, scope: null, raw: mcpToken ? { appsflyerMcpToken: mcpToken } : {} } };
  } catch (error) {
    return { ok: false, reason: "connection_failed", error: error instanceof AppsFlyerError ? error.message : "AppsFlyer could not be connected. Try again." };
  }
}

export type RtbMethod = "basic" | "api_token";

export function rtbCredential(form: FormData): { method: RtbMethod; credential: string } | { error: string } {
  const method = form.get("authMethod") ?? (form.has("token") ? "api_token" : "basic");
  if (method === "basic") {
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? ""); // Password whitespace is significant.
    if (email.length > 254 || !/^[^\s:@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter your RTB House email address." };
    if (!password || password.length > 4096) return { error: "Enter your RTB House password." };
    return { method, credential: encodeRtbBasicCredentials(email, password) };
  }
  if (method === "api_token") {
    const credential = String(form.get("token") ?? "").trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(credential)) return { error: "Paste the 43-character API token from RTB House." };
    return { method, credential };
  }
  return { error: "Choose email and password or an API token." };
}

export async function checkRtbHouse(orgId: string, method: RtbMethod, credential: string, connectionTarget?: string | null, owner?: string): Promise<CredentialCheck> {
  try {
    const connectionId = await validateConnectionTarget(orgId, "rtb_house", connectionTarget ?? "", owner);
    const api = new RtbHouseClient(credential);
    const [details, advertisers] = await Promise.all([
      method === "api_token" ? api.tokenDetails() : Promise.resolve(null),
      listAvailableAccounts("rtb_house", credential),
    ]);
    const expiresIn = details ? Math.floor((Date.parse(details.expiresAt) - Date.now()) / 1000) : null;
    if (expiresIn !== null && (!Number.isFinite(expiresIn) || expiresIn <= 60)) return { ok: false, reason: "expired_token", error: "This token has expired or is about to expire. Create a new token in RTB House." };
    if (!advertisers.length) return { ok: false, reason: "no_accounts", error: "Connected, but no advertiser is accessible. Ask your RTB House administrator to grant account access." };
    return { ok: true, connectionId, available: advertisers, tokens: { accessToken: credential, refreshToken: null, expiresIn, scope: null, raw: {} } };
  } catch (error) {
    return { ok: false, reason: "connection_failed", error: error instanceof RtbHouseError ? error.message : "Connection could not be saved. Try again." };
  }
}
