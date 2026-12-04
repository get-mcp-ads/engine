export const ECOMMERCE_ONLY_DIMENSIONS = new Set([
  "itemId",
  "itemName",
  "itemBrand",
  "itemCategory",
  "itemCategory2",
  "itemCategory3",
  "itemVariant",
  "itemListName",
  "itemListId",
  "itemPromotionName",
  "itemPromotionId",
  "orderCoupon",
  "shippingTier",
  "itemAffiliation",
  "transactionId",
]);

export const ECOMMERCE_METRICS = new Set([
  "addToCarts",
  "checkouts",
  "ecommercePurchases",
  "itemRevenue",
  "itemsPurchased",
  "itemsViewed",
  "itemsAddedToCart",
  "itemsCheckedOut",
  "cartToViewRate",
  "purchaseToViewRate",
  "itemViewEvents",
  "itemListClickEvents",
  "itemListViewEvents",
  "itemListClickThroughRate",
  "itemPromotionClickThroughRate",
  "totalRevenue",
  "purchaseRevenue",
  "averagePurchaseRevenue",
  "transactions",
  "refundAmount",
  "shippingAmount",
  "taxAmount",
]);

export const INCOMPATIBLE_DIMENSION_PAIRS: Array<[string, string]> = [
  ["sessionSource", "firstUserSource"],
  ["sessionMedium", "firstUserMedium"],
  ["sessionCampaignName", "firstUserCampaignName"],
  ["sessionDefaultChannelGroup", "firstUserDefaultChannelGroup"],
];

export interface GA4ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateGA4QuerySelection(
  metricKeys: string[],
  dimensionKeys: string[]
): GA4ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const hasEcommerceDimensions = dimensionKeys.some((d) => ECOMMERCE_ONLY_DIMENSIONS.has(d));
  const hasEcommerceMetrics = metricKeys.some((m) => ECOMMERCE_METRICS.has(m));

  if (hasEcommerceDimensions && !hasEcommerceMetrics) {
    warnings.push(
      "Ecommerce dimensions (itemName, itemBrand, etc.) require ecommerce metrics to return data. Add metrics like itemRevenue, addToCarts, or ecommercePurchases."
    );
  }

  for (const [dim1, dim2] of INCOMPATIBLE_DIMENSION_PAIRS) {
    if (dimensionKeys.includes(dim1) && dimensionKeys.includes(dim2)) {
      warnings.push(
        `Dimensions "${dim1}" and "${dim2}" are session-scoped vs user-scoped. Using both may produce unexpected results.`
      );
    }
  }

  const highCardinalityDims = ["pagePath", "pageTitle", "pagePathPlusQueryString", "landingPagePlusQueryString"];
  const hasHighCardinality = dimensionKeys.some((d) => highCardinalityDims.includes(d));
  if (hasHighCardinality && dimensionKeys.length > 2) {
    warnings.push(
      "High-cardinality dimensions (pagePath, pageTitle) combined with other dimensions may produce very large result sets."
    );
  }

  if (metricKeys.length === 0) {
    errors.push("At least one metric is required.");
  }

  if (dimensionKeys.length > 9) {
    errors.push(
      `GA4 supports a maximum of 9 dimensions per request. You selected ${dimensionKeys.length}.`
    );
  }

  if (metricKeys.length > 10) {
    errors.push(
      `GA4 supports a maximum of 10 metrics per request. You selected ${metricKeys.length}.`
    );
  }

  const timeDimensions = ["date", "dateHour", "dayOfWeek", "month", "year", "hour", "nthDay", "isoWeek", "yearMonth"];
  if (!dimensionKeys.some((d) => timeDimensions.includes(d))) {
    warnings.push(
      "No time dimension selected. Results will be aggregated over the entire date range."
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
