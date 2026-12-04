import { TikTokDimensionDefinition, DimensionCategory, DataLevel } from "./types.js";

function createDimension(
  key: string,
  name: string,
  description: string,
  category: DimensionCategory,
  apiField?: string,
  options?: Partial<TikTokDimensionDefinition>
): TikTokDimensionDefinition {
  return {
    key,
    name,
    description,
    category,
    apiField: apiField || key,
    groupingRules: {},
    supportsLifetime: true,
    ...options,
  };
}

export const ID_DIMENSIONS: TikTokDimensionDefinition[] = [
  createDimension(
    "advertiser_id",
    "Advertiser ID",
    "The unique identifier for the advertiser account",
    "id",
    "advertiser_id",
    {
      groupingRules: {
        maxOneFrom: ["campaign_id", "adgroup_id", "ad_id"],
      },
      levelRestrictions: [
        "AUCTION_ADVERTISER",
        "RESERVATION_ADVERTISER",
      ],
    }
  ),
  createDimension(
    "campaign_id",
    "Campaign ID",
    "The unique identifier for the campaign",
    "id",
    "campaign_id",
    {
      groupingRules: {
        maxOneFrom: ["advertiser_id", "adgroup_id", "ad_id"],
      },
      levelRestrictions: [
        "AUCTION_CAMPAIGN",
        "AUCTION_ADGROUP",
        "AUCTION_AD",
        "RESERVATION_CAMPAIGN",
        "RESERVATION_ADGROUP",
        "RESERVATION_AD",
      ],
    }
  ),
  createDimension(
    "adgroup_id",
    "Ad Group ID",
    "The unique identifier for the ad group",
    "id",
    "adgroup_id",
    {
      groupingRules: {
        maxOneFrom: ["advertiser_id", "campaign_id", "ad_id"],
      },
      levelRestrictions: [
        "AUCTION_ADGROUP",
        "AUCTION_AD",
        "RESERVATION_ADGROUP",
        "RESERVATION_AD",
      ],
    }
  ),
  createDimension(
    "ad_id",
    "Ad ID",
    "The unique identifier for the ad",
    "id",
    "ad_id",
    {
      groupingRules: {
        maxOneFrom: ["advertiser_id", "campaign_id", "adgroup_id"],
      },
      levelRestrictions: [
        "AUCTION_AD",
        "RESERVATION_AD",
      ],
    }
  ),
];

export const NAME_DIMENSIONS: TikTokDimensionDefinition[] = [
  createDimension(
    "campaign_name",
    "Campaign Name",
    "The name of the campaign (resolved from campaign_id, also at ad group and ad level)",
    "id",
    "campaign_name"
  ),
  createDimension(
    "adgroup_name",
    "Ad Group Name",
    "The name of the ad group (resolved from adgroup_id, also at ad level)",
    "id",
    "adgroup_name"
  ),
  createDimension(
    "ad_name",
    "Ad Name",
    "The name of the ad (resolved from ad_id)",
    "id",
    "ad_name"
  ),
];

const AD_LEVELS: DataLevel[] = ["AUCTION_AD"], GROUP_LEVELS: DataLevel[] = ["AUCTION_ADGROUP", "AUCTION_AD"], CAMPAIGN_LEVELS: DataLevel[] = ["AUCTION_CAMPAIGN", "AUCTION_ADGROUP", "AUCTION_AD"];
export const ENTITY_ATTRIBUTE_DIMENSIONS: TikTokDimensionDefinition[] = ([
  ["campaign_operation_status", "Campaign operation status", "Campaign on/off switch (ENABLE, DISABLE)", CAMPAIGN_LEVELS],
  ["campaign_secondary_status", "Campaign secondary status", "Campaign delivery status as TikTok reports it", CAMPAIGN_LEVELS],
  ["campaign_budget", "Campaign budget", "Campaign budget in account currency; 0 or absent when the budget is on the ad groups", CAMPAIGN_LEVELS],
  ["campaign_budget_mode", "Campaign budget mode", "BUDGET_MODE_DAY, BUDGET_MODE_TOTAL, BUDGET_MODE_INFINITE or a dynamic mode", CAMPAIGN_LEVELS],
  ["adgroup_operation_status", "Ad group operation status", "Ad group on/off switch (ENABLE, DISABLE)", GROUP_LEVELS],
  ["adgroup_secondary_status", "Ad group secondary status", "Ad group delivery status as TikTok reports it", GROUP_LEVELS],
  ["adgroup_budget", "Ad group budget", "Ad group budget in account currency", GROUP_LEVELS],
  ["adgroup_budget_mode", "Ad group budget mode", "Ad group budget mode", GROUP_LEVELS],
  ["adgroup_schedule_start_time", "Ad group start time", "Ad group schedule start, in the advertiser timezone", GROUP_LEVELS],
  ["adgroup_schedule_end_time", "Ad group end time", "Ad group schedule end, in the advertiser timezone; empty when continuous", GROUP_LEVELS],
  ["ad_operation_status", "Ad operation status", "Ad on/off switch (ENABLE, DISABLE)", AD_LEVELS],
  ["ad_secondary_status", "Ad secondary status", "Ad delivery or review status as TikTok reports it", AD_LEVELS],
] as const).map(([key, name, text, levels]) => createDimension(key, name, `${text}. Current setting read with the entity, not historical; ad group and ad rows include their parents.`, "id", key, { levelRestrictions: [...levels] }));

export const TIME_DIMENSIONS: TikTokDimensionDefinition[] = [
  createDimension(
    "stat_time_day",
    "Day",
    "Statistics aggregated by day (YYYY-MM-DD format)",
    "time",
    "stat_time_day",
    {
      groupingRules: {
        maxOneFrom: ["stat_time_hour"],
        excludes: ["query_lifetime"],
      },
      supportsLifetime: false,
    }
  ),
  createDimension(
    "stat_time_hour",
    "Hour",
    "Statistics aggregated by hour (YYYY-MM-DD HH:00:00 format)",
    "time",
    "stat_time_hour",
    {
      groupingRules: {
        maxOneFrom: ["stat_time_day"],
        excludes: ["query_lifetime"],
      },
      supportsLifetime: false,
    }
  ),
];

export const TARGETING_DIMENSIONS: TikTokDimensionDefinition[] = [
  createDimension(
    "country_code",
    "Country",
    "The country code where the ad was displayed (ISO 3166-1 alpha-2)",
    "targeting",
    "country_code",
    {
      groupingRules: {
        excludes: ["query_lifetime", "stat_time_hour"],
      },
      supportsLifetime: false,
      possibleValues: [
        "US", "GB", "DE", "FR", "JP", "BR", "MX", "IT", "ES", "CA",
        "AU", "IN", "ID", "TH", "VN", "MY", "PH", "SG", "KR", "TW",
      ],
    }
  ),
  createDimension(
    "ad_type",
    "Ad Type",
    "The type of ad (e.g., SINGLE_VIDEO, CAROUSEL)",
    "targeting",
    "ad_type",
    {
      possibleValues: [
        "SINGLE_VIDEO",
        "SINGLE_IMAGE",
        "CAROUSEL",
        "SPARK_ADS",
        "PLAYABLE",
        "COLLECTION",
        "LEAD_GEN",
      ],
    }
  ),
];

export const ASSET_DIMENSIONS: TikTokDimensionDefinition[] = [
  createDimension(
    "video_material_id",
    "Video Material ID",
    "The unique identifier for the video creative",
    "asset",
    "video_material_id",
    {
      groupingRules: {
        requiresAny: ["ad_id"],
        excludes: ["image_id"],
      },
      levelRestrictions: ["AUCTION_AD", "RESERVATION_AD"],
    }
  ),
  createDimension(
    "image_id",
    "Image ID",
    "The unique identifier for the image creative",
    "asset",
    "image_id",
    {
      groupingRules: {
        requiresAny: ["ad_id"],
        excludes: ["video_material_id"],
      },
      levelRestrictions: ["AUCTION_AD", "RESERVATION_AD"],
    }
  ),
];

export const SEARCH_DIMENSIONS: TikTokDimensionDefinition[] = [
  createDimension(
    "search_terms",
    "Search Terms",
    "The actual search terms users used that triggered your ad. Supported at ADVERTISER, CAMPAIGN, and ADGROUP levels (not AD level).",
    "search",
    "search_terms",
    {
      groupingRules: {
        excludes: ["search_keyword"],
        maxOneFrom: ["ad_id"], // Cannot be used with ad_id
      },
      supportedMetrics: [
        "spend",
        "impressions",
        "clicks",
        "ctr",
        "cpm",
        "cpc",
        "reach",
        "video_play_actions",
        "video_views_p25",
        "video_views_p50",
        "video_views_p75",
        "video_views_p100",
        "engagements",
        "likes",
        "comments",
        "shares",
      ],
    }
  ),
  createDimension(
    "search_keyword",
    "Search Keyword",
    "The keywords you're bidding on for Search Ads. Supported at ADVERTISER, CAMPAIGN, and ADGROUP levels (not AD level). Limited to 6 metrics only.",
    "search",
    "search_keyword",
    {
      groupingRules: {
        excludes: ["search_terms"],
        maxOneFrom: ["ad_id"], // Cannot be used with ad_id
      },
      supportedMetrics: [
        "spend",
        "cpc",
        "cpm",
        "impressions",
        "clicks",
        "ctr",
      ],
    }
  ),
  createDimension(
    "match_type",
    "Match Type",
    "The keyword match type (BROAD, PHRASE, EXACT). Requires search_keyword dimension. Available from 2024-07-30.",
    "search",
    "match_type",
    {
      groupingRules: {
        requiresAny: ["search_keyword"],
        maxOneFrom: ["ad_id"], // Cannot be used with ad_id
      },
      supportedMetrics: [
        "spend",
        "cpc",
        "cpm",
        "impressions",
        "clicks",
        "ctr",
      ],
      possibleValues: ["BROAD", "PHRASE", "EXACT"],
    }
  ),
];

export const CONVERSION_DIMENSIONS: TikTokDimensionDefinition[] = [
  createDimension(
    "custom_event_type",
    "Custom Event Type",
    "The type of custom conversion event",
    "conversion",
    "custom_event_type",
    {
      supportedMetrics: [
        "total_app_event",
        "total_app_event_value",
        "cost_per_result",
      ],
    }
  ),
  createDimension(
    "event_source_id",
    "Event Source ID",
    "The pixel or app ID that captured the conversion",
    "conversion",
    "event_source_id",
    {}
  ),
  createDimension(
    "page_id",
    "Page ID",
    "The TikTok page ID for organic content promotions",
    "conversion",
    "page_id",
    {
      levelRestrictions: ["AUCTION_AD", "RESERVATION_AD"],
    }
  ),
];

export const TIKTOK_DIMENSION_CATALOG: TikTokDimensionDefinition[] = [
  ...ID_DIMENSIONS,
  ...TIME_DIMENSIONS,
  ...TARGETING_DIMENSIONS,
  ...["age","gender"].map(key=>createDimension(key,key=== "age"?"Age":"Gender", "Delivered audience breakdown. Requires report_type AUDIENCE: use tiktok_get_audience_report or tiktok_get_insights (auto-routed). Not configured targeting or a joint age/gender distribution.","targeting",key,{supportsLifetime:false,levelRestrictions:["AUCTION_ADVERTISER","AUCTION_CAMPAIGN","AUCTION_ADGROUP","AUCTION_AD"]})),
  ...ASSET_DIMENSIONS,
  ...SEARCH_DIMENSIONS,
  ...CONVERSION_DIMENSIONS,
];

export const TIKTOK_DIMENSION_CATALOG_EXTENDED: TikTokDimensionDefinition[] = [
  ...TIKTOK_DIMENSION_CATALOG,
  ...NAME_DIMENSIONS,
  ...ENTITY_ATTRIBUTE_DIMENSIONS,
];
export const PARENT_ATTRIBUTES = new Set(["campaign_id", "campaign_name", "adgroup_id", "adgroup_name", ...ENTITY_ATTRIBUTE_DIMENSIONS.filter(d => !d.key.startsWith("ad_")).map(d => d.key)]);

export const VALID_DIMENSION_GROUPS: string[][] = [
  ["advertiser_id"],
  ["campaign_id"],
  ["adgroup_id"],
  ["ad_id"],

  ["campaign_id", "stat_time_day"],
  ["adgroup_id", "stat_time_day"],
  ["ad_id", "stat_time_day"],

  ["campaign_id", "stat_time_hour"],
  ["adgroup_id", "stat_time_hour"],
  ["ad_id", "stat_time_hour"],

  ["campaign_id", "country_code"],
  ["adgroup_id", "country_code"],
  ["ad_id", "country_code"],

  ["campaign_id", "stat_time_day", "country_code"],
  ["adgroup_id", "stat_time_day", "country_code"],
  ["ad_id", "stat_time_day", "country_code"],

  ["campaign_id", "ad_type"],
  ["adgroup_id", "ad_type"],
  ["ad_id", "ad_type"],

  ["search_terms"],
  ["search_keyword"],
  ["search_keyword", "match_type"],
  ["advertiser_id", "search_terms"],
  ["campaign_id", "search_terms"],
  ["adgroup_id", "search_terms"],
  ["advertiser_id", "search_keyword"],
  ["campaign_id", "search_keyword"],
  ["adgroup_id", "search_keyword"],
  ["advertiser_id", "search_keyword", "match_type"],
  ["campaign_id", "search_keyword", "match_type"],
  ["adgroup_id", "search_keyword", "match_type"],
  ["search_terms", "stat_time_day"],
  ["search_keyword", "stat_time_day"],
  ["search_keyword", "match_type", "stat_time_day"],
  ["advertiser_id", "search_terms", "stat_time_day"],
  ["campaign_id", "search_terms", "stat_time_day"],
  ["adgroup_id", "search_terms", "stat_time_day"],
  ["advertiser_id", "search_keyword", "stat_time_day"],
  ["campaign_id", "search_keyword", "stat_time_day"],
  ["adgroup_id", "search_keyword", "stat_time_day"],

  ["ad_id", "video_material_id"],
  ["ad_id", "image_id"],

  ["campaign_id", "custom_event_type"],
  ["adgroup_id", "custom_event_type"],
  ["ad_id", "custom_event_type"],
  ["campaign_id", "event_source_id"],
  ["adgroup_id", "event_source_id"],
  ["ad_id", "event_source_id"],
];

export const LIFETIME_INCOMPATIBLE_DIMENSIONS = [
  "stat_time_day",
  "stat_time_hour",
  "country_code",
];

export const LEVEL_RESTRICTED_DIMENSIONS: Record<string, DataLevel[]> = {
  advertiser_id: ["AUCTION_ADVERTISER", "RESERVATION_ADVERTISER"],
  ad_id: ["AUCTION_AD", "RESERVATION_AD"],
  video_material_id: ["AUCTION_AD", "RESERVATION_AD"],
  image_id: ["AUCTION_AD", "RESERVATION_AD"],
  page_id: ["AUCTION_AD", "RESERVATION_AD"],
};

export function getDimensionDefinition(key: string): TikTokDimensionDefinition | undefined {
  return TIKTOK_DIMENSION_CATALOG.find((d) => d.key === key);
}

export function getDimensionsByCategory(category: DimensionCategory): TikTokDimensionDefinition[] {
  return TIKTOK_DIMENSION_CATALOG.filter((d) => d.category === category);
}

export function dimensionSupportsLifetime(dimensionKey: string): boolean {
  return !LIFETIME_INCOMPATIBLE_DIMENSIONS.includes(dimensionKey);
}

export function isDimensionAvailableAtLevel(dimensionKey: string, dataLevel: DataLevel): boolean {
  const restrictions = LEVEL_RESTRICTED_DIMENSIONS[dimensionKey];
  if (!restrictions) return true;
  return restrictions.includes(dataLevel);
}

export function validateDimensionCombination(dimensions: string[]): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (dimensions.length === 0) {
    errors.push("At least one dimension is required");
    return { valid: false, errors, warnings };
  }

  const idDimensions = dimensions.filter((d) =>
    ID_DIMENSIONS.some((id) => id.key === d)
  );
  if (idDimensions.length > 1) {
    errors.push(`Only one ID dimension allowed per request. Found: ${idDimensions.join(", ")}`);
  }

  const timeDimensions = dimensions.filter((d) =>
    TIME_DIMENSIONS.some((t) => t.key === d)
  );
  if (timeDimensions.length > 1) {
    errors.push(`Only one time dimension allowed per request. Found: ${timeDimensions.join(", ")}`);
  }

  for (const dim of dimensions) {
    const definition = getDimensionDefinition(dim);
    if (!definition) {
      warnings.push(`Unknown dimension: ${dim}`);
      continue;
    }

    const rules = definition.groupingRules;

    if (rules.excludes) {
      const conflicts = dimensions.filter((d) => rules.excludes!.includes(d));
      if (conflicts.length > 0) {
        errors.push(`Dimension "${dim}" cannot be combined with: ${conflicts.join(", ")}`);
      }
    }

    if (rules.requiresAny && rules.requiresAny.length > 0) {
      const hasRequired = rules.requiresAny.some((r) => dimensions.includes(r));
      if (!hasRequired) {
        errors.push(`Dimension "${dim}" requires one of: ${rules.requiresAny.join(", ")}`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function isValidForLifetimeQuery(dimensions: string[]): boolean {
  return dimensions.every((d) => dimensionSupportsLifetime(d));
}

export function getCompatibleDimensions(dimensionKey: string): string[] {
  const dimension = getDimensionDefinition(dimensionKey);
  if (!dimension) return [];

  const incompatible = new Set<string>();

  if (ID_DIMENSIONS.some((d) => d.key === dimensionKey)) {
    ID_DIMENSIONS.forEach((d) => {
      if (d.key !== dimensionKey) incompatible.add(d.key);
    });
  }

  if (TIME_DIMENSIONS.some((d) => d.key === dimensionKey)) {
    TIME_DIMENSIONS.forEach((d) => {
      if (d.key !== dimensionKey) incompatible.add(d.key);
    });
  }

  if (dimension.groupingRules.excludes) {
    dimension.groupingRules.excludes.forEach((d) => incompatible.add(d));
  }

  return TIKTOK_DIMENSION_CATALOG
    .map((d) => d.key)
    .filter((k) => k !== dimensionKey && !incompatible.has(k));
}

export const DIMENSION_CATEGORY_ORDER: DimensionCategory[] = [
  "id",
  "time",
  "targeting",
  "asset",
  "search",
  "conversion",
];

export function getCategoryDisplayName(category: DimensionCategory): string {
  const names: Record<DimensionCategory, string> = {
    id: "ID Dimensions",
    time: "Time Dimensions",
    targeting: "Targeting",
    asset: "Creative Assets",
    search: "Search Ads",
    conversion: "Conversion",
  };
  return names[category] || category;
}

export function getApiFieldsForDimensions(dimensionKeys: string[]): string[] {
  return dimensionKeys
    .map((key) => {
      const dim = getDimensionDefinition(key);
      return dim?.apiField;
    })
    .filter((field): field is string => field !== undefined);
}
