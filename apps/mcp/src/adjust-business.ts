import type { AdjustReport } from "@get-mcp-ads/db/adjust";
import { ADJUST_BREAKDOWNS, adjustArguments } from "@get-mcp-ads/data/adjust";
import type { ToolCall } from "./creative-performance";
import type { BusinessSource, Metric, Period, SourceResult } from "./business-schema";

export const adjustBreakdownLabel = (s: BusinessSource) => ADJUST_BREAKDOWNS.find(d => d.key === (s.dimension ?? "os_name"))?.label ?? "Operating system";
export function adjustBusinessDefinitions(source: BusinessSource) {
  return [
    { key: "installs", label: "Installs", format: "number" as const, definition: "Adjust-attributed installations for the selected application. Separate from SKAdNetwork and platform conversions." },
    { key: "sessions", label: "Sessions", format: "number" as const, definition: "Native Adjust sessions for the selected application and attribution settings." },
    { key: "events", label: "Events", format: "number" as const, definition: "Native Adjust activity-event occurrences; different event types may be included." },
    { key: "revenue", label: "In-app revenue", format: "currency" as const, definition: "Native Adjust in-app revenue with explicit reporting currency and iap_revenue_mode. Excludes ad revenue." },
    ...(source.result_metric ? [{ key: source.result_metric, label: "Selected event", format: "number" as const, definition: `Native activity-event count ${source.result_metric}, verified against this application's Adjust event catalog.` }] : []),
  ];
}
const dims = (s: BusinessSource) => s.dimension === "campaign"
  ? ["os_name", "network", "campaign_id_network", "campaign_network"]
  : s.dimension && s.dimension !== "os_name" ? ["os_name", s.dimension] : ["os_name"];
const finite = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v : null;

export async function loadAdjustBusinessSource(call: ToolCall, source: BusinessSource, period: Period, previous: Period): Promise<SourceResult> {
  const definitions = adjustBusinessDefinitions(source), dimensions = dims(source), metrics = definitions.map(d => d.key);
  const shell: SourceResult = { key: `adjust:${source.account_id}`, source, status: "error", currency: null, timezone: null, fetchedAt: new Date().toISOString(), metrics: [],
    breakdown: { dimension: adjustBreakdownLabel(source), rows: [], limit: 1000, partial: false },
    warnings: ["Adjust outcomes and ad-platform conversions remain separate. Never add overlapping installs, conversions, revenue or spend.", "Campaign names alone are not a cross-source match; the network, application and native campaign IDs must have a compatible scope."],
    attribution: "", findings: [], error: null,
  };
  let app: { id: string; currency?: string } | undefined;
  try {
    const inventory = await call("adjust_list_apps", {}) as { apps: { id: string; currency?: string }[] };
    app = inventory.apps.find(a => a.id === source.account_id);
    if (!app) throw new Error("App not selected");
    if (source.result_metric) {
      const catalog = await call("adjust_list_events", { appToken: source.account_id }) as { events: { activityMetric: string | null }[] };
      if (!catalog.events.some(e => e.activityMetric === source.result_metric)) {
        shell.error = "The selected activity metric is not in this application's event catalog. Read adjust_list_events and choose its exact activityMetric.";
        return shell;
      }
    }
  } catch { shell.error = "The selected Adjust application or event catalog could not be read. Check its connection and reporting access."; return shell; }
  const args = adjustArguments(source.adjust_options);
  const currency = args.currency ?? app.currency;
  if (!currency || !/^[A-Z]{3}$/.test(currency)) { shell.error = "Set adjust_options.currency; the application's native currency could not be read."; return shell; }
  shell.currency = currency; shell.timezone = `UTC${args.utcOffset}`;
  shell.attribution = `Adjust ${args.attributionSource} attribution; engagement ${args.attributionTypes?.join(", ") ?? "unfiltered"}; reattributed ${args.reattributed}; ad spend ${args.adSpendMode}; cohort ${args.cohortMaturity}; in-app revenue ${args.iapRevenueMode}; ${currency}; UTC${args.utcOffset}; OS ${args.osNames?.join(", ") ?? "all"}.`;
  const request = async (p: Period): Promise<AdjustReport> => {
    const r = await call("adjust_run_report", { ...args, currency, appToken: source.account_id, startDate: p.since, endDate: p.until, dimensions, metrics, limit: 1000 }) as AdjustReport;
    if (r.appToken !== source.account_id || r.dateRange?.start !== p.since || r.dateRange?.end !== p.until || r.currency !== currency || r.utcOffset !== args.utcOffset || !r.attribution || !Array.isArray(r.rows) || !r.totals || r.rows.some(row => row.app_token !== source.account_id)) throw new Error("Unexpected report scope");
    return r;
  };
  const reports = await Promise.allSettled([request(period), request(previous)]);
  if (reports.every(r => r.status === "rejected")) { shell.error = "Adjust reporting could not be read. Check the application's reporting permissions, including revenue access."; return shell; }
  let partial = false;
  const empty = Object.fromEntries(metrics.map(m => [m, null]));
  const values = reports.map((r, i) => {
    if (r.status === "rejected") { partial = true; shell.breakdown.partial = true; shell.warnings.push(`${i ? "Previous" : "Current"} period is unavailable. Missing values are not zero.`); return empty; }
    partial ||= r.value.partial || r.value.truncated;
    shell.breakdown.partial ||= r.value.partial || r.value.truncated;
    shell.warnings.push(...r.value.warnings);
    return Object.fromEntries(metrics.map(m => [m, finite(r.value.totals[m])]));
  });
  shell.metrics = definitions.map(d => {
    const current = values[0][d.key], previousValue = values[1][d.key], absolute = current === null || previousValue === null ? null : current - previousValue;
    return { ...d, current, previous: previousValue, absolute, relativePercent: absolute === null || previousValue === 0 ? null : absolute / Math.abs(previousValue!) * 100, direction: "neutral" as Metric["direction"] };
  });
  const joined = new Map<string, SourceResult["breakdown"]["rows"][number]>();
  let ambiguous = false;
  for (let i = 0; i < reports.length; i++) {
    const report = reports[i]; if (report.status === "rejected") continue;
    const seen = new Set<string>();
    for (const row of report.value.rows) {
      const identity = (source.dimension === "campaign" ? ["os_name", "network", "campaign_id_network"] : dimensions).map(d => row[d]);
      if (identity.some(v => v == null)) { shell.breakdown.partial = true; continue; }
      const id = JSON.stringify(identity);
      if (seen.has(id)) { shell.breakdown.partial = true; ambiguous = true; break; }
      seen.add(id);
      const name = source.dimension === "campaign" ? `${row.campaign_network} · ${row.network} · ${row.os_name}` : identity.join(" · ");
      const hit = joined.get(id) ?? { id, name, current: { ...empty }, previous: { ...empty } };
      hit[i ? "previous" : "current"] = Object.fromEntries(metrics.map(m => [m, finite(row[m])])); joined.set(id, hit);
    }
    if (ambiguous) { joined.clear(); break; }
  }
  shell.breakdown.rows = [...joined.values()];
  if (shell.breakdown.partial) shell.warnings.push("The breakdown is incomplete or ambiguous. Native totals are retained; absent breakdown rows are not zero.");
  partial ||= shell.metrics.some(m => m.current === null || m.previous === null) || shell.breakdown.partial;
  shell.status = partial ? "partial" : "ready";
  shell.warnings = [...new Set(shell.warnings)];
  return shell;
}
