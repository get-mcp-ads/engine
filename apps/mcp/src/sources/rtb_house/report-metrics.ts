import type { RtbAdvertiser } from "@get-mcp-ads/db/rtbhouse";

export const CONVERSION_METRICS = new Set(["conversionsCount", "conversionsValue", "roas", "ecpa", "cr", "ecps"]);
const RATIOS: Record<string, { denominator: string; multiplier: number; formula: string }> = {
  ecpc: { denominator: "clicksCount", multiplier: 1, formula: "campaignCost / clicksCount" },
  ecpm: { denominator: "impsCount", multiplier: 1000, formula: "1000 * campaignCost / impsCount" },
  ecpa: { denominator: "conversionsCount", multiplier: 1, formula: "campaignCost / conversionsCount" },
};
const FEATURE_COLUMNS: Record<string, string> = {
  campaignCost: "SHOW_CAMPAIGN_COST_COLUMN", impsCount: "SHOW_IMPS_COUNT_COLUMN",
  clicksCount: "SHOW_CLICKS_COUNT_COLUMN", ctr: "SHOW_CTR_COLUMN",
  conversionsCount: "SHOW_CONVERSIONS_COUNT_COLUMN", conversionsValue: "SHOW_CONVERSIONS_VALUE_COLUMN",
  cr: "SHOW_CR_COLUMN", roas: "SHOW_ROAS_COLUMN", ecps: "SHOW_ECPS_COLUMN",
  ecpc: "SHOW_ECPC_COLUMN", ecpm: "SHOW_ECPM_COLUMN", ecpa: "SHOW_ECPA_COLUMN",
  visitsCount: "SHOW_VISITS_COUNT_COLUMN", cpvisit: "SHOW_CPVISIT_COLUMN",
};

export function planRtbMetrics(requested: string[], advertiser: RtbAdvertiser) {
  const enabled = advertiser.features?.enabled;
  const available = (metric: string) => !Array.isArray(enabled) || !Object.hasOwn(FEATURE_COLUMNS, metric) || enabled.includes(FEATURE_COLUMNS[metric]);
  const native = new Set<string>();
  const calculations: Record<string, string> = {};
  const unavailable: string[] = [];
  for (const metric of requested) {
    if (available(metric)) native.add(metric);
    else if (Object.hasOwn(RATIOS, metric) && available("campaignCost") && available(RATIOS[metric].denominator)) {
      native.add("campaignCost"); native.add(RATIOS[metric].denominator);
      calculations[metric] = RATIOS[metric].formula;
    } else unavailable.push(metric);
  }
  return { native: [...native], calculations, unavailable };
}

export function applyRtbCalculations(rows: Record<string, unknown>[], requested: string[], plan: ReturnType<typeof planRtbMetrics>) {
  return rows.map(source => {
    const row = { ...source };
    for (const metric of Object.keys(plan.calculations)) {
      const { denominator, multiplier } = RATIOS[metric];
      const cost = source.campaignCost, count = source[denominator];
      row[metric] = typeof cost === "number" && Number.isFinite(cost) && typeof count === "number" && Number.isFinite(count) && count > 0
        ? multiplier * cost / count : null;
    }
    for (const metric of plan.native) if (!requested.includes(metric)) delete row[metric];
    return row;
  });
}
