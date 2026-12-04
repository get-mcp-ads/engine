import { GoogleAdsResourceType } from "./types.js";
import { GOOGLE_ADS_DIMENSION_CATALOG } from "./dimension-catalog.js";

export const RESOURCE_RESTRICTED_METRICS: Record<string, GoogleAdsResourceType[]> = {
  "metrics.historical_quality_score": ["keyword_view"],
  "metrics.historical_creative_quality_score": ["keyword_view"],
  "metrics.historical_landing_page_quality_score": ["keyword_view"],
  "metrics.historical_search_predicted_ctr": ["keyword_view"],

  "metrics.video_quartile_p25_rate": ["campaign", "ad_group", "ad_group_ad", "video"],
  "metrics.video_quartile_p50_rate": ["campaign", "ad_group", "ad_group_ad", "video"],
  "metrics.video_quartile_p75_rate": ["campaign", "ad_group", "ad_group_ad", "video"],
  "metrics.video_quartile_p100_rate": ["campaign", "ad_group", "ad_group_ad", "video"],
  "metrics.video_trueview_views": ["campaign", "ad_group", "ad_group_ad", "video"],
  "metrics.video_trueview_view_rate": ["campaign", "ad_group", "ad_group_ad", "video"],
};

export const IMPRESSION_SHARE_METRICS: Record<string, GoogleAdsResourceType[]> = {
  "metrics.search_impression_share": ["campaign", "ad_group", "keyword_view", "ad_group_criterion"],
  "metrics.search_budget_lost_impression_share": ["campaign"],
  "metrics.search_rank_lost_impression_share": ["campaign", "ad_group", "keyword_view", "ad_group_criterion"],
  "metrics.search_top_impression_share": ["campaign", "ad_group", "keyword_view", "ad_group_criterion"],
  "metrics.search_absolute_top_impression_share": ["campaign", "ad_group", "keyword_view", "ad_group_criterion"],
  "metrics.search_exact_match_impression_share": ["campaign", "ad_group", "keyword_view", "ad_group_criterion"],
  "metrics.search_budget_lost_absolute_top_impression_share": ["campaign"],
  "metrics.search_budget_lost_top_impression_share": ["campaign"],
  "metrics.search_rank_lost_absolute_top_impression_share": ["campaign", "ad_group", "keyword_view", "ad_group_criterion"],
  "metrics.search_rank_lost_top_impression_share": ["campaign", "ad_group", "keyword_view", "ad_group_criterion"],
  "metrics.content_impression_share": ["campaign", "ad_group"],
  "metrics.content_budget_lost_impression_share": ["campaign"],
  "metrics.content_rank_lost_impression_share": ["campaign", "ad_group"],
};

export const INCOMPATIBLE_SEGMENT_PAIRS: Array<[string, string]> = [
  ["segments.click_type", "segments.conversion_action"],
  ["segments.click_type", "segments.conversion_action_name"],
  ["segments.click_type", "segments.conversion_action_category"],
];

export const SEGMENT_DEPENDENCIES: Record<string, string> = {
  "segments.hour": "segments.date",
};

export const IMPRESSION_SHARE_INCOMPATIBLE_SEGMENTS = [
  "segments.conversion_action",
  "segments.conversion_action_name",
  "segments.conversion_action_category",
  "segments.external_conversion_source",
  "segments.click_type",
  "segments.ad_destination_type",
];

const SHOPPING_SEGMENT_ALLOWED_RESOURCES: GoogleAdsResourceType[] = [
  "shopping_performance_view",
  "asset_group_listing_group_filter",
];

const SHOPPING_PRODUCT_SEGMENTS = [
  "segments.product_item_id",
  "segments.product_brand",
  "segments.product_title",
  "segments.product_category_level1",
  "segments.product_category_level2",
  "segments.product_category_level3",
  "segments.product_category_level4",
  "segments.product_category_level5",
  "segments.product_type_l1",
  "segments.product_type_l2",
  "segments.product_type_l3",
  "segments.product_type_l4",
  "segments.product_type_l5",
  "segments.product_custom_attribute0",
  "segments.product_custom_attribute1",
  "segments.product_custom_attribute2",
  "segments.product_custom_attribute3",
  "segments.product_custom_attribute4",
  "segments.product_channel",
  "segments.product_channel_exclusivity",
  "segments.product_condition",
  "segments.product_country",
  "segments.product_language",
  "segments.product_store_id",
  "segments.product_aggregator_id",
  "segments.product_merchant_id",
];

export const RESOURCE_INCOMPATIBLE_SEGMENTS: Record<string, string[]> = {
  customer: [
    "segments.conversion_action",
    "segments.conversion_action_name",
    "segments.age_range",
    "segments.gender",
  ],
  shopping_performance_view: [
    "segments.age_range",
    "segments.gender",
    "segments.slot",
  ],
  asset_group: [
    "segments.conversion_action",
    "segments.conversion_action_name",
    "segments.click_type",
    "segments.product_item_id",
    "segments.product_brand",
  ],
};

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateQuerySelection(
  metricApiFields: string[],
  segmentApiFields: string[],
  resource: GoogleAdsResourceType,
  dimensionKeys?: string[]
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const metric of metricApiFields) {
    const allowedResources = RESOURCE_RESTRICTED_METRICS[metric];
    if (allowedResources && !allowedResources.includes(resource)) {
      errors.push(
        `Metric "${metric}" is not available on resource "${resource}". Available on: ${allowedResources.join(", ")}`
      );
    }
  }

  for (const metric of metricApiFields) {
    const allowedResources = IMPRESSION_SHARE_METRICS[metric];
    if (allowedResources && !allowedResources.includes(resource)) {
      errors.push(
        `Metric "${metric}" is not available on resource "${resource}". Available on: ${allowedResources.join(", ")}`
      );
    }
  }

  const hasImpressionShareMetrics = metricApiFields.some((m) => m in IMPRESSION_SHARE_METRICS);

  for (const segment of segmentApiFields) {
    const required = SEGMENT_DEPENDENCIES[segment];
    if (required && !segmentApiFields.includes(required)) {
      errors.push(
        `Segment "${segment}" requires "${required}" to also be selected`
      );
    }
  }

  for (const [seg1, seg2] of INCOMPATIBLE_SEGMENT_PAIRS) {
    if (segmentApiFields.includes(seg1) && segmentApiFields.includes(seg2)) {
      errors.push(
        `Segments "${seg1}" and "${seg2}" cannot be used together`
      );
    }
  }

  if (hasImpressionShareMetrics) {
    const incompatibleSegments = segmentApiFields.filter((s) =>
      IMPRESSION_SHARE_INCOMPATIBLE_SEGMENTS.includes(s)
    );
    if (incompatibleSegments.length > 0) {
      warnings.push(
        `Impression share metrics are incompatible with segments: ${incompatibleSegments.join(", ")}. Query will be split automatically.`
      );
    }
  }

  const selectedShoppingSegments = segmentApiFields.filter((s) =>
    SHOPPING_PRODUCT_SEGMENTS.includes(s)
  );
  if (selectedShoppingSegments.length > 0 && !SHOPPING_SEGMENT_ALLOWED_RESOURCES.includes(resource)) {
    errors.push(
      `Shopping segments (${selectedShoppingSegments.join(", ")}) are only available on: ${SHOPPING_SEGMENT_ALLOWED_RESOURCES.join(", ")}. Current resource: "${resource}"`
    );
  }

  const restricted = RESOURCE_INCOMPATIBLE_SEGMENTS[resource];
  if (restricted) {
    const offending = segmentApiFields.filter((s) => restricted.includes(s));
    if (offending.length > 0) {
      errors.push(
        `Segments ${offending.join(", ")} are not compatible with resource "${resource}"`
      );
    }
  }

  if (dimensionKeys && dimensionKeys.length > 0) {
    for (const dimKey of dimensionKeys) {
      const dim = GOOGLE_ADS_DIMENSION_CATALOG.find((d) => d.key === dimKey);
      if (dim?.compatibleResources && dim.compatibleResources.length > 0) {
        if (!dim.compatibleResources.includes(resource)) {
          warnings.push(
            `Dimension "${dim.name}" (${dim.apiField}) may not be available on resource "${resource}"`
          );
        }
      }
    }
  }

  if (!segmentApiFields.includes("segments.date") && !segmentApiFields.includes("segments.month") && !segmentApiFields.includes("segments.week")) {
    warnings.push(
      "No time segment (date/week/month) selected -- results will be aggregated over the full date range. Add segments.date for daily breakdown."
    );
  }

  if (segmentApiFields.length > 3) {
    warnings.push(
      "Multiple segments selected -- this may produce a very large number of rows"
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function requiresSeparateQuery(
  metricApiField: string,
  _otherMetrics: string[]
): boolean {
  if (metricApiField.startsWith("metrics.auction_insight")) {
    return true;
  }
  return false;
}

export function getIncompatibleSegments(metricApiFields: string[]): string[] {
  const incompatible = new Set<string>();

  const hasImpressionShare = metricApiFields.some((m) => m in IMPRESSION_SHARE_METRICS);

  if (hasImpressionShare) {
    for (const seg of IMPRESSION_SHARE_INCOMPATIBLE_SEGMENTS) {
      incompatible.add(seg);
    }
  }

  return Array.from(incompatible);
}
