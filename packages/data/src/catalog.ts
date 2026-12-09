import { OPENAI_ADS_METRICS, OPENAI_ADS_REPORT_NOTES } from "@get-mcp-ads/db/openai-ads";
import { OPENAI_ADS_FIELDS, OPENAI_ADS_DIMENSIONS, validateOpenAIAdsReport } from "./openai-ads";
import { DataError, QUERY_LIMITS, type ReportQuery, type Source } from "./contracts";
import { NATIVE_REPORT_FIELDS as GENERATED_REPORT_FIELDS } from "./report-fields.generated";
import { APPSFLYER_FIELDS, APPSFLYER_GROUPINGS, APPSFLYER_MASTER_METRICS, appsFlyerMetric } from "./appsflyer";
import { ADJUST_ACTIVE_USERS_NOTE, ADJUST_DIMENSIONS, ADJUST_STANDARD_METRICS, adjustMetric } from "./adjust";
export const NATIVE_REPORT_FIELDS: Record<string, import("./report-fields").NativeReportFields> = { ...GENERATED_REPORT_FIELDS, openai_ads: OPENAI_ADS_FIELDS, appsflyer: APPSFLYER_FIELDS };
export { NATIVE_ALERT_FIELDS } from "./report-fields.generated";
export type { NativeField } from "./report-fields";
type Catalog = {
  name: string;
  dimensions: string[];
  metrics: string[];
  levels: ReportQuery["level"][];
  defaults: { dimensions: string[]; metrics: string[] };
  notes: string[];
  resources?: string[];
  query_options?: Record<string, unknown>;
};
const campaign = ["date", "campaign_id", "campaign_name"],
  entity = [...campaign, "ad_group_id", "ad_group_name", "ad_id", "ad_name"];
const standard = ["spend", "impressions", "clicks", "ctr", "cpc", "cpm"];
export const REPORT_CATALOG: Partial<Record<Source, Catalog>> = {
  openai_ads: { name: "ChatGPT Ads", dimensions: OPENAI_ADS_DIMENSIONS, metrics: [...OPENAI_ADS_METRICS], levels: ["account", "campaign", "ad_group", "ad"], defaults: { dimensions: campaign, metrics: ["spend", "impressions", "clicks"] }, query_options: {openai_ads_options: {attribution_window_days: [7,14,30], view_through_attribution_window_days: [0,1], attribution_time_basis: ['ad_event_time','conversion_time']}}, notes: [...OPENAI_ADS_REPORT_NOTES, "Data export CTR uses percent; post_click_cvr remains a native fraction. Account-local dates include both endpoints. Entity dimensions must match the requested level.", "Add one country, device or platform dimension for delivery metrics (impressions, clicks, spend, ctr, cpc, cpm). Separate breakdowns are never joined. Country/device conversions use the separate native conversion insights tool; platform conversions are unavailable.", "openai_ads_options select report attribution and are saved with every export/refresh. Omitted options default to 30-day click, 1-day view and ad_event_time; they do not change campaign goals."] },
  appsflyer: {
    name: "AppsFlyer", dimensions: ["date", ...APPSFLYER_GROUPINGS], metrics: [...APPSFLYER_MASTER_METRICS], levels: ["account", "campaign", "ad_group", "ad"],
    defaults: { dimensions: ["date", "pid", "c", "af_c_id"], metrics: ["installs", "cost", "revenue"] },
    query_options: { appsflyer_options: { currency: ["USD", "preferred"], timezone: ["UTC", "preferred"], native_filters: ["pid", "c", "af_prt", "af_channel", "af_siteid", "geo"] } },
    notes: ["Each account_id is one exact selected AppsFlyer application ID. iOS and Android apps are selected separately.", "Exports use Master API and require the app owner's API Analytics subscription. Agency and partner tokens cannot use Master API.", "date aliases install_time. LTV metrics select install dates; activity_* KPIs use activity dates and unified UA/retargeting. Use either date or install_time, never both.", "Reports cover 1–31 days and retain native groupings. Exact documented event, retention and cohort metric IDs are accepted; rates and unique/per-user counts are never summed.", "appsflyer_options are saved for every refresh. Currency is USD or preferred app currency; timezone is UTC or preferred app timezone. Event monetary metric units still need native validation under the chosen currency mode.", "Independent native app totals are retained in JSON before local row filters. Only complete, untruncated reports are published."],
  },
  adjust: {
    name: "Adjust",
    dimensions: ["date", ...ADJUST_DIMENSIONS.filter(d => d !== "currency")],
    metrics: [...ADJUST_STANDARD_METRICS], levels: ["account", "campaign", "ad_group", "ad"],
    defaults: { dimensions: ["date", "os_name", "network"], metrics: ["installs", "sessions", "revenue"] },
    query_options: { adjust_options: {
      currency: "ISO currency; defaults to each application's native currency.", utc_offset: "Fixed UTC offset, +00:00 by default.",
      attribution_source: ["first", "dynamic"], attribution_types: ["click", "impression", "engaged_ad"],
      reattributed: ["all", "true", "false"], ad_spend_mode: ["adjust", "network", "mixed"],
      cohort_maturity: ["mature", "immature"], os_names: ["ios", "android"], iap_revenue_mode: ["GROSS_100", "GROSS_85", "GROSS_70", "GROSS_60"],
    } },
    notes: [
      "Each account_id is one selected Adjust application token. The same connection reads iOS and Android; os_name keeps them separate.",
      "Metrics are examples, not an exhaustive list. Exact native event, cohort and SKAdNetwork slugs are accepted subject to Adjust reporting permissions. Discover events with adjust_list_events; use activityMetric for ordinary event counts.",
      ADJUST_ACTIVE_USERS_NOTE,
      "date aliases native day. Use either date or day, not both. Without date, query the entire period once: rates, unique counts and cohorts are never summed across daily reports.",
      "adjust_options are saved with the query. Money uses an explicit currency; ratios retain native fractions. SKAdNetwork and Adjust-attributed installs are distinct measurements and must not be added.",
      "Only complete, untruncated native reports are exported. Provider totals are preserved per extraction segment in JSON; row filters do not change their native scope.",
    ],
  },
  meta_ads: {
    name: "Meta Ads",
    dimensions: [
      ...entity,
      "hour",
      "age",
      "gender",
      "country",
      "region",
      "device_platform",
      "publisher_platform",
      "platform_position",
    ],
    metrics: [...standard, "reach", "frequency"],
    levels: ["account", "campaign", "ad_group", "ad"],
    defaults: { dimensions: campaign, metrics: standard.slice(0, 3) },
    notes: [
      "hour is the start of the hour in the advertiser account timezone (00:00–23:00). Hourly reports support spend, impressions, clicks and derived ratios, without other breakdowns.",
      "Account attribution settings. CTR is clicks / impressions × 100. Reach and frequency are non-additive.",
    ],
  },
  google_ads: {
    name: "Google Ads",
    dimensions: [...entity, "device", "ad_network_type"],
    metrics: [
      ...standard,
      "conversions",
      "conversions_value",
      "all_conversions",
    ],
    levels: ["account", "campaign", "ad_group", "ad"],
    defaults: { dimensions: campaign, metrics: standard.slice(0, 3) },
    notes: [
      "Spend is converted from native micros into the account currency. Conversions use Google Ads attribution.",
    ],
  },
  tiktok_ads: {
    name: "TikTok Ads",
    dimensions: [...entity, "hour"],
    metrics: [...standard, "conversion", "reach", "frequency"],
    levels: ["account", "campaign", "ad_group", "ad"],
    defaults: { dimensions: campaign, metrics: standard.slice(0, 3) },
    notes: [
      "hour uses the advertiser account timezone. Hourly spend and delivery can change as the provider updates today’s data.",
      "Conversions retain TikTok's native definition. Reach and frequency are non-additive.",
    ],
  },
  ga4: {
    name: "Google Analytics 4",
    dimensions: [
      "date",
      "sessionSource",
      "sessionMedium",
      "sessionCampaignName",
      "country",
      "city",
      "deviceCategory",
      "pagePath",
      "landingPagePlusQueryString",
    ],
    metrics: [
      "sessions",
      "activeUsers",
      "totalUsers",
      "newUsers",
      "engagedSessions",
      "engagementRate",
      "screenPageViews",
      "eventCount",
      "keyEvents",
      "totalRevenue",
      "purchaseRevenue",
    ],
    levels: ["account"],
    defaults: {
      dimensions: ["date", "sessionSource", "sessionMedium"],
      metrics: ["sessions", "activeUsers", "totalRevenue"],
    },
    notes: [
      "Native GA4 field names. Privacy thresholding and sampling metadata are retained as warnings.",
    ],
  },
  search_console: {
    name: "Search Console",
    dimensions: [
      "date",
      "query",
      "page",
      "country",
      "device",
      "searchAppearance",
    ],
    metrics: ["clicks", "impressions", "ctr", "position"],
    levels: ["account"],
    defaults: {
      dimensions: ["date", "query"],
      metrics: ["clicks", "impressions", "ctr", "position"],
    },
    notes: [
      "Search Console returns available report rows; anonymized queries and provider reporting limits still apply. CTR is a native fraction.",
    ],
  },
  rtb_house: {
    name: "RTB House",
    dimensions: [
      "date",
      "campaign_id",
      "deviceType",
      "country",
      "creative",
      "userSegment",
    ],
    metrics: [
      ...standard,
      "userReach",
      "userFrequency",
      "visitsCount",
      "videoCompleteViews",
    ],
    levels: ["account", "campaign"],
    defaults: {
      dimensions: ["date", "campaign_id"],
      metrics: standard.slice(0, 3),
    },
    notes: [
      "RTB reports use UTC. Metrics unavailable for an advertiser cause an explicit report error.",
    ],
  },
};
const extraSources: Record<
  string,
  {
    name: string;
    levels: Catalog["levels"];
    dimensions: string[];
    metrics: string[];
    notes: string[];
  }
> = {
  linkedin_ads: {
    name: "LinkedIn Ads",
    levels: ["account", "campaign", "ad"],
    dimensions: ["date", "campaign"],
    metrics: ["spend", "impressions", "clicks"],
    notes: [
      "Dimensions are native LinkedIn pivots (up to three) or time granularities. Metrics and privacy limits remain native.",
    ],
  },
  pinterest_ads: {
    name: "Pinterest Ads",
    levels: ["account", "campaign", "ad_group", "ad"],
    dimensions: ["date", "campaignId"],
    metrics: ["spend", "impressions", "clicks"],
    notes: [
      "Native report columns and targeting dimensions; incompatible targeting types require separate reports. Calculated metrics retain their catalog formula.",
    ],
  },
  bing_ads: {
    name: "Microsoft Ads",
    levels: ["account", "campaign", "ad_group", "ad"],
    dimensions: ["date", "CampaignId", "CampaignName"],
    metrics: ["Spend", "Impressions", "Clicks"],
    notes: [
      "report_type selects a native report; otherwise inferred from the level. Only compatible native columns can be combined. Money uses account currency, not micros.",
    ],
  },
  reddit_ads: {
    name: "Reddit Ads",
    levels: ["account", "campaign", "ad_group", "ad"],
    dimensions: ["date", "CAMPAIGN_ID"],
    metrics: ["SPEND", "IMPRESSIONS", "CLICKS"],
    notes: [
      "Native SPEND is microcurrency. spend is an optional account-currency alias. Up to three native breakdowns; attribution and privacy limits remain native.",
    ],
  },
  snapchat_ads: {
    name: "Snapchat Ads",
    levels: ["account", "campaign", "ad_group", "ad"],
    dimensions: ["date", "campaign"],
    metrics: ["spend", "impressions", "swipes"],
    notes: [
      "Native spend and conversion monetary values are microcurrency; retained without silent conversion. One audience dimension per report. Entity metadata comes from the selected account.",
    ],
  },
  apple_ads: {
    name: "Apple Ads",
    levels: ["campaign", "ad_group", "ad"],
    dimensions: ["date", "campaignId"],
    metrics: ["impressions", "taps", "localSpend"],
    notes: [
      "Native money objects retain amount and currency. report_type may select campaigns, adgroups, ads, keywords or searchterms. entity_ids optionally restricts campaign parents; otherwise all campaigns are discovered.",
    ],
  },
  amazon_ads: {
    name: "Amazon Ads",
    levels: ["campaign", "ad_group", "ad"],
    dimensions: ["date", "campaignId", "campaignName"],
    metrics: ["impressions", "clicks", "cost"],
    notes: [
      "report_type selects the Sponsored Products, Brands or Display report. attribution_days selects 1/7/14/30 for SP; SB/SD require 14. Reports run asynchronously; native cost/sales use profile currency.",
    ],
  },
  x_ads: {
    name: "X Ads",
    levels: ["account", "campaign", "ad_group", "ad"],
    dimensions: ["date", "entity_id", "entity_name"],
    metrics: ["impressions", "engagements"],
    notes: [
      "Native synchronous analytics, full metric groups. Conversion objects are JSON, not summed. _micro fields retain microcurrency. placement defaults to ALL_ON_TWITTER; entity_ids optionally restricts entities; otherwise they are discovered automatically. Account metrics are restricted by X.",
    ],
  },
};
for (const [source, c] of Object.entries(extraSources))
  REPORT_CATALOG[source as Source] = {
    ...c,
    defaults: { dimensions: c.dimensions, metrics: c.metrics },
    dimensions: [...c.dimensions],
    metrics: [...c.metrics],
  };
for (const [source, fields] of Object.entries(NATIVE_REPORT_FIELDS)) {
  const catalog = REPORT_CATALOG[source as Source];
  if (!catalog) continue;
  catalog.metrics = [
    ...new Set([...catalog.metrics, ...Object.keys(fields.metrics)]),
  ];
  catalog.dimensions = [
    ...new Set([
      ...catalog.dimensions,
      ...Object.keys(fields.dimensions),
      ...Object.keys(fields.breakdowns ?? {}),
    ]),
  ];
}
REPORT_CATALOG.apple_ads!.dimensions.push(
  "campaignName",
  "adGroupId",
  "adGroupName",
  "adId",
  "adName",
  "keywordId",
  "keyword",
  "searchTerm",
);
REPORT_CATALOG.amazon_ads!.dimensions.push(
  "campaignName",
  "adGroupName",
  "keyword",
  "keywordText",
  "matchType",
  "targeting",
  "startDate",
  "endDate",
);
REPORT_CATALOG.reddit_ads!.metrics.push("spend");
REPORT_CATALOG.meta_ads!.metrics.push("cpa", "roas");
REPORT_CATALOG.meta_ads!.notes.push(
  "purchases, purchase_value, cpa and roas use purchase_event (default offsite_conversion.fb_pixel_purchase to match the native catalog); website_purchases and website_purchase_value retain the native website-only definition. Native action arrays are exported as JSON, never summed across action types. Entity metadata describes the current entity, not its historical configuration.",
);
REPORT_CATALOG.google_ads!.resources = [
  ...new Set(
    Object.values(NATIVE_REPORT_FIELDS.google_ads.metrics).flatMap(
      (f) => f.compatibleResources ?? [],
    ),
  ),
];
REPORT_CATALOG.google_ads!.notes.push(
  "Use resource for specialized reports such as keyword_view or shopping_performance_view. Native catalog keys retain source units; spend is account currency, cost_micros is micros.",
);
REPORT_CATALOG.rtb_house!.notes.push(
  "Conversion metrics require count_convention explicitly: ATTRIBUTED, POST_VIEW, ALL_POST_CLICK or ALL_CONVERSIONS.",
);
REPORT_CATALOG.bing_ads!.query_options = {
  report_type: [
    ...new Set(
      Object.values(NATIVE_REPORT_FIELDS.bing_ads.metrics).flatMap(
        (f) => f.requiredLevel?.split(", ") ?? [],
      ),
    ),
  ],
};
REPORT_CATALOG.amazon_ads!.query_options = {
  report_type: [
    "spCampaigns",
    "spAdGroups",
    "spPlacements",
    "spSearchTerm",
    "spAdvertisedProduct",
    "sbCampaigns",
    "sbAds",
    "sbSearchTerm",
    "sdCampaigns",
    "sdAdvertisedProduct",
  ],
  attribution_days: ["1", "7", "14", "30"],
};
REPORT_CATALOG.apple_ads!.query_options = {
  report_type: ["campaigns", "adgroups", "ads", "keywords", "searchterms"],
  entity_ids: "Optional campaign parent IDs.",
};
REPORT_CATALOG.pinterest_ads!.query_options = {
  report_type: ["AD_ACCOUNT", "CAMPAIGN", "AD_GROUP", "AD", "PRODUCT_GROUP"],
};
REPORT_CATALOG.x_ads!.query_options = {
  placement: ["ALL_ON_TWITTER", "PUBLISHER_NETWORK"],
  entity_ids:
    "Optional entity IDs at the selected level; promoted post association IDs at ad level.",
};
REPORT_CATALOG.linkedin_ads!.notes.push(
  "CRM revenue metrics use the revenue attribution endpoint automatically: separate report, 30–366 days, no date dimension, ACCOUNT/CAMPAIGN_GROUP/CAMPAIGN pivots and a connected CRM. Statistics field batches are joined on native pivots and date ranges.",
);
export const reportField = (
  source: string,
  key: string,
  kind: "metrics" | "dimensions",
) => {
  const aliases: Record<string, Record<string, string>> = {
    meta_ads: { ad_group_id: "adset_id", ad_group_name: "adset_name" },
    google_ads: {
      campaign_id: "campaignId",
      campaign_name: "campaignName",
      ad_group_id: "adGroupId",
      ad_group_name: "adGroupName",
      ad_id: "adId",
      ad_name: "adName",
      ad_network_type: "adNetworkType",
      spend: "cost_micros",
    },
    tiktok_ads: {
      ad_group_id: "adgroup_id",
      ad_group_name: "adgroup_name",
      date: "stat_time_day",
      hour: "stat_time_hour",
    },
    rtb_house: {
      date: "day",
      campaign_id: "subcampaign",
      spend: "campaignCost",
      impressions: "impsCount",
      clicks: "clicksCount",
      cpc: "ecpc",
      cpm: "ecpm",
    },
  };
  const exact = aliases[source]?.[key] ?? key;
  const nativeKey = source === "reddit_ads" && !NATIVE_REPORT_FIELDS[source]?.[kind][exact] && !NATIVE_REPORT_FIELDS[source]?.breakdowns?.[exact] ? exact.toUpperCase() : exact;
  return {
    key: nativeKey,
    definition:
      NATIVE_REPORT_FIELDS[source]?.[kind][nativeKey] ??
      (kind === "dimensions"
        ? NATIVE_REPORT_FIELDS[source]?.breakdowns?.[nativeKey]
        : undefined),
  };
};
const ENTITY_LEVEL: Record<ReportQuery["level"], number> = {
  account: 0,
  campaign: 1,
  ad_group: 2,
  ad: 3,
};
const GOOGLE_LEVEL_RESOURCE: Record<ReportQuery["level"], string> = {
  account: "customer",
  campaign: "campaign",
  ad_group: "ad_group",
  ad: "ad_group_ad",
};
function defaultGoogleResource(q: Pick<ReportQuery, "source" | "level" | "resource">): string {
  const resource = q.resource ?? GOOGLE_LEVEL_RESOURCE[q.level];
  if (q.source === "google_ads" && !REPORT_CATALOG.google_ads!.resources!.includes(resource))
    throw new DataError(
      "INVALID_RESOURCE",
      "Read the Google Ads resources in the report catalog.",
      422,
    );
  return resource;
}
export function entityLevelOf(source: string, key: string): ReportQuery["level"] {
  if (source === "adjust" || source === "appsflyer" || source === "reddit_ads") return "account";
  return key.startsWith("campaign_")
    ? "campaign"
    : key.startsWith("ad_group_")
      ? "ad_group"
      : key.startsWith("ad_") && key !== "ad_network_type"
        ? "ad"
        : "account";
}
export function fieldPlacementIssue(
  source: string,
  key: string,
  kind: "metrics" | "dimensions",
  level: ReportQuery["level"],
  googleResource = GOOGLE_LEVEL_RESOURCE[level],
): { reason: string; level: boolean } | null {
  if (kind === "dimensions" && ENTITY_LEVEL[entityLevelOf(source, key)] > ENTITY_LEVEL[level])
    return { reason: "requires a more detailed report level.", level: true };
  const { definition: field } = reportField(source, key, kind);
  const nativeLevel = level === "ad_group" ? "adset" : level;
  if (source === "meta_ads" && field?.levels && !field.levels.includes(nativeLevel))
    return { reason: `available at: ${field.levels.map(apiLevel).join(", ")}.`, level: true };
  if (
    source === "google_ads" &&
    field?.compatibleResources &&
    !field.compatibleResources.includes(googleResource)
  )
    return {
      reason: `incompatible with ${googleResource}; choose a compatible resource from the source catalog.`,
      level: false,
    };
  return null;
}
const apiLevel = (native: string) => (native === "adset" ? "ad_group" : native);
export function validateReportFields(q: Omit<ReportQuery, "date_range">) {
  if (q.source === "openai_ads") validateOpenAIAdsReport(q);
  const catalog = REPORT_CATALOG[q.source];
  if (!catalog)
    throw new DataError(
      "SOURCE_REPORT_UNAVAILABLE",
      "This source does not yet expose a Data API report. Its MCP tools remain available according to their own capabilities.",
      422,
    );
  const known = (list: string[], k: string) => list.includes(k) || (q.source === "reddit_ads" && list.includes(k.toUpperCase()));
  const unknown = [
    ...q.dimensions.filter((d) => !known(catalog.dimensions, d)),
    ...q.metrics.filter((m) => !known(catalog.metrics, m) && !(q.source === "adjust" && adjustMetric.safeParse(m).success && !(ADJUST_DIMENSIONS as readonly string[]).includes(m)) && !(q.source === "appsflyer" && appsFlyerMetric.safeParse(m).success)),
  ];
  if (!catalog.levels.includes(q.level))
    throw new DataError(
      unknown.length ? "INVALID_FIELDS" : "INVALID_LEVEL",
      `${unknown.length ? `Unsupported fields: ${unknown.join(", ")}. ` : ""}Use one of these levels: ${catalog.levels.join(", ")}.`,
      422,
      undefined,
      unknown.length
        ? { fields: unknown, invalid_fields: unknown.map((field) => ({ field, reason: "Not in the source catalog." })) }
        : undefined,
    );
  const googleResource = defaultGoogleResource(q);
  const issues: { field: string; reason: string; level: boolean }[] = unknown.map((field) => ({ field, reason: "Not in the source catalog.", level: false }));
  for (const [kind, selected] of [
    ["dimensions", q.dimensions],
    ["metrics", q.metrics],
  ] as const)
    for (const key of selected) {
      if (unknown.includes(key)) continue;
      const issue = fieldPlacementIssue(q.source, key, kind, q.level, googleResource);
      if (issue) issues.push({ field: key, ...issue });
    }
  if (issues.length)
    throw new DataError(
      issues.every((i) => i.level) ? "INVALID_LEVEL" : "INVALID_FIELDS",
      [
        unknown.length ? `Unsupported fields: ${unknown.join(", ")}. Read the source catalog.` : "",
        ...issues.filter((i) => !unknown.includes(i.field)).map((i) => `${i.field}: ${i.reason}`),
      ].filter(Boolean).join(" ").slice(0, 1500),
      422,
      undefined,
      { fields: issues.map((i) => i.field), invalid_fields: issues.map(({ field, reason }) => ({ field, reason })) },
    );
  if (q.openai_ads_options && q.source !== "openai_ads") throw new DataError("INVALID_FIELDS", "openai_ads_options are only used by ChatGPT Ads reports.", 422);
  if (q.appsflyer_options && q.source !== "appsflyer") throw new DataError("INVALID_FIELDS", "appsflyer_options are only used by AppsFlyer reports.", 422);
  if (q.source === "appsflyer" && q.dimensions.some(d => ["date", "install_time"].includes(d)) && q.metrics.some(m => m.startsWith("activity_")) && q.metrics.some(m => !m.startsWith("activity_"))) throw new DataError("INVALID_FIELDS", "Read AppsFlyer activity-date and install-date metrics in separate date breakdowns.", 422);
  if (q.source === "appsflyer" && q.metrics.includes("average_ecpi") && !["cost", "installs"].every(m => q.metrics.includes(m))) throw new DataError("INVALID_FIELDS", "AppsFlyer average_ecpi requires cost and installs.", 422);
  if (q.source === "appsflyer" && q.dimensions.includes("date") && q.dimensions.includes("install_time")) throw new DataError("INVALID_FIELDS", "Use date or install_time, not both.", 422);
  if (q.adjust_options && q.source !== "adjust")
    throw new DataError("INVALID_FIELDS", "adjust_options are only used by Adjust reports.", 422);
  if (q.source === "adjust" && q.dimensions.includes("date") && q.dimensions.includes("day"))
    throw new DataError("INVALID_FIELDS", "Use date or day, not both, for the same Adjust daily breakdown.", 422);
  if (q.source === "adjust" && q.metrics.some(m => ["source", "account_id", "currency", "timezone", "date"].includes(m)))
    throw new DataError("INVALID_FIELDS", "Adjust metric slugs must be distinct from the report context columns.", 422);
  if (
    ["meta_ads", "tiktok_ads"].includes(q.source) &&
    q.dimensions.includes("hour") &&
    !q.dimensions.includes("date")
  )
    throw new DataError(
      "INVALID_FIELDS",
      "The hour shortcut requires date to identify each hourly row. Use date + hour.",
      422,
    );
  if (q.source === "meta_ads" && q.dimensions.includes("hour")) {
    if (q.metrics.some((m) => !standard.includes(m)))
      throw new DataError(
        "INVALID_FIELDS",
        "Hourly exports support spend, impressions, clicks, ctr, cpc and cpm. Use a separate daily report for other metrics.",
        422,
      );
    if (
      q.source === "meta_ads" &&
      q.dimensions.some((d) => ![...entity, "hour"].includes(d))
    )
      throw new DataError(
        "INVALID_FIELDS",
        "Meta hourly exports cannot combine hour with demographic or placement breakdowns. Use a separate report.",
        422,
      );
  }
  if (q.resource && q.source !== "google_ads")
    throw new DataError(
      "INVALID_RESOURCE",
      "resource is a Google Ads report option.",
      422,
    );
  if (
    q.report_type &&
    !["bing_ads", "amazon_ads", "apple_ads", "pinterest_ads"].includes(q.source)
  )
    throw new DataError(
      "INVALID_FIELDS",
      "report_type is only used by Microsoft, Amazon, Apple and Pinterest Ads.",
      422,
    );
  const reportTypes = catalog.query_options?.report_type as
    | string[]
    | undefined;
  if (q.report_type && reportTypes && !reportTypes.includes(q.report_type))
    throw new DataError(
      "INVALID_FIELDS",
      `Unknown report_type. Choose: ${reportTypes.join(", ")}.`,
      422,
    );
  if (
    q.source === "amazon_ads" &&
    q.report_type &&
    !q.report_type.startsWith("sp") &&
    q.attribution_days &&
    q.attribution_days !== "14"
  )
    throw new DataError(
      "INVALID_FIELDS",
      "Amazon Brands and Display require attribution_days:14.",
      422,
    );
  if (q.attribution_days && q.source !== "amazon_ads")
    throw new DataError(
      "INVALID_FIELDS",
      "attribution_days is an Amazon Ads option.",
      422,
    );
  if (q.placement && q.source !== "x_ads")
    throw new DataError("INVALID_FIELDS", "placement is an X Ads option.", 422);
  if (q.entity_ids && !["x_ads", "apple_ads"].includes(q.source))
    throw new DataError(
      "INVALID_FIELDS",
      "entity_ids is an X or Apple Ads option.",
      422,
    );
  if (q.count_convention && q.source !== "rtb_house")
    throw new DataError(
      "INVALID_FIELDS",
      "count_convention is an RTB House option.",
      422,
    );
  if (q.purchase_event && q.source !== "meta_ads")
    throw new DataError(
      "INVALID_FIELDS",
      "purchase_event is a Meta option.",
      422,
    );
  if (
    q.source === "tiktok_ads" &&
    q.dimensions.includes("age") &&
    q.dimensions.includes("gender")
  )
    throw new DataError(
      "INVALID_FIELDS",
      "TikTok age and gender are separate reports, not a joint distribution. Use two exports.",
      422,
    );
  if (
    q.source === "meta_ads" &&
    q.dimensions.some(
      (d) =>
        NATIVE_REPORT_FIELDS.meta_ads.breakdowns?.[d]?.category === "action",
    )
  ) {
    if (
      q.dimensions.some(
        (d) =>
          NATIVE_REPORT_FIELDS.meta_ads.breakdowns?.[d] &&
          NATIVE_REPORT_FIELDS.meta_ads.breakdowns[d].category !== "action",
      ) ||
      q.metrics.some(
        (m) =>
          [
            "spend",
            "impressions",
            "clicks",
            "ctr",
            "cpc",
            "cpm",
            "reach",
            "frequency",
            "roas",
            "cpa",
          ].includes(m) ||
          NATIVE_REPORT_FIELDS.meta_ads.metrics[m]?.type === "calculated",
      )
    )
      throw new DataError(
        "INVALID_FIELDS",
        "Meta action dimensions require an action-only report. Keep delivery totals and ordinary breakdowns in a separate export to avoid duplicating totals.",
        422,
      );
  }
  if (
    q.source === "rtb_house" &&
    q.metrics.some((m) =>
      [
        "conversionsCount",
        "conversionsValue",
        "roas",
        "ecpa",
        "cr",
        "ecps",
      ].includes(m),
    ) &&
    !q.count_convention
  )
    throw new DataError(
      "ATTRIBUTION_REQUIRED",
      "Choose count_convention for RTB House conversion metrics.",
      422,
    );
  if (q.source === "rtb_house" && q.dimensions.length > SOURCE_QUERY_LIMITS.rtb_house!.dimensions!)
    throw new DataError(
      "INVALID_FIELDS",
      "RTB House supports at most four dimensions.",
      422,
    );
  if (q.source === "search_console" && q.dimensions.length > SOURCE_QUERY_LIMITS.search_console!.dimensions!)
    throw new DataError(
      "INVALID_FIELDS",
      "Search Console supports at most five dimensions.",
      422,
    );
  if (q.source === "ga4" && (q.dimensions.length > SOURCE_QUERY_LIMITS.ga4!.dimensions! || q.metrics.length > SOURCE_QUERY_LIMITS.ga4!.metrics!))
    throw new DataError(
      "INVALID_FIELDS",
      "GA4 supports at most nine dimensions and ten metrics in this report.",
      422,
    );
}

export const SOURCE_QUERY_LIMITS: Partial<Record<Source, { dimensions?: number; metrics?: number }>> = {
  rtb_house: { dimensions: 4 },
  search_console: { dimensions: 5 },
  ga4: { dimensions: 9, metrics: 10 },
};
export type CatalogField = {
  name: string;
  kind: "dimension" | "metric";
  label?: string;
  category?: string;
  format?: string;
  type?: string;
  description?: string;
  levels: ReportQuery["level"][];
  compatible_resources?: string[];
  report_types?: string[];
};
export function catalogResponse(source: Source) {
  const catalog = REPORT_CATALOG[source];
  if (!catalog) return undefined;
  const describe = (key: string, kind: "metrics" | "dimensions"): CatalogField => {
    const { definition } = reportField(source, key, kind);
    const levels = catalog.levels.filter(
      (level) => !fieldPlacementIssue(source, key, kind, level),
    );
    return {
      name: key,
      kind: kind === "metrics" ? "metric" : "dimension",
      ...(definition?.name ? { label: definition.name } : {}),
      ...(definition?.category ? { category: definition.category } : {}),
      ...(definition?.format ? { format: definition.format } : {}),
      ...(definition?.type ? { type: definition.type } : {}),
      ...(definition?.description ? { description: definition.description } : {}),
      levels,
      ...(source === "google_ads" && definition?.compatibleResources
        ? { compatible_resources: definition.compatibleResources }
        : {}),
      ...(source === "bing_ads" && definition?.requiredLevel
        ? { report_types: definition.requiredLevel.split(", ") }
        : {}),
    };
  };
  const specific = SOURCE_QUERY_LIMITS[source] ?? {};
  return {
    ...catalog,
    fields: [
      ...catalog.dimensions.map((key) => describe(key, "dimensions")),
      ...catalog.metrics.map((key) => describe(key, "metrics")),
    ],
    limits: {
      dimensions: Math.min(QUERY_LIMITS.dimensions, specific.dimensions ?? Infinity),
      metrics: Math.min(QUERY_LIMITS.metrics, specific.metrics ?? Infinity),
      account_ids: QUERY_LIMITS.account_ids,
      filters: QUERY_LIMITS.filters,
      filter_groups: QUERY_LIMITS.filter_groups,
      filters_per_group: QUERY_LIMITS.filters_per_group,
    },
  };
}
