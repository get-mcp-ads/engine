import type {
  GSCQueryPlan,
  GSCSearchAnalyticsRequest,
  GSCDimensionKey,
  GSCSearchType,
  GSCDatePreset,
  GSCDateRange,
} from "./types.js";
import { resolveDatePreset } from "./types.js";
import { validateDimensions } from "./dimensionCatalog.js";
import { buildFiltersFromParams } from "./filterCatalog.js";
import { isCalculatedMetric } from "./calculatedMetrics.js";
import { validateGSCQuerySelection } from "./compatibilityRules.js";

export function planGSCQuery(params: {
  siteUrl: string;
  metrics?: string[];
  dimensions?: string[];
  filters?: Array<{ field: string; operator: string; value: unknown }>;
  searchType?: string;
  dateRange?: { startDate: string; endDate: string };
  datePreset?: string;
  orderBy?: string;
  limit?: number;
  aggregationType?: string;
}): GSCQueryPlan {
  const warnings: string[] = [];
  const errors: string[] = [];

  const requestedMetrics = params.metrics || ["clicks", "impressions", "ctr", "position"];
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

  const validation = validateGSCQuerySelection(
    resolvedDimensions,
    searchType,
    params.dateRange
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

  const gscFilters = params.filters
    ? buildFiltersFromParams(params.filters)
    : [];

  const request: GSCSearchAnalyticsRequest = {
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    ...(resolvedDimensions.length > 0 && { dimensions: resolvedDimensions }),
    ...(searchType && { type: searchType }),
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
