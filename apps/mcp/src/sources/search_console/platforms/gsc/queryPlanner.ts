import type {
  GSCQueryPlan,
  GSCSearchAnalyticsRequest,
  GSCDimensionKey,
  GSCSearchType,
  GSCDatePreset,
  GSCDateRange,
  GSCScope,
} from "./types.js";
import { resolveDatePreset } from "./types.js";
import { validateDimensions } from "./dimensionCatalog.js";
import { buildFiltersFromParams } from "./filterCatalog.js";
import { isCalculatedMetric } from "./calculatedMetrics.js";
import { GENERATIVE_AI_UNAVAILABLE_METRICS, validateGSCQuerySelection } from "./compatibilityRules.js";

export function planGSCQuery(params: {
  siteUrl: string;
  metrics?: string[];
  dimensions?: string[];
  filters?: Array<{ field: string; operator: string; value: unknown }>;
  searchType?: string;
  scope?: GSCScope;
  dateRange?: { startDate: string; endDate: string };
  datePreset?: string;
  orderBy?: string;
  limit?: number;
  aggregationType?: string;
}): GSCQueryPlan {
  const warnings: string[] = [];
  const errors: string[] = [];

  const generativeAi = params.scope === "generativeAi";
  const defaultMetrics = generativeAi ? ["clicks", "impressions", "ctr"] : ["clicks", "impressions", "ctr", "position"];
  let requestedMetrics = params.metrics || defaultMetrics;
  if (generativeAi) {
    const unavailable = requestedMetrics.filter((metric) => GENERATIVE_AI_UNAVAILABLE_METRICS.has(metric));
    if (unavailable.length > 0) {
      warnings.push(`Metrics not available with scope 'generativeAi' were dropped: ${unavailable.join(", ")}.`);
      requestedMetrics = requestedMetrics.filter((metric) => !GENERATIVE_AI_UNAVAILABLE_METRICS.has(metric));
    }
    if (params.orderBy && GENERATIVE_AI_UNAVAILABLE_METRICS.has(params.orderBy)) {
      errors.push(`orderBy '${params.orderBy}' is not available with scope 'generativeAi'. Use clicks, impressions or ctr.`);
    }
  }
  const calculatedMetrics = requestedMetrics.filter(isCalculatedMetric);

  let resolvedDimensions: GSCDimensionKey[] = [];
  if (params.dimensions && params.dimensions.length > 0) {
    const { valid, invalid } = validateDimensions(params.dimensions);
    resolvedDimensions = valid;
    if (invalid.length > 0) {
      warnings.push(`Unknown dimensions ignored: ${invalid.join(", ")}. Valid: query, page, country, device, date, searchAppearance.`);
    }
  }

  const searchType = params.searchType as GSCSearchType | undefined;
  const validSearchTypes = ["web", "image", "video", "news", "discover", "googleNews"];
  if (searchType && !validSearchTypes.includes(searchType)) {
    warnings.push(`Unknown search type '${searchType}'. Valid: ${validSearchTypes.join(", ")}. Defaulting to 'web'.`);
  }

  const gscFilters = params.filters
    ? buildFiltersFromParams(params.filters)
    : [];
  const validation = validateGSCQuerySelection(
    resolvedDimensions,
    searchType,
    params.dateRange ?? (params.datePreset ? resolveDatePreset(params.datePreset as GSCDatePreset) : undefined),
    params.scope,
    gscFilters.map((filter) => filter.dimension),
  );
  errors.push(...validation.errors);
  warnings.push(...validation.warnings);

  let dateRange: GSCDateRange;
  if (params.dateRange) {
    dateRange = params.dateRange;
  } else if (params.datePreset) {
    dateRange = resolveDatePreset(params.datePreset as GSCDatePreset);
  } else {
    dateRange = resolveDatePreset("last28days");
  }

  const request: GSCSearchAnalyticsRequest = {
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    ...(resolvedDimensions.length > 0 && { dimensions: resolvedDimensions }),
    ...(searchType && { type: searchType }),
    ...(params.scope && { scope: params.scope }),
    ...(gscFilters.length > 0 && {
      dimensionFilterGroups: [
        {
          groupType: "and" as const,
          filters: gscFilters,
        },
      ],
    }),
    ...(params.limit && { rowLimit: params.limit }),
    ...(params.aggregationType && { aggregationType: params.aggregationType as GSCSearchAnalyticsRequest["aggregationType"] }),
    dataState: "all", // Include fresh (non-final) data
  };

  return {
    request,
    siteUrl: params.siteUrl,
    warnings,
    errors,
    calculatedMetrics,
    requestedMetrics,
  };
}
