import { z } from "zod";
import { AdjustClient, ADJUST_DIMENSIONS, ADJUST_OS_NAMES, ADJUST_STANDARD_METRICS, ADJUST_ACTIVE_USERS_NOTE, ADJUST_DOCS, type AdjustEnvironment, type AdjustReportQuery } from "@get-mcp-ads/db/adjust";
import type { ToolShape } from "../../registry";

type Collector = {
  tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void;
  resource?(name: string, uri: string, read: () => Promise<unknown>): void;
};
export type AdjustConfig = { accessToken: string; allowedAppTokens: string[]; environment: AdjustEnvironment };
const appToken = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).describe("Exact selected Adjust application token. Applications are separate from advertising accounts.");
const slug = z.string().regex(/^[A-Za-z][A-Za-z0-9_ ]*$/).max(120).refine(value => value.trim() === value, "Preserve exact native slugs without leading or trailing spaces.");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, "Use a real calendar date.");
const filter = z.object({ field: slug, operator: z.enum(["in", "not_in", "contains", "exclude", "lt", "lte", "gt", "gte", "eq", "ne"]), value: z.union([z.string().max(500), z.number().finite(), z.array(z.string().max(500)).min(1).max(100)]) }).strict();
export const ADJUST_REPORT_SHAPE = {
  appToken, startDate: date, endDate: date,
  dimensions: z.array(z.enum(ADJUST_DIMENSIONS)).min(1).max(12).default(["os_name", "day", "network", "campaign_id_network", "campaign_network"]),
  metrics: z.array(slug).min(1).max(30).default(["installs", "clicks", "impressions"]),
  currency: z.string().regex(/^[A-Z]{3}$/).optional().describe("Explicit ISO currency for money metrics. Keep the same currency across comparisons."),
  utcOffset: z.string().default("+00:00").describe("Fixed UTC offset; +00:00 by default. Split local-date comparisons if the offset changes during the period."),
  attributionSource: z.enum(["first", "dynamic"]).default("dynamic").describe("Assign activity to the first install source or the native dynamic reattribution source."),
  attributionTypes: z.array(z.enum(["click", "impression", "engaged_ad"])).min(1).max(3).optional().describe("Optional engagement filter. Omit for an unfiltered report including native organic data. Empty types in output means no engagement filter."),
  reattributed: z.enum(["all", "true", "false"]).default("all").describe("Include all users, reattributed users only, or users without reattribution."),
  adSpendMode: z.enum(["adjust", "network", "mixed"]).default("network").describe("Native source of ad spend. Keep the same mode across comparisons and avoid counting overlapping spend twice."),
  cohortMaturity: z.enum(["mature", "immature"]).default("immature").describe("Include current cohort values or use mature-only mode, which may zero immature cohorts."),
  osNames: z.array(z.enum(ADJUST_OS_NAMES)).min(1).max(ADJUST_OS_NAMES.length).optional().describe("Operating system filter, for example ios or android. Keep os_name in dimensions to compare platforms."),
  iapRevenueMode: z.enum(["GROSS_100", "GROSS_85", "GROSS_70", "GROSS_60"]).default("GROSS_100").describe("In-app revenue percentage. Retain the same setting across comparisons."),
  filters: z.array(filter).max(20).optional(),
  limit: z.number().int().min(1).max(10000).default(1000).describe("Display row limit only; truncation is explicit and native totals are preserved."),
};
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

export function registerAdjustReads(collector: Collector, config: AdjustConfig): void {
  if (!Array.isArray(config.allowedAppTokens) || !["sandbox", "production"].includes(config.environment)) throw new Error("Adjust requires explicit selected applications and an environment.");
  const environment = config.environment;
  const client = new AdjustClient(config.accessToken, { allowedAppTokens: config.allowedAppTokens, environment });
  const register = (name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>) => {
    const schema = z.object(shape).strict();
    collector.tool(name, description, shape, async args => handler(schema.parse(args)));
  };
  register("adjust_list_apps", "Read only the Adjust applications selected in this workspace. Never lists applications from another client.", {}, async () => ok({ apps: await client.apps(), environment }));
  register("adjust_list_events", "Discover native event base slugs, ordinary activity-count metric IDs and app-specific event tokens for one selected Adjust app. Use activityMetric for counts; the event base slug alone is not a report metric. Keep SKAdNetwork and aggregate revenue definitions separate.", { appToken, search: z.string().trim().min(1).max(120).optional().describe("Filter native event definitions by a short search term.") }, async args => ok({ appToken: args.appToken, events: await client.events(String(args.appToken), args.search as string | undefined) }));
  register("adjust_get_catalog", "Read documented standard Adjust dimensions and example metrics, plus event metrics scoped to one selected application. Metrics and spend/revenue access remain subject to Adjust permissions; the standard metric list is not exhaustive.", { appToken }, async args => ok({
    appToken: args.appToken, environment, dimensions: ADJUST_DIMENSIONS, exampleMetrics: ADJUST_STANDARD_METRICS,
    eventMetrics: await client.events(String(args.appToken)), documentation: ADJUST_DOCS,
    workflows: { comparePeriods: "adjust_compare_periods", snapshot: "get_account_snapshot", businessReview: "save_business_client → create_business_review → continue_business_review → open_business_review", sheets: "get_sheet_export_options → prepare_sheet_export → start_sheet_export", dataCatalog: "/v1/catalog/adjust" },
    notes: ["Use an event's activityMetric for its ordinary activity count; a base event slug alone is not a metric ID.", "Use revenue for total in-app revenue and all_revenue for combined in-app and ad revenue; always set currency.", "ROAS and ROI are native fractions: 0.4 means 40%.", "Native event slugs depend on the application.", ADJUST_ACTIVE_USERS_NOTE, "Standard metrics are examples, not a guarantee of account access.", "Do not add Adjust-attributed results to overlapping platform conversions.", "Spend present in Adjust and an ad platform must not be counted twice."],
  }));
  register("adjust_run_report", "Read an attribution/performance report for one selected Adjust app. Preserves native totals, warnings, attribution options, currency and UTC offset. Missing metrics are null; ratios are native fractions. A truncated or partial result is not a complete extraction.", ADJUST_REPORT_SHAPE, async args => ok(await client.report(args as AdjustReportQuery)));
  register("adjust_compare_periods", "Compare two equal-length periods for one selected Adjust application with identical metrics, filters, OS and measurement settings. Defaults to the immediately preceding period. Changes use native totals, never sums of breakdowns. Unavailable or partial values have no calculated change; cohort maturity and reporting delays still apply.", {
    ...ADJUST_REPORT_SHAPE,
    comparison: z.object({ startDate: date, endDate: date }).strict().optional().describe("Optional equal-length comparison period; otherwise use the immediately preceding period."),
  }, async args => {
    const { comparison: requested, ...query } = args;
    const days = (Date.parse(String(args.endDate)) - Date.parse(String(args.startDate))) / 86400000 + 1;
    if (!Number.isInteger(days) || days < 1) throw new Error("Choose a valid period.");
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const comparison = requested as { startDate: string; endDate: string } | undefined ?? {
      startDate: iso(Date.parse(String(args.startDate)) - days * 86400000),
      endDate: iso(Date.parse(String(args.startDate)) - 86400000),
    };
    if ((Date.parse(comparison.endDate) - Date.parse(comparison.startDate)) / 86400000 + 1 !== days)
      throw new Error("Use equal-length current and comparison periods.");
    const [currentReport, previousReport] = await Promise.all([
      client.report(query as AdjustReportQuery), client.report({ ...query, ...comparison } as AdjustReportQuery),
    ]);
    const complete = !currentReport.partial && !previousReport.partial;
    const changes = Object.fromEntries(currentReport.metrics.map(metric => {
      const current = currentReport.totals[metric], previous = previousReport.totals[metric];
      const absolute = complete && current !== null && previous !== null ? current - previous : null;
      return [metric, { current, previous, absolute, relativePercent: absolute === null || previous === 0 ? null : absolute / Math.abs(previous!) * 100 }];
    }));
    return ok({ currentReport, previousReport, changes, complete, notes: ["Native ratios remain fractions; relativePercent is the percent change between those fractions.", "A zero comparison baseline has no defined percent change. Cohort maturity and recent reporting may change the comparison.", "Do not add overlapping attribution, SKAdNetwork results or ad-platform conversions."] });
  });
  collector.resource?.("adjust-guide", "adjust://guide", async () => ({ contents: [{ uri: "adjust://guide", mimeType: "text/plain", text: `Adjust reporting reads only. Select an application, inspect its events/catalog, then run a report. Only selected applications are accessible. Always retain measurement options and native totals. ${ADJUST_DOCS}` }] }));
}
