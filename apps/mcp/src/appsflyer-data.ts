import { DataError, type Column, type DataRow, type ReportQuery, type ReportResult } from "@get-mcp-ads/data";
import { appsFlyerArguments } from "@get-mcp-ads/data/appsflyer";
import { matchesFilters, requireComplete } from "@get-mcp-ads/data/format";
import type { AppsFlyerReport } from "@get-mcp-ads/db/appsflyer";
import type { ReportCall } from "./data-reports";

export async function extractAppsFlyerReport(call: ReportCall, q: ReportQuery, account: string, range: { start: string; end: string }): Promise<ReportResult> {
  const args = { ...appsFlyerArguments(q.appsflyer_options), appId: account, startDate: range.start, endDate: range.end, kpis: q.metrics, limit: 30000 };
  const groupings = q.dimensions.map(d => d === "date" ? "install_time" : d);
  const body = await call("appsflyer_run_report", { ...args, groupings }) as AppsFlyerReport;
  const total = groupings.every(g => g === "app_id") ? body : await call("appsflyer_run_report", { ...args, groupings: ["app_id"] }) as AppsFlyerReport;
  for (const report of [body, total]) {
    if (report.appId !== account || report.dateRange?.start !== range.start || report.dateRange?.end !== range.end || !Array.isArray(report.rows) || report.rows.some(row => row.app_id !== account) || report.measurement?.currencyMode !== args.currency || report.measurement?.timezoneMode !== args.timezone || !report.currency || !report.timezone)
      throw new DataError("SOURCE_REPORT_FAILED", "AppsFlyer returned a different or unverified measurement scope. No export was published.", 502);
  }
  if (body.currency !== total.currency || body.timezone !== total.timezone || body.partial || body.truncated || total.partial || total.truncated || total.rows.length && total.totalsSource !== "native_app_grouping") throw new DataError("SOURCE_REPORT_FAILED", "AppsFlyer returned incomplete or incompatible reports. No export was published.", 502);
  if (!!body.rows.length !== !!total.rows.length) throw new DataError("SOURCE_REPORT_FAILED", "AppsFlyer returned contradictory total and breakdown availability. No export was published.", 502);
  const columns: Column[] = [...["source", "account_id", "currency", "timezone"].map(name => ({ name, type: "string" as const })), ...q.dimensions.map(name => ({ name, type: ["date", "install_time"].includes(name) ? "date" as const : "string" as const })), ...q.metrics.map(name => ({ name, type: "number" as const }))];
  if (body.rows.length && [...groupings, ...q.metrics].some(k => !body.columns.includes(k))) throw new DataError("SOURCE_REPORT_FAILED", "AppsFlyer omitted requested report columns. No export was published.", 502);
  const rows: DataRow[] = body.rows.map(row => ({ source: "appsflyer", account_id: account, currency: body.currency, timezone: body.timezone,
    ...Object.fromEntries(q.dimensions.map(d => [d, row[d === "date" ? "install_time" : d] ?? null])), ...Object.fromEntries(q.metrics.map(m => [m, row[m] ?? null])),
  })).filter(row => matchesFilters(row, q));
  const result: ReportResult = { schema_version: "1", columns, rows,
    metadata: { source: "appsflyer", account_ids: [account], date_range: range, extracted_at: new Date().toISOString(), complete: true, warnings: [...new Set([...body.warnings, ...total.warnings])], row_count: rows.length, measurement: { ...body.measurement, currency: body.currency, timezone: body.timezone }, native_totals: total.totals } };
  requireComplete(result); return result;
}
