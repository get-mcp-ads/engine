export type RenameLevel = "account" | "campaign" | "ad_group" | "ad";
export type RenameSource =
  | "openai_ads" | "linkedin_ads" | "bing_ads" | "amazon_ads" | "apple_ads" | "x_ads" | "rtb_house" | "adjust" | "appsflyer" | "shopify"
  | "search_console" | "ga4" | "google_ads" | "meta_ads" | "tiktok_ads" | "reddit_ads" | "snapchat_ads" | "pinterest_ads";

export type RenameEntry = {
  level: RenameLevel;
  native: string;
  tool: string | null;
  params?: string[];
  limits?: string;
  reason?: string;
  doc: string;
};

const entry = (level: RenameLevel, native: string, tool: string | null, rest: Omit<RenameEntry, "level" | "native" | "tool">): RenameEntry => ({ level, native, tool, ...rest });

export const RENAME_MATRIX: Partial<Record<RenameSource, RenameEntry[]>> = {
  meta_ads: [
    entry("account", "ad account", "meta_rename_ad_account", { params: ["adAccountId"], doc: "https://developers.facebook.com/docs/marketing-api/reference/ad-account/" }),
    entry("campaign", "campaign", "meta_rename_campaign", { params: ["adAccountId", "campaignId"], doc: "https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group/" }),
    entry("ad_group", "ad set", "meta_rename_adset", { params: ["adAccountId", "adSetId"], doc: "https://developers.facebook.com/docs/marketing-api/reference/ad-campaign/" }),
    entry("ad", "ad", "meta_rename_ad", { params: ["adAccountId", "adId"], doc: "https://developers.facebook.com/docs/marketing-api/reference/adgroup/" }),
  ],
  tiktok_ads: [
    entry("account", "advertiser", "tiktok_rename_advertiser", { params: ["advertiserId"], limits: "Only ad accounts created in a Business Center, by a Business Center admin.", doc: "https://business-api.tiktok.com/portal/docs/update-an-ad-account/v1.3" }),
    entry("campaign", "campaign", "tiktok_rename_campaign", { params: ["advertiserId", "entityId"], limits: "Classic campaigns; 100 characters here (TikTok allows 512, no emoji).", doc: "https://business-api.tiktok.com/portal/docs/update-a-campaign/v1.3" }),
    entry("ad_group", "ad group", "tiktok_rename_adgroup", { params: ["advertiserId", "entityId"], limits: "Classic ad groups.", doc: "https://business-api.tiktok.com/portal/docs/update-an-ad-group/v1.3" }),
    entry("ad", "ad", "tiktok_rename_ad", { params: ["advertiserId", "entityId"], limits: "Classic ads; Smart+ ads are renamed with tiktok_update_smart_plus_ad.", doc: "https://business-api.tiktok.com/portal/docs/update-ads/v1.3" }),
  ],
  google_ads: [
    entry("account", "customer (descriptive name)", "google_ads_rename_account", { params: ["customerId"], doc: "https://developers.google.com/google-ads/api/reference/rpc/v26/CustomerOperation" }),
    entry("campaign", "campaign", "google_ads_rename_campaign", { params: ["customerId", "campaignId"], doc: "https://developers.google.com/google-ads/api/reference/rpc/v26/Campaign" }),
    entry("ad_group", "ad group", "google_ads_rename_adgroup", { params: ["customerId", "adGroupId"], limits: "Under 255 characters, no line breaks.", doc: "https://developers.google.com/google-ads/api/reference/rpc/v26/AdGroup" }),
    entry("ad_group", "asset group (Performance Max)", "google_ads_rename_asset_group", { params: ["customerId", "assetGroupId"], limits: "1 to 128 characters, unique within the campaign.", doc: "https://developers.google.com/google-ads/api/reference/rpc/v26/AssetGroup" }),
    entry("ad", "ad", null, { reason: "Ad.name is immutable once the ad exists, and responsive search ads have no name at all. Changing it means creating a new ad.", doc: "https://developers.google.com/google-ads/api/reference/rpc/v26/Ad" }),
  ],
  bing_ads: [
    entry("account", "account", "bing_rename_account", { params: ["accountId"], limits: "3 to 100 characters, unique within the customer. Microsoft only accepts a full account update: the tool rewrites the account as read, with the new name.", doc: "https://learn.microsoft.com/en-us/advertising/customer-management-service/updateaccount?view=bingads-13" }),
    entry("campaign", "campaign", "bing_rename_campaign", { params: ["accountId", "campaignId", "campaignType"], limits: "128 characters, unique in the account.", doc: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updatecampaigns?view=bingads-13" }),
    entry("ad_group", "ad group", "bing_rename_ad_group", { params: ["accountId", "campaignId", "campaignType", "adGroupId"], limits: "256 characters, unique in the campaign.", doc: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/updateadgroups?view=bingads-13" }),
    entry("ad", "ad", null, { reason: "No Microsoft Advertising ad type has a name field.", doc: "https://learn.microsoft.com/en-us/advertising/campaign-management-service/ad?view=bingads-13" }),
  ],
  apple_ads: [
    entry("account", "ad account", "apple_ads_rename_ad_account", { params: ["adAccountId"], limits: "Unique within the organization.", doc: "https://developer.apple.com/documentation/apple-ads-platform-api/put-ad-accounts-_id_" }),
    entry("campaign", "campaign", "apple_ads_rename_campaign", { params: ["adAccountId", "campaignId"], limits: "200 characters.", doc: "https://developer.apple.com/documentation/apple-ads-platform-api/put-campaigns-_id_" }),
    entry("ad_group", "ad group", "apple_ads_rename_adgroup", { params: ["adAccountId", "adGroupId"], doc: "https://developer.apple.com/documentation/apple-ads-platform-api/put-adgroups-_id_" }),
    entry("ad", "ad", "apple_ads_rename_ad", { params: ["adAccountId", "adId"], doc: "https://developer.apple.com/documentation/apple-ads-platform-api/put-ads-_id_" }),
  ],
  amazon_ads: [
    entry("account", "profile", null, { reason: "The profile name (accountInfo.name) is read-only; profile updates only change the daily budget.", doc: "https://advertising.amazon.com/API/docs/en-us/reference/2/profiles" }),
    entry("campaign", "campaign", "amazon_ads_rename_campaign", { params: ["accountId", "adProduct", "campaignId"], limits: "Sponsored Products, Brands or Display. Display names must be unique across SP, SB and SD.", doc: "https://advertising.amazon.com/API/docs/en-us/sponsored-products/3-0/openapi/prod" }),
    entry("ad_group", "ad group", "amazon_ads_rename_ad_group", { params: ["accountId", "adProduct", "adGroupId"], doc: "https://advertising.amazon.com/API/docs/en-us/sponsored-brands/4-0/openapi" }),
    entry("ad", "ad", "amazon_ads_rename_ad", { params: ["accountId", "adId"], limits: "Sponsored Brands ads only. Sponsored Products and Sponsored Display product ads have no name.", doc: "https://advertising.amazon.com/API/docs/en-us/sponsored-brands/4-0/openapi" }),
  ],
  x_ads: [
    entry("account", "ads account", null, { reason: "X documents PUT accounts/:account_id, but the official X Ads MCP this connection uses does not expose it.", doc: "https://docs.x.com/x-ads-api/campaign-management/reference" }),
    entry("campaign", "campaign", "x_ads_rename_campaign", { params: ["account_id", "campaign_id"], limits: "255 characters.", doc: "https://docs.x.com/x-ads-api/campaign-management/reference" }),
    entry("ad_group", "line item (ad group)", "x_ads_rename_line_item", { params: ["account_id", "line_item_id"], limits: "255 characters.", doc: "https://docs.x.com/x-ads-api/campaign-management/reference" }),
    entry("ad", "promoted post", null, { reason: "Promoted posts have no name and cannot be updated: the ad is the post itself.", doc: "https://docs.x.com/x-ads-api/campaign-management/reference" }),
  ],
  linkedin_ads: [
    entry("account", "ad account", "linkedin_rename_ad_account", { params: ["adAccountId"], doc: "https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-accounts?view=li-lms-2026-10" }),
    entry("campaign", "campaign group", "linkedin_rename_campaign_group", { params: ["adAccountId", "campaignGroupId"], limits: "200 bytes. The default group of an Enterprise account cannot be updated.", doc: "https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaign-groups?view=li-lms-2026-10" }),
    entry("ad_group", "campaign", "linkedin_rename_campaign", { params: ["adAccountId", "campaignId"], doc: "https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaigns?view=li-lms-2026-10" }),
    entry("ad", "creative", "linkedin_rename_ad", { params: ["adAccountId", "adId"], doc: "https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-creatives?view=li-lms-2026-10" }),
  ],
  pinterest_ads: [
    entry("account", "ad account", null, { reason: "Pinterest API v5 has no ad account update endpoint.", doc: "https://developers.pinterest.com/docs/api/v5/ad_accounts-get" }),
    entry("campaign", "campaign", "pinterest_rename_campaign", { params: ["adAccountId", "campaignId"], limits: "255 characters.", doc: "https://developers.pinterest.com/docs/api/v5/campaigns-update" }),
    entry("ad_group", "ad group", "pinterest_rename_adgroup", { params: ["adAccountId", "adGroupId"], doc: "https://developers.pinterest.com/docs/api/v5/ad_groups-update" }),
    entry("ad", "ad", "pinterest_rename_ad", { params: ["adAccountId", "adId"], limits: "255 characters.", doc: "https://developers.pinterest.com/docs/api/v5/ads-update" }),
  ],
  reddit_ads: [
    entry("account", "ad account", "reddit_rename_ad_account", { params: ["adAccountId"], limits: "3 to 500 characters.", doc: "https://ads-api.reddit.com/docs/v3/api/update-ad-account" }),
    entry("campaign", "campaign", "reddit_rename_campaign", { params: ["adAccountId", "campaignId"], limits: "3 to 500 characters.", doc: "https://ads-api.reddit.com/docs/v3/api/update-campaign" }),
    entry("ad_group", "ad group", "reddit_rename_ad_group", { params: ["adAccountId", "adGroupId"], limits: "3 to 500 characters.", doc: "https://ads-api.reddit.com/docs/v3/api/update-ad-group" }),
    entry("ad", "ad", "reddit_rename_ad", { params: ["adAccountId", "adId"], limits: "3 to 500 characters.", doc: "https://ads-api.reddit.com/docs/v3/api/update-ad" }),
  ],
  snapchat_ads: [
    entry("account", "ad account", "snapchat_rename_ad_account", { params: ["adAccountId"], limits: "Snap only accepts a full ad account update: the tool rewrites the account as read, with the new name.", doc: "https://developers.snap.com/api/marketing-api/Ads-API/ad-accounts" }),
    entry("campaign", "campaign", "snapchat_rename_campaign", { params: ["adAccountId", "campaignId"], limits: "375 characters. Reserved (buy_model RESERVED) campaigns cannot be modified through the API.", doc: "https://developers.snap.com/api/marketing-api/Ads-API/campaigns" }),
    entry("ad_group", "ad squad", "snapchat_rename_adsquad", { params: ["adAccountId", "adSquadId"], limits: "375 characters.", doc: "https://developers.snap.com/api/marketing-api/Ads-API/ad-squads" }),
    entry("ad", "ad", "snapchat_rename_ad", { params: ["adAccountId", "adId"], limits: "375 characters.", doc: "https://developers.snap.com/api/marketing-api/Ads-API/ads" }),
  ],
  openai_ads: [
    entry("account", "ad account", null, { reason: "The ChatGPT Ads API has no ad account update endpoint.", doc: "https://developers.openai.com/ads/openapi.json" }),
    entry("campaign", "campaign", "openai_ads_rename_campaign", { params: ["adAccountId", "campaignId"], limits: "3 to 1,000 characters.", doc: "https://developers.openai.com/ads/openapi.json" }),
    entry("ad_group", "ad group", "openai_ads_rename_ad_group", { params: ["adAccountId", "adGroupId"], limits: "3 to 1,000 characters.", doc: "https://developers.openai.com/ads/openapi.json" }),
    entry("ad", "ad", "openai_ads_rename_ad", { params: ["adAccountId", "adId"], limits: "3 to 1,000 characters.", doc: "https://developers.openai.com/ads/openapi.json" }),
  ],
  rtb_house: (["account", "campaign"] as const).map(level => entry(level, level === "account" ? "advertiser" : "campaign", null, {
    reason: "The RTB House API only writes statuses; no endpoint accepts a name.", doc: "https://api.panel.rtbhouse.com/api/docs",
  })),
};

export const RENAME_NOT_APPLICABLE: RenameSource[] = ["ga4", "search_console", "adjust", "appsflyer", "shopify"];

export function renamingFor(platform?: RenameSource) {
  const of = (p: RenameSource) => RENAME_MATRIX[p] ?? [];
  return platform ? of(platform) : Object.fromEntries((Object.keys(RENAME_MATRIX) as RenameSource[]).map(p => [p, of(p)]));
}

export function renamePreview(action: string, target: string, newName: string, details: Record<string, unknown> = {}) {
  return {
    applied: false,
    action,
    change: { target, newName, ...details },
    message: "Preview only, nothing was changed. Repeat the same call with confirm: true to apply this rename to the live account.",
  };
}

const LISTED_BEFORE = new Set(["meta_rename_campaign", "meta_rename_adset", "meta_rename_ad", "google_ads_rename_campaign"]);
export const DEFERRED_RENAMES = new Set(
  Object.values(RENAME_MATRIX).flat().flatMap(e => (e.tool && !LISTED_BEFORE.has(e.tool) ? [e.tool] : [])),
);
