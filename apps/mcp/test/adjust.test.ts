import { afterEach, describe, expect, it, vi } from "vitest";
import { AdjustClient, AdjustError, type AdjustReportQuery } from "@get-mcp-ads/db/adjust";
import { registerAdjustReads } from "../src/sources/adjust/tools";
import type { CollectedTool } from "../src/registry";

const token = "adjust-test-secret-never-return";
const query: AdjustReportQuery = { appToken: "pilot-app", startDate: "2026-10-01", endDate: "2026-10-07", dimensions: ["day", "network"], metrics: ["installs", "purchase", "roas"] };
const payload = () => ({
  rows: [
    { app_token: "pilot-app", day: "2026-10-01", network: "Network A", installs: "4", purchase: "2", roas: "0.4" },
    { app_token: "pilot-app", day: "2026-10-02", network: "Network A", installs: "8", purchase: "3", roas: "0.8" },
  ],
  totals: { installs: 12, purchase: 5, roas: 0.7 }, warnings: [], pagination: null,
});
function client(fetcher: ReturnType<typeof vi.fn>, options: Record<string, unknown> = {}) {
  return new AdjustClient(token, { fetcher, allowedAppTokens: ["pilot-app"], environment: "sandbox", sleep: async () => {}, ...options });
}
function tools(apps = ["pilot-app"]) {
  const entries: CollectedTool[] = [];
  registerAdjustReads({ tool: (name, description, shape, handler) => entries.push({ name, description, shape, handler }) }, { accessToken: token, allowedAppTokens: apps, environment: "sandbox" });
  return entries;
}
const data = (result: unknown) => JSON.parse((result as { content: { text: string }[] }).content[0].text);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Adjust application and environment isolation", () => {
  it("preserves the global receiver required by the Workers fetch transport", async () => {
    const fetcher = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError("Illegal invocation: function called with incorrect this reference.");
      return Promise.resolve(Response.json({ apps: [{ id: "pilot-app", name: "Pilot app" }] }));
    });
    vi.stubGlobal("fetch", fetcher);
    const api = new AdjustClient(token, { allowedAppTokens: ["pilot-app"], environment: "sandbox" });
    await expect(api.apps()).resolves.toEqual([{ id: "pilot-app", name: "Pilot app" }]);
  });
  it("refuses an unselected application before any provider call", async () => {
    const fetcher = vi.fn();
    await expect(client(fetcher).report({ ...query, appToken: "other-client" })).rejects.toMatchObject({ status: 403 });
    await expect(client(fetcher).events("other-client")).rejects.toMatchObject({ status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not normalize opaque application IDs or allow lists in an ID", async () => {
    const fetcher = vi.fn();
    await expect(client(fetcher).report({ ...query, appToken: "pilotapp" })).rejects.toMatchObject({ status: 403 });
    await expect(client(fetcher).report({ ...query, appToken: "pilot-app,other-client" })).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("snapshots scopes so later configuration mutations cannot expand or switch access", async () => {
    const fetcher = vi.fn();
    const options = { fetcher, allowedAppTokens: ["pilot-app"], environment: "sandbox" as "sandbox" | "production" };
    const api = new AdjustClient(token, options);
    options.allowedAppTokens.push("other-client"); options.environment = "production";
    await expect(api.report({ ...query, appToken: "other-client" })).rejects.toMatchObject({ status: 403 });
    await expect(api.report({ ...query, environment: "production" })).rejects.toMatchObject({ status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("refuses production requests through a sandbox connection", async () => {
    const fetcher = vi.fn();
    await expect(client(fetcher).report({ ...query, environment: "production" })).rejects.toMatchObject({ status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("refuses accidentally pasted API credentials in event searches and report filters", async () => {
    const fetcher = vi.fn();
    await expect(client(fetcher).events("pilot-app", token)).rejects.toMatchObject({ status: 400 });
    await expect(client(fetcher).report({ ...query, filters: [{ field: "campaign_network", operator: "contains", value: token }] })).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("withholds a report when the provider returns another application's row", async () => {
    const response = payload(); response.rows[1].app_token = "other-client";
    const fetcher = vi.fn().mockResolvedValue(Response.json(response));
    await expect(client(fetcher).report(query)).rejects.toMatchObject({ status: 502 });
  });
  it("returns no inventory and makes no call when nothing is selected", async () => {
    const fetcher = vi.fn();
    expect(await client(fetcher, { allowedAppTokens: [] }).apps()).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("limits discovered applications to the exact selected IDs", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ apps: [{ id: "pilot-app", name: "Pilot" }, { id: "other-client", name: "Private customer" }] }));
    expect(await client(fetcher).apps()).toEqual([{ id: "pilot-app", name: "Pilot" }]);
    expect(String(fetcher.mock.calls[0][0])).toContain("required_filters=apps");
  });
  it("redacts other application IDs and event tokens from shared event definitions", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json([
      { id: "purchase", name: "Purchase", section: "Revenue", formatting: "money", app_token: ["pilot-app", "other-client"], tokens: ["own-sdk-token", "hidden-sdk-token"], app_token_x_event_tokens_mapping: { "pilot-app": ["own-sdk-token"], "other-client": ["hidden-sdk-token"] } },
      { id: "private_event", name: "Private event", app_token: ["other-client"] },
    ]));
    const events = await client(fetcher).events("pilot-app", "purchase");
    expect(events).toEqual([{ id: "purchase", name: "Purchase", section: "Revenue", formatting: "money", app_token: ["pilot-app"], tokens: ["own-sdk-token"], is_skad_event: false, activityMetric: "purchase_events" }]);
    expect(JSON.stringify(events)).not.toMatch(/other-client|hidden-sdk-token|private_event/);
    const url = new URL(fetcher.mock.calls[0][0]);
    expect(url.searchParams.get("app_token__in")).toBe("pilot-app");
    expect(url.searchParams.get("tokens_mapping")).toBe("true");
    expect(url.searchParams.get("events__contains")).toBe("purchase");
  });
  it("does not expose global SDK tokens when per-app mapping is absent", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json([{ id: "purchase", name: "Purchase", app_token: ["pilot-app"], tokens: ["uncertain-token"] }]));
    expect((await client(fetcher).events("pilot-app"))[0].tokens).toEqual([]);
  });
  it("keeps the native general revenue entry rather than rejecting an authenticated event catalog", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json([
      { id: "general revenue", name: "General Revenue", app_token: ["pilot-app"], app_token_x_event_tokens_mapping: { "pilot-app": ["0"] } },
      { id: "qa_purchase", name: "qa_purchase", app_token: ["pilot-app"], app_token_x_event_tokens_mapping: { "pilot-app": ["buy123"] } },
    ]));
    expect((await client(fetcher).events("pilot-app")).map(event => ({ id: event.id, activityMetric: event.activityMetric }))).toEqual([
      { id: "general revenue", activityMetric: null }, { id: "qa_purchase", activityMetric: "qa_purchase_events" },
    ]);
  });
  it("requires a selected-app list and environment in the hosted tool configuration", () => {
    expect(() => registerAdjustReads({ tool() {} }, { accessToken: token } as never)).toThrow("explicit selected applications");
  });
});

describe("Adjust report semantics", () => {
  it("keeps iOS and Android at a distinct grain while retaining native cross-OS totals", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ rows: [
      { app_token: "pilot-app", day: "2026-10-01", os_name: "ios", installs: "1" },
      { app_token: "pilot-app", day: "2026-10-01", os_name: "android", installs: "2" },
    ], totals: { installs: 3 }, warnings: [] }));
    const result = await client(fetcher).report({ ...query, dimensions: ["os_name", "day"], metrics: ["installs"], osNames: ["ios", "android"], iapRevenueMode: "GROSS_70" });
    expect(result.rows.map(row => row.os_name)).toEqual(["ios", "android"]);
    expect(result).toMatchObject({ totals: { installs: 3 }, partial: false, osNames: ["ios", "android"], attribution: { iapRevenueMode: "GROSS_70" } });
    const params = new URL(fetcher.mock.calls[0][0]).searchParams;
    expect(params.get("os_names")).toBe("ios,android"); expect(params.get("iap_revenue_mode")).toBe("GROSS_70");
  });
  it.each([{ osNames: [] }, { osNames: ["ios,android"] }, { osNames: ["not-an-os"] }])("refuses invalid OS filters before an API read: $osNames", async ({ osNames }) => {
    const fetcher = vi.fn();
    await expect(client(fetcher).report({ ...query, osNames } as AdjustReportQuery)).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("uses only GET on the official endpoint, with encoded parameters and explicit measurement options", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(payload()));
    const report = await client(fetcher).report({ ...query, currency: "EUR", utcOffset: "+01:00", attributionSource: "first", attributionTypes: ["click"], reattributed: "false", adSpendMode: "mixed" });
    const [url, init] = fetcher.mock.calls[0]; const params = new URL(url).searchParams;
    expect(new URL(url).origin).toBe("https://automate.adjust.com");
    expect(init).toMatchObject({ method: "GET", redirect: "manual", cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
    expect(String(url)).not.toContain(token);
    expect(params.get("sandbox")).toBe("true"); expect(params.get("app_token__in")).toBe("pilot-app");
    expect(params.get("dimensions")).toBe("app_token,day,network"); expect(params.get("utc_offset")).toBe("+01:00");
    expect(params.get("currency")).toBe("EUR"); expect(params.get("attribution_source")).toBe("first");
    expect(params.get("attribution_types")).toBe("click"); expect(params.get("reattributed")).toBe("false");
    expect(params.get("ad_spend_mode")).toBe("mixed"); expect(params.has("limit")).toBe(false); expect(params.has("page")).toBe(false);
    expect(report.attribution).toMatchObject({ source: "first", types: ["click"], reattributed: "false", adSpendMode: "mixed" });
    expect(report.rows[0]).toMatchObject({ installs: 4, purchase: 2, roas: 0.4 });
    expect(report.totals.roas).toBe(0.7); expect(report.partial).toBe(false);
  });
  it("keeps production data explicit when no test environment is configured", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(payload()));
    expect((await client(fetcher, { environment: "production" }).report(query)).environment).toBe("production");
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get("sandbox")).toBe("false");
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.has("attribution_types")).toBe(false);
  });
  it("preserves native totals when only a bounded set of rows is displayed", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(payload()));
    const report = await client(fetcher).report({ ...query, limit: 1 });
    expect(report).toMatchObject({ rows: [{ installs: 4 }], totals: { installs: 12, roas: 0.7 }, totalRows: 2, partial: true, truncated: true });
  });
  it("does not sum breakdown rows to reconstruct missing totals or turn missing values into zero", async () => {
    const response = payload(); response.rows[0].purchase = ""; response.rows[1].purchase = "NaN"; response.totals = { installs: 12 } as typeof response.totals;
    const fetcher = vi.fn().mockResolvedValue(Response.json(response));
    const report = await client(fetcher).report(query);
    expect(report.rows.map(row => row.purchase)).toEqual([null, null]);
    expect(report.totals).toEqual({ installs: 12, purchase: null, roas: null }); expect(report.partial).toBe(true);
  });
  it("does not accept hexadecimal text as a native decimal metric", async () => {
    const response = payload(); response.rows[0].installs = "0x10";
    const fetcher = vi.fn().mockResolvedValue(Response.json(response));
    const report = await client(fetcher).report(query);
    expect(report.rows[0].installs).toBeNull(); expect(report.partial).toBe(true);
  });
  it("marks duplicate breakdown identities partial while preserving the native total", async () => {
    const response = payload(); response.rows[1].day = response.rows[0].day;
    const fetcher = vi.fn().mockResolvedValue(Response.json(response));
    const report = await client(fetcher).report(query);
    expect(report.partial).toBe(true); expect(report.totals.installs).toBe(12); expect(report.rows).toHaveLength(2);
  });
  it("marks unknown provider pagination incomplete without fabricating a cursor", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...payload(), pagination: { next: "not-a-verified-contract" } }));
    const report = await client(fetcher).report(query);
    expect(report.partial).toBe(true); expect(report.warnings.join(" ")).toContain("extraction is incomplete"); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("retains provider warnings while redacting credentials", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...payload(), warnings: [`Token ${token} has limited rights.`, "Bearer another-secret", { debug: token }] }));
    const report = await client(fetcher).report(query);
    expect(JSON.stringify(report)).not.toMatch(/adjust-test-secret-never-return|another-secret/);
    expect(report.partial).toBe(true); expect(report.warnings.join(" ")).toContain("limited rights");
  });
  it("does not misrepresent zeroes in mature cohort mode", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(payload()));
    const report = await client(fetcher).report({ ...query, cohortMaturity: "mature" });
    expect(report.warnings.join(" ")).toContain("immature cohorts");
  });
  it("refuses singular active-user names with the native slug, before any provider call", async () => {
    const fetcher = vi.fn();
    await expect(client(fetcher).report({ ...query, metrics: ["installs", "DAU", "mau"] })).rejects.toThrow("Adjust names active users daus, maus, not DAU, mau.");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("reads active users and says their wide rows and totals are averages, without marking the report partial", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ rows: [{ app_token: "pilot-app", month: "2026-10-01", installs: 2, daus: 0.0968, maus: 1.2903 }], totals: { installs: 2, daus: 0.0968, maus: 1.2903 }, warnings: [] }));
    const report = await client(fetcher).report({ ...query, dimensions: ["month"], metrics: ["installs", "daus", "maus"] });
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.get("metrics")).toBe("installs,daus,maus");
    expect(report.totals).toEqual({ installs: 2, daus: 0.0968, maus: 1.2903 });
    expect(report.warnings.join(" ")).toContain("not unique users"); expect(report.partial).toBe(false);
  });
  it("handles HTTP 204 as empty data, without inventing zero totals", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const report = await client(fetcher).report(query);
    expect(report.rows).toEqual([]); expect(report.totals).toEqual({ installs: null, purchase: null, roas: null });
    expect(report.partial).toBe(false);
  });
  it.each([
    { startDate: "2026-02-30" }, { startDate: "2026-10-10", endDate: "2026-10-01" },
    { metrics: [] }, { dimensions: [] }, { dimensions: ["unverified_dimension"] },
    { metrics: ["installs&app_token__in=another-app"] }, { utcOffset: "+14:01" },
    { metrics: ["app_token"] }, { filters: [{ field: "installs", operator: "gt", value: " " }] },
    { utcOffset: "Europe/Paris" }, { currency: "eur" }, { limit: 0 },
    { filters: [{ field: "app_token", operator: "in", value: ["other-client"] }] },
    { filters: [{ field: "country_code", operator: "in", value: ["US,FR"] }] },
    { filters: [{ field: "installs", operator: "contains", value: "1" }] },
    { filters: [{ field: "installs", operator: "gt", value: "NaN" }] },
    { filters: [{ field: "country_code", operator: "in", value: ["US"] }, { field: "country_code", operator: "in", value: ["FR"] }] },
  ])("rejects invalid or scope-changing query parameters before sending a request: %j", async invalid => {
    const fetcher = vi.fn();
    await expect(client(fetcher).report({ ...query, ...invalid } as AdjustReportQuery)).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("translates safe exact and numeric filters without altering the app restriction", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(payload()));
    await client(fetcher).report({ ...query, filters: [{ field: "country_code", operator: "eq", value: "FR" }, { field: "installs", operator: "gte", value: 2 }] });
    const params = new URL(fetcher.mock.calls[0][0]).searchParams;
    expect(params.get("country_code__in")).toBe("FR"); expect(params.get("installs__gte")).toBe("2"); expect(params.get("app_token__in")).toBe("pilot-app");
  });
});

describe("Adjust credential and transport failures", () => {
  it.each([{ error: token }, { errors: [token] }, { success: false }, { failed: true }, { error_code: "request_error", error_desc: token }])("withholds apparent data when HTTP 200 contains an explicit failure: %j", async failure => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ...payload(), ...failure }));
    const error = await client(fetcher).report(query).catch(error => error);
    expect(error).toBeInstanceOf(AdjustError); expect(error.status).toBe(502);
    expect(error.message).not.toContain(token); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("refuses header injection and empty credentials", () => {
    expect(() => new AdjustClient("" )).toThrow(AdjustError); expect(() => new AdjustClient("token\r\nInjected: yes")).toThrow(AdjustError);
  });
  it.each([401, 403, 400, 404])("does not retry HTTP %i or echo its body", async status => {
    const fetcher = vi.fn().mockResolvedValue(new Response(`provider echoes ${token}`, { status }));
    const error = await client(fetcher).report(query).catch(error => error);
    expect(error.status).toBe(status); expect(error.message).not.toContain(token); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("refuses all redirects, including to the same origin", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: `https://automate.adjust.com/other?token=${token}` } }));
    const error = await client(fetcher).report(query).catch(error => error);
    expect(error.status).toBe(302); expect(error.message).not.toContain(token); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("retries only bounded transient reads and honors short Retry-After", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "1" } })).mockResolvedValueOnce(Response.json(payload()));
    const sleep = vi.fn().mockResolvedValue(undefined);
    expect((await client(fetcher, { sleep }).report(query)).totals.installs).toBe(12);
    expect(fetcher).toHaveBeenCalledTimes(2); expect(sleep).toHaveBeenCalledWith(1000);
  });
  it("returns long provider delays to the caller without sleeping or repeated requests", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "60" } }));
    const sleep = vi.fn();
    await expect(client(fetcher, { sleep }).report(query)).rejects.toMatchObject({ status: 429, retryAfterSeconds: 60 });
    expect(fetcher).toHaveBeenCalledTimes(1); expect(sleep).not.toHaveBeenCalled();
  });
  it("stops after three transient failures", async () => {
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(new Response(null, { status: 503 })));
    await expect(client(fetcher).report(query)).rejects.toMatchObject({ status: 503 }); expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("does not leak credentials from thrown network errors", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error(`failed request includes ${token}`));
    const error = await client(fetcher).report(query).catch(error => error);
    expect(error.status).toBe(0); expect(error.message).not.toContain(token);
  });
  it("redacts a reflected credential from report dimensions and inventory labels", async () => {
    const response = payload(); response.rows[0].network = token;
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(response)).mockResolvedValueOnce(Response.json({ apps: [{ id: "pilot-app", name: `App ${token}` }] }));
    const api = client(fetcher);
    expect(JSON.stringify(await api.report(query))).not.toContain(token);
    expect(JSON.stringify(await api.apps())).not.toContain(token);
  });
  it("bounds large and interrupted response bodies instead of returning incomplete data", async () => {
    const large = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(21 * 1024 * 1024)); controller.close(); } });
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(large)).mockResolvedValueOnce(new Response(new ReadableStream({ start(controller) { controller.error(new Error(token)); } })));
    await expect(client(fetcher).report(query)).rejects.toMatchObject({ status: 413 });
    const error = await client(fetcher).report(query).catch(error => error);
    expect(error.status).toBe(502); expect(error.message).not.toContain(token);
  });
  it.each(["not-json", JSON.stringify({ rows: [], totals: null }), JSON.stringify({ rows: false, totals: {} })])("rejects invalid provider reports: %s", async body => {
    const fetcher = vi.fn().mockResolvedValue(new Response(body));
    await expect(client(fetcher).report(query)).rejects.toMatchObject({ status: 502 });
  });
});

describe("Adjust native MCP contract before release", () => {
  it("registers the registered reads without provider calls and keeps per-connection scopes separate", () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(tools().map(entry => entry.name)).toEqual(["adjust_list_apps", "adjust_list_events", "adjust_get_catalog", "adjust_run_report", "adjust_compare_periods"]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects an arbitrary URL, sandbox override or foreign app through the native schema", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const tool = tools().find(entry => entry.name === "adjust_run_report")!;
    await expect(tool.handler({ ...query, baseUrl: "https://evil.example" })).rejects.toThrow();
    await expect(tool.handler({ ...query, environment: "production" })).rejects.toThrow();
    await expect(tool.handler({ ...query, appToken: "other-client" })).rejects.toMatchObject({ status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("runs a defaulted read and returns the same measurement evidence in text", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ rows: [{ app_token: "pilot-app", installs: "1", clicks: "2", impressions: "3" }], totals: { installs: 1, clicks: 2, impressions: 3 }, warnings: [] })); vi.stubGlobal("fetch", fetcher);
    const result = data(await tools().find(entry => entry.name === "adjust_run_report")!.handler({ appToken: "pilot-app", startDate: "2026-10-01", endDate: "2026-10-07" }));
    expect(result).toMatchObject({ environment: "sandbox", metrics: ["installs", "clicks", "impressions"], attribution: { source: "dynamic" }, totals: { installs: 1 } });
  });
  it("never lets a second workspace use the first workspace's app", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const first = tools(["pilot-app"]), second = tools(["second-app"]);
    await expect(second.find(entry => entry.name === "adjust_get_catalog")!.handler({ appToken: "pilot-app" })).rejects.toMatchObject({ status: 403 });
    await expect(first.find(entry => entry.name === "adjust_list_events")!.handler({ appToken: "second-app" })).rejects.toMatchObject({ status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
