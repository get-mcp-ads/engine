import { linkedinConnection } from "@get-mcp-ads/db/linkedin-tokens";
import { renewLinkedInViaWeb } from "./linkedin-token-refresh";
import { openaiAdsRuntime } from "./openai-ads-runtime";
import { amazonAdsConnection } from "@get-mcp-ads/db/amazon-ads-tokens";
import { appleConnection, AppleConnectionError } from "@get-mcp-ads/db/apple-connection";
import { xAdsConnection, type XTokenSql } from "@get-mcp-ads/db/x-ads-tokens";
import { shopifyConnection, type ShopifyTokenSql } from "@get-mcp-ads/db/shopify-tokens";
import { rtbConfig, RtbConnectionError } from "./rtb-house-tokens";
import { googleOAuthClientOf, googleOAuthCredentials } from "@get-mcp-ads/db/google-oauth";
import type { Sql } from "./db";
import { decryptToken, encryptToken } from "./crypto";
import type { PlatformKey } from "./registry";
import type { Env } from "./types";

export class CredentialError extends Error {
  constructor(message: string) { super(message); }
}

export type ConnectionRecord = {
  id?: string;
  platform: string;
  account_ids: string[] | null;
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  metadata: Record<string, unknown> | null;
  googleAdsLoginCustomers?: { customerId: string; loginCustomerId: string }[];
};

type StoredAccount = { id: string; parentId?: string; manager?: boolean; loginCustomerId?: string; directAccess?: boolean };

export function managerFor(
  connection: ConnectionRecord,
  customerId: unknown,
): string | undefined {
  if (typeof customerId !== "string" || !customerId) return undefined;
  const normalise = (value: string) => value.replace(/-/g, "").replace(/^customers\//, "");
  const wanted = normalise(customerId);

  const route = connection.googleAdsLoginCustomers?.find(a => normalise(a.customerId) === wanted);
  if (route) return route.loginCustomerId;

  const available = (connection.metadata as { available?: StoredAccount[] } | null)?.available;
  if (!Array.isArray(available)) return undefined;

  const target = available.find((a) => normalise(String(a.id)) === wanted);
  if (target?.loginCustomerId) {
    const login = normalise(target.loginCustomerId);
    return login !== wanted && available.some(a => normalise(String(a.id)) === login && a.manager === true)
      ? login : undefined;
  }
  if (!target?.parentId || target.directAccess === true) return undefined;

  const parent = normalise(String(target.parentId));
  const isManager = available.some((a) => normalise(String(a.id)) === parent && a.manager === true);
  return isManager ? parent : undefined;
}

export async function configFor(
  platform: PlatformKey,
  connection: ConnectionRecord,
  env: Env,
  args?: Record<string, unknown>,
  orgId?: string,
  sql?: Sql,
  workspaceId?: string,
  actor?: string,
): Promise<unknown> {
  if (platform === "amazon_ads") {
    if (!sql || !orgId || !env.TOKEN_ENCRYPTION_KEY || env.ADS_AMAZON_MCP_ENABLED !== "true") throw new CredentialError("Amazon Ads is not enabled or the workspace connection is missing.");
    try { return { jobSigningKey: env.TOKEN_ENCRYPTION_KEY, orgId, ...await amazonAdsConnection(sql as unknown as XTokenSql, orgId, { connectionId: connection.id, clientId: env.ADS_AMAZON_CLIENT_ID ?? "", clientSecret: env.ADS_AMAZON_CLIENT_SECRET ?? "", encrypt: value => encryptToken(value, env.TOKEN_ENCRYPTION_KEY!), decrypt: value => decryptToken(value, env.TOKEN_ENCRYPTION_KEY!) }) }; }
    catch (error) { throw new CredentialError(error instanceof Error ? error.message : "Reconnect Amazon Ads."); }
  }
  if (platform === "apple_ads") {
    if (!sql || !orgId || !env.TOKEN_ENCRYPTION_KEY) throw new CredentialError("Apple Ads requires a workspace connection and token encryption.");
    const key = env.TOKEN_ENCRYPTION_KEY;
    try { return await appleConnection(sql, { ADS_APPLE_CLIENT_ID:env.ADS_APPLE_CLIENT_ID, ADS_APPLE_TEAM_ID:env.ADS_APPLE_TEAM_ID, ADS_APPLE_KEY_ID:env.ADS_APPLE_KEY_ID, ADS_APPLE_PRIVATE_KEY:env.ADS_APPLE_PRIVATE_KEY }, { encrypt: value => encryptToken(value, key), decrypt: value => decryptToken(value, key) }, orgId, String(args?.adAccountId ?? ""), connection.id); }
    catch (error) { throw new CredentialError(error instanceof AppleConnectionError ? error.message : "Apple Ads credentials could not be loaded."); }
  }
  if (platform === "x_ads") {
    if (!sql || !orgId || !env.TOKEN_ENCRYPTION_KEY) throw new CredentialError("X Ads requires a workspace and token encryption.");
    try {
      return await xAdsConnection(sql as unknown as XTokenSql, orgId, {
        connectionId: connection.id,
        clientId: env.ADS_X_CLIENT_ID ?? "", clientSecret: env.ADS_X_CLIENT_SECRET ?? "",
        encrypt: value => encryptToken(value, env.TOKEN_ENCRYPTION_KEY!),
        decrypt: value => decryptToken(value, env.TOKEN_ENCRYPTION_KEY!),
      });
    } catch (error) { throw new CredentialError(error instanceof Error ? error.message : "Reconnect X Ads in Sources."); }
  }
  if (platform === "shopify") {
    if (!sql || !orgId || !env.TOKEN_ENCRYPTION_KEY) throw new CredentialError("Shopify requires a workspace connection and token encryption.");
    try {
      const { shop, accessToken } = await shopifyConnection(sql as unknown as ShopifyTokenSql, orgId, {
        connectionId: connection.id,
        clientId: env.ADS_SHOPIFY_CLIENT_ID ?? "", clientSecret: env.ADS_SHOPIFY_CLIENT_SECRET ?? "",
        encrypt: value => encryptToken(value, env.TOKEN_ENCRYPTION_KEY!),
        decrypt: value => decryptToken(value, env.TOKEN_ENCRYPTION_KEY!),
      });
      return { shop, accessToken };
    } catch (error) { throw new CredentialError(error instanceof Error ? error.message : "Reconnect Shopify."); }
  }
  if (platform === "rtb_house") {
    if (!sql || !orgId) throw new CredentialError("RTB House requires a workspace connection.");
    try { return await rtbConfig(sql, env, orgId, args?.advertiserId, connection.id); }
    catch (error) { throw new CredentialError(error instanceof RtbConnectionError ? error.message : "RTB House credentials could not be loaded. Try again later."); }
  }
  if (platform === "linkedin_ads") {
    if (!sql || !orgId || !connection.id || !env.TOKEN_ENCRYPTION_KEY)
      throw new CredentialError("LinkedIn Ads requires a workspace connection and token encryption.");
    try {
      const config = await linkedinConnection(sql as unknown as XTokenSql, orgId, {
        connectionId: connection.id, clientId: env.ADS_LINKEDIN_CLIENT_ID, clientSecret: env.ADS_LINKEDIN_CLIENT_SECRET,
        encrypt: value => encryptToken(value, env.TOKEN_ENCRYPTION_KEY!),
        decrypt: value => decryptToken(value, env.TOKEN_ENCRYPTION_KEY!),
        delegate: () => renewLinkedInViaWeb(orgId, connection.id!, env.TOKEN_ENCRYPTION_KEY!, env.APP_BASE_URL),
      });
      return { ...config, allowedAccountIds: config.allowedAccountIds.filter(id => connection.account_ids?.includes(id)), jobSigningKey: env.TOKEN_ENCRYPTION_KEY };
    } catch (error) { throw new CredentialError(error instanceof Error ? error.message : "Reconnect LinkedIn Ads in Sources."); }
  }
  const key = env.TOKEN_ENCRYPTION_KEY;
  if (!key) throw new CredentialError("TOKEN_ENCRYPTION_KEY missing from the worker configuration.");

  const decrypt = async (value: string | null): Promise<string | undefined> =>
    value ? decryptToken(value, key) : undefined;

  const refreshToken = await decrypt(connection.encrypted_refresh_token);
  const accessToken = await decrypt(connection.encrypted_access_token);

  const expiresAt = (connection.metadata as { expiresAt?: string } | null)?.expiresAt;
  if (expiresAt && !refreshToken && new Date(expiresAt).getTime() < Date.now()) {
    throw new CredentialError(
      `The ${platform} authorisation expired on ${expiresAt.slice(0, 10)}. ` +
        `Reconnect it: call connect_source with platform ${platform} and reconnect true, and give the person the result.`,
    );
  }

  if (platform === "search_console" || platform === "ga4" || platform === "google_ads") {
    const issuer = googleOAuthClientOf(connection.metadata);
    if (!issuer) throw new CredentialError(`The ${platform} connection names an unknown Google OAuth client. Reconnect the platform.`);
    const google = googleOAuthCredentials(env, issuer);
    if (!google) {
      throw new CredentialError(issuer === "legacy"
        ? "Google OAuth credentials missing from the worker configuration."
        : "Google OAuth credentials for this connection are missing from the worker configuration.");
    }
    const { clientId, clientSecret } = google;
    if (!refreshToken) {
      throw new CredentialError(
        `${platform} connection has no refresh token. Reconnect the platform.`,
      );
    }
    if (platform === "google_ads") {
      const developerToken = env.ADS_GOOGLE_DEVELOPER_TOKEN;
      if (!developerToken) {
        throw new CredentialError(
          "Google Ads developer token missing. The API requires it in addition to OAuth.",
        );
      }
      const loginCustomerId = managerFor(connection, args?.customerId);
      return {
        developerToken,
        loginCustomers: Object.fromEntries((connection.account_ids ?? []).flatMap(id => {
          const manager = managerFor(connection, id);
          return manager ? [[id.replace(/^customers\//, "").replace(/-/g, ""), manager]] : [];
        })),
        clientId,
        clientSecret,
        refreshToken,
        ...(loginCustomerId ? { loginCustomerId } : {}),
      };
    }
    return { clientId, clientSecret, refreshToken };
  }

  if (!accessToken) {
    throw new CredentialError(
      `${platform} connection has no access token. Reconnect the platform.`,
    );
  }
  if (platform === "openai_ads") {
    if (env.ADS_OPENAI_ENABLED !== "true") throw new CredentialError("ChatGPT Ads is not enabled on this deployment.");
    const verifiedAccountId = connection.metadata?.openaiAdAccountId;
    if (typeof verifiedAccountId !== "string" || !/^adacct_[A-Za-z0-9_-]{1,128}$/.test(verifiedAccountId) || !connection.account_ids?.includes(verifiedAccountId)) throw new CredentialError("Reconnect ChatGPT Ads and select its verified ad account.");
    return openaiAdsRuntime({ accessToken, verifiedAccountId, allowedAccountIds: connection.account_ids }, env, connection, orgId, sql, workspaceId, actor);
  }
  if (platform === "appsflyer") {
    const encryptedMcpToken = connection.metadata?.encryptedMcpToken;
    if (encryptedMcpToken !== undefined && encryptedMcpToken !== null && (typeof encryptedMcpToken !== "string" || !encryptedMcpToken)) throw new CredentialError("Reconnect AppsFlyer to validate the native MCP token.");
    const mcpToken = typeof encryptedMcpToken === "string" ? await decrypt(encryptedMcpToken) : undefined;
    return { accessToken, allowedAppIds: connection.account_ids ?? [], ...(mcpToken ? { mcpToken } : {}) };
  }
  if (platform === "adjust") {
    const environment = connection.metadata?.environment;
    if (environment !== "production" && environment !== "sandbox") throw new CredentialError("Reconnect Adjust to choose its reporting environment.");
    return { accessToken, allowedAppTokens: connection.account_ids ?? [], environment };
  }
  if (platform === "reddit_ads") return {accessToken,refreshToken,clientId:env.ADS_REDDIT_CLIENT_ID,clientSecret:env.ADS_REDDIT_CLIENT_SECRET,jobSigningKey:env.TOKEN_ENCRYPTION_KEY};
  if (platform === "bing_ads") {
    const metadata = connection.metadata ?? {};
    if (!["sandbox", "production"].includes(String(metadata?.environment)) || !["Google", "Microsoft"].includes(String(metadata?.identityProvider))) throw new CredentialError("Microsoft Ads requires a verified connection environment and identity.");
    if (metadata!.environment === "production" && (!env.ADS_BING_DEVELOPER_TOKEN || env.ADS_BING_DEVELOPER_TOKEN === "BBD37VB98")) throw new CredentialError("Microsoft Ads production developer token missing.");
    const identityProvider = metadata.identityProvider as "Google" | "Microsoft";
    const clientId = identityProvider === "Google" ? env.ADS_BING_GOOGLE_CLIENT_ID : env.ADS_BING_CLIENT_ID;
    const clientSecret = identityProvider === "Google" ? env.ADS_BING_GOOGLE_CLIENT_SECRET : env.ADS_BING_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new CredentialError("Microsoft Ads OAuth credentials missing.");
    const available = Array.isArray(metadata.available) ? metadata.available as { id: string; customerId: string }[] : [];
    const allowedAccounts = Object.fromEntries(available.filter(a => connection.account_ids?.includes(a.id)).map(a => [a.id, a.customerId]));
    return { accessToken, refreshToken, expiresAt: metadata.expiresAt, environment: metadata.environment, developerToken: env.ADS_BING_DEVELOPER_TOKEN, allowProductionWrites: env.ADS_BING_PRODUCTION_WRITES_ENABLED === "true", identityProvider, allowedAccounts, oauthCredentials: { clientId, clientSecret, identityProvider }, jobSigningKey: env.TOKEN_ENCRYPTION_KEY };
  }
  if (platform === "snapchat_ads") return {accessToken,refreshToken,clientId:env.ADS_SNAPCHAT_CLIENT_ID,clientSecret:env.ADS_SNAPCHAT_CLIENT_SECRET,orgId,jobSigningKey:env.TOKEN_ENCRYPTION_KEY,mediaOrigin:env.MCP_PUBLIC_URL};
  if (platform === "tiktok_ads") {
    const environment = connection.metadata?.tiktokEnvironment ?? connection.metadata?.environment;
    if (environment !== undefined && environment !== "production" && environment !== "sandbox") throw new CredentialError("Invalid TikTok connection environment.");
    if (environment === "sandbox") {
      const advertiserId = connection.metadata?.sandboxAdvertiserId;
      if (typeof advertiserId !== "string" || !/^\d+$/.test(advertiserId) || !connection.account_ids?.includes(advertiserId)) throw new CredentialError("TikTok Sandbox requires its verified advertiser in the selected accounts.");
      return { accessToken, appId: env.ADS_TIKTOK_CLIENT_ID, appSecret: env.ADS_TIKTOK_CLIENT_SECRET, tiktokEnvironment: "sandbox", sandboxAdvertiserId: advertiserId };
    }
    return {accessToken, appId: env.ADS_TIKTOK_CLIENT_ID, appSecret: env.ADS_TIKTOK_CLIENT_SECRET};
  }
  if (platform === "pinterest_ads") {
    const environment = connection.metadata?.environment ?? "production";
    if (environment !== "production" && environment !== "sandbox") throw new CredentialError("Invalid Pinterest connection environment.");
    return { accessToken, refreshToken, environment, appId: env.ADS_PINTEREST_CLIENT_ID, appSecret: env.ADS_PINTEREST_CLIENT_SECRET, orgId, jobSigningKey: env.TOKEN_ENCRYPTION_KEY, mediaOrigin: env.MCP_PUBLIC_URL };
  }
  if (platform === "meta_ads") return {
    accessToken,
    ...(env.ADS_META_CLIENT_ID && env.ADS_META_CLIENT_SECRET
      ? { appId: env.ADS_META_CLIENT_ID, appSecret: env.ADS_META_CLIENT_SECRET }
      : {}),
  };
  return { accessToken };
}
