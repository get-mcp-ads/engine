import { DataError, type Principal, type ReportQuery } from "./contracts";
export type DataLimits = {
  requestsPerMinute: number;
  requestsPerMonth: number | null;
  rowsPerMonth: number | null;
  concurrent: number;
  syncs: number | null;
  intervalMinutes: number;
  historyDays: number;
  retentionDays: number;
  keys: number | null;
};
const SELF_HOSTED: DataLimits = {
  requestsPerMinute: 120,
  requestsPerMonth: null,
  rowsPerMonth: null,
  concurrent: 8,
  syncs: null,
  intervalMinutes: 60,
  historyDays: 3653,
  retentionDays: 7,
  keys: null,
};
export const DATA_LIMITS: Record<string, DataLimits> = {
  free: SELF_HOSTED,
  starter: SELF_HOSTED,
  pro: SELF_HOSTED,
  team: SELF_HOSTED,
  enterprise: SELF_HOSTED,
};
export function limitsFor(_plan: string): DataLimits {
  return SELF_HOSTED;
}
export function daysOf(q: ReportQuery): string[] {
  const start = Date.parse(q.date_range.start + "T00:00:00Z"),
    end = Date.parse(q.date_range.end + "T00:00:00Z");
  const n = Math.floor((end - start) / 86400000) + 1;
  if (!Number.isFinite(n) || n < 1 || n > 3653)
    throw new DataError(
      "DATE_RANGE_TOO_LARGE",
      "Select at most ten years per extraction.",
    );
  return Array.from({ length: n }, (_, i) =>
    new Date(start + i * 86400000).toISOString().slice(0, 10),
  );
}
export function segmentDates(q: ReportQuery): string[] {
  return q.source !== "appsflyer" && q.dimensions.includes("date") ? daysOf(q) : [q.date_range.start];
}
export function segmentRange(q: ReportQuery, date: string) {
  if (!segmentDates(q).includes(date))
    throw new DataError(
      "INVALID_SEGMENT",
      "This segment is outside the report period.",
      422,
    );
  return q.source !== "appsflyer" && q.dimensions.includes("date")
    ? { start: date, end: date }
    : q.date_range;
}
export function validateBudget(
  p: Principal,
  q: ReportQuery,
  sync = false,
): void {
  const days = daysOf(q),
    limits = limitsFor(p.plan);
  if (q.source === "appsflyer" && days.length > 31) throw new DataError("DATE_RANGE_TOO_LARGE", "AppsFlyer Master reports support 1–31 days per extraction.", 422);
  if (days.length > limits.historyDays)
    throw new DataError(
      "HISTORY_LIMIT",
      `This plan supports ${limits.historyDays} days per extraction.`,
      422,
    );
  if (sync && days.length * q.account_ids.length > 7)
    throw new DataError(
      "ASYNC_REQUIRED",
      "Use POST /v1/exports for this report.",
      422,
    );
}
