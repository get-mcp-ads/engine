import { z } from "zod";
import { APPSFLYER_GROUPINGS, APPSFLYER_MASTER_METRICS, validAppsFlyerMetric } from "@get-mcp-ads/db/appsflyer";
import type { NativeReportFields } from "./report-fields";
export const APPSFLYER_FIELDS: NativeReportFields = {
  metrics: Object.fromEntries(APPSFLYER_MASTER_METRICS.map(apiField => [apiField, { apiField, type: "number", description: apiField.startsWith("activity_") ? "Native activity-date KPI, unified UA and retargeting. Do not add daily averages or unique counts." : apiField === "cost" ? "Native Master attributed cost; campaigns with cost but no recent installs may be absent." : "Native Master install-date KPI. Lifetime activity may occur after the selected installation period; rates and unique counts are not additive.", ...(apiField === "average_ecpi" ? { requiredFields: ["cost", "installs"] } : {}) }])),
  dimensions: Object.fromEntries(["date", ...APPSFLYER_GROUPINGS].map(name => [name, { apiField: name === "date" ? "install_time" : name, type: ["date", "install_time"].includes(name) ? "date" : "string", description: ["date", "install_time"].includes(name) ? "Installation day for LTV; event day for activity_* metrics. Use separate date breakdowns for the two families." : "Exact native Master grouping; identifiers and null values retain provider meaning." }])),
};
export const appsFlyerOptionsSchema = z.object({
  currency: z.enum(["USD", "preferred"]).default("USD"), timezone: z.enum(["UTC", "preferred"]).default("UTC"),
  native_filters: z.object(Object.fromEntries(["pid", "c", "af_prt", "af_channel", "af_siteid", "geo"].map(k => [k, z.array(z.string().min(1).max(500).refine(v => !/[,\u0000-\u001f]/u.test(v))).min(1).max(100).optional()]))).strict().optional(),
}).strict();
export type AppsFlyerOptions = z.input<typeof appsFlyerOptionsSchema>;
export const appsFlyerMetric = z.string().refine(validAppsFlyerMetric, "Use an exact native AppsFlyer Master KPI.");
export const APPSFLYER_BREAKDOWNS = [{ key: "pid", label: "Media source", group: "Acquisition" }, { key: "campaign", label: "Campaign", group: "Acquisition" }, { key: "geo", label: "Country", group: "Audience" }, { key: "af_channel", label: "Channel", group: "Acquisition" }] as const;
export const appsFlyerArguments = (raw: AppsFlyerOptions = {}) => { const o = appsFlyerOptionsSchema.parse(raw); return { currency: o.currency, timezone: o.timezone, filters: o.native_filters }; };
export { APPSFLYER_GROUPINGS, APPSFLYER_MASTER_METRICS };
