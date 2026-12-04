import { afterEach, describe, expect, it, vi } from "vitest";
import { AdjustClient } from "@get-mcp-ads/db/adjust";
import { reportSchema } from "@get-mcp-ads/data";
import { extractSourceReport } from "../src/data-reports";
import { collect } from "../src/registry";
import { businessSource } from "../src/business-schema";
import { loadBusinessSource } from "../src/business-review";
import { accountSnapshot, breakdownOptions, platformLogo } from "../src/cockpit";
import type { BoundAccount } from "../src/types";

const token = "fake-reporting-token";
const app = "selected-app";
const current = { since: "2026-10-08", until: "2026-10-14" }, previous = { since: "2026-10-01", until: "2026-10-07" };
let calls: URL[] = [];
let transform: (body: any) => any = body => body;
function native() {
  calls = []; transform = body => body;
  vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
    calls.push(url);
    if (url.pathname.endsWith("filters_data")) return Response.json({ apps: [
      { id: app, name: "Mobile app", currency: { code: "EUR" }, stores: { apple: { configured: true, platform: "ios" }, google: { configured: true, platform: "android" }, huawei: { configured: false, platform: "android" } } },
      { id: "other-client", name: "Private", currency: { code: "USD" } },
    ] });
    if (url.pathname.endsWith("events")) return Response.json([{ id: "qa_purchase", name: "Purchase", app_token: [app], app_token_x_event_tokens_mapping: { [app]: ["public-event"] } }]);
    const p = url.searchParams, factor = p.get("date_period")!.startsWith(previous.since) ? 1 : 2;
    const dimensions = p.get("dimensions")!.split(","), metrics = p.get("metrics")!.split(",");
    const base = { installs: 4 * factor, sessions: 8 * factor, events: 12 * factor, revenue: 19.98 * factor, qa_purchase_events: 2 * factor, roas: .4 * factor };
    const row = (os: string, scale: number) => ({
      ...Object.fromEntries(dimensions.map(d => [d, ({ app_token: app, os_name: os, day: p.get("date_period")!.slice(0,10), network: "Organic", campaign_id_network: "unknown", campaign_network: "unknown", country_code: "FR" } as any)[d]])),
      ...Object.fromEntries(metrics.map(m => [m, String((base as any)[m] * scale)])),
    });
    return Response.json(transform({ rows: [row("ios", .1), row("android", .2)], totals: Object.fromEntries(metrics.map(m => [m, (base as any)[m]])), data_warnings: [] }));
  }));
  const tools = collect("adjust", { accessToken: token, allowedAppTokens: [app], environment: "sandbox" });
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result: any = await tools.find(t => t.name === name)!.handler(args);
    return JSON.parse(result.content[0].text);
  };
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("Adjust V1 through the real native reader", () => {
  it("discovers native currency and only configured OS platforms within selection", async () => {
    const invoke = native(); const r = await invoke("adjust_list_apps");
    expect(r.apps).toEqual([{ id: app, name: "Mobile app", currency: "EUR", osNames: ["ios", "android"] }]);
    expect(JSON.stringify(r)).not.toContain("other-client");
  });
  it("exports both OS without altering the native values, totals or measurement settings", async () => {
    const invoke = native();
    const q = reportSchema.parse({ source: "adjust", account_ids: [app], date_range: { start: current.since, end: current.until }, level: "account", dimensions: ["os_name", "network"], metrics: ["installs", "qa_purchase_events", "revenue", "roas"], adjust_options: { attribution_source: "first", utc_offset: "+02:00", os_names: ["ios", "android"], iap_revenue_mode: "GROSS_70" } });
    const result = await extractSourceReport(invoke, q, app, current.since);
    expect(result.metadata.native_totals).toMatchObject({ installs: 8, revenue: 39.96, roas: .8 });
    expect(result.rows.map(r => r.os_name).sort()).toEqual(["android", "ios"]);
    expect(result.rows.every(r => r.currency === "EUR" && r.timezone === "UTC+02:00")).toBe(true);
    expect(result.metadata.measurement?.attribution).toMatchObject({ source: "first", iapRevenueMode: "GROSS_70" });
    const p = calls.at(-1)!.searchParams;
    expect(p.get("date_period")).toBe(`${current.since}:${current.until}`);
    expect(p.get("sandbox")).toBe("true");
    expect(p.get("app_token__in")).toBe(app);
    expect(p.get("os_names")).toBe("ios,android");
  });
  it("filters exported rows without changing the native total scope", async () => {
    const invoke = native(), q = reportSchema.parse({ source: "adjust", account_ids: [app], date_range: { start: current.since, end: current.until }, dimensions: ["os_name"], metrics: ["revenue"], filters: [{ field: "os_name", operator: "eq", value: "android" }] });
    const r = await extractSourceReport(invoke, q, app, current.since);
    expect(r.rows).toHaveLength(1); expect(r.rows[0].os_name).toBe("android"); expect(r.metadata.native_totals?.revenue).toBe(39.96);
  });
  it("keeps mature-cohort guidance while allowing an otherwise complete extraction", async () => {
    const invoke = native(), q = reportSchema.parse({ source: "adjust", account_ids: [app], date_range: { start: current.since, end: current.until }, dimensions: ["os_name"], metrics: ["installs"], adjust_options: { cohort_maturity: "mature" } });
    const r = await extractSourceReport(invoke, q, app, current.since);
    expect(r.metadata.complete).toBe(true); expect(r.metadata.warnings.join(" ")).toContain("immature cohorts");
  });
  it.each(["warning", "missing", "pagination", "duplicate", "foreign"])("withholds an export for %s provider data", async kind => {
    const invoke = native(); transform = b => {
      if (kind === "warning") b.data_warnings = ["Reporting scope is restricted"];
      if (kind === "missing") delete b.rows[0].installs;
      if (kind === "pagination") b.pagination = { next: 2 };
      if (kind === "duplicate") b.rows.push({ ...b.rows[0] });
      if (kind === "foreign") b.rows[0].app_token = "other-client";
      return b;
    };
    const q = reportSchema.parse({ source: "adjust", account_ids: [app], date_range: { start: current.since, end: current.until }, dimensions: ["os_name"], metrics: ["installs"] });
    await expect(extractSourceReport(invoke, q, app, current.since)).rejects.toThrow();
  });
  it("compares native period totals with identical filters and never averages row ratios", async () => {
    const invoke = native(), r = await invoke("adjust_compare_periods", { appToken: app, startDate: current.since, endDate: current.until, dimensions: ["os_name"], metrics: ["installs", "roas"], currency: "EUR", attributionSource: "first" });
    expect(r.complete).toBe(true); expect(r.previousReport.dateRange).toEqual({ start: previous.since, end: previous.until });
    expect(r.changes.roas).toEqual({ current: .8, previous: .4, absolute: .4, relativePercent: 100 });
    expect(calls.map(c => c.searchParams.get("attribution_source"))).toEqual(["first", "first"]);
    const count = calls.length;
    await expect(invoke("adjust_compare_periods", { appToken: app, startDate: current.since, endDate: current.until, comparison: { startDate: previous.since, endDate: previous.since } })).rejects.toThrow("equal-length");
    expect(calls).toHaveLength(count);
  });
  it("calculates no changes from partial reports", async () => {
    const invoke = native(); transform = b => ({ ...b, data_warnings: ["Restricted"] });
    const r = await invoke("adjust_compare_periods", { appToken: app, startDate: current.since, endDate: current.until, dimensions: ["os_name"], metrics: ["installs"], currency: "EUR" });
    expect(r.complete).toBe(false); expect(r.changes.installs.absolute).toBeNull(); expect(r.changes.installs.relativePercent).toBeNull();
  });
  it("uses exact opaque application tokens and verifies a selected event belongs to it", async () => {
    const invoke = native(), source = businessSource.parse({ platform: "adjust", account_id: app, result_metric: "qa_purchase_events" });
    expect(source.account_id).toBe(app);
    const r = await loadBusinessSource(invoke, source, current, previous);
    expect(r.status).toBe("ready"); expect(r.currency).toBe("EUR"); expect(r.timezone).toBe("UTC+00:00");
    expect(r.metrics.find(m => m.key === "revenue")).toMatchObject({ current: 39.96, previous: 19.98, relativePercent: 100 });
    expect(r.breakdown.rows).toHaveLength(2); expect(r.attribution).toContain("dynamic");
    const bad = await loadBusinessSource(invoke, businessSource.parse({ platform: "adjust", account_id: app, result_metric: "another_apps_events" }), current, previous);
    expect(bad.status).toBe("error"); expect(bad.error).toContain("event catalog");
  });
  it("shows usable Adjust totals and OS/network breakdowns in the cockpit", async () => {
    const invoke = native(), account: BoundAccount = { orgId: "org", clerkUserId: "u", plan: "team", orgCreatedAt: "2026-01-01", dev: true };
    const r: any = await accountSnapshot(invoke, { platform: "adjust", account_id: app, since: current.since, until: current.until, dimension: "network", previous }, { sql: null, account, workspaceId: "workspace" });
    expect(r.supported).toBe(true); expect(r.status).toBe("ready"); expect(r.breakdown.key).toBe("network"); expect(r.breakdown.rows.map((v: any) => v.name).sort()).toEqual(["android · Organic", "ios · Organic"]);
    expect((await breakdownOptions(vi.fn(), "adjust", app)).dimensions.map(d => d.key)).toEqual(["os_name", "network", "campaign", "country_code"]);
    expect(platformLogo("adjust")).toContain("/adjust.svg");
  });
});
