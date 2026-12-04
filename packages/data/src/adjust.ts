import { z } from "zod";
import { ADJUST_ACTIVE_USERS_NOTE, ADJUST_DIMENSIONS, ADJUST_OS_NAMES, ADJUST_STANDARD_METRICS } from "@get-mcp-ads/db/adjust";

export const adjustOptionsSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  utc_offset: z.string().regex(/^[+-](?:0\d|1[0-4]):[0-5]\d$/).refine(v => !/^[-+]14:(?!00)/.test(v), "Use an offset between -14:00 and +14:00.").default("+00:00"),
  attribution_source: z.enum(["first", "dynamic"]).default("dynamic"),
  attribution_types: z.array(z.enum(["click", "impression", "engaged_ad"])).min(1).max(3).optional(),
  reattributed: z.enum(["all", "true", "false"]).default("all"),
  ad_spend_mode: z.enum(["adjust", "network", "mixed"]).default("network"),
  cohort_maturity: z.enum(["mature", "immature"]).default("immature"),
  os_names: z.array(z.enum(ADJUST_OS_NAMES)).min(1).max(ADJUST_OS_NAMES.length).optional(),
  iap_revenue_mode: z.enum(["GROSS_100", "GROSS_85", "GROSS_70", "GROSS_60"]).default("GROSS_100"),
}).strict();
export type AdjustOptions = z.input<typeof adjustOptionsSchema>;
export const adjustMetric = z.string().regex(/^[A-Za-z][A-Za-z0-9_ ]*$/).max(120).refine(v => v.trim() === v, "Use an exact native metric slug.");
export const ADJUST_BREAKDOWNS = [
  { key: "os_name", label: "Operating system", group: "Audience" },
  { key: "network", label: "Network", group: "Acquisition" },
  { key: "campaign", label: "Campaign", group: "Acquisition" },
  { key: "country_code", label: "Country", group: "Audience" },
] as const;
export { ADJUST_ACTIVE_USERS_NOTE, ADJUST_DIMENSIONS, ADJUST_STANDARD_METRICS };
export function adjustArguments(raw: AdjustOptions = {}) {
  const o = adjustOptionsSchema.parse(raw);
  return {
    ...(o.currency ? { currency: o.currency } : {}), utcOffset: o.utc_offset,
    attributionSource: o.attribution_source, ...(o.attribution_types ? { attributionTypes: o.attribution_types } : {}),
    reattributed: o.reattributed, adSpendMode: o.ad_spend_mode, cohortMaturity: o.cohort_maturity,
    ...(o.os_names ? { osNames: o.os_names } : {}), iapRevenueMode: o.iap_revenue_mode,
  };
}
