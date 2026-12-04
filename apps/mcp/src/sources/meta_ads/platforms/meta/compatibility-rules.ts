import { InsightsLevel, ValidationResult } from "./types.js";
import { getMetricByKey, METRIC_CATALOG } from "./metric-catalog.js";
import {
  getBreakdownByKey,
  isBreakdownAvailableAtLevel,
  breakdownBlocksOffsiteMetrics,
  isValidBreakdownCombination,
  getActionBreakdowns,
} from "./breakdown-catalog.js";

export const FIELDS_INCOMPATIBLE_WITH_ALL_BREAKDOWNS: string[] = [
  "app_store_clicks",
  "newsfeed_avg_position",
  "newsfeed_clicks",
  "relevance_score",
  "newsfeed_impressions",
];

export const VIDEO_METRICS_NO_HOURLY: string[] = [
  "video_play_actions",
  "video_10_sec_watched_actions",
  "video_15_sec_watched_actions",
  "video_30_sec_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p95_watched_actions",
  "video_p100_watched_actions",
  "video_thruplay_watched_actions",
  "video_avg_time_watched_actions",
  "video_time_watched_actions",
  "video_continuous_2_sec_watched_actions",
  "video_play_curve_actions",
  "video_play_retention_0_to_15s_actions",
  "video_play_retention_20_to_60s_actions",
  "video_play_retention_graph_actions",
];

export const VIDEO_METRICS_NO_REGION: string[] = [
  "video_avg_time_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p95_watched_actions",
  "video_p100_watched_actions",
];

export const METRICS_NO_DMA: string[] = [
  "estimated_ad_recall_rate",
  "video_thruplay_watched_actions",
];

export const UNIQUE_FIELDS_RETURN_ZERO_WITH_HOURLY: string[] = [
  "reach",
  "frequency",
  "unique_clicks",
  "unique_ctr",
  "unique_inline_link_clicks",
  "unique_inline_link_click_ctr",
  "unique_outbound_clicks",
  "unique_outbound_clicks_ctr",
  "unique_social_clicks",
  "cost_per_unique_click",
  "cost_per_unique_inline_link_click",
  "cost_per_unique_outbound_click",
];

export const HOURLY_BREAKDOWNS: string[] = [
  "hourly_stats_aggregated_by_advertiser_time_zone",
  "hourly_stats_aggregated_by_audience_time_zone",
];

export const CREATIVE_BREAKDOWN_SUPPORTED_METRICS: string[] = [
  "impressions",
  "clicks",
  "spend",
  "reach",
  "actions",
  "action_values",
];

export const CREATIVE_BREAKDOWNS: string[] = [
  "image_asset",
  "video_asset",
  "body_asset",
  "title_asset",
  "description_asset",
  "call_to_action_asset",
  "link_url_asset",
  "ad_format_asset",
  "media_type",
  "media_format",
  "flexible_format_asset_type",
  "gen_ai_asset_type",
];

export const BREAKDOWNS_BLOCKING_OFFSITE_METRICS: string[] = [
  "region",
  "dma",
  "hourly_stats_aggregated_by_advertiser_time_zone",
  "hourly_stats_aggregated_by_audience_time_zone",
];

export const BREAKDOWNS_PARTIAL_OFFSITE_SUPPORT: string[] = [
  "action_device",
  "action_destination",
  "action_target_id",
  "product_id",
  "action_carousel_card_id",
  "action_carousel_card_name",
  "action_canvas_component_name",
];

export const ACTION_BASED_METRICS: string[] = [
  "actions",
  "action_values",
  "conversions",
  "conversion_values",
  "cost_per_action_type",
  "cost_per_conversion",
  "purchase_roas",
  "website_purchase_roas",
  "mobile_app_purchase_roas",
  "outbound_clicks",
  "unique_outbound_clicks",
  "outbound_clicks_ctr",
  "unique_outbound_clicks_ctr",
  "cost_per_outbound_click",
  "cost_per_unique_outbound_click",
  "video_play_actions",
  "video_10_sec_watched_actions",
  "video_15_sec_watched_actions",
  "video_30_sec_watched_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p95_watched_actions",
  "video_p100_watched_actions",
  "video_thruplay_watched_actions",
  "video_avg_time_watched_actions",
  "cost_per_thruplay",
];

export function isMetricCompatibleWithBreakdown(
  metricKey: string,
  breakdownKey: string
): { compatible: boolean; reason?: string } {
  const metric = getMetricByKey(metricKey);
  const breakdown = getBreakdownByKey(breakdownKey);

  if (!metric) {
    return { compatible: false, reason: `Unknown metric: ${metricKey}` };
  }

  if (!breakdown) {
    return { compatible: false, reason: `Unknown breakdown: ${breakdownKey}` };
  }

  if (FIELDS_INCOMPATIBLE_WITH_ALL_BREAKDOWNS.includes(metricKey)) {
    return {
      compatible: false,
      reason: `${metric.name} cannot be used with any breakdown`,
    };
  }

  if (HOURLY_BREAKDOWNS.includes(breakdownKey)) {
    if (VIDEO_METRICS_NO_HOURLY.includes(metricKey)) {
      return {
        compatible: false,
        reason: `${metric.name} is incompatible with hourly breakdowns`,
      };
    }
    if (UNIQUE_FIELDS_RETURN_ZERO_WITH_HOURLY.includes(metricKey)) {
      return {
        compatible: true,
        reason: `Warning: ${metric.name} will return 0 with hourly breakdowns`,
      };
    }
  }

  if (breakdownKey === "region") {
    if (VIDEO_METRICS_NO_REGION.includes(metricKey)) {
      return {
        compatible: false,
        reason: `${metric.name} is incompatible with region breakdown`,
      };
    }
  }

  if (breakdownKey === "dma") {
    if (METRICS_NO_DMA.includes(metricKey)) {
      return {
        compatible: false,
        reason: `${metric.name} is incompatible with DMA breakdown`,
      };
    }
  }

  if (CREATIVE_BREAKDOWNS.includes(breakdownKey)) {
    if (!CREATIVE_BREAKDOWN_SUPPORTED_METRICS.includes(metricKey)) {
      if (metric.type === "calculated" && metric.requiredFields) {
        const unsupportedFields = metric.requiredFields.filter(
          (f) => !CREATIVE_BREAKDOWN_SUPPORTED_METRICS.includes(f)
        );
        if (unsupportedFields.length > 0) {
          return {
            compatible: false,
            reason: `${metric.name} requires fields not supported with creative breakdowns: ${unsupportedFields.join(", ")}`,
          };
        }
      } else {
        return {
          compatible: false,
          reason: `${metric.name} is not supported with creative breakdowns. Only impressions, clicks, spend, reach, actions, action_values are supported.`,
        };
      }
    }
  }

  if (BREAKDOWNS_BLOCKING_OFFSITE_METRICS.includes(breakdownKey)) {
    if (
      metric.category === "conversion" ||
      metricKey.includes("conversion") ||
      metricKey.includes("purchase") ||
      metricKey.includes("roas")
    ) {
      return {
        compatible: false,
        reason: `${metric.name} (offsite metric) is not available with ${breakdown.name}`,
      };
    }
  }

  if (
    metric.incompatibleBreakdowns &&
    metric.incompatibleBreakdowns.includes(breakdownKey)
  ) {
    return {
      compatible: false,
      reason: `${metric.name} is explicitly incompatible with ${breakdown.name}`,
    };
  }

  return { compatible: true };
}

export function validateQuerySelection(
  metrics: string[],
  breakdowns: string[],
  actionBreakdowns: string[],
  level: InsightsLevel
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const metricKey of metrics) {
    const metric = getMetricByKey(metricKey);

    if (metric?.isDeprecated) {
      warnings.push(
        `"${metric.name}" is deprecated and no longer supported by Meta API. It will be skipped.`
      );
      continue;
    }

    for (const breakdownKey of breakdowns) {
      const result = isMetricCompatibleWithBreakdown(metricKey, breakdownKey);
      if (!result.compatible) {
        errors.push(result.reason!);
      } else if (result.reason) {
        warnings.push(result.reason);
      }
    }

    if (metric?.levelRestrictions && !metric.levelRestrictions.includes(level)) {
      errors.push(
        `${metric.name} is only available at ${metric.levelRestrictions.join(", ")} level(s)`
      );
    }
  }

  for (const breakdownKey of breakdowns) {
    if (!isBreakdownAvailableAtLevel(breakdownKey, level)) {
      const breakdown = getBreakdownByKey(breakdownKey);
      errors.push(
        `${breakdown?.name || breakdownKey} is only available at ad level`
      );
    }
  }

  if (breakdowns.length > 0 && actionBreakdowns.length > 0) {
    const hasCreativeBreakdown = breakdowns.some((b) =>
      CREATIVE_BREAKDOWNS.includes(b)
    );
    if (hasCreativeBreakdown) {
      errors.push(
        "Cannot combine action_breakdowns with creative breakdowns. Use separate API requests."
      );
    }
  }

  if (breakdowns.length > 1) {
    if (!isValidBreakdownCombination(breakdowns)) {
      warnings.push(
        `The breakdown combination [${breakdowns.join(", ")}] may not be officially supported. Results may vary.`
      );
    }
  }

  const breakdownsWithLimits = breakdowns.filter((b) => {
    const bd = getBreakdownByKey(b);
    return bd?.historicalLimit !== undefined;
  });
  if (breakdownsWithLimits.length > 0) {
    const limits = breakdownsWithLimits.map((b) => {
      const bd = getBreakdownByKey(b);
      return `${bd?.name}: ${bd?.historicalLimit} months`;
    });
    warnings.push(
      `Historical data limits apply: ${limits.join(", ")}. Queries beyond these limits may return incomplete data.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function needsSeparateRequests(
  metrics: string[],
  breakdowns: string[],
  actionBreakdowns: string[]
): { needsSplit: boolean; reason?: string } {
  const hasActionMetrics = metrics.some((m) => ACTION_BASED_METRICS.includes(m));
  const hasCreativeBreakdowns = breakdowns.some((b) =>
    CREATIVE_BREAKDOWNS.includes(b)
  );

  if (hasActionMetrics && hasCreativeBreakdowns) {
    return {
      needsSplit: true,
      reason:
        "Action-based metrics cannot be combined with creative breakdowns in a single request",
    };
  }

  const hasDeliveryMetrics = metrics.some((m) => {
    const metric = getMetricByKey(m);
    return metric?.category === "delivery" || metric?.category === "cost";
  });
  const hasConversionMetrics = metrics.some((m) => {
    const metric = getMetricByKey(m);
    return metric?.category === "conversion";
  });
  const hasVideoMetrics = metrics.some((m) => {
    const metric = getMetricByKey(m);
    return metric?.category === "video";
  });

  if (hasConversionMetrics) {
    const blockingBreakdowns = breakdowns.filter((b) =>
      BREAKDOWNS_BLOCKING_OFFSITE_METRICS.includes(b)
    );
    if (blockingBreakdowns.length > 0) {
      return {
        needsSplit: true,
        reason: `Conversion metrics cannot be retrieved with ${blockingBreakdowns.join(", ")} breakdown(s). Need separate requests.`,
      };
    }
  }

  return { needsSplit: false };
}

export function groupMetricsByCompatibility(
  metrics: string[],
  breakdowns: string[]
): { group: string[]; breakdownsAllowed: string[]; reason?: string }[] {
  const groups: {
    group: string[];
    breakdownsAllowed: string[];
    reason?: string;
  }[] = [];

  const hasCreativeBreakdowns = breakdowns.some((b) =>
    CREATIVE_BREAKDOWNS.includes(b)
  );

  if (hasCreativeBreakdowns) {
    const supportedMetrics = metrics.filter((m) =>
      CREATIVE_BREAKDOWN_SUPPORTED_METRICS.includes(m)
    );
    const unsupportedMetrics = metrics.filter(
      (m) => !CREATIVE_BREAKDOWN_SUPPORTED_METRICS.includes(m)
    );

    if (supportedMetrics.length > 0) {
      groups.push({
        group: supportedMetrics,
        breakdownsAllowed: breakdowns,
        reason: "Metrics compatible with creative breakdowns",
      });
    }

    if (unsupportedMetrics.length > 0) {
      const nonCreativeBreakdowns = breakdowns.filter(
        (b) => !CREATIVE_BREAKDOWNS.includes(b)
      );
      groups.push({
        group: unsupportedMetrics,
        breakdownsAllowed: nonCreativeBreakdowns,
        reason: "Metrics incompatible with creative breakdowns - fetched separately",
      });
    }
  } else {
    const compatibleWithAll: string[] = [];
    const needsSeparate: { metric: string; incompatibleWith: string[] }[] = [];

    for (const metric of metrics) {
      const incompatibleBreakdowns: string[] = [];

      for (const breakdown of breakdowns) {
        const result = isMetricCompatibleWithBreakdown(metric, breakdown);
        if (!result.compatible) {
          incompatibleBreakdowns.push(breakdown);
        }
      }

      if (incompatibleBreakdowns.length === 0) {
        compatibleWithAll.push(metric);
      } else {
        needsSeparate.push({ metric, incompatibleWith: incompatibleBreakdowns });
      }
    }

    if (compatibleWithAll.length > 0) {
      groups.push({
        group: compatibleWithAll,
        breakdownsAllowed: breakdowns,
        reason: "Fully compatible metrics",
      });
    }

    for (const item of needsSeparate) {
      const allowedBreakdowns = breakdowns.filter(
        (b) => !item.incompatibleWith.includes(b)
      );
      groups.push({
        group: [item.metric],
        breakdownsAllowed: allowedBreakdowns,
        reason: `Incompatible with: ${item.incompatibleWith.join(", ")}`,
      });
    }
  }

  return groups;
}

export function getApiFieldsForMetrics(metricKeys: string[]): string[] {
  const fields: string[] = [];

  const RAW_API_FIELDS = [
    "actions",
    "action_values",
    "cost_per_action_type",
    "conversions",
    "conversion_values",
    "video_play_actions",
    "video_p25_watched_actions",
    "video_p50_watched_actions",
    "video_p75_watched_actions",
    "video_p95_watched_actions",
    "video_p100_watched_actions",
    "video_thruplay_watched_actions",
    "video_time_watched_actions",
    "video_avg_time_watched_actions",
    "video_30_sec_watched_actions",
    "video_15_sec_watched_actions",
  ];

  const resolveMetricKey = (key: string, visited: Set<string>): string[] => {
    if (visited.has(key)) return [];
    visited.add(key);

    if (RAW_API_FIELDS.includes(key)) {
      return [key];
    }

    const metric = getMetricByKey(key);
    if (!metric) {
      return [key];
    }

    if (metric.type === "calculated" && metric.requiredFields) {
      const resolvedFields: string[] = [];
      for (const reqField of metric.requiredFields) {
        resolvedFields.push(...resolveMetricKey(reqField, visited));
      }
      return resolvedFields;
    } else {
      return [metric.apiField || key];
    }
  };

  for (const key of metricKeys) {
    fields.push(...resolveMetricKey(key, new Set()));
  }

  return [...new Set(fields)];
}

export function metricsRequireActionBreakdowns(metrics: string[]): boolean {
  return metrics.some((m) => {
    const metric = getMetricByKey(m);
    return (
      ACTION_BASED_METRICS.includes(m) ||
      metric?.actionType !== undefined ||
      metric?.category === "conversion"
    );
  });
}

export function isActionBasedMetric(metricKey: string): boolean {
  if (ACTION_BASED_METRICS.includes(metricKey)) {
    return true;
  }

  const metric = getMetricByKey(metricKey);
  if (!metric) return false;

  if (metric.actionType !== undefined) {
    return true;
  }

  if (
    metric.apiField === "actions" ||
    metric.apiField === "action_values" ||
    metric.apiField === "cost_per_action_type"
  ) {
    return true;
  }

  return false;
}
