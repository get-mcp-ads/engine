import { OPENAI_ADS_ATTRIBUTION, OPENAI_ADS_REPORT_NOTES } from "@get-mcp-ads/db/openai-ads";
import type { ToolCall } from "./creative-performance";
import type { BusinessSource, Period, SourceResult } from "./business-schema";
export const openaiAdsBusinessDefinitions = () => [
  { key: "spend", label: "Spend", format: "currency" as const, definition: "Finalized ChatGPT Ads spend in major account currency units." },
  { key: "impressions", label: "Impressions", format: "number" as const, definition: "Native ChatGPT Ads impressions." },
  { key: "clicks", label: "Clicks", format: "number" as const, definition: "Native ChatGPT Ads clicks." },
  { key: "conversions", label: "Goal conversions", format: "number" as const, definition: OPENAI_ADS_ATTRIBUTION },
  { key: "order_created_attributed_sales", label: "Attributed sales", format: "currency" as const, definition: "Attributed order_created purchase value in the ad account currency, including goal and non-goal purchases." },
  { key: "ctr", label: "CTR", format: "percent" as const, definition: "Native account or campaign CTR × 100; never an average of daily rates." },
];
const finite = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const definitions = openaiAdsBusinessDefinitions();
export const openaiAdsBusinessValues = (row: Record<string, unknown>) => Object.fromEntries(definitions.map(d => [d.key, d.key === "ctr" && finite(row[d.key]) !== null ? finite(row[d.key])! * 100 : finite(row[d.key])]));
const values = openaiAdsBusinessValues;
export async function loadOpenAIAdsBusinessSource(call: ToolCall, source: BusinessSource, period: Period, previous: Period): Promise<SourceResult> {
  const out: SourceResult = { key: `openai_ads:${source.account_id}`, source, status: "error", currency: null, timezone: null, fetchedAt: new Date().toISOString(), metrics: [], breakdown: { dimension: "Campaign", rows: [], limit: 10000, partial: false }, warnings: [...OPENAI_ADS_REPORT_NOTES], attribution: OPENAI_ADS_ATTRIBUTION, findings: [], error: null };
  try {
    const account = await call("openai_ads_get_account", { adAccountId: source.account_id }) as Record<string, unknown>;
    if (account.id !== source.account_id || typeof account.currency_code !== "string" || typeof account.timezone !== "string") throw new Error("Unexpected account scope");
    out.currency = account.currency_code; out.timezone = account.timezone;
    const request = async (p: Period, level: "ad_account" | "campaign") => {
      const r = await call("openai_ads_get_insights", { adAccountId: source.account_id, ...p, level, metrics: definitions.map(d => d.key), timeGranularity: "none", maxRows: 10000 }) as { rows: Record<string, unknown>[]; truncated?: boolean; partial?: boolean };
      if (!Array.isArray(r.rows) || r.truncated || r.partial) throw new Error("Incomplete report");
      return r.rows;
    };
    const currentTotal = await request(period, "ad_account"), previousTotal = await request(previous, "ad_account");
    const totals = [currentTotal, previousTotal].map(rows => rows.length === 1 ? values(rows[0]) : values({}));
    out.metrics = definitions.map(d => { const current = totals[0][d.key], old = totals[1][d.key], absolute = current === null || old === null ? null : current - old; return { ...d, current, previous: old, absolute, relativePercent: absolute === null || old === 0 ? null : absolute / Math.abs(old!) * 100, direction: "neutral" }; });
    const currentRows = await request(period, "campaign"), previousRows = await request(previous, "campaign");
    const joined = new Map<string, SourceResult["breakdown"]["rows"][number]>();
    for (const [index, rows] of [currentRows, previousRows].entries()) {
      const seen = new Set<string>();
      for (const row of rows) {
        if (typeof row.campaign_id !== "string" || seen.has(row.campaign_id)) throw new Error("Ambiguous campaign identity");
        seen.add(row.campaign_id);
        const item = joined.get(row.campaign_id) ?? { id: row.campaign_id, name: typeof row.campaign_name === "string" ? row.campaign_name : row.campaign_id, current: values({}), previous: values({}) };
        item[index ? "previous" : "current"] = values(row); joined.set(item.id, item);
      }
    }
    out.breakdown.rows = [...joined.values()];
    out.status = out.metrics.some(m => m.current === null || m.previous === null) ? "partial" : "ready";
    if (out.status === "partial") out.warnings.push("Missing period totals or metrics remain unavailable. An absent campaign in either period is not zero.");
  } catch {
    out.status = out.metrics.length ? "partial" : "error"; out.breakdown.partial = true;
    out.error = "ChatGPT Ads could not complete this review. Stop automated retries and check access with OpenAI Ads Support.";
  }
  return out;
}
