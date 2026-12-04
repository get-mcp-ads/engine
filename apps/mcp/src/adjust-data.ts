import { DataError, type Column, type DataRow, type ReportQuery, type ReportResult } from "@get-mcp-ads/data";
import { adjustArguments } from "@get-mcp-ads/data/adjust";
import { matchesFilters, requireComplete } from "@get-mcp-ads/data/format";
import type { AdjustReport } from "@get-mcp-ads/db/adjust";
import type { ReportCall } from "./data-reports";

export async function extractAdjustReport(call: ReportCall, q: ReportQuery, account: string, range: { start: string; end: string }, metadata: { currency?: string } = {}): Promise<ReportResult> {
  const args = adjustArguments(q.adjust_options);
  if (!args.currency && metadata.currency && /^[A-Z]{3}$/.test(metadata.currency)) args.currency = metadata.currency;
  if (!args.currency) {
    const inventory = await call("adjust_list_apps", {});
    const app = inventory.apps?.find((a: { id: string }) => a.id === account);
    if (typeof app?.currency === "string" && /^[A-Z]{3}$/.test(app.currency)) args.currency = app.currency;
  }
  if (!args.currency) throw new DataError("CURRENCY_REQUIRED", "Set adjust_options.currency; the selected application's currency could not be read.", 422);
  const body = await call("adjust_run_report", {
    ...args, appToken: account, startDate: range.start, endDate: range.end,
    dimensions: q.dimensions.map(d => d === "date" ? "day" : d), metrics: q.metrics, limit: 10000,
  }) as AdjustReport;
  if (body.appToken !== account || body.dateRange?.start !== range.start || body.dateRange?.end !== range.end ||
      !Array.isArray(body.rows) || body.rows.some(r => r.app_token !== account) || body.currency !== args.currency ||
      body.utcOffset !== args.utcOffset || !body.attribution || !["sandbox", "production"].includes(body.environment))
    throw new DataError("SOURCE_REPORT_FAILED", "Adjust returned a report for a different measurement scope. No export was published.", 502);
  const context = ["source", "account_id", "currency", "timezone"];
  const columns: Column[] = [
    ...context.map(name => ({ name, type: "string" as const })),
    ...q.dimensions.map(name => ({ name, type: name === "date" || name === "day" ? "date" as const : "string" as const })),
    ...q.metrics.map(name => ({ name, type: "number" as const })),
  ];
  const rows: DataRow[] = body.rows.map(row => ({
    source: "adjust", account_id: account, currency: body.currency, timezone: `UTC${body.utcOffset}`,
    ...Object.fromEntries(q.dimensions.map(d => [d, row[d === "date" ? "day" : d] ?? null])),
    ...Object.fromEntries(q.metrics.map(m => [m, row[m] ?? null])),
  })).filter(row => matchesFilters(row, q));
  rows.sort((a,b) => JSON.stringify(q.dimensions.map(d => a[d])).localeCompare(JSON.stringify(q.dimensions.map(d => b[d]))));
  const result: ReportResult = {
    schema_version: "1", columns, rows,
    metadata: { source: "adjust", account_ids: [account], extracted_at: new Date().toISOString(), complete: body.partial === false && body.truncated === false,
      warnings: body.warnings, date_range: range, row_count: rows.length,
      measurement: { environment: body.environment, currency: body.currency, utc_offset: body.utcOffset, attribution: body.attribution, os_names: body.osNames },
      native_totals: body.totals,
    },
  };
  requireComplete(result);
  return result;
}
