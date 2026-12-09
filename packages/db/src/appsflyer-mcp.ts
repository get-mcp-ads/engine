import { AppsFlyerError, appsFlyerNumber, parseAppsFlyerCsv, validAppsFlyerAppId, type AppsFlyerTable } from "./appsflyer";

export const APPSFLYER_MCP_ENDPOINT = "https://mcp.appsflyer.com/auth/mcp";
export const APPSFLYER_DASHBOARD_TOOL = "analytics_fetch_aggregated_data";
export const APPSFLYER_DASHBOARD_METRICS = ["Net profit", "User acquisitions", "Count", "CPM", "View-throughs", "Uninstalls rate", "Re-visits", "eCPA", "Gross profit", "Average count", "Impressions", "Re-attributions", "Platform activations", "mau-30", "Net ROI", "eCPI", "Net ARPU", "Retention rate", "Clicks", "Active users", "DAU/MAU", "Net revenue", "Assisted installs", "ROAS", "ARPU", "Total attributions", "CPC", "IPM", "Unique users", "Revenue per unique user", "Click-throughs", "Re-engagements", "Uninstalls", "Cost", "Count per unique user", "First visits", "Net ROAS", "CTR", "Revenue", "SKAN duplicates", "ROI", "Sessions", "Click-to-install rate", "Conversion rate", "Installs"] as const;
export const APPSFLYER_DASHBOARD_GROUPINGS = ["Ad", "Ad ID", "Adset", "Adset ID", "App", "App version", "Attributed touch type", "Attribution type", "Campaign", "Campaign ID", "Channel", "Conversion type", "Geo", "Custom dimension", "Date", "Engagement Destination", "Engagement type", "Event name", "Install app store", "Keywords", "Media source", "OS version", "Agency", "Platform", "Platform group", "Product line", "Site ID", "Source", "Store product page", "Sub param 1"] as const;
export const APPSFLYER_DASHBOARD_FILTERS = APPSFLYER_DASHBOARD_GROUPINGS.filter(v => !["App", "Date", "Product line"].includes(v));
export const APPSFLYER_DASHBOARD_SOURCES = ["appsflyer", "ssot", "skan", "cross-platform"] as const;
export type AppsFlyerDashboardMetric = { metricName: typeof APPSFLYER_DASHBOARD_METRICS[number]; source?: typeof APPSFLYER_DASHBOARD_SOURCES[number]; period?: string; aggregationType?: "cumulative" | "on-period" };
export type AppsFlyerDashboardQuery = { appId: string; startDate: string; endDate: string; metrics: AppsFlyerDashboardMetric[]; groupings?: string[]; filters?: Record<string, string[]>; inAppEvent?: string; limit?: number };
export type AppsFlyerDashboardReport = AppsFlyerTable & {
  appId: string; dateRange: { start: string; end: string }; groupings: string[]; currency: string; timezone: string;
  metrics: { metric: AppsFlyerDashboardMetric; column: string; unit: "currency" | "fraction" | "number"; partial: boolean; unavailable: boolean; error: string | null; filters: Record<string, unknown> }[];
  totals: Record<string, number | null>; totalsSource: "native_app_grouping" | "unavailable";
  measurement: { api: "native_mcp"; dateBasis: "per_metric_period"; providerTool: typeof APPSFLYER_DASHBOARD_TOOL; moneyConversion: "provider"; percentageScale: "fraction" };
};
const object = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
export const validAppsFlyerDashboardPeriod = (v: string) => ["ltv", "activity", "1-35"].includes(v) || /^(?:0|[1-9]\d{0,2})$/.test(v) && Number(v) <= 180;
const fractionMetrics = new Set(["Uninstalls rate", "Net ROI", "Retention rate", "DAU/MAU", "ROAS", "Net ROAS", "CTR", "ROI", "Click-to-install rate", "Conversion rate"]);
const moneyMetrics = new Set(["Net profit", "CPM", "eCPA", "Gross profit", "eCPI", "Net ARPU", "Net revenue", "ARPU", "CPC", "Revenue per unique user", "Cost", "Revenue"]);
const metricColumn = (m: AppsFlyerDashboardMetric) => [m.metricName, m.period ? `days ${m.period}` : "", m.aggregationType ?? "", m.source ?? "appsflyer"].filter(Boolean).join(" ");

export class AppsFlyerDashboardClient {
  private readonly fetcher: typeof fetch;
  private readonly allowed: readonly string[];
  private nextId = 1;
  private protocol?: string;
  private session?: string;
  private ready?: Promise<void>;
  constructor(private readonly token: string, options: { allowedAppIds: readonly string[]; fetcher?: typeof fetch }) {
    if (!token || token.length > 16384 || /\s/.test(token)) throw new AppsFlyerError(401, "Enter a valid AppsFlyer MCP token, separate from the API V2 reporting token.");
    if (!Array.isArray(options.allowedAppIds)) throw new AppsFlyerError(403, "AppsFlyer dashboard reads require explicit selected applications.");
    this.allowed = [...options.allowedAppIds]; this.fetcher = options.fetcher ?? fetch.bind(globalThis);
  }
  private requireApp(appId: string) {
    if (!validAppsFlyerAppId(appId) || appId === this.token) throw new AppsFlyerError(400, "Use one exact AppsFlyer app ID.");
    if (!this.allowed.includes(appId)) throw new AppsFlyerError(403, "This AppsFlyer application is not selected in this workspace.");
  }
  private clean(v: string) { return v.split(this.token).join("[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]"); }
  private json(text: string): Record<string, unknown> {
    if (text.includes(this.token) || /Bearer\s+\S+/i.test(text)) throw new AppsFlyerError(502, "AppsFlyer returned credential text instead of dashboard data.");
    try { const v = object(JSON.parse(text)); if (v) return v; } catch (error) { if (error instanceof AppsFlyerError) throw error; }
    throw new AppsFlyerError(502, "AppsFlyer returned invalid MCP JSON.");
  }
  private async rpc(method: string, params?: Record<string, unknown>, notification = false, deadline = Date.now() + 25_000): Promise<Record<string, unknown>> {
    const id = notification ? undefined : this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, ...(params ? { params } : {}) });
    if (payload.includes(this.token)) throw new AppsFlyerError(400, "Do not use an API credential as a dashboard parameter.");
    let response: Response | undefined;
    let retryAfterSeconds: number | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new AppsFlyerError(0, "AppsFlyer MCP exceeded the dashboard reporting timeout.");
      try { response = await this.fetcher(APPSFLYER_MCP_ENDPOINT, { method: "POST", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(remaining), headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json, text/event-stream", "Content-Type": "application/json", ...(this.protocol ? { "MCP-Protocol-Version": this.protocol } : {}), ...(this.session ? { "Mcp-Session-Id": this.session } : {}) }, body: payload }); }
      catch { throw new AppsFlyerError(0, "AppsFlyer MCP could not be reached within the dashboard timeout."); }
      const retry = response.headers.get("retry-after");
      const seconds = retry ? (/^\d+$/.test(retry) ? Number(retry) : Math.max(0, Math.ceil((Date.parse(retry) - Date.now()) / 1000))) : undefined;
      retryAfterSeconds = seconds !== undefined && Number.isFinite(seconds) ? seconds : undefined;
      const delay = Math.max(250, (retryAfterSeconds ?? 0) * 1000);
      if (!notification && attempt === 0 && [502, 503, 504].includes(response.status) && (retryAfterSeconds ?? 0) <= 1 && delay < deadline - Date.now()) {
        await response.body?.cancel().catch(() => undefined);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
      break;
    }
    if (!response) throw new AppsFlyerError(502, "AppsFlyer returned no MCP response.");
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const message = response.status === 401 ? "The AppsFlyer MCP token is invalid or revoked. Reconnect with a token of type MCP." : response.status === 429 ? "AppsFlyer MCP is limiting requests: 20 tool calls/minute and 200/day. Retry later." : response.status >= 300 && response.status < 400 ? "AppsFlyer MCP returned a redirect. Credentials were not forwarded." : response.status >= 500 ? "AppsFlyer MCP is temporarily unavailable. Retry later." : "AppsFlyer MCP denied this dashboard read. Check app permissions and product access.";
      throw new AppsFlyerError(response.status, message, retryAfterSeconds);
    }
    const session = response.headers.get("mcp-session-id");
    if (method === "initialize" && session !== null) {
      if (!/^[\x21-\x7e]{1,2000}$/.test(session)) { await response.body?.cancel(); throw new AppsFlyerError(502, "AppsFlyer returned an invalid MCP session."); }
      this.session = session;
    }
    if (notification) { await response.body?.cancel().catch(() => undefined); return {}; }
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("application/json") && !type.includes("text/event-stream")) { await response.body?.cancel(); throw new AppsFlyerError(502, "AppsFlyer returned an unsupported MCP response."); }
    const reader = response.body?.getReader(); if (!reader) throw new AppsFlyerError(502, "AppsFlyer returned no MCP response.");
    let buffer = "", bytes = 0, message: Record<string, unknown> | undefined;
    const decoder = new TextDecoder();
    const match = (candidate: Record<string, unknown>) => candidate.jsonrpc === "2.0" && candidate.id === id;
    try {
      while (!message) {
        const chunk = await reader.read();
        if (chunk.done) { buffer += decoder.decode(); if (type.includes("application/json")) { const candidate = this.json(buffer); if (match(candidate)) message = candidate; } break; }
        bytes += chunk.value.byteLength;
        if (bytes > 20 * 1024 * 1024) throw new AppsFlyerError(413, "The AppsFlyer dashboard response exceeds 20 MiB. Narrow the report.");
        buffer += decoder.decode(chunk.value, { stream: true });
        if (type.includes("text/event-stream")) {
          buffer = buffer.replaceAll("\r\n", "\n"); let separator: number;
          while ((separator = buffer.indexOf("\n\n")) !== -1) {
            const event = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
            const data = event.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).replace(/^ /, "")).join("\n");
            if (!data) continue;
            const candidate = this.json(data); if (match(candidate)) { message = candidate; break; }
          }
        }
      }
    } catch (error) { if (error instanceof AppsFlyerError) throw error; throw new AppsFlyerError(502, "The AppsFlyer MCP stream was interrupted. No complete dashboard report was returned."); }
    finally { await reader.cancel().catch(() => undefined); }
    if (!message) throw new AppsFlyerError(502, "AppsFlyer returned no matching MCP response.");
    const failure = object(message.error); if (failure) throw new AppsFlyerError(502, "AppsFlyer MCP rejected the read request.");
    const result = object(message.result); if (!result) throw new AppsFlyerError(502, "AppsFlyer returned an invalid MCP result."); return result;
  }
  async verify(): Promise<void> {
    if (!this.ready) this.ready = this.initialize().catch(error => { this.ready = undefined; throw error; });
    await this.ready;
  }
  private async initialize() {
    const deadline = Date.now() + 25_000;
    const result = await this.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Get MCP Ads dashboard reader", version: "1" } }, false, deadline);
    if (!["2025-03-26", "2025-06-18", "2025-11-25"].includes(String(result.protocolVersion)) || !object(object(result.capabilities)?.tools)) throw new AppsFlyerError(502, "AppsFlyer MCP did not negotiate a supported reporting protocol.");
    this.protocol = String(result.protocolVersion);
    await this.rpc("notifications/initialized", undefined, true, deadline);
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const listed = await this.rpc("tools/list", cursor ? { cursor } : {}, false, deadline);
      if (!Array.isArray(listed.tools)) throw new AppsFlyerError(502, "AppsFlyer returned an invalid MCP tool catalog.");
      const tool = listed.tools.map(object).find(tool => tool?.name === APPSFLYER_DASHBOARD_TOOL);
      if (tool) { if (object(tool.annotations)?.readOnlyHint !== true) throw new AppsFlyerError(502, "AppsFlyer did not describe its dashboard tool as read-only."); return; }
      if (listed.nextCursor === undefined) break;
      if (typeof listed.nextCursor !== "string" || !listed.nextCursor) throw new AppsFlyerError(502, "AppsFlyer returned invalid MCP catalog pagination.");
      cursor = listed.nextCursor;
    }
    throw new AppsFlyerError(403, "The dashboard reporting tool is unavailable for this AppsFlyer MCP connection.");
  }
  private query(input: AppsFlyerDashboardQuery) {
    this.requireApp(input.appId);
    const realDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
    const days = (Date.parse(input.endDate) - Date.parse(input.startDate)) / 86400000 + 1;
    if (!realDate(input.startDate) || !realDate(input.endDate) || !Number.isInteger(days) || days < 1 || days > 31) throw new AppsFlyerError(400, "Choose real dates covering 1–31 days.");
    const groupings = ["App", ...new Set((input.groupings ?? []).filter(v => v !== "App"))];
    if (groupings.length > 4 || groupings.some(v => !(APPSFLYER_DASHBOARD_GROUPINGS as readonly string[]).includes(v))) throw new AppsFlyerError(400, "Use App plus up to three documented dashboard dimensions.");
    if (!Array.isArray(input.metrics) || input.metrics.length < 1 || input.metrics.length > 25) throw new AppsFlyerError(400, "Choose 1–25 dashboard metrics.");
    for (const metric of input.metrics) {
      if (!(APPSFLYER_DASHBOARD_METRICS as readonly string[]).includes(metric.metricName) || metric.source !== undefined && !(APPSFLYER_DASHBOARD_SOURCES as readonly string[]).includes(metric.source) || metric.period !== undefined && !validAppsFlyerDashboardPeriod(metric.period) || metric.aggregationType !== undefined && (!["cumulative", "on-period"].includes(metric.aggregationType) || !metric.period || metric.period === "activity")) throw new AppsFlyerError(400, "Use documented metric names, sources, periods and aggregation types.");
      if (metric.source === "skan" && !/^id\d+$/.test(input.appId)) throw new AppsFlyerError(400, "SKAN dashboard metrics require a selected iOS application.");
    }
    if (new Set(input.metrics.map(metricColumn)).size !== input.metrics.length) throw new AppsFlyerError(400, "Choose distinct dashboard metric definitions.");
    const filters = input.filters ?? {};
    if (Object.entries(filters).some(([key, values]) => !(APPSFLYER_DASHBOARD_FILTERS as readonly string[]).includes(key) || !Array.isArray(values) || !values.length || values.length > 100 || values.some(v => typeof v !== "string" || !v || v.length > 500 || /[\u0000-\u001f]/u.test(v)))) throw new AppsFlyerError(400, "Use documented dashboard filters with explicit native values.");
    if (input.inAppEvent !== undefined && (!input.inAppEvent || input.inAppEvent.length > 200 || /[\u0000-\u001f]/u.test(input.inAppEvent))) throw new AppsFlyerError(400, "Use one exact in-app event name.");
    const limit = input.limit ?? 300;
    if (!Number.isInteger(limit) || limit < 1 || limit > 300) throw new AppsFlyerError(400, "The official dashboard tool returns at most 300 rows.");
    return { start_date: input.startDate, end_date: input.endDate, app_ids: [input.appId], groupings, row_count: limit, sort_by_metrics: [], filters, ...(input.inAppEvent ? { in_app_event: [input.inAppEvent] } : {}), metrics: input.metrics.map(m => ({ metric_name: m.metricName, attribution_source: m.source ?? "appsflyer", ...(m.period ? { period: m.period } : {}), ...(m.aggregationType ? { aggregation_type: m.aggregationType } : {}) })) };
  }
  async report(input: AppsFlyerDashboardQuery): Promise<AppsFlyerDashboardReport> {
    const query = this.query(input);
    const deadline = Date.now() + 55_000;
    await this.verify();
    const result = await this.rpc("tools/call", { name: APPSFLYER_DASHBOARD_TOOL, arguments: { query } }, false, deadline);
    if (result.isError === true) throw new AppsFlyerError(502, "AppsFlyer MCP could not compute the requested dashboard report.");
    const structured = object(result.structuredContent)?.result;
    const texts = Array.isArray(result.content) ? result.content.map(object).filter(c => c?.type === "text").map(c => c!.text) : [];
    const raw = typeof structured === "string" ? structured : texts.length === 1 && typeof texts[0] === "string" ? texts[0] : null;
    if (!raw || texts.some(text => text !== raw) || raw.includes(this.token) || /Bearer\s+\S+/i.test(raw)) throw new AppsFlyerError(502, "AppsFlyer returned missing, inconsistent or credential-bearing dashboard content.");
    const separator = raw.lastIndexOf("; ## Metadata:");
    if (!raw.startsWith("## Data:") || separator < 0) throw new AppsFlyerError(502, "AppsFlyer did not return dashboard CSV and measurement metadata.");
    const data = raw.slice("## Data:".length, separator).trim();
    const table: { columns: string[]; rows: AppsFlyerTable["rows"] } = data ? parseAppsFlyerCsv(data) : { columns: [], rows: [] };
    const metadata = this.json(raw.slice(separator + "; ## Metadata:".length).trim());
    if (metadata.error || metadata.success === false || Array.isArray(metadata.errors) && metadata.errors.length) throw new AppsFlyerError(502, "AppsFlyer reported a failed dashboard measurement.");
    if (typeof metadata.currency !== "string" || !/^[A-Z]{3}$/.test(metadata.currency) || typeof metadata.timezone !== "string" || !metadata.timezone || metadata.timezone.length > 100) throw new AppsFlyerError(502, "AppsFlyer omitted the dashboard's native currency or timezone.");
    if (table.rows.length && query.groupings.some(group => !table.columns.includes(group)) || table.rows.some(row => row.App !== input.appId)) throw new AppsFlyerError(502, "AppsFlyer returned dashboard rows outside the requested app or dimensions.");
    const warnings: string[] = table.rows.length ? [] : ["No rows for this period; an empty dashboard result is not a verified zero."];
    const metrics = input.metrics.map(metric => {
      const column = metricColumn(metric), info = object(metadata[column.replaceAll(" ", "_")]);
      const unavailable = !table.columns.includes(column) || !table.rows.length || table.rows.some(row => appsFlyerNumber(row[column]) === null);
      const error = info?.error ? this.clean(typeof info.error === "string" ? info.error : "AppsFlyer reported a metric error.") : null;
      const partial = info?.["partial-data?"] !== false || !!error || unavailable;
      if (partial) warnings.push(`${column}: ${error ?? (unavailable ? "native value unavailable" : "partial or unspecified metric freshness")}.`);
      return { metric: { ...metric, source: metric.source ?? "appsflyer" }, column, unit: fractionMetrics.has(metric.metricName) ? "fraction" as const : moneyMetrics.has(metric.metricName) ? "currency" as const : "number" as const, partial, unavailable, error, filters: object(info?.filters) ?? {} };
    });
    const truncated = table.rows.length >= query.row_count;
    if (truncated) warnings.push("The native top-row limit was reached; completeness is unverified. Narrow the breakdown.");
    const nativeTotal = query.groupings.length === 1 && table.rows.length === 1 && !truncated;
    return { ...table, appId: input.appId, dateRange: { start: input.startDate, end: input.endDate }, groupings: query.groupings, currency: metadata.currency, timezone: metadata.timezone, metrics, totalRows: table.rows.length, truncated, partial: truncated || metrics.some(m => m.partial), warnings, totals: Object.fromEntries(metrics.map(m => [m.column, nativeTotal && !m.error && !m.unavailable ? appsFlyerNumber(table.rows[0][m.column]) : null])), totalsSource: nativeTotal ? "native_app_grouping" : "unavailable", measurement: { api: "native_mcp", dateBasis: "per_metric_period", providerTool: APPSFLYER_DASHBOARD_TOOL, moneyConversion: "provider", percentageScale: "fraction" } };
  }
  async close() {
    const session = this.session, protocol = this.protocol ?? "2025-06-18";
    this.session = undefined; this.protocol = undefined; this.ready = undefined;
    if (session) try { const response = await this.fetcher(APPSFLYER_MCP_ENDPOINT, { method: "DELETE", redirect: "manual", signal: AbortSignal.timeout(5000), headers: { Authorization: `Bearer ${this.token}`, "Mcp-Session-Id": session, "MCP-Protocol-Version": protocol } }); await response.body?.cancel(); } catch {}
  }
}
