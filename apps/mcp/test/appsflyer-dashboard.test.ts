import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { AppsFlyerDashboardClient, APPSFLYER_DASHBOARD_TOOL, APPSFLYER_MCP_ENDPOINT, type AppsFlyerDashboardQuery } from "@get-mcp-ads/db/appsflyer-mcp";
import { AppsFlyerError } from "@get-mcp-ads/db/appsflyer";
import { configFor } from "../src/credentials";
import { encryptToken } from "@get-mcp-ads/db/crypto";
import { registerAppsFlyerReads } from "../src/sources/appsflyer/tools";
const fixture = JSON.parse(readFileSync(new URL("./fixtures/appsflyer/owned-android-native-mcp-2026-10-14.json", import.meta.url), "utf8")) as Record<string, string>;
const app = "com.example.app", token = "synthetic-native-mcp-secret";
const query: AppsFlyerDashboardQuery = { appId: app, startDate: "2026-10-14", endDate: "2026-10-14", metrics: [{ metricName: "Installs" }, { metricName: "Revenue", period: "ltv", aggregationType: "cumulative" }] };
const json = (csv: string, meta: object) => `## Data: ${csv}\n; ## Metadata: ${JSON.stringify({ currency: "USD", timezone: "UTC", ...meta })}`;
function provider(raw = fixture.ltv_totals, options: { sse?: boolean; readOnly?: boolean; session?: boolean; isError?: boolean } = {}) {
  return vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(APPSFLYER_MCP_ENDPOINT); expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${token}`);
    if (init.method === "DELETE") return new Response(null, { status: 200 });
    const request = JSON.parse(String(init.body));
    if (request.method === "notifications/initialized") return new Response(null, { status: 202 });
    const result = request.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Owned synthetic provider", version: "1" } }
      : request.method === "tools/list" ? { tools: [{ name: APPSFLYER_DASHBOARD_TOOL, annotations: { readOnlyHint: options.readOnly !== false } }] }
      : { content: [{ type: "text", text: raw }], structuredContent: { result: raw }, isError: !!options.isError };
    const envelope = JSON.stringify({ jsonrpc: "2.0", id: request.id, result });
    const headers = options.session && request.method === "initialize" ? { "mcp-session-id": "synthetic-session" } : {};
    if (!options.sse) return new Response(envelope, { headers: { ...headers, "Content-Type": "application/json" } });
    const text = `: keepalive\r\n\r\nevent: message\r\ndata: ${envelope}\r\n\r\n`;
    const bytes = new TextEncoder().encode(text);
    return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7)); controller.close(); } }), { headers: { ...headers, "Content-Type": "text/event-stream" } });
  });
}
const client = (fetcher: typeof fetch) => new AppsFlyerDashboardClient(token, { allowedAppIds: [app], fetcher });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("Native AppsFlyer dashboard reporting", () => {
  it("reads the owned real CSV by column name, preserving native USD and provider-added columns", async () => {
    const fetcher = provider(), report = await client(fetcher as unknown as typeof fetch).report(query);
    expect(report).toMatchObject({ partial: false, truncated: false, currency: "USD", timezone: "UTC", totalsSource: "native_app_grouping", totals: { "Installs appsflyer": 1, "Revenue days ltv cumulative appsflyer": 22.392325193046943 } });
    expect(report.rows[0]["Sessions days ltv cumulative appsflyer"]).toBeNull();
    const sent = JSON.parse(String(fetcher.mock.calls[3][1].body));
    expect(sent.params).toMatchObject({ name: APPSFLYER_DASHBOARD_TOOL, arguments: { query: { app_ids: [app], groupings: ["App"], row_count: 300, sort_by_metrics: [] } } });
    expect(sent.params.arguments.query).not.toHaveProperty("currency");
  });
  it("handles fragmented CRLF SSE and sends the negotiated protocol and session headers", async () => {
    const fetcher = provider(fixture.ltv_totals, { sse: true, session: true }), api = client(fetcher as unknown as typeof fetch);
    expect((await api.report(query)).totals["Installs appsflyer"]).toBe(1);
    expect(new Headers(fetcher.mock.calls[3][1].headers).get("Mcp-Session-Id")).toBe("synthetic-session");
    expect(new Headers(fetcher.mock.calls[3][1].headers).get("MCP-Protocol-Version")).toBe("2025-06-18");
    await api.close(); expect(fetcher.mock.calls.at(-1)?.[1].method).toBe("DELETE");
  });
  it.each(["initialize", "tools/list", "tools/call"])("recovers one transient gateway error during %s without changing the request or destination", async method => {
    const normal = provider(), failed: RequestInit[] = [];
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      if (request.method === method && !failed.length) { failed.push(init); return new Response("Bad Gateway", { status: 502 }); }
      return normal(url, init);
    });
    const report = await client(fetcher as unknown as typeof fetch).report(query);
    expect(report.totals["Installs appsflyer"]).toBe(1);
    const attempts = fetcher.mock.calls.filter(([, init]) => JSON.parse(String(init.body)).method === method);
    expect(attempts).toHaveLength(2); expect(attempts[1][1].body).toBe(failed[0].body);
    expect(attempts.every(([url]) => url === APPSFLYER_MCP_ENDPOINT)).toBe(true);
  });
  it("bounds gateway retries and honors a long Retry-After without replaying the read", async () => {
    const failed = vi.fn(async () => new Response("Bad Gateway", { status: 502 }));
    await expect(client(failed).report(query)).rejects.toBeInstanceOf(AppsFlyerError);
    expect(failed).toHaveBeenCalledTimes(2);
    const held = vi.fn(async () => new Response("Unavailable", { status: 503, headers: { "Retry-After": "60" } }));
    await expect(client(held).report(query)).rejects.toMatchObject({ status: 503, retryAfterSeconds: 60 });
    expect(held).toHaveBeenCalledTimes(1);
  });
  it.each([{ delay: 38000, setupDelay: 0, succeeds: true }, { delay: 56000, setupDelay: 0, succeeds: false }, { delay: 38000, setupDelay: 20000, succeeds: false }])("bounds setup and reporting together ($setupDelay ms setup, $delay ms report)", async ({ delay, setupDelay, succeeds }) => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
      return controller.signal;
    });
    const normal = provider();
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      if (request.method === "initialize" && setupDelay) await new Promise(resolve => setTimeout(resolve, setupDelay));
      if (request.method !== "tools/call") return normal(url, init);
      return new Response(new ReadableStream({ start(controller) {
        const timer = setTimeout(() => {
          const result = { content: [{ type: "text", text: fixture.ltv_totals }], structuredContent: { result: fixture.ltv_totals } };
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ jsonrpc: "2.0", id: request.id, result })}\n\n`)); controller.close();
        }, delay);
        init.signal?.addEventListener("abort", () => { clearTimeout(timer); controller.error(init.signal?.reason); }, { once: true });
      } }), { headers: { "Content-Type": "text/event-stream" } });
    });
    const outcome = client(fetcher as unknown as typeof fetch).report(query).then(report => ({ report, error: null }), error => ({ report: null, error }));
    await vi.advanceTimersByTimeAsync(60000);
    const result = await outcome;
    if (succeeds) { expect(result.error).toBeNull(); expect(result.report?.totals["Installs appsflyer"]).toBe(1); }
    else { expect(result.report).toBeNull(); expect(result.error).toBeInstanceOf(AppsFlyerError); }
    expect(fetcher.mock.calls.filter(([, init]) => JSON.parse(String(init.body)).method === "tools/call")).toHaveLength(1);
  });
  it.each([401, 403, 404, 429])("does not replay authentication, permission or quota errors (%s)", async status => {
    const fetcher = vi.fn(async () => new Response(null, { status }));
    await expect(client(fetcher).report(query)).rejects.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("retains J0 partial flags and event filters even when non-empty values are present", async () => {
    const d0 = await client(provider(fixture.cohort_day_zero) as unknown as typeof fetch).report({ ...query, metrics: [{ metricName: "Revenue", period: "0", aggregationType: "cumulative" }] });
    expect(d0.partial).toBe(true); expect(d0.metrics[0]).toMatchObject({ partial: true, unavailable: false, unit: "currency" });
    const purchase = await client(provider(fixture.purchase_ltv) as unknown as typeof fetch).report({ ...query, inAppEvent: "qa_purchase", metrics: [{ metricName: "Count", period: "ltv", aggregationType: "cumulative" }] });
    expect(purchase.totals["Count days ltv cumulative appsflyer"]).toBe(2); expect(purchase.metrics[0].filters).toEqual({ "event-name": ["qa_purchase"] });
  });
  it("does not turn an empty native session cell into zero or complete data", async () => {
    const report = await client(provider() as unknown as typeof fetch).report({ ...query, metrics: [{ metricName: "Sessions", period: "ltv", aggregationType: "cumulative" }] });
    expect(report.partial).toBe(true); expect(report.totals["Sessions days ltv cumulative appsflyer"]).toBeNull(); expect(report.metrics[0].unavailable).toBe(true);
  });
  it("returns an empty period as unavailable metrics, never as a verified zero", async () => {
    const raw = `## Data: ; ## Metadata: {"timezone": "UTC", "currency": "USD", "Installs_appsflyer": {"partial-data?": false, "filters": {}}}`;
    const report = await client(provider(raw) as unknown as typeof fetch).report({ ...query, metrics: [{ metricName: "Installs" }] });
    expect(report).toMatchObject({ rows: [], columns: [], partial: true, truncated: false, currency: "USD", timezone: "UTC", totalsSource: "unavailable", totals: { "Installs appsflyer": null } });
    expect(report.metrics[0].unavailable).toBe(true);
    expect(report.warnings).toContain("No rows for this period; an empty dashboard result is not a verified zero.");
  });
  it("withholds failed metric totals and rejects a global measurement error", async () => {
    const raw = json(`App,Installs appsflyer\n${app},1`, { Installs_appsflyer: { "partial-data?": false, error: "Metric unavailable" } });
    const report = await client(provider(raw) as unknown as typeof fetch).report({ ...query, metrics: [{ metricName: "Installs" }] });
    expect(report.partial).toBe(true); expect(report.totals["Installs appsflyer"]).toBeNull();
    await expect(client(provider(json(`App,Installs appsflyer\n${app},1`, { error: "failed" })) as unknown as typeof fetch).report(query)).rejects.toThrow("failed dashboard measurement");
  });
  it("keeps percentage values as fractions without multiplying the native CSV", async () => {
    const raw = json(`App,Retention rate days 0 on-period appsflyer\n${app},0.5`, { Retention_rate_days_0_on_period_appsflyer: { "partial-data?": false } });
    const normalized = raw.replace('Retention_rate_days_0_on_period_appsflyer', 'Retention_rate_days_0_on-period_appsflyer');
    const report = await client(provider(normalized) as unknown as typeof fetch).report({ ...query, metrics: [{ metricName: "Retention rate", period: "0", aggregationType: "on-period" }] });
    expect(report.metrics[0].unit).toBe("fraction"); expect(report.totals["Retention rate days 0 on-period appsflyer"]).toBe(.5); expect(report.partial).toBe(false);
  });
  it("blocks unselected apps, invalid fields, cross-app filters and Android SKAN before authentication", async () => {
    const fetcher = vi.fn(), api = client(fetcher);
    for (const candidate of [{ ...query, appId: "foreign-app" }, { ...query, groupings: ["Agency", "Campaign", "Date", "Geo"] }, { ...query, filters: { App: ["foreign-app"] } }, { ...query, metrics: [{ metricName: "Installs", source: "skan" }] }, { ...query, metrics: [{ metricName: "Revenue", period: "181" }] }]) await expect(api.report(candidate as AppsFlyerDashboardQuery)).rejects.toBeInstanceOf(AppsFlyerError);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects provider rows for another application", async () => {
    await expect(client(provider(fixture.ltv_totals.replaceAll(app, "foreign-app")) as unknown as typeof fetch).report(query)).rejects.toThrow("outside the requested app");
  });
  it("requires measurement metadata and rejects errors returned in a successful tool response", async () => {
    for (const raw of ["API access unavailable", fixture.ltv_totals.replace('"currency": "USD"', '"missing-currency": "USD"')]) await expect(client(provider(raw) as unknown as typeof fetch).report(query)).rejects.toBeInstanceOf(AppsFlyerError);
    await expect(client(provider(fixture.ltv_totals, { isError: true }) as unknown as typeof fetch).report(query)).rejects.toThrow("could not compute");
  });
  it("marks the native top-row cap as incomplete and never invents a breakdown total", async () => {
    const report = await client(provider() as unknown as typeof fetch).report({ ...query, limit: 1 });
    expect(report.truncated).toBe(true); expect(report.partial).toBe(true); expect(report.totalsSource).toBe("unavailable"); expect(Object.values(report.totals)).toEqual([null, null]);
  });
  it("does not forward credentials to a redirect or execute a tool whose read-only annotation changed", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 307, headers: { Location: "https://foreign.example/" } }));
    await expect(client(fetcher).report(query)).rejects.toThrow("not forwarded"); expect(fetcher).toHaveBeenCalledTimes(1);
    const changed = provider(fixture.ltv_totals, { readOnly: false }); await expect(client(changed as unknown as typeof fetch).report(query)).rejects.toThrow("read-only"); expect(changed).toHaveBeenCalledTimes(3);
  });
  it("refuses a credential echoed in provider reporting content", async () => {
    await expect(client(provider(fixture.ltv_totals + token) as unknown as typeof fetch).report(query)).rejects.toThrow("credential");
  });
  it("loads the separately encrypted MCP token while retaining only the workspace app scope", async () => {
    const key = "ab".repeat(32);
    const config = await configFor("appsflyer", { id: "qa-connection", account_ids: [app], encrypted_access_token: encryptToken("synthetic-reporting-secret", key), encrypted_refresh_token: null, metadata: { encryptedMcpToken: encryptToken(token, key) } }, { TOKEN_ENCRYPTION_KEY: key } as never);
    expect(config).toEqual({ accessToken: "synthetic-reporting-secret", mcpToken: token, allowedAppIds: [app] });
  });
  it("requires the optional MCP token only for native dashboard reads and keeps discovery free of HTTP calls", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const tools: { name: string; handler: (args: Record<string, unknown>) => Promise<unknown> }[] = [];
    registerAppsFlyerReads({ tool: (name, _description, _shape, handler) => tools.push({ name, handler }) }, { accessToken: "synthetic-reporting-secret", allowedAppIds: [app] });
    const dashboard = tools.find(tool => tool.name === "appsflyer_get_dashboard_report")!;
    await expect(dashboard.handler(query as never)).rejects.toThrow("optional token of type MCP"); expect(fetcher).not.toHaveBeenCalled();
  });
});
