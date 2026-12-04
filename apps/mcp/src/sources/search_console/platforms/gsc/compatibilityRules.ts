import type { GSCDimensionKey, GSCSearchType } from "./types.js";

export const MAX_DIMENSIONS = 5;

export const MAX_HISTORY_DAYS = 490;

export const SEARCH_TYPES_WITHOUT_QUERY = new Set<GSCSearchType>([
  "discover",
  "googleNews",
]);

export const HIGH_CARDINALITY_COMBINATIONS = new Set<string>([
  "query+page",
]);

export interface GSCValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateGSCQuerySelection(
  dimensions: GSCDimensionKey[],
  searchType?: GSCSearchType,
  dateRange?: { startDate: string; endDate: string }
): GSCValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (dimensions.length > MAX_DIMENSIONS) {
    errors.push(
      `GSC supports a maximum of ${MAX_DIMENSIONS} dimensions per request. You selected ${dimensions.length}.`
    );
  }

  if (
    searchType &&
    SEARCH_TYPES_WITHOUT_QUERY.has(searchType) &&
    dimensions.includes("query")
  ) {
    errors.push(
      `The 'query' dimension is not available for '${searchType}' search type. Discover and Google News do not expose search queries.`
    );
  }

  if (dimensions.includes("searchAppearance")) {
    warnings.push(
      "The 'searchAppearance' dimension can inflate results: a single page URL may appear multiple times with different search features (e.g., AMP, review snippet). Totals may exceed what you see without this dimension."
    );
  }

  if (dimensions.includes("query") && dimensions.includes("page")) {
    warnings.push(
      "Combining 'query' and 'page' dimensions produces high-cardinality results (each unique query-page pair is a row). Consider using a limit or filtering to keep results manageable."
    );
  }

  if (dateRange) {
    const start = new Date(dateRange.startDate);
    const end = new Date(dateRange.endDate);
    const daysDiff = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

    if (daysDiff > MAX_HISTORY_DAYS) {
      errors.push(
        `GSC data is available for a maximum of ~16 months. Your date range spans ${daysDiff} days (max ${MAX_HISTORY_DAYS}).`
      );
    }

    if (start > end) {
      errors.push("Start date must be before end date.");
    }
  }

  if (!dimensions.includes("date")) {
    if (dimensions.length > 0) {
      warnings.push(
        "No 'date' dimension selected. Results will be aggregated over the entire date range."
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
