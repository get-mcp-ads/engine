import { segmentRange } from "./policy";
import {
  DataError,
  type Column,
  type DataRow,
  type ReportQuery,
  type ReportResult,
} from "./contracts";
export function csvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (typeof value === "string" && /^[\s]*[=+@-]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
export function csvHeader(columns: Column[]): string {
  return columns.map((c) => csvCell(c.name)).join(",") + "\r\n";
}
export function csvRows(columns: Column[], rows: DataRow[]): string {
  return (
    rows
      .map((row) => columns.map((c) => csvCell(row[c.name])).join(","))
      .join("\r\n") + (rows.length ? "\r\n" : "")
  );
}
export function matchesFilters(row: DataRow, query: ReportQuery): boolean {
  const match = (f: ReportQuery['filters'][number]) => {
    const value=row[f.field];
    if(value==null)return false;
    if(f.operator==='eq')return String(value)===String(f.value);
    if(f.operator==='ne')return String(value)!==String(f.value);
    if(f.operator==='in'||f.operator==='not_in') { const found=(f.value as string[]).includes(String(value));return f.operator==='in'?found:!found; }
    if(f.operator==='contains'||f.operator==='not_contains') { const found=String(value).toLocaleLowerCase().includes(String(f.value).toLocaleLowerCase());return f.operator==='contains'?found:!found; }
    const a=Number(value),b=Number(f.value);if(!Number.isFinite(a)||!Number.isFinite(b))return false;
    return f.operator==='gt'?a>b:f.operator==='gte'?a>=b:f.operator==='lt'?a<b:a<=b;
  };
  return query.filters.every(match)&&(!query.filter_groups?.length||query.filter_groups.some(group=>group.every(match)));
}
export function requireComplete(result: ReportResult): void {
  if (!result.metadata.complete)
    throw new DataError(
      "INCOMPLETE_SOURCE_REPORT",
      "The source returned an incomplete report. Narrow the report before publishing it.",
      422,
    );
  if (new Set(result.columns.map((c) => c.name)).size !== result.columns.length)
    throw new DataError(
      "INVALID_SOURCE_SCHEMA",
      "Source columns must be unique.",
      502,
    );
}
export function demoReport(
  query: ReportQuery,
  accountId: string,
  date: string,
): ReportResult {
  const columns: Column[] = [
    { name: "source", type: "string" },
    { name: "account_id", type: "string" },
    { name: "currency", type: "string" },
    ...query.dimensions.map((name) => ({
      name,
      type: name === "date" ? ("date" as const) : ("string" as const),
    })),
    ...query.metrics.map((name) => ({ name, type: "number" as const })),
  ];
  const row: DataRow = {
    source: query.source,
    account_id: accountId,
    currency: "EUR",
  };
  for (const name of query.dimensions)
    row[name] =
      name === "date"
        ? date
        : name.endsWith("_id")
          ? "demo_001"
          : "Demo campaign";
  const values: Record<string, number> = {
    spend: 125.5,
    impressions: 12500,
    clicks: 250,
    conversions: 5,
    revenue: 500,
    ctr: 2,
    cpc: 0.502,
  };
  for (const name of query.metrics) row[name] = values[name] ?? 0;
  const rows = matchesFilters(row, query) ? [row] : [];
  return {
    schema_version: "1",
    columns,
    rows,
    metadata: {
      source: query.source,
      account_ids: [accountId],
      extracted_at: new Date().toISOString(),
      complete: true,
      warnings: [
        "Synthetic demonstration data. No advertising API was called.",
      ],
      date_range: segmentRange(query, date),
      row_count: rows.length,
    },
  };
}
