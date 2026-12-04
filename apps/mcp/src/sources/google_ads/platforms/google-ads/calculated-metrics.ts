import {
  GoogleAdsInsightRow,
  EngineGoogleAdsCalculatedMetrics,
  MICRO_CURRENCY_FACTOR,
} from "./types.js";

function calcRoas(row: GoogleAdsInsightRow): number | null {
  const costMicros = row["metrics.cost_micros"];
  const value = row["metrics.conversions_value"];
  if (typeof costMicros !== "number" || typeof value !== "number") return null;
  if (costMicros <= 0) return null;
  const cost = costMicros / MICRO_CURRENCY_FACTOR;
  return value / cost;
}

function calcAllConversionsRoas(row: GoogleAdsInsightRow): number | null {
  const costMicros = row["metrics.cost_micros"];
  const value = row["metrics.all_conversions_value"];
  if (typeof costMicros !== "number" || typeof value !== "number") return null;
  if (costMicros <= 0) return null;
  const cost = costMicros / MICRO_CURRENCY_FACTOR;
  return value / cost;
}

function calcValuePerConversion(row: GoogleAdsInsightRow): number | null {
  const conversions = row["metrics.conversions"];
  const value = row["metrics.conversions_value"];
  if (typeof conversions !== "number" || typeof value !== "number") return null;
  if (conversions <= 0) return null;
  return value / conversions;
}

function calcAllConversionsValuePerConversion(row: GoogleAdsInsightRow): number | null {
  const conversions = row["metrics.all_conversions"];
  const value = row["metrics.all_conversions_value"];
  if (typeof conversions !== "number" || typeof value !== "number") return null;
  if (conversions <= 0) return null;
  return value / conversions;
}

function calcCpcDollars(row: GoogleAdsInsightRow): number | null {
  const costMicros = row["metrics.cost_micros"];
  const clicks = row["metrics.clicks"];
  if (typeof costMicros !== "number" || typeof clicks !== "number") return null;
  if (clicks <= 0) return null;
  return costMicros / MICRO_CURRENCY_FACTOR / clicks;
}

function calcCpmDollars(row: GoogleAdsInsightRow): number | null {
  const costMicros = row["metrics.cost_micros"];
  const impressions = row["metrics.impressions"];
  if (typeof costMicros !== "number" || typeof impressions !== "number") return null;
  if (impressions <= 0) return null;
  return (costMicros / MICRO_CURRENCY_FACTOR / impressions) * 1000;
}

function calcConversionRate(row: GoogleAdsInsightRow): number | null {
  const conversions = row["metrics.conversions"];
  const clicks = row["metrics.clicks"];
  if (typeof conversions !== "number" || typeof clicks !== "number") return null;
  if (clicks <= 0) return null;
  return (conversions / clicks) * 100;
}

function calcHookRate(row: GoogleAdsInsightRow): number | null {
  const p25 = row["metrics.video_quartile_p25_rate"];
  if (typeof p25 !== "number") return null;
  return p25 * 100;
}

function calcHoldRate(row: GoogleAdsInsightRow): number | null {
  const p25 = row["metrics.video_quartile_p25_rate"];
  const p50 = row["metrics.video_quartile_p50_rate"];
  if (typeof p25 !== "number" || typeof p50 !== "number") return null;
  if (p25 <= 0) return null;
  return (p50 / p25) * 100;
}

function calcCompletionRate(row: GoogleAdsInsightRow): number | null {
  const p25 = row["metrics.video_quartile_p25_rate"];
  const p100 = row["metrics.video_quartile_p100_rate"];
  if (typeof p25 !== "number" || typeof p100 !== "number") return null;
  if (p25 <= 0) return null;
  return (p100 / p25) * 100;
}

function calcImpressionShareLostTotal(row: GoogleAdsInsightRow): number | null {
  const budgetLost = row["metrics.search_budget_lost_impression_share"];
  const rankLost = row["metrics.search_rank_lost_impression_share"];
  if (typeof budgetLost !== "number" && typeof rankLost !== "number") return null;
  return ((budgetLost as number) || 0) + ((rankLost as number) || 0);
}

export function calculateMetrics(
  row: GoogleAdsInsightRow
): Partial<EngineGoogleAdsCalculatedMetrics> {
  return {
    roas: calcRoas(row),
    allConversionsRoas: calcAllConversionsRoas(row),
    valuePerConversion: calcValuePerConversion(row),
    allConversionsValuePerConversion: calcAllConversionsValuePerConversion(row),
    costPerClickDollars: calcCpcDollars(row),
    costPerMilleDollars: calcCpmDollars(row),
    conversionRate: calcConversionRate(row),
    hookRate: calcHookRate(row),
    holdRate: calcHoldRate(row),
    completionRate: calcCompletionRate(row),
    impressionShareLostTotal: calcImpressionShareLostTotal(row),
  };
}

export function calculateSpendShare(
  rows: GoogleAdsInsightRow[]
): GoogleAdsInsightRow[] {
  const totalCostMicros = rows.reduce((sum, row) => {
    const cost = row["metrics.cost_micros"];
    return sum + (typeof cost === "number" ? cost : 0);
  }, 0);

  if (totalCostMicros <= 0) return rows;

  return rows.map((row) => {
    const cost = row["metrics.cost_micros"];
    const share =
      typeof cost === "number" ? (cost / totalCostMicros) * 100 : null;
    return { ...row, spendShare: share };
  });
}

export function enrichWithCalculatedMetrics(
  rows: GoogleAdsInsightRow[],
  requestedCalculated: string[],
  includeSpendShare: boolean = false
): (GoogleAdsInsightRow & Partial<EngineGoogleAdsCalculatedMetrics>)[] {
  let enrichedRows = rows.map((row) => ({
    ...row,
    ...calculateMetrics(row),
  }));

  if (includeSpendShare || requestedCalculated.includes("spendShare")) {
    enrichedRows = calculateSpendShare(enrichedRows) as typeof enrichedRows;
  }

  return enrichedRows;
}
