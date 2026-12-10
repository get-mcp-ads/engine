import { OPENAI_ADS_METRICS, OPENAI_ADS_REACH_METRICS, OPENAI_ADS_REACH_NOTE, OPENAI_ADS_ATTRIBUTION, OPENAI_ADS_BREAKDOWNS, OPENAI_ADS_DELIVERY_METRICS, openaiAdAccountId, type OpenAIAdsBreakdown } from "@get-mcp-ads/db/openai-ads";
import { DataError, type ReportQuery } from "./contracts";
import type { NativeReportFields } from "./report-fields";

export const OPENAI_ADS_DIMENSIONS = ["date", "account_id", "account_name", "campaign_id", "campaign_name", "ad_group_id", "ad_group_name", "ad_id", "ad_name", ...OPENAI_ADS_BREAKDOWNS];
export const OPENAI_ADS_FIELDS: NativeReportFields = {
  dimensions: Object.fromEntries(OPENAI_ADS_DIMENSIONS.map(key => [key, { apiField: ({date: 'readable_time', country: 'country_name', device: 'device_type'} as Record<string,string>)[key] ?? key, type: key === "date" ? "date" : "string", name: key, ...((OPENAI_ADS_BREAKDOWNS as readonly string[]).includes(key) ? {description: 'One country, device or platform delivery breakdown per report. Uses segment metrics; parent totals are never repeated as segment values.'} : {}) }])),
  metrics: Object.fromEntries(OPENAI_ADS_METRICS.map(key => [key, { apiField: key, type: "number", name: key, description: key === "unique_ctr" ? "Clicked people / reached people × 100. Data exports use percent; native MCP insights use fractions. Not additive." : key === "ctr" ? "Clicks / impressions × 100. Data exports use percent; native MCP insights use fractions." : ["spend", "cpc", "cpm", "unique_cpc", "cost_per_1000_reached", "order_created_attributed_sales"].includes(key) ? "Major units of the ad account currency, never budget micros." : (OPENAI_ADS_REACH_METRICS as readonly string[]).includes(key) ? OPENAI_ADS_REACH_NOTE : OPENAI_ADS_ATTRIBUTION }])),
};
export function openaiAdsReportBreakdown(dimensions: string[]): OpenAIAdsBreakdown | undefined {
  const selected = OPENAI_ADS_BREAKDOWNS.filter(key => dimensions.includes(key));
  if (selected.length > 1) throw new DataError("INVALID_FIELDS", "ChatGPT Ads supports one country, device or platform breakdown per report. Use separate exports.", 422);
  return selected[0];
}
export function validateOpenAIAdsReport(q: Omit<ReportQuery, "date_range"> & { date_range?: ReportQuery["date_range"] }) {
  for (const id of q.account_ids) {
    try { openaiAdAccountId(id); } catch { throw new DataError("INVALID_ACCOUNT", "Use an exact ChatGPT Ads adacct_ account ID.", 422); }
  }
  const prefix = q.level === "account" ? "account" : q.level;
  const breakdown = openaiAdsReportBreakdown(q.dimensions);
  if (q.dimensions.some(d => d !== "date" && d !== `${prefix}_id` && d !== `${prefix}_name` && !(OPENAI_ADS_BREAKDOWNS as readonly string[]).includes(d))) throw new DataError("INVALID_FIELDS", `At ${q.level} level, use date and ${prefix}_id / ${prefix}_name, with one optional country/device/platform dimension. Parent dimensions are not inferred.`, 422);
  if (breakdown && q.metrics.some(m => !(OPENAI_ADS_DELIVERY_METRICS as readonly string[]).includes(m))) throw new DataError("INVALID_FIELDS", "ChatGPT Ads delivery breakdowns support impressions, clicks, spend, ctr, cpc, cpm, reach and frequency metrics. Country/device conversions are available through openai_ads_get_conversion_insights; platform conversion breakdowns are unavailable.", 422);
  if (q.date_range && (Date.parse(q.date_range.end) - Date.parse(q.date_range.start)) / 86400000 + 1 > 365) throw new DataError("DATE_RANGE_TOO_LARGE", "ChatGPT Ads supports periods of at most 365 days in this connector.", 422);
}
