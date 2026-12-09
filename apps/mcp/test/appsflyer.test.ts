import { afterEach, describe, expect, it, vi } from "vitest";
import { AppsFlyerClient, AppsFlyerError, APPSFLYER_GROUPINGS, APPSFLYER_MASTER_METRICS, parseAppsFlyerCsv, validAppsFlyerMetric, type AppsFlyerMasterQuery } from "@get-mcp-ads/db/appsflyer";
import { registerAppsFlyerReads } from "../src/sources/appsflyer/tools";
import type { CollectedTool } from "../src/registry";
import { readFileSync } from "node:fs";
const token = "synthetic-appsflyer-secret-for-contract-tests";
const appId = "com.example.app";
const query: AppsFlyerMasterQuery = { appId, startDate: "2026-10-01", endDate: "2026-10-07", groupings: ["app_id"], kpis: ["installs", "revenue"] };
const inventory = (ids = [appId]) => ({ data: ids.map(id => ({ id, type: "app", attributes: { name: `QA ${id}`, platform: "android", currency: "EUR", time_zone: "Europe/Paris" } })), meta: { total_items: ids.length }, links: {} });
const api = (fetcher: ReturnType<typeof vi.fn>, options = {}) => new AppsFlyerClient(token, { fetcher, allowedAppIds: [appId], sleep: async () => {}, ...options });
const data = (value: unknown) => JSON.parse((value as { content: { text: string }[] }).content[0].text);
function tools(ids = [appId]) { const result: CollectedTool[] = []; registerAppsFlyerReads({ tool: (name, description, shape, handler) => result.push({ name, description, shape, handler }) }, { accessToken: token, allowedAppIds: ids }); return result; }
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("AppsFlyer scope and native transport (synthetic)", () => {
  it("binds native fetch to the global receiver required by Workers", async () => {
    const fetcher = vi.fn(function(this: unknown) { if (this !== globalThis) throw new TypeError("Illegal invocation"); return Promise.resolve(Response.json(inventory())); });
    vi.stubGlobal("fetch", fetcher); expect(await new AppsFlyerClient(token, { allowedAppIds: [appId] }).apps()).toHaveLength(1);
  });
  it("refuses foreign apps and wildcard/multiple app IDs before a provider request", async () => {
    const fetcher = vi.fn(), client = api(fetcher);
    for (const id of ["all", "*", `${appId},other`, "https://example.com"]) await expect(client.master({ ...query, appId: id })).rejects.toMatchObject({ status: 400 });
    await expect(client.master({ ...query, appId: "other-client-app" })).rejects.toMatchObject({ status: 403 }); expect(fetcher).not.toHaveBeenCalled();
  });
  it("reports Master and Cohort 404 per probe while the other reads succeed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: URL) => {
      const u = new URL(String(input));
      if (u.pathname === "/api/mng/apps") return Response.json(inventory());
      if (u.pathname.includes("/agg-data/export/")) return new Response("Date,Installs\n2026-10-01,1\n", { headers: { "Content-Type": "text/csv" } });
      return new Response("Not Found", { status: 404 });
    }));
    const check = tools().find(t => t.name === "appsflyer_check_access")!;
    const result = data(await check.handler({ appId, startDate: "2026-10-01", endDate: "2026-10-01" }));
    expect(result.checks.inventory).toEqual({ status: "read_succeeded" });
    expect(result.checks.aggregate).toEqual({ status: "read_succeeded" });
    for (const probe of ["master", "cohort"]) expect(result.checks[probe]).toMatchObject({ status: "unavailable", httpStatus: 404, message: expect.stringContaining("Master/Cohort access requires the app owner's eligible subscription") });
    expect(result.checks).not.toHaveProperty("skan");
  });
  it("captures the selected scope and filters unselected inventory", async () => {
    const ids = [appId], fetcher = vi.fn(async () => Response.json(inventory([appId, "foreign-app"]))), client = api(fetcher, { allowedAppIds: ids });
    ids.push("foreign-app"); expect((await client.apps()).map(a => a.id)).toEqual([appId]); await expect(client.master({ ...query, appId: "foreign-app" })).rejects.toMatchObject({ status: 403 });
  });
  it("lists nothing without selected apps, without contacting AppsFlyer", async () => { const f = vi.fn(); expect(await api(f, { allowedAppIds: [] }).apps()).toEqual([]); expect(f).not.toHaveBeenCalled(); });
  it("paginates locally and never follows a supplier inventory URL", async () => {
    const f = vi.fn().mockResolvedValueOnce(Response.json({ ...inventory([appId]), meta: { total_items: 2 }, links: { next: "https://evil.example/steal" } })).mockResolvedValueOnce(Response.json({ ...inventory(["foreign-app"]), meta: { total_items: 2 } }));
    expect(await api(f).apps()).toHaveLength(1); expect(String(f.mock.calls[1][0])).toBe("https://hq1.appsflyer.com/api/mng/apps?limit=1000&offset=1");
  });
  it("rejects repeated or changing inventories", async () => {
    const f = vi.fn().mockResolvedValueOnce(Response.json({ ...inventory(), meta: { total_items: 2 } })).mockResolvedValueOnce(Response.json({ ...inventory(), meta: { total_items: 2 } })); await expect(api(f).apps()).rejects.toMatchObject({ status: 502 });
  });
  it("keeps V2 bearer authentication out of URLs and diagnostics", async () => {
    const f = vi.fn(async () => new Response(token, { status: 403 })); await expect(api(f).master(query)).rejects.toThrow("denied this report"); expect(String(f.mock.calls[0][0])).not.toContain(token); expect(f.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${token}`);
  });
  it("follows the documented same-origin Pull redirect while retaining authentication", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/report/qa.csv" } })).mockResolvedValueOnce(new Response("Media Source,Installs\norganic,2\n"));
    expect((await api(f).aggregate({ appId, startDate: query.startDate, endDate: query.endDate, reportType: "partners_report" })).rows[0].Installs).toBe("2"); expect(f.mock.calls[1][1].headers.Authorization).toBe(`Bearer ${token}`);
  });
  it("never forwards the bearer token across origins", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://reports.appsflyer.com/qa.csv" } })).mockResolvedValueOnce(new Response("Media Source,Installs\norganic,2\n"));
    await api(f).aggregate({ appId, startDate: query.startDate, endDate: query.endDate, reportType: "partners_report" }); expect(f.mock.calls[1][1].headers.Authorization).toBeUndefined();
  });
  it.each(["http://hq1.appsflyer.com/report", "https://hq1.appsflyer.com.evil.example/", "https://user:password@hq1.appsflyer.com/report", "https://127.0.0.1/report"])("rejects an untrusted report redirect %s", async location => {
    const f = vi.fn(async () => new Response(null, { status: 302, headers: { location } })); await expect(api(f).aggregate({ appId, startDate: query.startDate, endDate: query.endDate, reportType: "partners_report" })).rejects.toMatchObject({ status: 502 }); expect(f).toHaveBeenCalledTimes(1);
  });
  it("returns long Retry-After instead of occupying the Worker", async () => { const f = vi.fn(async () => new Response(null, { status: 429, headers: { "retry-after": "60" } })); await expect(api(f).master(query)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 60 }); expect(f).toHaveBeenCalledTimes(1); });
  it("retries transient reads at most three times", async () => { const f = vi.fn(async () => new Response(null, { status: 503 })); await expect(api(f).master(query)).rejects.toMatchObject({ status: 503 }); expect(f).toHaveBeenCalledTimes(3); });
  it("does not accept an HTML login response or a successful error envelope as a report", async () => {
    for (const r of [new Response("<html>Login</html>"), Response.json({ error: "failed" }), new Response(null, { status: 204 })]) await expect(api(vi.fn(async () => r)).master(query)).rejects.toMatchObject({ status: 502 });
  });
});

describe("AppsFlyer measurement fidelity (synthetic)", () => {
  it("parses our real owned Android aggregate export and reconciles the SDK reference", () => {
    const report = parseAppsFlyerCsv(readFileSync(new URL("./fixtures/appsflyer/owned-android-aggregate-2026-10-14.csv", import.meta.url), "utf8"));
    expect(report.rows).toHaveLength(1); const row = report.rows[0];
    expect(row["Media Source (pid)"]).toBe("Organic"); expect(row.Installs).toBe("1");
    expect(row["qa_registration (Event counter)"]).toBe("1"); expect(row["qa_purchase (Event counter)"]).toBe("2");
    expect(Number(row["Total Revenue"])).toBe(19.98); expect(Number(row["qa_purchase (Sales in EUR)"])).toBe(19.98); expect(row["Total Cost"]).toBeNull();
  });
  it("preserves quote/newline CSV fields, identifiers, native zeros and missing values", () => {
    const parsed = parseAppsFlyerCsv('\uFEFFMedia Source,Campaign ID,Campaign,Installs,Revenue\r\norganic,9007199254740993,"A, \"\"B\"\"\nC",0,N/A\r\n');
    expect(parsed.rows[0]).toEqual({ "Media Source": "organic", "Campaign ID": "9007199254740993", Campaign: 'A, "B"\nC', Installs: "0", Revenue: null });
  });
  it.each(['a,a\n1,2', 'a,b\n1', 'a,b\n"unfinished,2', 'a,b\n"quote"junk,2', '__proto__,a\nb,1'])("rejects malformed or unsafe CSV", csv => { expect(() => parseAppsFlyerCsv(csv)).toThrow(AppsFlyerError); });
  it("keeps native app totals, never sums non-additive breakdown rows", async () => {
    const f = vi.fn(async () => Response.json([{ app_id: appId, installs: "17", revenue: "24.95" }])); const result = await api(f).master(query);
    expect(result.totals).toEqual({ installs: 17, revenue: 24.95 }); expect(result.totalsSource).toBe("native_app_grouping"); expect(result.currency).toBe("USD"); expect(result.timezone).toBe("UTC");
    const u = new URL(String(f.mock.calls[0][0])); expect(u.searchParams.get("groupings")).toBe("app_id"); expect(u.searchParams.has("timezone")).toBe(false);
  });
  it("never invents totals from breakdowns or absent native rows", async () => {
    const rows = [{ app_id: appId, pid: "network-a", installs: 2, revenue: 5 }, { app_id: appId, pid: "network-b", installs: 3, revenue: 9 }];
    const r = await api(vi.fn(async () => Response.json(rows))).master({ ...query, groupings: ["pid"] }); expect(r.totals).toEqual({ installs: null, revenue: null });
    const empty = await api(vi.fn(async () => Response.json([]))).master(query); expect(empty.totals.installs).toBeNull(); expect(empty.partial).toBe(true);
  });
  it("marks missing requested fields, ambiguity and display truncation explicitly", async () => {
    const missing = await api(vi.fn(async () => Response.json([{ app_id: appId, installs: 3 }]))).master(query); expect(missing.partial).toBe(true); expect(missing.rows[0].revenue).toBeNull();
    const ambiguous = await api(vi.fn(async () => Response.json([{ app_id: appId, installs: 2, revenue: 1 }, { app_id: appId, installs: 3, revenue: 4 }]))).master(query); expect(ambiguous.partial).toBe(true); expect(ambiguous.totals.installs).toBeNull();
    const truncated = await api(vi.fn(async () => Response.json([{ app_id: appId, pid: "a", installs: 2, revenue: 1 }, { app_id: appId, pid: "b", installs: 3, revenue: 4 }]))).master({ ...query, groupings: ["pid"], limit: 1 }); expect(truncated.truncated).toBe(true); expect(truncated.totalRows).toBe(2);
  });
  it("rejects a successful response for another application", async () => { await expect(api(vi.fn(async () => Response.json([{ app_id: "another-app", installs: 2, revenue: 4 }]))).master(query)).rejects.toMatchObject({ status: 502 }); });
  it("discovers preferred currency/timezone instead of relabeling USD data", async () => {
    const f = vi.fn(async url => String(url).includes("/mng/apps") ? Response.json(inventory()) : Response.json([{ app_id: appId, installs: 2, revenue: 19.98 }]));
    const r = await api(f).master({ ...query, currency: "preferred", timezone: "preferred" }); expect(r.currency).toBe("EUR"); expect(r.timezone).toBe("Europe/Paris"); expect(r.measurement.currencyMode).toBe("preferred");
  });
  it("validates exact native event/cohort/retention metric IDs", () => {
    for (const k of ["activity_event_counter_qa_purchase", "event_counter_Purchase-✅", "retention_day_7", "cohort_day_90_total_revenue_per_user"]) expect(validAppsFlyerMetric(k)).toBe(true);
    for (const k of ["retention_day_31", "cohort_day_0_total_revenue_per_user", "installs,revenue", "unknown_kpi", "event_counter_"]) expect(validAppsFlyerMetric(k)).toBe(false);
  });
  it("refuses invalid calendar dates and overlong Master periods before fetch", async () => { const f = vi.fn(); for (const endDate of ["2026-02-30", "2026-11-01"]) await expect(api(f).master({ ...query, endDate })).rejects.toMatchObject({ status: 400 }); expect(f).not.toHaveBeenCalled(); });
  it("preserves nested cohort periods, native nulls and measurement settings", async () => {
    const results = [{ pid: "organic", users: 10, cost: null, ecpi: null, measures: [{ period: 0, sessions_count: 3, sessions_rate: null }, { period: 7, sessions_count: 1, sessions_rate: 10 }] }];
    const f = vi.fn(async () => Response.json({ results })); const r = await api(f).cohort({ appId, startDate: query.startDate, endDate: query.endDate, cohortType: "unified", kpi: "sessions", groupings: ["pid"], aggregationType: "on_day", periods: [0, 7] });
    expect(r).toMatchObject({ results, partial: false }); const body = JSON.parse(f.mock.calls[0][1].body); expect(body.filters.period).toEqual([0, 7]); expect(body.cohort_type).toBe("unified"); expect(f.mock.calls[0][1].method).toBe("POST");
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get("format")).toBe("json"); expect(f.mock.calls[0][1].headers.Accept).toBe("application/json");
  });
  it("does not allow partial on-day cohorts or SKAN reports for Android", async () => { const f = vi.fn(); await expect(api(f).cohort({ appId, startDate: query.startDate, endDate: query.endDate, cohortType: "unified", kpi: "sessions", groupings: ["pid"], aggregationType: "on_day", partialData: true })).rejects.toMatchObject({ status: 400 }); await expect(api(f).skan({ appId, startDate: query.startDate, endDate: query.endDate, kind: "performance" })).rejects.toMatchObject({ status: 400 }); expect(f).not.toHaveBeenCalled(); });
  it("maps SKAN version independently of API version and preserves arrival dates", async () => {
    const id = "id123456789", f = vi.fn(async () => new Response("date,count\n2026-10-01,3\n"));
    const r = await api(f, { allowedAppIds: [id] }).skan({ appId: id, startDate: query.startDate, endDate: query.endDate, kind: "postbacks", skanVersion: "3" }); expect(r.dateType).toBe("arrival"); expect(String(f.mock.calls[0][0])).toContain("/skadnetworks-postbacks/v2/data/app/id123456789");
  });
});

describe("AppsFlyer Master columns from owned live responses", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/appsflyer/master-2026-10-14.json", import.meta.url), "utf8"));
  it("reconciles real display headers to requested native IDs and keeps their provenance", async () => {
    const f = vi.fn(async url => String(url).includes("/mng/apps") ? Response.json(inventory()) : Response.json(fixture.ltv));
    const r = await api(f).master({ ...query, currency: "preferred", kpis: ["installs", "revenue", "event_counter_qa_registration", "event_counter_qa_purchase"] });
    expect(r.partial).toBe(false); expect(r.currency).toBe("EUR"); expect(r.totalsSource).toBe("native_app_grouping");
    expect(r.totals).toEqual({ installs: 1, revenue: 19.98, event_counter_qa_registration: 1, event_counter_qa_purchase: 2 });
    expect(r.measurement.nativeColumns).toMatchObject({ app_id: "App ID", revenue: "Revenue", event_counter_qa_purchase: "Event Counter - qa_purchase" });
  });
  it("preserves real Activity groupings, event metrics and preferred money units", async () => {
    const f = vi.fn(async url => String(url).includes("/mng/apps") ? Response.json(inventory()) : Response.json(fixture.activity));
    const kpis = ["activity_average_dau", "activity_average_mau", "activity_average_dau_mau_rate", "activity_average_arpdau", "activity_sessions", "activity_revenue", "activity_event_counter_qa_purchase", "activity_sales_in_usd_qa_purchase", "activity_average_unique_users_qa_purchase"];
    const r = await api(f).master({ ...query, currency: "preferred", groupings: [...APPSFLYER_GROUPINGS], kpis });
    expect(r.partial).toBe(false); expect(r.currency).toBe("EUR");
    expect(r.rows[0]).toMatchObject({ app_id: appId, pid: "Organic", af_prt: "None", geo: "FR", install_time: "2026-10-14", is_primary: "true", activity_sessions: 1, activity_revenue: 19.98, activity_average_dau: 1, activity_average_arpdau: 19.98, activity_event_counter_qa_purchase: 2, activity_sales_in_usd_qa_purchase: 19.98, activity_average_unique_users_qa_purchase: 1 });
    expect(Object.values(r.totals).every(v => v === null)).toBe(true);
  });
  it("retains real LTV metrics and separate primary-attribution rows without summing them", async () => {
    const f = vi.fn(async url => String(url).includes("/mng/apps") ? Response.json(inventory()) : Response.json(fixture.ltvBreakdown));
    const kpis = [...APPSFLYER_MASTER_METRICS.slice(0, 14), "event_counter_qa_purchase", "unique_users_qa_purchase", "sales_in_usd_qa_purchase"];
    const r = await api(f).master({ ...query, currency: "preferred", groupings: [...APPSFLYER_GROUPINGS], kpis });
    expect(r.partial).toBe(false); expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ app_id: appId, is_primary: "true", installs: 0, revenue: 19.98, cost: 0, sessions: 1, event_counter_qa_purchase: 2, unique_users_qa_purchase: 1, sales_in_usd_qa_purchase: 19.98 });
    expect(r.rows[1]).toMatchObject({ app_id: appId, is_primary: "None", installs: 1, revenue: 0 });
    expect(Object.values(r.totals).every(v => v === null)).toBe(true);
  });
  it("keeps event names case-sensitive when resolving display headers", async () => {
    const f = vi.fn(async () => Response.json([{ "App ID": appId, "Event Counter - Purchase": "4", "Event Counter - purchase": "2" }]));
    const r = await api(f).master({ ...query, kpis: ["event_counter_Purchase", "event_counter_purchase"] });
    expect(r.totals).toEqual({ event_counter_Purchase: 4, event_counter_purchase: 2 });
  });
  it("rejects foreign apps returned under native display headers", async () => {
    const f = vi.fn(async () => Response.json([{ "App ID": "another-app", Installs: "1", Revenue: "19.98" }]));
    await expect(api(f).master(query)).rejects.toThrow("outside the selected application");
  });
  it.each([
    { "App ID": "another-app", app_id: appId, installs: "1", revenue: "19.98" },
    { app_id: appId, Installs: "1", Revenue: "19.98", revenue: "999" },
  ])("rejects competing columns instead of overwriting identity or money", async row => {
    await expect(api(vi.fn(async () => Response.json([row]))).master(query)).rejects.toThrow("ambiguous Master columns");
  });
  it("leaves unrecognized money columns unavailable instead of guessing", async () => {
    const r = await api(vi.fn(async () => Response.json([{ "App ID": appId, Installs: "1", "Different revenue definition": "19.98" }]))).master(query);
    expect(r.partial).toBe(true); expect(r.rows[0].revenue).toBeNull(); expect(r.totals.revenue).toBeNull();
  });
});

describe("AppsFlyer MCP tools (synthetic)", () => {
  it("registers all reporting readers and refuses absent hosted scope", () => { expect(tools()).toHaveLength(13); expect(() => registerAppsFlyerReads({ tool: () => {} }, { accessToken: token } as never)).toThrow("selected applications"); });
  it("reads the native Master update marker without exposing unselected app data", async () => {
    const f = vi.fn(async () => new Response("2026-10-13")); const client = api(f);
    expect(await client.freshness(appId)).toMatchObject({ appId, lastUpdate: "2026-10-13" });
    await expect(client.freshness("foreign-app")).rejects.toMatchObject({ status: 403 }); expect(f).toHaveBeenCalledTimes(1);
  });
  it("discovers only observed event names, retaining exact native headers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('Media Source,qa_purchase (Event Counter),qa_purchase (Unique Users),qa_registration (Event Counter)\norganic,2,1,1\n')));
    const events = data(await tools().find(t => t.name === "appsflyer_list_events")!.handler({ appId, startDate: query.startDate, endDate: query.endDate }));
    expect(events.events.map((e: { name: string }) => e.name)).toEqual(["qa_purchase", "qa_registration"]); expect(events.events[0].activityCountMetric).toBe("activity_event_counter_qa_purchase"); expect(events.source).toBe("native_aggregate_report_columns");
  });
  it("compares independent provider totals and leaves a zero baseline undefined", async () => {
    vi.stubGlobal("fetch", vi.fn(async url => { const u = new URL(String(url)); const current = u.searchParams.get("from") === query.startDate; return Response.json([{ app_id: appId, installs: current ? 12 : 0, revenue: current ? 24 : 8 }]); }));
    const r = data(await tools().find(t => t.name === "appsflyer_compare_periods")!.handler(query)); expect(r.changes.installs.absolute).toBe(12); expect(r.changes.installs.relativePercent).toBeNull(); expect(r.changes.revenue.relativePercent).toBe(200); expect(r.previousReport.dateRange).toEqual({ start: "2026-09-24", end: "2026-09-30" });
  });
  it("rejects mixed-length periods before any provider call", async () => { const f = vi.fn(); vi.stubGlobal("fetch", f); await expect(tools().find(t => t.name === "appsflyer_compare_periods")!.handler({ ...query, comparison: { startDate: "2026-09-01", endDate: "2026-09-10" } })).rejects.toThrow("equal-length"); expect(f).not.toHaveBeenCalled(); });
});
