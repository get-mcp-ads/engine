import type { OAuthPlatformId } from "@/lib/platforms";

export type Scope = {
  value: string;
  grants: string;
  write: boolean;
};

export type ProviderConfig = {
  provider: "amazon" | "apple" | "x" | "google" | "meta" | "tiktok" | "microsoft" | "pinterest" | "snapchat" | "reddit" | "linkedin";
  authorizeUrl: string;
  tokenUrl: string;
  userAgent?: string;
  scopes: Scope[];
  extraAuthParams?: Record<string, string>;
  usesPkce: boolean;
  tokenAuthMethod?: "client_secret_basic";
  clientIdEnv: string;
  clientSecretEnv: string;
  dialect?: {
    clientIdParam?: string;
    codeParam?: string;
    sendResponseType?: boolean;
    tokenBody?: "form" | "json";
    tokenAuth?: "body" | "basic";
    tokenFields?: {
      clientId?: string;
      clientSecret?: string;
      code?: string;
      grantType?: string;
      redirectUri?: string | null;
    };
  };
};

const GOOGLE = {
  provider: "google",
  authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  usesPkce: true,
  clientIdEnv: "ADS_GOOGLE_CLIENT_ID",
  clientSecretEnv: "ADS_GOOGLE_CLIENT_SECRET",
  extraAuthParams: {
    access_type: "offline",
    prompt: "consent select_account",
  },
} as const satisfies Omit<ProviderConfig, "scopes">;

const META_VERSION = process.env.META_GRAPH_VERSION ?? "v26.0";

export const PROVIDERS: Record<OAuthPlatformId, ProviderConfig> = {
  amazon_ads: {
    provider: "amazon", authorizeUrl: "https://www.amazon.com/ap/oa", tokenUrl: "https://api.amazon.com/auth/o2/token",
    usesPkce: false, clientIdEnv: "ADS_AMAZON_CLIENT_ID", clientSecretEnv: "ADS_AMAZON_CLIENT_SECRET",
    scopes: [{ value: "advertising::campaign_management", grants: "Read Amazon Ads profiles, sponsored ads inventory, reports and visual assets; create and manage Sponsored Products campaigns, groups, ads, keywords, targets, budgets and bids with confirmation. Amazon grants campaign management access; selected-account and paid-plan restrictions are enforced by this gateway.", write: true }],
  },
  apple_ads: {
    provider: "apple", authorizeUrl: "https://appleid.apple.com/auth/oauth2/v2/authorize", tokenUrl: "https://appleid.apple.com/auth/oauth2/token",
    scopes: [{ value: "searchads", grants: "Read Apple Ads accounts and reports, and manage campaigns with the role and accounts approved in Apple. Paid-plan writes require explicit confirmation; the gateway controls which selected accounts are reachable.", write: true }],
    usesPkce: false, clientIdEnv: "ADS_APPLE_CLIENT_ID", clientSecretEnv: "ADS_APPLE_PRIVATE_KEY",
  },
  x_ads: {
    provider: "x", authorizeUrl: "https://x.com/i/oauth2/authorize", tokenUrl: "https://api.x.com/2/oauth2/token",
    usesPkce: true, tokenAuthMethod: "client_secret_basic",
    clientIdEnv: "ADS_X_CLIENT_ID", clientSecretEnv: "ADS_X_CLIENT_SECRET",
    scopes: [
      { value: "ads.read", grants: "Read authorized X Ads accounts, campaigns, creatives, targeting and performance.", write: false },
      { value: "ads.write", grants: "Create and manage X Ads campaigns, ad groups, targeting and promoted posts.", write: true },
      { value: "media.write", grants: "Upload images and videos for X Ads creatives.", write: true },
      { value: "offline.access", grants: "Renew the X authorization without another sign-in.", write: false },
    ],
  },
  linkedin_ads: {
    provider: "linkedin", authorizeUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken", usesPkce: false,
    clientIdEnv: "ADS_LINKEDIN_CLIENT_ID", clientSecretEnv: "ADS_LINKEDIN_CLIENT_SECRET",
    scopes: [
      {value:"r_ads",grants:"Read authorized LinkedIn advertising accounts, campaigns and creatives.",write:false},
      {value:"r_ads_reporting",grants:"Read native LinkedIn advertising performance reports.",write:false},
      {value:"rw_ads",grants:"Manage advertising campaigns, creatives and media. Writes require a selected account, native permissions, confirmation and a paid plan. New advertising entities are created as drafts.",write:true},
      {value:"r_organization_admin",grants:"Read organization information needed for advertising identities.",write:false},
      {value:"r_organization_social",grants:"Read organization posts and media used in advertising.",write:false},
      {value:"w_organization_social",grants:"Create sponsored organization content. This connector creates dark ads only, without publishing to the organic feed.",write:true},
    ],
  },
  google_ads: {
    ...GOOGLE,
    scopes: [
      {
        value: "https://www.googleapis.com/auth/adwords",
        grants: "Read and write on Google Ads. Google publishes no read-only alternative, so read-only enforcement is done by this gateway, not by Google.",
        write: true,
      },
    ],
  },
  ga4: {
    ...GOOGLE,
    scopes: [
      {
        value: "https://www.googleapis.com/auth/analytics.readonly",
        grants: "Read GA4 reports, metadata and property configuration. Cannot modify anything.",
        write: false,
      },
    ],
  },
  search_console: {
    ...GOOGLE,
    scopes: [
      {
        value: "https://www.googleapis.com/auth/webmasters.readonly",
        grants: "Read Search Console performance, index coverage and sitemaps. Cannot modify anything.",
        write: false,
      },
    ],
  },

  meta_ads: {
    provider: "meta",
    authorizeUrl: `https://www.facebook.com/${META_VERSION}/dialog/oauth`,
    tokenUrl: `https://graph.facebook.com/${META_VERSION}/oauth/access_token`,
    scopes: [
      { value: "ads_read", grants: "Read Meta campaigns, insights, creatives and audiences.", write: false },
      {
        value: "ads_management",
        grants: "Create and manage Meta campaigns, ad sets, ads, creatives and audiences, including budgets and status. Writes require a paid plan and explicit confirmation.",
        write: true,
      },
      { value: "business_management", grants: "Access Business Manager assets, including owned and shared ad accounts, Pages and catalogs. This permission also permits Business Manager changes.", write: true },
      { value: "pages_show_list", grants: "List the Facebook Pages you manage and discover linked Instagram professional accounts.", write: false },
      { value: "pages_read_engagement", grants: "Read Page posts, media and engagement metadata used by your ads and content reports.", write: false },
      { value: "pages_manage_ads", grants: "Create and manage ads associated with your Facebook Pages.", write: true },
      { value: "read_insights", grants: "Read insights for Facebook Page content you can access.", write: false },
      { value: "instagram_basic", grants: "Read your linked Instagram professional account profile and media.", write: false },
      { value: "instagram_manage_insights", grants: "Read insights for your Instagram professional account and media.", write: false },
      { value: "catalog_management", grants: "Read product catalogs and create or update products and product sets. Writes require a paid plan and explicit confirmation.", write: true },
    ].filter(scope => process.env.ADS_META_READ_ONLY !== "true" || scope.value === "ads_read"),
    usesPkce: false,
    clientIdEnv: "ADS_META_CLIENT_ID",
    clientSecretEnv: "ADS_META_CLIENT_SECRET",
    extraAuthParams: process.env.ADS_META_LOGIN_CONFIG_ID
      ? { config_id: process.env.ADS_META_LOGIN_CONFIG_ID }
      : undefined,
  },

  tiktok_ads: {
    provider: "tiktok",
    authorizeUrl: "https://business-api.tiktok.com/portal/auth",
    tokenUrl: "https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/",
    scopes: [],
    usesPkce: false,
    clientIdEnv: "ADS_TIKTOK_CLIENT_ID",
    clientSecretEnv: "ADS_TIKTOK_CLIENT_SECRET",
    dialect: {
      clientIdParam: "app_id",
      codeParam: "auth_code",
      sendResponseType: false,
      tokenBody: "json",
      tokenFields: {
        clientId: "app_id",
        clientSecret: "secret",
        code: "auth_code",
        grantType: "auth_code",
        redirectUri: null,
      },
    },
  },

  bing_ads: {
    provider: "microsoft",
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: [
      {
        value: "https://ads.microsoft.com/msads.manage",
        grants: "Read and write on Microsoft Advertising. No read-only scope is published by Microsoft.",
        write: true,
      },
      { value: "offline_access", grants: "Keep the connection alive without asking you to sign in again.", write: false },
    ],
    usesPkce: true,
    clientIdEnv: "ADS_BING_CLIENT_ID",
    clientSecretEnv: "ADS_BING_CLIENT_SECRET",
  },

  reddit_ads: {
    provider: "reddit",
    authorizeUrl: "https://www.reddit.com/api/v1/authorize",
    tokenUrl: "https://www.reddit.com/api/v1/access_token",
    userAgent: process.env.ADS_REDDIT_USER_AGENT || "web:get-mcp-ads-self-hosted:v1.0",
    dialect: { tokenAuth: "basic" },
    extraAuthParams: { duration: "permanent" },
    usesPkce: false,
    clientIdEnv: "ADS_REDDIT_CLIENT_ID",
    clientSecretEnv: "ADS_REDDIT_CLIENT_SECRET",
    scopes: [
      { value: "adsread", grants: "Read authorized Reddit Ads accounts and reporting.", write: false },
      { value: "adsedit", grants: "Manage Reddit campaigns, ad groups, ads, assets and supported audience/catalog configuration. Changes require confirmation and the appropriate account permissions.", write: true },
    ],
  },
  snapchat_ads: {
    provider: "snapchat", authorizeUrl: "https://accounts.snapchat.com/login/oauth2/authorize",
    tokenUrl: "https://accounts.snapchat.com/login/oauth2/access_token", usesPkce: false,
    clientIdEnv: "ADS_SNAPCHAT_CLIENT_ID", clientSecretEnv: "ADS_SNAPCHAT_CLIENT_SECRET",
    scopes: [{value:"snapchat-marketing-api",grants:"Read and manage Snapchat campaigns, ad squads, ads, creatives, media and audiences within the user’s permissions. Writes require a paid plan and explicit confirmation.",write:true}],
  },
  pinterest_ads: {
    provider: "pinterest",
    authorizeUrl: "https://www.pinterest.com/oauth/",
    tokenUrl: "https://api.pinterest.com/v5/oauth/token",
    dialect: { tokenAuth: "basic" },
    scopes: [
      { value: "ads:read", grants: "Read Pinterest campaigns, ad groups, ads and analytics.", write: false },
      { value: "ads:write", grants: "Create and update campaigns, ad groups and ads. Writes require a paid plan and explicit confirmation.", write: true },
      { value: "pins:read", grants: "Read Pins and accessible creative images and videos.", write: false },
      { value: "pins:write", grants: "Create and update Pins used as ad creatives.", write: true },
      { value: "boards:read", grants: "Read boards that contain creative Pins.", write: false },
      { value: "boards:write", grants: "Create and update boards for creative Pins.", write: true },
      { value: "catalogs:read", grants: "Read catalogs, feeds, product groups and item processing results.", write: false },
      { value: "catalogs:write", grants: "Create and update catalogs, feeds, product groups and catalog items.", write: true },
      { value: "user_accounts:read", grants: "Identify the Pinterest account granting access.", write: false },
    ],
    usesPkce: false,
    clientIdEnv: "ADS_PINTEREST_CLIENT_ID",
    clientSecretEnv: "ADS_PINTEREST_CLIENT_SECRET",
  },
};

export type Credentials = { clientId: string; clientSecret: string };

export function credentialsFor(config: ProviderConfig): Credentials | null {
  const clientId = process.env[config.clientIdEnv];
  const clientSecret = process.env[config.clientSecretEnv];
  if (!clientId || !clientSecret) return null;
  if (config.provider === "apple" && (!process.env.ADS_APPLE_TEAM_ID || !process.env.ADS_APPLE_KEY_ID)) return null;
  return { clientId, clientSecret };
}

export function isPlatformId(value: string): value is OAuthPlatformId {
  return Object.hasOwn(PROVIDERS, value);
}
