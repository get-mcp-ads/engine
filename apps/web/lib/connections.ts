import { openaiAdAccountId } from "@get-mcp-ads/db/openai-ads";
import { workspaceSql } from "./workspace-db";
import { encryptToken } from "@get-mcp-ads/db/crypto";
import { isGoogleOAuthPlatform, parseGoogleOAuthClient } from "@get-mcp-ads/db/google-oauth";
import { rtbAuthMethod } from "@get-mcp-ads/db/rtbhouse";
import { shopifyShopDomain } from "@get-mcp-ads/db/shopify";
import { adConnections } from "@get-mcp-ads/db/schema";
import type { PlatformId } from "@/lib/platforms";
import type { AvailableAccount } from "@/lib/platform-accounts";
import type { TokenSet } from "@/lib/oauth/flow";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { rowsOf } from "./rows";

export async function saveConnection(
  orgId: string,
  platform: PlatformId,
  tokens: TokenSet,
  available: AvailableAccount[] = [],
  connectionId?: string,
  label?: string,
  owner?: { userId: string; scoped: boolean },
): Promise<string> {
  if (platform === "amazon_ads" && !tokens.refreshToken) throw new Error("Amazon requires a fresh refresh token on authorization.");
  if (platform === "apple_ads" && !tokens.refreshToken) throw new Error("Apple requires a fresh refresh token on every new authorization.");
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key) {
    throw new Error("TOKEN_ENCRYPTION_KEY is missing: refusing to write a token in plain text.");
  }
  const shopifyShop = platform === "shopify" ? shopifyShopDomain(tokens.raw.shop) : null;
  if (platform === "shopify" && (!shopifyShop || !tokens.refreshToken || available.length !== 1 || available[0].id !== shopifyShop)) throw new Error("Shopify requires the store its tokens were issued for.");

  if (platform === "openai_ads") {
    const verifiedId = openaiAdAccountId(tokens.raw.openaiAdAccountId);
    if (available.length !== 1 || available[0].id !== verifiedId || !tokens.raw.currency || !tokens.raw.timezone) throw new Error("ChatGPT Ads requires a single verified account and its currency/timezone.");
  }
  const encryptedAccessToken = encryptToken(tokens.accessToken, key);
  const encryptedRefreshToken = tokens.refreshToken
    ? encryptToken(tokens.refreshToken, key)
    : null;

  const expiresAt = tokens.expiresIn
    ? new Date(Date.now() + tokens.expiresIn * 1000).toISOString()
    : null;
  const adjustEnvironment = platform === "adjust" ? tokens.raw.environment : null;
  if (platform === "adjust" && adjustEnvironment !== "production" && adjustEnvironment !== "sandbox") throw new Error("Adjust requires an explicit reporting environment.");
  const appsflyerMcpToken = platform === "appsflyer" ? tokens.raw.appsflyerMcpToken : undefined;
  if (appsflyerMcpToken !== undefined && (typeof appsflyerMcpToken !== "string" || !appsflyerMcpToken || appsflyerMcpToken.length > 16384 || /\s/.test(appsflyerMcpToken) || appsflyerMcpToken === tokens.accessToken)) throw new Error("AppsFlyer requires a separate MCP token.");
  const encryptedMcpToken = typeof appsflyerMcpToken === "string" ? encryptToken(appsflyerMcpToken, key) : null;

  const status = platform === "reddit_ads" && process.env.ADS_REDDIT_MCP_ENABLED !== "true" ? "pending" as const : "active" as const;
  const metadata = {
    ...(platform === "openai_ads" ? { openaiAdAccountId: tokens.raw.openaiAdAccountId, currency: tokens.raw.currency, timezone: tokens.raw.timezone, writesRequireApproval: true } : {}),
    ...(platform === "rtb_house" ? { authMethod: rtbAuthMethod(tokens.accessToken) } : {}),
    ...(platform === "adjust" ? { environment: adjustEnvironment } : {}),
    ...(platform === "appsflyer" && encryptedMcpToken ? { encryptedMcpToken } : {}),
    ...(platform === "apple_ads" ? { appleUserId: tokens.raw.appleUserId, appleOrgId: tokens.raw.appleOrgId } : {}),
    ...(platform === "shopify" ? { shop: shopifyShop, refreshExpiresAt: tokens.raw.refreshExpiresAt } : {}),
    ...(isGoogleOAuthPlatform(platform) ? { oauthClient: parseGoogleOAuthClient(tokens.oauthClient) } : {}),
    scope: tokens.scope,
    expiresAt,
    hasRefreshToken: Boolean(tokens.refreshToken),
    connectedAt: new Date().toISOString(),
    ...(platform === "linkedin_ads" && typeof tokens.raw.refresh_token_expires_in === "number" && Number.isFinite(tokens.raw.refresh_token_expires_in) && tokens.raw.refresh_token_expires_in > 0
      ? { linkedinRefreshExpiresAt: new Date(Date.now() + tokens.raw.refresh_token_expires_in * 1000).toISOString() } : {}),
    available,
  };

  if (["google_ads", "ga4", "search_console", "reddit_ads"].includes(platform) && !tokens.refreshToken)
    throw new Error("A fresh authorization is required. Grant offline access and try again.");
  const ids = [...new Set(available.map((a) => String(a.id)))].sort();
  if (!connectionId && ids.length) {
    const [same] = await workspaceSql<{ id: string }>`SELECT id FROM ad_connections
      WHERE org_id=${orgId}::uuid AND platform=${platform}::platform
        AND (${adjustEnvironment}::text IS NULL OR metadata->>'environment'=${adjustEnvironment}::text)
        AND (${platform !== "tiktok_ads"} OR coalesce(metadata->>'tiktokEnvironment',metadata->>'environment','production')='production')
        AND (${!owner?.scoped} OR created_by=${owner?.userId ?? null}::uuid)
        AND (SELECT coalesce(jsonb_agg(x ORDER BY x COLLATE "C"),'[]'::jsonb) FROM (SELECT DISTINCT a->>'id' AS x FROM jsonb_array_elements(coalesce(metadata->'available','[]'::jsonb)) a) s) = ${JSON.stringify(ids)}::jsonb
      ORDER BY updated_at DESC LIMIT 1`;
    if (same) connectionId = same.id;
  }
  const [saved] = await workspaceSql<{ id: string }>`SELECT ad_save_connection(
    ${orgId}::uuid,${platform}::platform,${connectionId ?? null}::uuid,
    ${encryptedAccessToken},${encryptedRefreshToken},${JSON.stringify(metadata)}::jsonb,${status}::connection_status,${label ?? null}) AS id`;
  if (!connectionId && owner) await recordConnectionCreator(orgId, saved.id, owner.userId);
  return saved.id;
}

export async function autoSelectSingleAccount(
  orgId: string,
  platform: PlatformId,
  available: AvailableAccount[],
  connectionId?: string,
): Promise<string | null> {
  if (available.length !== 1) return null;
  const [only] = available;
  if (only.manager) return null;
  if (platform === "reddit_ads" || platform === "bing_ads" || platform === "adjust" || platform === "appsflyer" || platform === "openai_ads") return null;

  const rows = await db().execute<{ id: string }>(sql`
    SELECT id FROM (SELECT ad_auto_select_account(${orgId}::uuid,${platform}::platform,${connectionId ?? null}::uuid,${only.id}) AS id) selected WHERE id IS NOT NULL
  `);
  return rowsOf(rows).length > 0 ? only.id : null;
}

export async function recordConnectionCreator(orgId: string, connectionId: string, userId: string) {
  await workspaceSql`UPDATE ad_connections SET created_by=${userId}::uuid WHERE org_id=${orgId}::uuid AND id=${connectionId}::uuid AND created_by IS NULL`;
}

export async function disconnectPlatform(orgId: string, platform: PlatformId, connectionId?: string, owner?: string): Promise<{ id: string; accountIds: string[] }[]> {
  return db()
    .delete(adConnections)
    .where(and(eq(adConnections.orgId, orgId), eq(adConnections.platform, platform), connectionId ? eq(adConnections.id,connectionId) : undefined, owner ? eq(adConnections.createdBy, owner) : undefined))
    .returning({ id: adConnections.id, accountIds: adConnections.accountIds });
}

export const REVOCATION_PAGE: Record<PlatformId, string> = {
  openai_ads: "https://ads.openai.com/settings",
  adjust: "https://suite.adjust.com/",
  appsflyer: "https://hq1.appsflyer.com/security-center/api-tokens",
  rtb_house: "https://panel.rtbhouse.com/",
  amazon_ads: "https://www.amazon.com/ap/adam",
  apple_ads: "https://ui.ads.apple.com/",
  x_ads: "https://x.com/settings/connected_apps",
  google_ads: "https://myaccount.google.com/permissions",
  ga4: "https://myaccount.google.com/permissions",
  search_console: "https://myaccount.google.com/permissions",
  meta_ads: "https://www.facebook.com/settings?tab=business_tools",
  tiktok_ads: "https://business.tiktok.com/",
  pinterest_ads: "https://www.pinterest.com/settings/apps/",
  snapchat_ads: "https://accounts.snapchat.com/",
  linkedin_ads: "https://www.linkedin.com/psettings/permitted-services",
  reddit_ads: "https://www.reddit.com/prefs/apps",
  bing_ads: "https://account.microsoft.com/privacy/app-access",
  shopify: "https://admin.shopify.com/",
};
