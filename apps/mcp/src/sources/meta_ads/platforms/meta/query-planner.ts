import {
  EngineQueryRequest,
  QueryPlan,
  MetaApiRequest,
  ValidationResult,
  InsightsLevel,
  TimeRange,
  DatePreset,
  TimeIncrement,
} from "./types.js";
import { getMetricByKey, getCalculatedMetrics } from "./metric-catalog.js";
import { getActionBreakdowns } from "./breakdown-catalog.js";
import {
  validateQuerySelection,
  groupMetricsByCompatibility,
  getApiFieldsForMetrics,
  metricsRequireActionBreakdowns,
  isActionBasedMetric,
  ACTION_BASED_METRICS,
  CREATIVE_BREAKDOWNS,
  CREATIVE_BREAKDOWN_SUPPORTED_METRICS,
} from "./compatibility-rules.js";
import { getRequiredCombinations } from "./breakdown-catalog.js";
import { getDimensionApiFields } from "./dimension-catalog.js";
import { logger } from "../../core/logger.js";

function ensureRequiredBreakdowns(breakdowns: string[]): string[] {
  const result = new Set(breakdowns);

  for (const breakdown of breakdowns) {
    const required = getRequiredCombinations(breakdown);
    for (const req of required) {
      if (!result.has(req)) {
        result.add(req);
      }
    }
  }

  return Array.from(result);
}

const ACTION_BREAKDOWN_KEYS = [
  "action_type",
  "action_device",
  "action_destination",
  "action_target_id",
  "action_reaction",
  "action_video_sound",
  "action_video_type",
  "action_carousel_card_id",
  "action_carousel_card_name",
  "action_canvas_component_name",
  "conversion_destination",
  "standard_event_content_type",
  "signal_source_bucket",
  "is_business_ai_assisted",
];

export function planQueries(request: EngineQueryRequest): QueryPlan {
  const { metrics, breakdowns: rawBreakdowns = [], actionBreakdowns: rawActionBreakdowns = [], dimensions: rawDimensions = [], level } = request;

  const warnings: string[] = [];
  const errors: string[] = [];

  const cleanedBreakdowns = rawBreakdowns.filter((b) => {
    if (ACTION_BREAKDOWN_KEYS.includes(b)) {
      warnings.push(
        `"${b}" is an action breakdown and was removed from regular breakdowns. Use the Action Breakdowns section instead.`
      );
      return false;
    }
    return true;
  });

  const cleanedActionBreakdowns = rawActionBreakdowns.filter((b) => {
    if (!ACTION_BREAKDOWN_KEYS.includes(b)) {
      warnings.push(
        `"${b}" is not an action breakdown and was removed from action breakdowns.`
      );
      return false;
    }
    return true;
  });

  const breakdowns = ensureRequiredBreakdowns(cleanedBreakdowns);
  const actionBreakdowns = cleanedActionBreakdowns;

  if (breakdowns.length > cleanedBreakdowns.length) {
    const added = breakdowns.filter(b => !cleanedBreakdowns.includes(b));
    warnings.push(
      `Auto-added required breakdown(s): ${added.join(", ")}. Some breakdowns require specific combinations to work.`
    );
  }

  const validation = validateQuerySelection(
    metrics,
    breakdowns,
    actionBreakdowns,
    level
  );
  errors.push(...validation.errors);
  warnings.push(...validation.warnings);

  if (errors.length > 0) {
    return {
      requests: [],
      calculatedMetrics: [],
      joinKeys: getJoinKeys(level, breakdowns),
      warnings,
      errors,
    };
  }

  const calculatedMetricKeys = metrics.filter((m) => {
    const metric = getMetricByKey(m);
    return metric?.type === "calculated";
  });

  const nativeMetrics = getNativeMetricsNeeded(metrics);

  const hasCreativeBreakdowns = breakdowns.some((b) =>
    CREATIVE_BREAKDOWNS.includes(b)
  );

  const hasActionBreakdowns = actionBreakdowns.length > 0;

  const requests: MetaApiRequest[] = [];

  if (hasCreativeBreakdowns) {
    requests.push(
      ...planCreativeBreakdownRequests(
        nativeMetrics,
        breakdowns,
        actionBreakdowns,
        level,
        request
      )
    );
  } else if (hasActionBreakdowns || metricsRequireActionBreakdowns(nativeMetrics)) {
    requests.push(
      ...planActionMetricRequests(
        nativeMetrics,
        breakdowns,
        actionBreakdowns,
        level,
        request
      )
    );
  } else {
    const apiFields = getApiFieldsForMetrics(nativeMetrics);
    requests.push(
      createRequest("delivery", apiFields, breakdowns, [], level, request)
    );
  }

  return {
    requests,
    calculatedMetrics: calculatedMetricKeys,
    joinKeys: getJoinKeys(level, breakdowns),
    warnings,
    errors,
  };
}

function getNativeMetricsNeeded(metrics: string[]): string[] {
  const nativeMetrics: Set<string> = new Set();

  for (const metricKey of metrics) {
    const metric = getMetricByKey(metricKey);
    if (!metric) continue;

    if (metric.isDeprecated) {
      logger.warn("meta", "Skipping deprecated metric", { metricKey });
      continue;
    }

    if (metric.type === "calculated" && metric.requiredFields) {
      for (const field of metric.requiredFields) {
        nativeMetrics.add(field);
      }
    } else {
      nativeMetrics.add(metricKey);
    }
  }

  return Array.from(nativeMetrics);
}

function planCreativeBreakdownRequests(
  metrics: string[],
  breakdowns: string[],
  actionBreakdowns: string[],
  level: InsightsLevel,
  request: EngineQueryRequest
): MetaApiRequest[] {
  const requests: MetaApiRequest[] = [];

  const creativeBreakdowns = breakdowns.filter((b) =>
    CREATIVE_BREAKDOWNS.includes(b)
  );
  const nonCreativeBreakdowns = breakdowns.filter(
    (b) => !CREATIVE_BREAKDOWNS.includes(b)
  );

  const creativeCompatibleMetrics = metrics.filter((m) =>
    CREATIVE_BREAKDOWN_SUPPORTED_METRICS.includes(m)
  );
  const creativeIncompatibleMetrics = metrics.filter(
    (m) => !CREATIVE_BREAKDOWN_SUPPORTED_METRICS.includes(m)
  );

  const hasActionMetrics = metrics.some((m) => isActionBasedMetric(m));
  const needsActionBreakdown = actionBreakdowns.length > 0 || hasActionMetrics;

  if (creativeCompatibleMetrics.length > 0 && creativeBreakdowns.length > 0) {
    const creativeOnlyMetrics = needsActionBreakdown
      ? creativeCompatibleMetrics.filter((m) => !ACTION_BASED_METRICS.includes(m))
      : creativeCompatibleMetrics;

    if (creativeOnlyMetrics.length > 0) {
      const apiFields = getApiFieldsForMetrics(creativeOnlyMetrics);
      requests.push(
        createRequest("creative", apiFields, creativeBreakdowns, [], level, request)
      );
    }
  }

  if (needsActionBreakdown) {
    const actionFields = getApiFieldsForMetrics([
      "actions",
      "action_values",
      "cost_per_action_type",
    ]);

    if (actionBreakdowns.length > 0) {
      requests.push(
        createRequest(
          "actions",
          actionFields,
          [], // No breakdowns - entity level data
          actionBreakdowns,
          level,
          request
        )
      );
    } else if (nonCreativeBreakdowns.length > 0) {
      requests.push(
        createRequest(
          "actions",
          actionFields,
          nonCreativeBreakdowns, // Include regular breakdowns
          [], // No action_breakdowns - prevents implicit action_type
          level,
          request
        )
      );
    } else {
      requests.push(
        createRequest(
          "actions",
          actionFields,
          [],
          [], // No action_breakdowns
          level,
          request
        )
      );
    }
  }

  const deliveryMetrics = creativeIncompatibleMetrics.filter((m) => {
    const metric = getMetricByKey(m);
    return (
      metric?.category === "delivery" ||
      metric?.category === "cost" ||
      metric?.category === "engagement" ||
      metric?.category === "video"
    );
  });

  if (nonCreativeBreakdowns.length > 0) {
    const metricsToRequest = deliveryMetrics.length > 0
      ? deliveryMetrics
      : ["impressions"];

    const deliveryFields = getApiFieldsForMetrics(metricsToRequest);
    requests.push(
      createRequest(
        "delivery",
        deliveryFields,
        nonCreativeBreakdowns,
        [],
        level,
        request
      )
    );
  } else if (deliveryMetrics.length > 0) {
    const deliveryFields = getApiFieldsForMetrics(deliveryMetrics);
    requests.push(
      createRequest("delivery", deliveryFields, [], [], level, request)
    );
  }

  return requests;
}

const BREAKDOWNS_COMPATIBLE_WITH_ACTION_TYPE: string[] = [
];

function planActionMetricRequests(
  metrics: string[],
  breakdowns: string[],
  actionBreakdowns: string[],
  level: InsightsLevel,
  request: EngineQueryRequest
): MetaApiRequest[] {
  const requests: MetaApiRequest[] = [];

  const deliveryMetrics = metrics.filter((m) => {
    const metric = getMetricByKey(m);
    return (
      metric?.category === "delivery" ||
      metric?.category === "cost" ||
      metric?.category === "engagement" ||
      metric?.category === "video"
    );
  });

  const actionMetrics = metrics.filter((m) => {
    const metric = getMetricByKey(m);
    return (
      isActionBasedMetric(m) ||
      metric?.category === "conversion"
    );
  });

  if (breakdowns.length > 0) {
    const metricsToRequest = deliveryMetrics.length > 0
      ? deliveryMetrics
      : ["impressions"];

    const apiFields = getApiFieldsForMetrics(metricsToRequest);
    requests.push(
      createRequest("delivery", apiFields, breakdowns, [], level, request)
    );
  } else if (deliveryMetrics.length > 0) {
    const apiFields = getApiFieldsForMetrics(deliveryMetrics);
    requests.push(
      createRequest("delivery", apiFields, [], [], level, request)
    );
  }

  if (actionMetrics.length > 0) {
    const apiFields = getApiFieldsForMetrics(actionMetrics);

    const hasExplicitActionBreakdowns = actionBreakdowns.length > 0;

    if (hasExplicitActionBreakdowns) {
      requests.push(
        createRequest(
          "actions",
          apiFields,
          [], // No regular breakdowns - will be merged at entity level
          actionBreakdowns,
          level,
          request
        )
      );
    } else {
      requests.push(
        createRequest(
          "actions",
          apiFields,
          breakdowns, // Include regular breakdowns for breakdown-level data
          [], // Empty action_breakdowns - prevents implicit action_type
          level,
          request
        )
      );
    }
  }

  return requests;
}

function createRequest(
  type: "delivery" | "actions" | "video" | "creative",
  fields: string[],
  breakdowns: string[],
  actionBreakdowns: string[],
  level: InsightsLevel,
  request: EngineQueryRequest
): MetaApiRequest {
  const hasCreativeBreakdowns = breakdowns.some((b) => CREATIVE_BREAKDOWNS.includes(b));
  const hasActionBreakdowns = actionBreakdowns.length > 0;

  if (hasCreativeBreakdowns && hasActionBreakdowns) {
    console.error(
      "[QueryPlanner] CRITICAL: Creative breakdowns combined with action breakdowns!",
      { breakdowns, actionBreakdowns, type }
    );
    actionBreakdowns = [];
  }

  const cleanedBreakdowns = breakdowns.filter((b) => !ACTION_BREAKDOWN_KEYS.includes(b));
  if (cleanedBreakdowns.length !== breakdowns.length) {
    console.error(
      "[QueryPlanner] Action breakdowns found in regular breakdowns array!",
      { original: breakdowns, cleaned: cleanedBreakdowns }
    );
  }

  const identifierFields = getIdentifierFields(level);

  const dimensionFields = request.dimensions ? getDimensionApiFields(request.dimensions) : [];

  const allFields = [...new Set([...identifierFields, ...dimensionFields, ...fields])];

  let attributionWindows: string[] | undefined;
  if (request.attribution) {
    const windows: string[] = [request.attribution.clickWindow];
    if (request.attribution.includeViewThrough) {
      windows.push(request.attribution.viewWindow);
    }
    attributionWindows = windows;
  }

  return {
    type,
    fields: allFields,
    breakdowns: cleanedBreakdowns.length > 0 ? cleanedBreakdowns : undefined,
    actionBreakdowns: actionBreakdowns.length > 0 ? actionBreakdowns : undefined,
    level,
    timeRange: request.timeRange,
    datePreset: request.datePreset,
    timeIncrement: request.timeIncrement,
    limit: request.limit,
    attributionWindows,
  };
}

function getIdentifierFields(level: InsightsLevel): string[] {
  const base = ["date_start", "date_stop", "account_id"];

  switch (level) {
    case "ad":
      return [...base, "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name"];
    case "adset":
      return [...base, "adset_id", "adset_name", "campaign_id", "campaign_name"];
    case "campaign":
      return [...base, "campaign_id", "campaign_name"];
    case "account":
      return [...base, "account_name"];
    default:
      return base;
  }
}

function getJoinKeys(level: InsightsLevel, breakdowns: string[]): string[] {
  const keys: string[] = ["date_start", "date_stop"];

  switch (level) {
    case "ad":
      keys.push("ad_id");
      break;
    case "adset":
      keys.push("adset_id");
      break;
    case "campaign":
      keys.push("campaign_id");
      break;
    case "account":
      keys.push("account_id");
      break;
  }

  for (const breakdown of breakdowns) {
    if (CREATIVE_BREAKDOWNS.includes(breakdown)) {
      keys.push(breakdown);
    } else {
      keys.push(breakdown);
    }
  }

  return keys;
}

export function buildApiUrl(
  adAccountId: string,
  request: MetaApiRequest,
  apiVersion: string = "v26.0"
): string {
  const baseUrl = `https://graph.facebook.com/${apiVersion}/${adAccountId}/insights`;
  const params = new URLSearchParams();

  params.append("fields", request.fields.join(","));

  params.append("level", request.level);

  if (request.timeRange) {
    params.append(
      "time_range",
      JSON.stringify({
        since: request.timeRange.since,
        until: request.timeRange.until,
      })
    );
  } else if (request.datePreset) {
    params.append("date_preset", request.datePreset);
  }

  if (request.timeIncrement) {
    params.append("time_increment", String(request.timeIncrement));
  }

  if (request.breakdowns && request.breakdowns.length > 0) {
    params.append("breakdowns", request.breakdowns.join(","));
  }

  if (request.actionBreakdowns && request.actionBreakdowns.length > 0) {
    params.append("action_breakdowns", request.actionBreakdowns.join(","));
  }

  if (request.limit) {
    params.append("limit", String(request.limit));
  }

  return `${baseUrl}?${params.toString()}`;
}

export function buildFetchOptions(accessToken: string): RequestInit {
  return {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  };
}

function getBaseEntityKeys(row: Record<string, unknown>): string[] {
  const entityKeys: string[] = [];

  if (row.date_start) entityKeys.push("date_start");
  if (row.date_stop) entityKeys.push("date_stop");

  if (row.ad_id) entityKeys.push("ad_id");
  else if (row.adset_id) entityKeys.push("adset_id");
  else if (row.campaign_id) entityKeys.push("campaign_id");
  else if (row.account_id) entityKeys.push("account_id");

  return entityKeys;
}

export function mergeResults(
  results: Record<string, unknown>[][],
  joinKeys: string[]
): Record<string, unknown>[] {
  if (results.length === 0) return [];
  if (results.length === 1) return results[0];

  logger.debug("meta", "Merge starting", {
    resultSetCount: results.length,
    rowCounts: results.map((r, i) => `Set ${i}: ${r.length} rows`),
    joinKeys,
  });

  let baseIndex = 0;
  let maxRows = results[0].length;

  for (let i = 1; i < results.length; i++) {
    if (results[i].length > maxRows) {
      maxRows = results[i].length;
      baseIndex = i;
    }
  }

  logger.debug("meta", "Merge using base index", { baseIndex, rowCount: maxRows });

  const mergedMap = new Map<string, Record<string, unknown>>();

  for (const row of results[baseIndex]) {
    const key = generateJoinKey(row, joinKeys);
    mergedMap.set(key, { ...row });
  }

  const baseKeys = Array.from(mergedMap.keys()).slice(0, 3);
  logger.debug("meta", "Merge sample base keys", { baseKeys });

  const entityToFullKeys = new Map<string, string[]>();
  for (const row of results[baseIndex]) {
    const baseEntityKeys = getBaseEntityKeys(row);
    const entityKey = generateJoinKey(row, baseEntityKeys);
    const fullKey = generateJoinKey(row, joinKeys);

    if (!entityToFullKeys.has(entityKey)) {
      entityToFullKeys.set(entityKey, []);
    }
    entityToFullKeys.get(entityKey)!.push(fullKey);
  }

  let exactMatches = 0;
  let broadcastMatches = 0;
  let noMatches = 0;

  for (let i = 0; i < results.length; i++) {
    if (i === baseIndex) continue;

    if (results[i].length > 0) {
      const sampleRow = results[i][0];
      const sampleKey = generateJoinKey(sampleRow, joinKeys);
      logger.debug("meta", "Merge result set sample", {
        resultSet: i,
        sampleKey,
        sampleRowKeys: Object.keys(sampleRow).filter(k => joinKeys.includes(k)).map(k => `${k}=${sampleRow[k]}`),
      });
    }

    for (const row of results[i]) {
      const fullKey = generateJoinKey(row, joinKeys);
      const existing = mergedMap.get(fullKey);

      if (existing) {
        exactMatches++;
        Object.assign(existing, row);
      } else {
        if (noMatches + broadcastMatches < 3) {
          logger.debug("meta", "Merge no exact match", {
            fullKey,
            rowBreakdownValues: joinKeys.map(k => `${k}=${row[k]}`).join(", "),
          });
        }

        const regularBreakdownKeys = ["age", "gender", "country", "region", "dma", "publisher_platform", "platform_position", "device_platform", "impression_device"];
        const rowHasBreakdowns = regularBreakdownKeys.some(k => row[k] !== undefined && row[k] !== "");

        const baseEntityKeys = getBaseEntityKeys(row);
        const entityKey = generateJoinKey(row, baseEntityKeys);
        const matchingFullKeys = entityToFullKeys.get(entityKey);

        if (matchingFullKeys && matchingFullKeys.length > 0) {
          if (rowHasBreakdowns) {
            let foundMatch = false;
            for (const matchKey of matchingFullKeys) {
              const targetRow = mergedMap.get(matchKey);
              if (targetRow) {
                const allBreakdownsMatch = regularBreakdownKeys.every(k => {
                  const rowVal = String(row[k] ?? "").trim().toLowerCase();
                  const targetVal = String(targetRow[k] ?? "").trim().toLowerCase();
                  return (rowVal === "" && targetVal === "") || rowVal === targetVal;
                });

                if (allBreakdownsMatch) {
                  Object.assign(targetRow, row);
                  foundMatch = true;
                  exactMatches++;
                  break;
                }
              }
            }

            if (!foundMatch) {
              logger.debug("meta", "Merge row has breakdowns but no match found - adding as new row");
              noMatches++;
              mergedMap.set(fullKey, { ...row });
            }
          } else {
            broadcastMatches++;
            logger.debug("meta", "Merge broadcasting action data", {
              targetRowCount: matchingFullKeys.length,
              entityKey,
            });
            for (const matchKey of matchingFullKeys) {
              const targetRow = mergedMap.get(matchKey);
              if (targetRow) {
                for (const [field, value] of Object.entries(row)) {
                  if (field.endsWith("_id") || field.endsWith("_name") ||
                      field === "date_start" || field === "date_stop" ||
                      field === "account_currency") {
                    continue;
                  }

                  const isActionField =
                    field === "actions" || field === "action_values" ||
                    field === "conversions" || field === "conversion_values" ||
                    field === "cost_per_action_type" || field === "cost_per_conversion" ||
                    field === "purchase_roas" || field === "website_purchase_roas" || field === "mobile_app_purchase_roas" ||
                    field === "outbound_clicks" || field === "unique_outbound_clicks" ||
                    field === "outbound_clicks_ctr" || field === "unique_outbound_clicks_ctr" ||
                    field === "cost_per_outbound_click" || field === "cost_per_unique_outbound_click" ||
                    field === "cost_per_thruplay" ||
                    field.startsWith("video_") && field.endsWith("_actions");

                  if (isActionField) {
                    targetRow[field] = value;
                  }
                }
              }
            }
          }
        } else {
          noMatches++;
          mergedMap.set(fullKey, { ...row });
        }
      }
    }
  }

  logger.debug("meta", "Merge complete", {
    exactMatches,
    broadcastMatches,
    noMatches,
    finalRowCount: mergedMap.size,
  });

  return Array.from(mergedMap.values());
}

function generateJoinKey(
  row: Record<string, unknown>,
  joinKeys: string[],
  includeBreakdowns: boolean = true
): string {
  const parts: string[] = [];

  const breakdownKeys = ["age", "gender", "country", "region", "dma", "publisher_platform", "platform_position", "device_platform", "impression_device"];

  for (const key of joinKeys) {
    if (!includeBreakdowns && breakdownKeys.includes(key)) {
      continue;
    }

    const value = row[key];

    if (value && typeof value === "object") {
      if ("id" in value) {
        parts.push(String((value as { id: string }).id));
      } else {
        parts.push(JSON.stringify(value));
      }
    } else {
      const strValue = String(value ?? "").trim();
      parts.push(strValue);
    }
  }

  return parts.join("|");
}

export function formatQueryPlanForDisplay(plan: QueryPlan): string {
  const lines: string[] = [];

  lines.push(`=== Query Plan ===`);
  lines.push(`Requests: ${plan.requests.length}`);
  lines.push(`Calculated Metrics: ${plan.calculatedMetrics.join(", ") || "none"}`);
  lines.push(`Join Keys: ${plan.joinKeys.join(", ")}`);

  if (plan.warnings.length > 0) {
    lines.push(`\nWarnings:`);
    plan.warnings.forEach((w) => lines.push(`  ⚠️ ${w}`));
  }

  if (plan.errors.length > 0) {
    lines.push(`\nErrors:`);
    plan.errors.forEach((e) => lines.push(`  ❌ ${e}`));
  }

  lines.push(`\n--- Requests ---`);

  plan.requests.forEach((req, index) => {
    lines.push(`\nRequest ${index + 1} (${req.type}):`);
    lines.push(`  Fields: ${req.fields.join(", ")}`);
    lines.push(`  Level: ${req.level}`);
    if (req.breakdowns) {
      lines.push(`  Breakdowns: ${req.breakdowns.join(", ")}`);
    }
    if (req.actionBreakdowns) {
      lines.push(`  Action Breakdowns: ${req.actionBreakdowns.join(", ")}`);
    }
    if (req.timeRange) {
      lines.push(`  Time Range: ${req.timeRange.since} to ${req.timeRange.until}`);
    }
    if (req.datePreset) {
      lines.push(`  Date Preset: ${req.datePreset}`);
    }
  });

  return lines.join("\n");
}

export function getQueryPlanSummary(plan: QueryPlan): {
  requestCount: number;
  hasCalculatedMetrics: boolean;
  isValid: boolean;
  summary: string;
} {
  const isValid = plan.errors.length === 0;
  const hasCalculatedMetrics = plan.calculatedMetrics.length > 0;

  let summary = "";
  if (!isValid) {
    summary = `Invalid query: ${plan.errors[0]}`;
  } else if (plan.requests.length === 1) {
    summary = "Single API request - all metrics compatible";
  } else {
    const types = plan.requests.map((r) => r.type).join(" + ");
    summary = `${plan.requests.length} requests needed (${types})`;
    if (hasCalculatedMetrics) {
      summary += ` + ${plan.calculatedMetrics.length} calculated`;
    }
  }

  return {
    requestCount: plan.requests.length,
    hasCalculatedMetrics,
    isValid,
    summary,
  };
}
