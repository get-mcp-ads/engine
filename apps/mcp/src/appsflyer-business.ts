import type { AppsFlyerReport } from "@get-mcp-ads/db/appsflyer";
import { APPSFLYER_BREAKDOWNS, appsFlyerArguments } from "@get-mcp-ads/data/appsflyer";
import type { ToolCall } from "./creative-performance";
import type { BusinessSource, Metric, Period, SourceResult } from "./business-schema";
export const appsFlyerBreakdownLabel = (s: BusinessSource) => APPSFLYER_BREAKDOWNS.find(d => d.key === (s.dimension ?? "pid"))?.label ?? "Media source";
export function appsFlyerBusinessDefinitions(s: BusinessSource) {
  return [{ key: "installs", label: "Installs", format: "number" as const, definition: "AppsFlyer-attributed installations in the selected LTV install-date period. Separate from SKAN and platform conversions." },
    { key: "sessions", label: "LTV sessions", format: "number" as const, definition: "Sessions by users attributed in this install-date period, including subsequent activity through the native report's processing time." },
    { key: "revenue", label: "LTV revenue", format: "currency" as const, definition: "Native lifetime revenue from users attributed in this install-date period. Uses the requested AppsFlyer reporting currency." },
    { key: "cost", label: "Attributed cost", format: "currency" as const, definition: "Cost available to Master API for attributed cohorts. Cost-only campaigns can be absent; this is not a complete ad-platform spend ledger." },
    ...(s.result_metric ? [{ key: s.result_metric, label: "Selected event", format: "number" as const, definition: s.result_metric.startsWith("activity_") ? `Native activity-date unified UA/retargeting count ${s.result_metric}; dates differ from LTV metrics.` : `Native LTV event count ${s.result_metric} from attributed users in the selected install-date period.` }] : [])];
}
const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : null;
export async function loadAppsFlyerBusinessSource(call: ToolCall, source: BusinessSource, currentPeriod: Period, previousPeriod: Period): Promise<SourceResult> {
  const definitions = appsFlyerBusinessDefinitions(source), kpis = definitions.map(d => d.key), dimension = source.dimension ?? "pid";
  const groupings = dimension === "campaign" ? ["app_id", "pid", "af_c_id", "c"] : ["app_id", dimension];
  const args = appsFlyerArguments(source.appsflyer_options);
  const result: SourceResult = { key: `appsflyer:${source.account_id}`, source, status: "error", currency: null, timezone: null, fetchedAt: new Date().toISOString(), metrics: [], breakdown: { dimension: appsFlyerBreakdownLabel(source), rows: [], limit: 1000, partial: false }, warnings: ["AppsFlyer LTV metrics select attributed install dates; later sessions and revenue are included. Master data updates daily with a typical 24–48 hour delay.", "AppsFlyer attribution, SKAN and ad-platform outcomes remain separate. Attributed cost may omit campaigns without installs; never add overlapping spend or revenue.", "Campaign names do not establish cross-source identity. Preserve app, media source and native campaign IDs."], attribution: "", findings: [], error: null };
  const load = async (p: Period) => {
    const query = { ...args, appId: source.account_id, startDate: p.since, endDate: p.until, kpis, limit: 1000 };
    const [total, detail] = await Promise.all([call("appsflyer_run_report", { ...query, groupings: ["app_id"] }), call("appsflyer_run_report", { ...query, groupings })]) as AppsFlyerReport[];
    if ([total, detail].some(r => r.appId !== source.account_id || r.dateRange?.start !== p.since || r.dateRange?.end !== p.until || r.measurement?.currencyMode !== args.currency || r.measurement?.timezoneMode !== args.timezone || !Array.isArray(r.rows) || r.rows.some(row => row.app_id !== source.account_id)) || total.currency !== detail.currency || total.timezone !== detail.timezone) throw new Error("Unverified AppsFlyer report scope");
    return { total, detail };
  };
  const reports = await Promise.allSettled([load(currentPeriod), load(previousPeriod)]);
  const successes = reports.flatMap(r => r.status === "fulfilled" ? [r.value] : []);
  if (!successes.length) { result.error = "AppsFlyer Master reporting could not be read. Use an app-owner API V2 token with Master access and a period of at most 31 days."; return result; }
  result.currency = successes[0].total.currency; result.timezone = successes[0].total.timezone;
  const compatible = successes.every(r => r.total.currency === result.currency && r.total.timezone === result.timezone) && !!result.currency && !!result.timezone;
  const values = reports.map((r, i) => {
    if (r.status === "rejected") { result.breakdown.partial = true; result.warnings.push(`${i ? "Previous" : "Current"} AppsFlyer period is unavailable. Missing data is not zero.`); return Object.fromEntries(kpis.map(k => [k, null])); }
    result.warnings.push(...r.value.total.warnings, ...r.value.detail.warnings);
    const safe = compatible && !r.value.total.partial && !r.value.total.truncated && r.value.total.totalsSource === "native_app_grouping";
    result.breakdown.partial ||= r.value.detail.partial || r.value.detail.truncated || !safe;
    return Object.fromEntries(kpis.map(k => [k, safe ? finite(r.value.total.totals[k]) : null]));
  });
  result.metrics = definitions.map(d => { const a = values[0][d.key], b = values[1][d.key], absolute = a === null || b === null ? null : a - b; return { ...d, current: a, previous: b, absolute, relativePercent: absolute === null || b === 0 ? null : absolute / Math.abs(b!) * 100, direction: "neutral" as Metric["direction"] }; });
  const joined = new Map<string, SourceResult["breakdown"]["rows"][number]>(); let ambiguous = false;
  for (let i = 0; i < reports.length; i++) {
    const r = reports[i]; if (r.status !== "fulfilled" || !compatible) continue; const seen = new Set<string>();
    for (const row of r.value.detail.rows) {
      const keys = dimension === "campaign" ? ["app_id", "pid", "af_c_id"] : groupings, identity = keys.map(k => row[k]);
      if (identity.some(v => v === null || v === undefined)) { result.breakdown.partial = true; continue; }
      const id = JSON.stringify(identity); if (seen.has(id)) { ambiguous = true; break; } seen.add(id);
      const hit = joined.get(id) ?? { id, name: dimension === "campaign" ? `${row.c ?? row.af_c_id} · ${row.pid}` : String(row[dimension]), current: Object.fromEntries(kpis.map(k => [k, null])), previous: Object.fromEntries(kpis.map(k => [k, null])) };
      hit[i ? "previous" : "current"] = Object.fromEntries(kpis.map(k => [k, finite(row[k])])); joined.set(id, hit);
    }
    if (ambiguous) break;
  }
  if (ambiguous) { joined.clear(); result.breakdown.partial = true; result.warnings.push("The native breakdown contains ambiguous duplicate identities; no campaign merge was inferred."); }
  if (!compatible) result.warnings.push("Reporting currency/timezone differs or is unavailable; no comparison was calculated.");
  result.breakdown.rows = [...joined.values()]; result.status = result.breakdown.partial || result.metrics.some(m => m.current === null || m.previous === null) ? "partial" : "ready";
  result.attribution = `AppsFlyer Master; LTV attributed install dates; currency ${args.currency} (${result.currency ?? "unverified"}); timezone ${args.timezone} (${result.timezone ?? "unverified"}).`;
  result.warnings = [...new Set(result.warnings)]; return result;
}
