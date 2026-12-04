import {
  TikTokQueryRequest,
  TikTokApiRequest,
  TikTokQueryPlan,
  TikTokInsightRow,
  DataLevel,
  ServiceType,
  ReportType,
  TikTokFilter,
  TIKTOK_API_BASE_URL,
  MAX_METRICS_PER_REQUEST,
} from "./types.js";
import {
  getMetricDefinition,
  getRequiredFieldsForMetrics,
  getApiFieldsForMetrics,
  getCalculatedMetrics,
} from "./metric-catalog.js";
import { getApiFieldsForDimensions } from "./dimension-catalog.js";
import {
  validateQuery,
  groupCompatibleMetrics,
  getRecommendedDataLevel,
} from "./compatibility-rules.js";
import { logger } from "../../core/logger.js";

function parseDateString(dateStr: string): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [year, month, day] = dateStr.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function planQuery(request: TikTokQueryRequest): TikTokQueryPlan {
  const warnings: string[] = [];
  const errors: string[] = [];
  const requests: TikTokApiRequest[] = [];

  const validation = validateQuery(
    request.metrics,
    request.dimensions,
    request.dataLevel,
    request.queryLifetime
  );

  if (!validation.valid) {
    errors.push(...validation.errors);
  }
  warnings.push(...validation.warnings);

  if (errors.length > 0) {
    return {
      requests: [],
      calculatedMetrics: [],
      joinKeys: [],
      warnings,
      errors,
    };
  }

  const calculatedMetrics = request.metrics.filter((m) => {
    const def = getMetricDefinition(m);
    return def?.type === "calculated";
  });

  const nativeMetrics = request.metrics.filter((m) => {
    const def = getMetricDefinition(m);
    return def?.type !== "calculated";
  });

  const unrecognizedMetrics = request.metrics.filter((m) => !getMetricDefinition(m));
  if (unrecognizedMetrics.length > 0) {
    logger.warn("tiktok", "Unrecognized metrics (not in catalog)", { unrecognizedMetrics });
    warnings.push(`Unrecognized metrics: ${unrecognizedMetrics.join(", ")}`);
  }

  logger.debug("tiktok", "Resolved query metric groups", {
    nativeMetrics,
    calculatedMetrics,
  });

  const requiredFields = getRequiredFieldsForMetrics(request.metrics);
  logger.debug("tiktok", "Resolved required API fields", { requiredFields });

  const metricGroups = groupCompatibleMetrics(requiredFields, request.dimensions);

  const joinKeys = determineJoinKeys(request.dimensions);

  for (const metricGroup of metricGroups) {
    const chunks = chunkArray(metricGroup, MAX_METRICS_PER_REQUEST);

    for (const chunk of chunks) {
      const apiRequest = createApiRequest(request, chunk);
      requests.push(apiRequest);
    }
  }

  if (requests.length > 1) {
    warnings.push(
      `Query split into ${requests.length} requests due to metric compatibility or limits. ` +
      `Results will be merged using keys: ${joinKeys.join(", ")}`
    );
  }

  return {
    requests,
    calculatedMetrics,
    joinKeys,
    warnings,
    errors,
  };
}

function createApiRequest(
  request: TikTokQueryRequest,
  metrics: string[]
): TikTokApiRequest {
  const apiDimensions = getApiFieldsForDimensions(request.dimensions);
  const apiMetrics = getApiFieldsForMetrics(metrics);

  logger.debug("tiktok", "Create API request", {
    inputDimensions: request.dimensions,
    apiDimensions,
    inputMetrics: metrics,
    apiMetrics,
  });

  if (request.dimensions.length !== apiDimensions.length) {
    const missingDims = request.dimensions.filter(d => !apiDimensions.includes(d));
    logger.warn("tiktok", "Dimensions were filtered out", {
      filteredCount: request.dimensions.length - apiDimensions.length,
      missingDims,
    });
  }

  if (metrics.length !== apiMetrics.length) {
    const missingMetrics = metrics.filter(m => !apiMetrics.includes(m));
    logger.warn("tiktok", "Metrics were filtered out (not found in catalog)", {
      filteredCount: metrics.length - apiMetrics.length,
      missingMetrics,
    });
  }

  return {
    type: "basic",
    advertiser_id: request.advertiserId,
    service_type: request.serviceType || "AUCTION",
    report_type: request.reportType || "BASIC",
    data_level: request.dataLevel,
    dimensions: apiDimensions,
    metrics: apiMetrics,
    start_date: request.startDate,
    end_date: request.endDate,
    filtering: request.filtering,
    query_lifetime: request.queryLifetime,
    page: request.page || 1,
    page_size: request.pageSize || 1000,
    max_rows: request.maxRows,
    order_field: request.orderField,
    order_type: request.orderType,
  };
}

function determineJoinKeys(dimensions: string[]): string[] {
  const keys: string[] = [];

  const idDimensions = ["advertiser_id", "campaign_id", "adgroup_id", "ad_id"];
  for (const dim of dimensions) {
    if (idDimensions.includes(dim)) {
      keys.push(dim);
      break;
    }
  }

  if (dimensions.includes("stat_time_day")) {
    keys.push("stat_time_day");
  } else if (dimensions.includes("stat_time_hour")) {
    keys.push("stat_time_hour");
  }

  const otherDimensions = ["country_code", "ad_type", "search_terms", "search_keyword", "match_type"];
  for (const dim of dimensions) {
    if (otherDimensions.includes(dim) && !keys.includes(dim)) {
      keys.push(dim);
    }
  }

  return keys;
}

function chunkArray<T>(array: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}

export function mergeResults(
  resultSets: TikTokInsightRow[][],
  joinKeys: string[]
): TikTokInsightRow[] {
  if (resultSets.length === 0) return [];
  if (resultSets.length === 1) return resultSets[0];

  const mergedMap = new Map<string, TikTokInsightRow>();

  for (const results of resultSets) {
    for (const row of results) {
      const key = createJoinKey(row, joinKeys);
      const existing = mergedMap.get(key);

      if (existing) {
        mergedMap.set(key, { ...existing, ...row });
      } else {
        mergedMap.set(key, { ...row });
      }
    }
  }

  return Array.from(mergedMap.values());
}

function createJoinKey(row: TikTokInsightRow, joinKeys: string[]): string {
  return joinKeys.map((key) => String(row[key] ?? "")).join("|");
}

export function buildApiUrl(request: TikTokApiRequest): string {
  return `${TIKTOK_API_BASE_URL}/report/integrated/get/`;
}

export function buildRequestBody(request: TikTokApiRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    advertiser_id: request.advertiser_id,
    service_type: request.service_type,
    report_type: request.report_type,
    data_level: request.data_level,
    dimensions: request.dimensions,
    metrics: request.metrics,
    page: request.page,
    page_size: request.page_size,
  };

  if (request.query_lifetime) {
    body.query_lifetime = true;
  } else {
    if (request.start_date) {
      body.start_date = request.start_date;
    }
    if (request.end_date) {
      body.end_date = request.end_date;
    }
  }

  if (request.filtering && request.filtering.length > 0) {
    body.filtering = request.filtering;
  }

  if (request.order_field) {
    body.order_field = request.order_field;
    body.order_type = request.order_type || "DESC";
  }

  return body;
}

export function generateQueryPreview(plan: TikTokQueryPlan): string {
  const lines: string[] = [];

  lines.push(`=== Query Plan ===`);
  lines.push(`Total Requests: ${plan.requests.length}`);
  lines.push(`Calculated Metrics: ${plan.calculatedMetrics.length > 0 ? plan.calculatedMetrics.join(", ") : "None"}`);
  lines.push(`Join Keys: ${plan.joinKeys.join(", ")}`);
  lines.push("");

  if (plan.errors.length > 0) {
    lines.push(`Errors:`);
    plan.errors.forEach((e) => lines.push(`  - ${e}`));
    lines.push("");
  }

  if (plan.warnings.length > 0) {
    lines.push(`Warnings:`);
    plan.warnings.forEach((w) => lines.push(`  - ${w}`));
    lines.push("");
  }

  plan.requests.forEach((req, i) => {
    lines.push(`--- Request ${i + 1} ---`);
    lines.push(`Type: ${req.type}`);
    lines.push(`Data Level: ${req.data_level}`);
    lines.push(`Dimensions: ${req.dimensions.join(", ")}`);
    lines.push(`Metrics: ${req.metrics.join(", ")}`);
    lines.push(`Date Range: ${req.start_date} to ${req.end_date}`);
    if (req.query_lifetime) {
      lines.push(`Lifetime Query: Yes`);
    }
    if (req.filtering && req.filtering.length > 0) {
      lines.push(`Filters: ${req.filtering.length}`);
    }
    lines.push("");
  });

  return lines.join("\n");
}

export interface QueryExecutionResult {
  data: TikTokInsightRow[];
  debug: {
    requestCount: number;
    totalRows: number;
    executionTimeMs: number;
    warnings: string[];
  };
}

export function validateRequestParams(request: TikTokQueryRequest): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!request.advertiserId) {
    errors.push("advertiserId is required");
  }

  if (!request.dataLevel) {
    errors.push("dataLevel is required");
  }

  if (!request.metrics || request.metrics.length === 0) {
    errors.push("At least one metric is required");
  }

  if (!request.dimensions || request.dimensions.length === 0) {
    errors.push("At least one dimension is required");
  }

  if (!request.queryLifetime) {
    if (!request.startDate) {
      errors.push("startDate is required for non-lifetime queries");
    }
    if (!request.endDate) {
      errors.push("endDate is required for non-lifetime queries");
    }

    const startParsed = request.startDate ? parseDateString(request.startDate) : null;
    const endParsed = request.endDate ? parseDateString(request.endDate) : null;

    if (request.startDate && !startParsed) {
      errors.push("startDate must be a valid date in YYYY-MM-DD format");
    }
    if (request.endDate && !endParsed) {
      errors.push("endDate must be a valid date in YYYY-MM-DD format");
    }

    if (startParsed && endParsed) {
      if (startParsed > endParsed) {
        errors.push("startDate must be before or equal to endDate");
      }

      const daysDiff = Math.ceil((endParsed.getTime() - startParsed.getTime()) / (1000 * 60 * 60 * 24));
      if (daysDiff > 365) {
        errors.push("Date range cannot exceed 365 days");
      }

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (endParsed > today) {
        warnings.push("endDate is in the future. TikTok API may return incomplete data.");
      }
    }
  }

  const validLevels: DataLevel[] = [
    "AUCTION_ADVERTISER",
    "AUCTION_CAMPAIGN",
    "AUCTION_ADGROUP",
    "AUCTION_AD",
    "RESERVATION_ADVERTISER",
    "RESERVATION_CAMPAIGN",
    "RESERVATION_ADGROUP",
    "RESERVATION_AD",
  ];
  if (request.dataLevel && !validLevels.includes(request.dataLevel)) {
    errors.push(`Invalid dataLevel: ${request.dataLevel}`);
  }

  if (request.pageSize && (request.pageSize < 1 || request.pageSize > 1000)) {
    errors.push("pageSize must be between 1 and 1000");
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function createQueryRequest(
  advertiserId: string,
  metrics: string[],
  dimensions: string[],
  startDate: string,
  endDate: string,
  options?: Partial<TikTokQueryRequest>
): TikTokQueryRequest {
  const dataLevel = getRecommendedDataLevel(dimensions);

  return {
    advertiserId,
    serviceType: "AUCTION",
    reportType: "BASIC",
    dataLevel,
    metrics,
    dimensions,
    startDate,
    endDate,
    page: 1,
    pageSize: 100,
    ...options,
  };
}

export function createLifetimeQueryRequest(
  advertiserId: string,
  metrics: string[],
  dimensions: string[],
  options?: Partial<TikTokQueryRequest>
): TikTokQueryRequest {
  const lifetimeCompatibleDimensions = dimensions.filter(
    (d) => !["stat_time_day", "stat_time_hour", "country_code"].includes(d)
  );

  const dataLevel = getRecommendedDataLevel(lifetimeCompatibleDimensions);

  return {
    advertiserId,
    serviceType: "AUCTION",
    reportType: "BASIC",
    dataLevel,
    metrics,
    dimensions: lifetimeCompatibleDimensions,
    startDate: "", // Not needed for lifetime
    endDate: "", // Not needed for lifetime
    queryLifetime: true,
    page: 1,
    pageSize: 100,
    ...options,
  };
}
