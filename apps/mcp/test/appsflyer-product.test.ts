import { afterEach, describe, expect, it, vi } from "vitest";
import { reportSchema } from "@get-mcp-ads/data";
import { validateReportFields, reportField } from "@get-mcp-ads/data/catalog";
import { extractSourceReport } from "../src/data-reports";
import { collect } from "../src/registry";
import { businessSource } from "../src/business-schema";
import { loadBusinessSource } from "../src/business-review";
import { accountSnapshot, breakdownOptions, platformLogo } from "../src/cockpit";
import { connectLink } from "../src/plugin-account";
import { decryptToken } from "../src/crypto";
import { configFor } from "../src/credentials";
import * as crypto from "../src/crypto";
import type { BoundAccount, Env } from "../src/types";
const app = "com.example.qa", token = "synthetic-appsflyer-token";
const current = { since: "2026-10-08", until: "2026-10-14" }, previous = { since: "2026-10-01", until: "2026-10-07" };
const account: BoundAccount = { orgId: "11111111-1111-4111-8111-111111111111", userId: "22222222-2222-4222-8222-222222222222", clerkUserId: "qa", plan: "team", orgCreatedAt: "2026-01-01", dev: true };
let calls: URL[], transform: (rows: Record<string, unknown>[], u: URL) => unknown;
function native() {
  calls = []; transform = rows => rows;
  vi.stubGlobal("fetch", vi.fn(async (input: URL) => {
    const u = new URL(String(input)); calls.push(u);
    if (u.pathname === "/api/mng/apps") return Response.json({ data: [app, "foreign-client"].map(id => ({ id, type: "app", attributes: { name: id, platform: "android", currency: "EUR", time_zone: "UTC" } })), meta: { total_items: 2 }, links: {} });
    const p = u.searchParams, groups = p.get("groupings")!.split(","), kpis = p.get("kpis")!.split(","), factor = p.get("from") === current.since ? 2 : 1;
    const values: Record<string, number> = { installs: 6 * factor, sessions: 20 * factor, revenue: 19.98 * factor, cost: 4 * factor, roi: .5 * factor, event_counter_qa_purchase: 2 * factor };
    const row = (pid: string, scale: number) => ({ ...Object.fromEntries(groups.map(g => [g, ({ app_id: app, install_time: p.get("from"), pid, af_c_id: pid === "network-a" ? "9007199254740993" : "9007199254740994", c: "Same campaign name", geo: pid === "network-a" ? "FR" : "DE", af_channel: "owned" } as Record<string, unknown>)[g]])), ...Object.fromEntries(kpis.map(k => [k, values[k] === undefined ? null : values[k] * scale])) });
    return Response.json(transform(groups.length === 1 ? [row("total", 1)] : [row("network-a", .1), row("network-b", .2)], u));
  }));
  const tools = collect("appsflyer", { accessToken: token, allowedAppIds: [app] });
  return async (name: string, args: Record<string, unknown> = {}) => { const r: any = await tools.find(t => t.name === name)!.handler(args); return JSON.parse(r.content[0].text); };
}
const query = () => reportSchema.parse({ source: "appsflyer", account_ids: [app], date_range: { start: current.since, end: current.until }, dimensions: ["pid"], metrics: ["installs", "revenue", "roi"], appsflyer_options: { currency: "preferred", timezone: "preferred", native_filters: { geo: ["FR", "DE"] } } });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("AppsFlyer product workflows with synthetic native responses", () => {
  it("exports native app totals independently of breakdown sums and local filters", async () => {
    const invoke = native(), q = query(); q.filters = [{ field: "pid", operator: "eq", value: "network-a" }];
    const result = await extractSourceReport(invoke, q, app, current.since);
    expect(result.rows).toHaveLength(1); expect(result.rows[0]).toMatchObject({ account_id: app, currency: "EUR", timezone: "UTC", pid: "network-a" }); expect(result.rows[0].installs).toBeCloseTo(1.2);
    expect(result.metadata.native_totals).toMatchObject({ installs: 12, revenue: 39.96, roi: 1 });
    expect(result.metadata.measurement).toMatchObject({ api: "master", currencyMode: "preferred", timezoneMode: "preferred" });
    expect(calls.filter(u => u.pathname.includes("master")).every(u => u.searchParams.get("geo") === "FR,DE" && u.searchParams.get("from") === current.since && u.searchParams.get("to") === current.until)).toBe(true);
    expect(calls.filter(u => u.pathname.includes("mng"))).toHaveLength(1);
  });
  it.each(["duplicate", "foreign", "missing", "contradictory", "partial"])("withholds publication for %s native data", async kind => {
    const invoke = native(); transform = (rows, u) => {
      if (kind === "duplicate" && u.searchParams.get("groupings") !== "app_id") rows.push({ ...rows[0] });
      if (kind === "foreign") rows[0].app_id = "foreign-client";
      if (kind === "missing") delete rows[0].revenue;
      if (kind === "contradictory" && u.searchParams.get("groupings") !== "app_id") return [];
      if (kind === "partial") return { data: rows, partial: true };
      return rows;
    };
    await expect(extractSourceReport(invoke, query(), app, current.since)).rejects.toThrow();
  });
  it("does not clear a scheduled destination from a schema-less empty Master response", async () => {
    const invoke = native(); transform = () => [];
    await expect(extractSourceReport(invoke, query(), app, current.since)).rejects.toThrow("incomplete");
  });
  it("preserves large campaign identifiers and separates equal names by native identity", async () => {
    const invoke = native(), source = businessSource.parse({ platform: "appsflyer", account_id: app, dimension: "campaign", result_metric: "event_counter_qa_purchase", appsflyer_options: { currency: "preferred" } });
    expect(source.account_id).toBe(app); const review = await loadBusinessSource(invoke, source, current, previous);
    expect(review.status).toBe("ready"); expect(review.currency).toBe("EUR"); expect(review.metrics.find(m => m.key === "revenue")).toMatchObject({ current: 39.96, previous: 19.98, relativePercent: 100 });
    expect(review.breakdown.rows).toHaveLength(2); expect(review.breakdown.rows[0].id).toContain("9007199254740993"); expect(review.attribution).toContain("LTV");
  });
  it("keeps an unavailable prior period missing in business comparisons", async () => {
    const invoke = native(); transform = (rows, u) => u.searchParams.get("from") === previous.since ? [] : rows;
    const review = await loadBusinessSource(invoke, businessSource.parse({ platform: "appsflyer", account_id: app }), current, previous);
    expect(review.status).toBe("partial"); expect(review.metrics.find(m => m.key === "installs")).toMatchObject({ current: 12, previous: null, absolute: null, relativePercent: null });
  });
  it("supports snapshots and native breakdown options for AppsFlyer applications", async () => {
    const invoke = native(); const snapshot: any = await accountSnapshot(invoke, { platform: "appsflyer", account_id: app, since: current.since, until: current.until, dimension: "pid", previous, appsflyer_options: { currency: "preferred" } }, { sql: null, account, workspaceId: "qa-workspace" });
    expect(snapshot.supported).toBe(true); expect(snapshot.status).toBe("ready"); expect(snapshot.breakdown.key).toBe("pid");
    expect((await breakdownOptions(invoke, "appsflyer", app)).dimensions.map(d => d.key)).toEqual(["pid", "campaign", "geo", "af_channel"]); expect(platformLogo("appsflyer")).toContain("/appsflyer.svg");
  });
  it("validates exact native fields and separates event-day from install-day rows", () => {
    validateReportFields(query());
    expect(reportField("appsflyer", "date", "dimensions").definition?.apiField).toBe("install_time");
    const mixed = query(); mixed.dimensions = ["date"]; mixed.metrics = ["installs", "activity_revenue"];
    expect(() => validateReportFields(mixed)).toThrow("separate date breakdowns");
    const unsupported = query(); unsupported.appsflyer_options = undefined; unsupported.metrics = ["average_ecpi"];
    expect(() => validateReportFields(unsupported)).toThrow("cost and installs");
  });
  it("keeps the hosted selected-app scope independent of model-supplied arguments", async () => {
    vi.spyOn(crypto, "decryptToken").mockResolvedValue(token);
    const c = { platform: "appsflyer", account_ids: [app], encrypted_access_token: "encrypted", encrypted_refresh_token: null, metadata: null };
    expect(await configFor("appsflyer", c, { TOKEN_ENCRYPTION_KEY: "key" }, { allowedAppIds: ["foreign-client"] })).toEqual({ accessToken: token, allowedAppIds: [app] });
  });
  it("encrypts the exact reconnection destination", async () => {
    const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64), APP_BASE_URL: "https://app.getmcpads.com" } as Env;
    const id = "33333333-3333-4333-8333-333333333333", result = await connectLink(env, account, "appsflyer", id);
    const url = new URL(result.url); expect(url.pathname).toBe("/chatgpt/go");
    expect(JSON.parse(await decryptToken(url.searchParams.get("t")!, env.TOKEN_ENCRYPTION_KEY!))).toMatchObject({ purpose: "handoff", platform: "appsflyer", orgId: account.orgId, connectionId: id }); expect(result.notice).toContain("API V2");
  });
});
