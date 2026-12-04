import type {
  GoogleAdsQueryRequest,
  GoogleAdsQueryPlan,
  GoogleAdsGaqlQuery,
  GoogleAdsResourceType,
  GoogleAdsFilter,
} from "./types.js";
import { GOOGLE_ADS_METRIC_CATALOG } from "./metric-catalog.js";
import { GOOGLE_ADS_DIMENSION_CATALOG } from "./dimension-catalog.js";
import { validateQuerySelection } from "./compatibility-rules.js";
import { buildFilterClause } from "./filter-catalog.js";

function snakeToCamel(s: string): string {
  return s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

const METRIC_KEY_ALIASES: Record<string, string> = {
  cost: "costMicros",
  cost_micros: "costMicros",
};

function findMetricByKey(key: string) {
  let metric = GOOGLE_ADS_METRIC_CATALOG.find((m) => m.key === key);
  if (metric) return metric;

  const aliased = METRIC_KEY_ALIASES[key];
  if (aliased) {
    metric = GOOGLE_ADS_METRIC_CATALOG.find((m) => m.key === aliased);
    if (metric) return metric;
  }

  const camelKey = snakeToCamel(key);
  if (camelKey !== key) {
    metric = GOOGLE_ADS_METRIC_CATALOG.find((m) => m.key === camelKey);
    if (metric) return metric;
  }

  const withPrefix = key.startsWith("metrics.") ? key : `metrics.${key}`;
  metric = GOOGLE_ADS_METRIC_CATALOG.find((m) => m.apiField === withPrefix);
  if (metric) return metric;

  if (key.startsWith("metrics.")) {
    metric = GOOGLE_ADS_METRIC_CATALOG.find((m) => m.apiField === key);
    if (metric) return metric;
  }

  return null;
}

function findDimensionByKey(key: string) {
  let dim = GOOGLE_ADS_DIMENSION_CATALOG.find((d) => d.key === key);
  if (dim) return dim;

  const camelKey = snakeToCamel(key);
  if (camelKey !== key) {
    dim = GOOGLE_ADS_DIMENSION_CATALOG.find((d) => d.key === camelKey);
    if (dim) return dim;
  }

  dim = GOOGLE_ADS_DIMENSION_CATALOG.find((d) => d.apiField === key);
  if (dim) return dim;

  return null;
}

export function resolveMetricApiField(key: string): string | null {
  return findMetricByKey(key)?.apiField || null;
}

function resolveDimensionApiField(key: string): string | null {
  return findDimensionByKey(key)?.apiField || null;
}

function isCalculatedMetric(key: string): boolean {
  const metric = findMetricByKey(key);
  return metric?.type === "calculated";
}

function getMetricDependencies(key: string): string[] {
  const metric = findMetricByKey(key);
  return metric?.dependencies || [];
}

function getMetricIncompatibleSegments(key: string): string[] {
  const metric = findMetricByKey(key);
  return metric?.incompatibleSegments || [];
}

const TIME_SEGMENT_FIELDS = new Set([
  "segments.date",
  "segments.week",
  "segments.month",
  "segments.quarter",
  "segments.year",
]);

function hasTimeSegment(segmentApiFields: string[]): boolean {
  return segmentApiFields.some((field) => TIME_SEGMENT_FIELDS.has(field));
}

function defaultMetricOrderBy(
  explicitOrderBy: string | undefined,
  limit: number | undefined,
  metricApiFields: string[],
  segmentApiFields: string[]
): string | undefined {
  if (explicitOrderBy) return explicitOrderBy;
  if (!limit || limit <= 0) return undefined;
  if (metricApiFields.length === 0) return undefined;
  if (hasTimeSegment(segmentApiFields)) return undefined;

  return metricApiFields[0];
}

function buildGaql(
  selectFields: string[],
  resource: GoogleAdsResourceType,
  whereClause: string[],
  orderBy?: string,
  orderDirection?: "ASC" | "DESC",
  limit?: number
): string {
  const parts: string[] = [];

  parts.push(`SELECT ${selectFields.join(", ")}`);

  parts.push(`FROM ${resource}`);

  if (whereClause.length > 0) {
    parts.push(`WHERE ${whereClause.join(" AND ")}`);
  }

  if (orderBy) {
    parts.push(`ORDER BY ${orderBy} ${orderDirection || "DESC"}`);
  }

  if (limit && limit > 0) {
    parts.push(`LIMIT ${limit}`);
  }

  return parts.join("\n");
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function inclusiveLastNDaysRange(days: number): { startDate: string; endDate: string } {
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() - 1);

  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));

  return {
    startDate: formatDate(start),
    endDate: formatDate(end),
  };
}

function buildDateWhereClause(
  startDate?: string,
  endDate?: string,
  datePreset?: string
): { clause: string | null; warnings: string[] } {
  if (datePreset) {
    if (datePreset === "LAST_90_DAYS") {
      const range = inclusiveLastNDaysRange(90);
      return {
        clause: `segments.date BETWEEN '${range.startDate}' AND '${range.endDate}'`,
        warnings: ["LAST_90_DAYS is not a valid GAQL DURING literal; translated to an explicit 90-day BETWEEN range."],
      };
    }

    return { clause: `segments.date DURING ${datePreset}`, warnings: [] };
  }

  if (startDate && endDate) {
    return { clause: `segments.date BETWEEN '${startDate}' AND '${endDate}'`, warnings: [] };
  }

  return { clause: null, warnings: [] };
}

export function planQuery(request: GoogleAdsQueryRequest): GoogleAdsQueryPlan {
  const {
    resource,
    metrics,
    dimensions = [],
    filters = [],
    startDate,
    endDate,
    datePreset,
    orderBy,
    orderDirection,
    limit,
  } = request;

  const errors: string[] = [];
  const warnings: string[] = [];

  const calculatedMetricKeys = metrics.filter((k) => isCalculatedMetric(k));
  const apiMetricKeys = metrics.filter((k) => !isCalculatedMetric(k));

  const dependencyApiFields = new Set<string>();
  for (const calcKey of calculatedMetricKeys) {
    for (const depKey of getMetricDependencies(calcKey)) {
      const field = resolveMetricApiField(depKey);
      if (field) {
        dependencyApiFields.add(field);
      }
    }
  }

  const metricApiFields: string[] = [];
  for (const key of apiMetricKeys) {
    const field = resolveMetricApiField(key);
    if (field) {
      metricApiFields.push(field);
    } else {
      warnings.push(`Metric "${key}" not found in catalog, skipping`);
    }
  }

  for (const depField of dependencyApiFields) {
    if (!metricApiFields.includes(depField)) {
      metricApiFields.push(depField);
    }
  }

  const dimensionApiFields: string[] = [];
  const segmentApiFields: string[] = [];

  for (const key of dimensions) {
    const dim = findDimensionByKey(key);
    if (!dim) {
      warnings.push(`Dimension "${key}" not found in catalog, skipping`);
      continue;
    }
    dimensionApiFields.push(dim.apiField);
    if (dim.isSegment) {
      segmentApiFields.push(dim.apiField);
    }
  }

  const validation = validateQuerySelection(
    metricApiFields,
    segmentApiFields,
    resource,
    dimensions
  );

  if (!validation.valid) {
    return {
      queries: [],
      mergeStrategy: "none",
      joinKeys: [],
      warnings: validation.warnings,
      errors: validation.errors,
      estimatedApiCalls: 0,
      calculatedMetrics: calculatedMetricKeys,
    };
  }

  warnings.push(...validation.warnings);

  const incompatibleMetricKeys: string[] = [];
  const compatibleMetricKeys: string[] = [];

  for (const key of apiMetricKeys) {
    const incompatSegs = getMetricIncompatibleSegments(key);
    const hasConflict = segmentApiFields.some((seg) =>
      incompatSegs.includes(seg)
    );
    if (hasConflict) {
      incompatibleMetricKeys.push(key);
    } else {
      compatibleMetricKeys.push(key);
    }
  }

  const whereClause: string[] = [];

  const dateClause = buildDateWhereClause(startDate, endDate, datePreset);
  warnings.push(...dateClause.warnings);
  if (dateClause.clause) {
    if (!dimensionApiFields.includes("segments.date") && !datePreset) {
    }
    whereClause.push(dateClause.clause);
  }

  for (const filter of filters) {
    const clause = buildFilterClause(
      filter.field,
      filter.operator,
      filter.value
    );
    if (clause) {
      whereClause.push(clause);
    }
  }

  const effectiveOrderBy = defaultMetricOrderBy(
    orderBy,
    limit,
    metricApiFields,
    segmentApiFields
  );
  const effectiveOrderDirection = orderBy ? orderDirection : "DESC";

  const queries: GoogleAdsGaqlQuery[] = [];

  if (incompatibleMetricKeys.length > 0 && compatibleMetricKeys.length > 0) {
    const compatibleFields = compatibleMetricKeys
      .map(resolveMetricApiField)
      .filter((f): f is string => f !== null);

    const compatibleWithDeps = [...compatibleFields];
    for (const depField of dependencyApiFields) {
      if (!compatibleWithDeps.includes(depField)) {
        compatibleWithDeps.push(depField);
      }
    }

    const selectFields1 = [...dimensionApiFields, ...compatibleWithDeps];
    if (selectFields1.length > 0) {
      queries.push({
        gaql: buildGaql(
          selectFields1,
          resource,
          whereClause,
          effectiveOrderBy,
          effectiveOrderDirection,
          limit
        ),
        resource,
        selectFields: selectFields1,
        metrics: compatibleMetricKeys,
        dimensions,
        description: `Main query with ${compatibleMetricKeys.length} compatible metrics`,
      });
    }

    const incompatibleFields = incompatibleMetricKeys
      .map(resolveMetricApiField)
      .filter((f): f is string => f !== null);

    const allIncompatSegs = new Set<string>();
    for (const key of incompatibleMetricKeys) {
      for (const seg of getMetricIncompatibleSegments(key)) {
        allIncompatSegs.add(seg);
      }
    }

    const safeDimensionFields = dimensionApiFields.filter(
      (d) => !allIncompatSegs.has(d)
    );
    const safeDimensionKeys = dimensions.filter((key) => {
      const dim = findDimensionByKey(key);
      return dim && !allIncompatSegs.has(dim.apiField);
    });

    const selectFields2 = [...safeDimensionFields, ...incompatibleFields];
    if (selectFields2.length > 0) {
      queries.push({
        gaql: buildGaql(
          selectFields2,
          resource,
          whereClause,
          effectiveOrderBy,
          effectiveOrderDirection,
          limit
        ),
        resource,
        selectFields: selectFields2,
        metrics: incompatibleMetricKeys,
        dimensions: safeDimensionKeys,
        description: `Split query for ${incompatibleMetricKeys.length} metrics incompatible with selected segments`,
      });

      warnings.push(
        `Query was split into ${queries.length} requests due to metric/segment incompatibilities`
      );
    }
  } else {
    const allMetricFields = metricApiFields;
    const selectFields = [...dimensionApiFields, ...allMetricFields];

    if (selectFields.length === 0) {
      errors.push("No metrics or dimensions selected");
      return {
        queries: [],
        mergeStrategy: "none",
        joinKeys: [],
        warnings,
        errors,
        estimatedApiCalls: 0,
        calculatedMetrics: calculatedMetricKeys,
      };
    }

    queries.push({
      gaql: buildGaql(
        selectFields,
        resource,
        whereClause,
        effectiveOrderBy,
        effectiveOrderDirection,
        limit
      ),
      resource,
      selectFields,
      metrics: apiMetricKeys,
      dimensions,
      description: `Query ${resource} with ${metricApiFields.length} metrics and ${dimensionApiFields.length} dimensions`,
    });
  }

  let mergeStrategy: "join" | "union" | "none" = "none";
  const joinKeys: string[] = [];

  if (queries.length > 1) {
    mergeStrategy = "join";
    const firstQueryDims = new Set(queries[0].dimensions);
    const secondQueryDims = new Set(queries[1].dimensions);
    for (const dim of firstQueryDims) {
      if (secondQueryDims.has(dim)) {
        const field = resolveDimensionApiField(dim);
        if (field) joinKeys.push(field);
      }
    }
    if (joinKeys.length === 0) {
      mergeStrategy = "union";
    }
  }

  return {
    queries,
    mergeStrategy,
    joinKeys,
    warnings,
    errors,
    estimatedApiCalls: queries.length,
    calculatedMetrics: calculatedMetricKeys,
  };
}

export function generateQueryPreview(plan: GoogleAdsQueryPlan): string {
  const lines: string[] = [];

  lines.push("=== Google Ads Query Plan ===");
  lines.push(`Total Queries: ${plan.queries.length}`);
  lines.push(`Merge Strategy: ${plan.mergeStrategy}`);
  if (plan.joinKeys.length > 0) {
    lines.push(`Join Keys: ${plan.joinKeys.join(", ")}`);
  }
  if (plan.calculatedMetrics.length > 0) {
    lines.push(`Calculated Metrics: ${plan.calculatedMetrics.join(", ")}`);
  }
  lines.push("");

  if (plan.errors.length > 0) {
    lines.push("Errors:");
    plan.errors.forEach((e) => lines.push(`  x ${e}`));
    lines.push("");
  }

  if (plan.warnings.length > 0) {
    lines.push("Warnings:");
    plan.warnings.forEach((w) => lines.push(`  ! ${w}`));
    lines.push("");
  }

  plan.queries.forEach((query, i) => {
    lines.push(`--- Query ${i + 1} ---`);
    lines.push(query.gaql);
    lines.push(`Description: ${query.description}`);
    lines.push("");
  });

  return lines.join("\n");
}

export default { planQuery, generateQueryPreview };
