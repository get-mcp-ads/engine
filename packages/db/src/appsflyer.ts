export const APPSFLYER_ORIGIN = "https://hq1.appsflyer.com";
export const APPSFLYER_DOCS = "https://dev.appsflyer.com/hc/reference/api-reference-overview";
export const APPSFLYER_GROUPINGS = ["app_id", "pid", "af_prt", "c", "af_adset", "af_ad", "af_channel", "af_siteid", "af_keywords", "is_primary", "af_c_id", "af_adset_id", "af_ad_id", "install_time", "attributed_touch_type", "geo"] as const;
export const APPSFLYER_MASTER_METRICS = ["impressions", "clicks", "installs", "cr", "sessions", "loyal_users", "loyal_users_rate", "cost", "revenue", "roi", "arpu_ltv", "average_ecpi", "uninstalls", "uninstalls_rate", "activity_average_dau", "activity_average_mau", "activity_average_dau_mau_rate", "activity_average_arpdau", "activity_sessions", "activity_revenue", "protect360_total_installs", "blocked_installs", "blocked_installs_rate", "post_attribution_installs", "post_attribution_installs_rate", "total_fraudulent_installs", "fraudulent_installs_rate", "real_time_fake_installs", "post_attribution_fake_installs", "real_time_hijacked_installs", "post_attribution_installs_hijacked_installs", "validation_rules_blocked_installs", "validation_rules_blocked_attribution", "blocked_installs_siteid_blacklist", "post_attribution_installs_siteid_blacklist", "blocked_installs_bots", "post_attribution_installs_bots", "blocked_installs_behavioral_anomalies", "post_attribution_installs_behavioral_anomalies", "blocked_installs_install_validation", "blocked_installs_install_hijacking", "post_attribution_installs_installs_hijacking", "blocked_installs_ctit_anomalies", "post_attribution_installs_ctit_anomalies", "blocked_installs_click_flood", "post_attribution_installs_click_flood", "protect360_total_clicks", "blocked_clicks", "blocked_clicks_rate", "protect360_total_in_apps", "blocked_in-app-events", "blocked_in-app-events_rate", "install_fraud_new_devices_total", "install_fraud_new_devices_total_installs_rate", "install_fraud_new_devices_total_loyal_user_rate", "install_fraud_lat_devices_total", "install_fraud_lat_devices_total_installs_rate", "install_fraud_lat_devices_total_loyal_user_rate", "conversion_rate", "click_flood_over_1_hour_rate", "click_flood_over_5_hours_rate"] as const;
export const APPSFLYER_COHORT_GROUPINGS = ["af_ad", "af_ad_id", "c", "af_c_id", "af_channel", "pid", "af_sub1", "af_keywords", "af_prt", "cohort_type", "site_id", "attributed_touch_type", "af_adset", "af_adset_id", "geo", "date"] as const;
export const APPSFLYER_AGGREGATE_REPORTS = ["partners_report", "partners_by_date_report", "daily_report", "geo_report", "geo_by_date_report"] as const;
export type AppsFlyerApp = { id: string; name: string; platform: string; currency: string | null; timezone: string | null };
export type AppsFlyerCell = string | number | boolean | null;
export type AppsFlyerTable = { columns: string[]; rows: Record<string, AppsFlyerCell>[]; totalRows: number; truncated: boolean; partial: boolean; warnings: string[] };
export type AppsFlyerMasterQuery = { appId: string; startDate: string; endDate: string; groupings: string[]; kpis: string[]; currency?: "USD" | "preferred"; timezone?: "UTC" | "preferred"; filters?: Partial<Record<"pid" | "c" | "af_prt" | "af_channel" | "af_siteid" | "geo", string[]>>; limit?: number };
export type AppsFlyerReport = AppsFlyerTable & { appId: string; dateRange: { start: string; end: string }; groupings: string[]; kpis: string[]; currency: string | null; timezone: string | null; measurement: { api: "master"; currencyMode: "USD" | "preferred"; timezoneMode: "UTC" | "preferred"; dateBasis: string; freshness: string; nativeColumns?: Record<string, string> }; totals: Record<string, number | null>; totalsSource: "native_app_grouping" | "unavailable" };
export type AppsFlyerCohortQuery = { appId: string; startDate: string; endDate: string; cohortType: "user_acquisition" | "retargeting" | "unified"; kpi: string; groupings: string[]; aggregationType: "cumulative" | "on_day"; periods?: number[]; filters?: Record<string, string[]>; preferredCurrency?: boolean; preferredTimezone?: boolean; partialData?: boolean; perUser?: boolean; minCohortSize?: number; limit?: number };
export class AppsFlyerError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfterSeconds?: number) { super(message); this.name = "AppsFlyerError"; }
}
const object = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const canonical = (v: unknown): string => JSON.stringify(Array.isArray(v) ? v.map(x => JSON.parse(canonical(x))) : object(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, JSON.parse(canonical(x))])) : v);
const displayLimit = (v = 1000) => { if (!Number.isInteger(v) || v < 1 || v > 30000) throw new AppsFlyerError(400, "Use a display limit of 1–30,000 rows."); return v; };
export const validAppsFlyerAppId = (v: string) => /^(?:id[0-9]+|[A-Za-z0-9][A-Za-z0-9._-]{0,249})$/.test(v) && !["all", "*"].includes(v);
export const validAppsFlyerMetric = (v: string) => {
  if (!v || v.length > 200 || /[,\u0000-\u001f\u007f]/u.test(v) || v.trim() !== v) return false;
  if ((APPSFLYER_MASTER_METRICS as readonly string[]).includes(v)) return true;
  if (/^(?:event_counter_|unique_users_|sales_in_usd_|activity_event_counter_|activity_sales_in_usd_|activity_average_unique_users_).+$/u.test(v)) return true;
  const retained = /^(?:retention_day_|retention_rate_day_)(\d+)$/.exec(v);
  if (retained) return Number(retained[1]) >= 1 && Number(retained[1]) <= 30;
  const cohort = /^cohort_day_(\d+)_(?:(?:total_)?(?:sessions|revenue)_per_user|(?:total_)?event_.+_(?:revenue_)?per_user)$/u.exec(v);
  return !!cohort && Number(cohort[1]) >= 1 && Number(cohort[1]) <= 90;
};
const date = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
function range(start: string, end: string, max: number) {
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  if (!date(start) || !date(end) || !Number.isInteger(days) || days < 1 || days > max) throw new AppsFlyerError(400, `Choose real dates covering 1–${max} days.`);
}
const scalar = (v: unknown): AppsFlyerCell => typeof v === "string" || typeof v === "boolean" || typeof v === "number" && Number.isFinite(v) ? v : null;
export const appsFlyerNumber = (v: unknown): number | null => {
  if (typeof v !== "number" && typeof v !== "string" || typeof v === "string" && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim())) return null;
  const n = Number(v); return Number.isFinite(n) ? n : null;
};

const masterHeaders: Record<string, readonly string[]> = {
  app_id: ["App ID"], pid: ["Media Source", "Media source"], af_prt: ["Partner", "Agency"], c: ["Campaign"],
  af_adset: ["Adset"], af_ad: ["Ad"], af_channel: ["Channel"], af_siteid: ["Publisher ID (af_siteid)", "Publisher ID"],
  af_keywords: ["Keywords"], is_primary: ["Is Primary Attribution", "Is primary attribution"], af_c_id: ["Campaign ID"],
  af_adset_id: ["Adset ID"], af_ad_id: ["Ad ID"], install_time: ["Install Time"], attributed_touch_type: ["Touch Type"], geo: ["GEO", "Geo"],
  impressions: ["Impressions"], clicks: ["Clicks"], installs: ["Installs"], cr: ["Conversion Rate"], sessions: ["Sessions"],
  loyal_users: ["Loyal Users"], loyal_users_rate: ["Loyal Users / Installs"], cost: ["Cost"], revenue: ["Revenue"], roi: ["ROI"],
  arpu_ltv: ["ARPU (LTV)"], average_ecpi: ["Average eCPI"], uninstalls: ["Uninstalls"], uninstalls_rate: ["Uninstall Rate"],
  activity_average_dau: ["Activity Average DAU"], activity_average_mau: ["Activity Average MAU"],
  activity_average_dau_mau_rate: ["Average DAU/MAU Rate"], activity_average_arpdau: ["ARPDAU"],
  activity_sessions: ["Activity Sessions"], activity_revenue: ["Activity Revenue"],
};
const masterEventHeaders = [
  ["activity_average_unique_users_", "Activity - Average Unique Users - "],
  ["activity_event_counter_", "Activity - Event Counter - "], ["activity_sales_in_usd_", "Activity - Sales in USD - "],
  ["event_counter_", "Event Counter - "], ["unique_users_", "Unique Users - "], ["sales_in_usd_", "Sales in USD - "],
] as const;
function normalizeMasterColumns(table: AppsFlyerTable, fields: string[]): Record<string, string> {
  const aliases = new Map<string, string>();
  for (const field of fields) {
    const event = masterEventHeaders.find(([prefix]) => field.startsWith(prefix));
    const headers = [field, ...(masterHeaders[field] ?? []), ...(event ? [event[1] + field.slice(event[0].length)] : [])];
    for (const header of headers) {
      if (aliases.has(header) && aliases.get(header) !== field) throw new AppsFlyerError(502, "AppsFlyer returned ambiguous Master columns.");
      aliases.set(header, field);
    }
  }
  const columns = table.columns.map(column => aliases.get(column) ?? column);
  if (new Set(columns).size !== columns.length) throw new AppsFlyerError(502, "AppsFlyer returned ambiguous Master columns.");
  const nativeColumns = Object.fromEntries(columns.map((column, index) => [column, table.columns[index]]));
  table.rows = table.rows.map(row => Object.fromEntries(table.columns.map((column, index) => [columns[index], row[column]])));
  table.columns = columns;
  return nativeColumns;
}

export function parseAppsFlyerCsv(raw: string): { columns: string[]; rows: Record<string, AppsFlyerCell>[] } {
  const text = raw.replace(/^\uFEFF/, "");
  if (!text.trim() || /^\s*[<{[]/.test(text)) throw new AppsFlyerError(502, "AppsFlyer did not return a CSV report.");
  const records: string[][] = []; let row: string[] = [], cell = "", quoted = false, closed = false;
  const finish = () => { row.push(cell); if (row.some(v => v !== "")) records.push(row); row = []; cell = ""; closed = false; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') { quoted = false; closed = true; } else cell += ch; continue; }
    if (closed && ![",", "\r", "\n"].includes(ch)) throw new AppsFlyerError(502, "AppsFlyer returned a malformed quoted CSV field.");
    if (ch === '"') { if (cell) throw new AppsFlyerError(502, "AppsFlyer returned a malformed CSV field."); quoted = true; }
    else if (ch === ",") { row.push(cell); cell = ""; closed = false; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; finish(); }
    else cell += ch;
  }
  if (quoted) throw new AppsFlyerError(502, "The AppsFlyer CSV response ended inside a quoted field.");
  if (cell || row.length || closed) finish();
  const columns = records.shift()?.map(v => v.trim()) ?? [];
  if (!columns.length || columns.some(v => !v || v.length > 300 || ["__proto__", "constructor", "prototype"].includes(v)) || new Set(columns).size !== columns.length) throw new AppsFlyerError(502, "AppsFlyer returned missing or duplicate report columns.");
  if (records.some(r => r.length !== columns.length)) throw new AppsFlyerError(502, "The AppsFlyer CSV report is incomplete or has inconsistent columns.");
  return { columns, rows: records.map(r => Object.fromEntries(columns.map((c, i) => [c, r[i] === "" || /^(?:N\/A|null)$/i.test(r[i]) ? null : r[i]]))) };
}

type Options = { allowedAppIds?: readonly string[]; fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void>; maxAttempts?: number };
export class AppsFlyerClient {
  private readonly fetcher: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly attempts: number;
  private inventory?: { apps: AppsFlyerApp[]; until: number };
  private inventoryPending?: Promise<AppsFlyerApp[]>;
  constructor(private readonly token: string, private readonly options: Options = {}) {
    if (!token || token.length > 16384 || /\s/.test(token)) throw new AppsFlyerError(401, "Enter a valid AppsFlyer API V2 token.");
    this.options = { ...options, allowedAppIds: options.allowedAppIds === undefined ? undefined : [...options.allowedAppIds] };
    this.fetcher = options.fetcher ?? fetch.bind(globalThis);
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.attempts = options.maxAttempts ?? 3;
    if (!Number.isInteger(this.attempts) || this.attempts < 1 || this.attempts > 3) throw new AppsFlyerError(400, "Use 1–3 read attempts.");
  }
  requireApp(id: string) {
    if (!validAppsFlyerAppId(id) || id === this.token) throw new AppsFlyerError(400, "Use one exact AppsFlyer app ID, not all apps or an API credential.");
    if (this.options.allowedAppIds !== undefined && !this.options.allowedAppIds.includes(id)) throw new AppsFlyerError(403, "This AppsFlyer application is not selected in this workspace.");
  }
  private clean(v: string) { return v.split(this.token).join("[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]"); }
  private async request(path: string, params = new URLSearchParams(), body?: Record<string, unknown>): Promise<string> {
    if (JSON.stringify([path, [...params], body]).includes(this.token)) throw new AppsFlyerError(400, "Do not use an API credential as a reporting parameter.");
    const initial = new URL(path, APPSFLYER_ORIGIN); initial.search = params.toString();
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      let url = initial, response: Response | undefined;
      for (let hop = 0; hop <= 3; hop++) {
        try {
          response = await this.fetcher(url, { method: body ? "POST" : "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(25_000),
            headers: { Accept: /\/agg-data\/export\/|\/skadnetworks(?:-postbacks)?\//.test(initial.pathname) ? "text/csv" : "application/json", ...(url.origin === APPSFLYER_ORIGIN ? { Authorization: `Bearer ${this.token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), });
        } catch { throw new AppsFlyerError(0, "AppsFlyer could not be reached within the reporting timeout. Retry later."); }
        if (response.status < 300 || response.status >= 400) break;
        const location = response.headers.get("location"); await response.body?.cancel().catch(() => undefined);
        if (body || !location || hop === 3) throw new AppsFlyerError(502, "AppsFlyer returned an unexpected reporting redirect.");
        let next: URL; try { next = new URL(location, url); } catch { throw new AppsFlyerError(502, "AppsFlyer returned an invalid report URL."); }
        if (next.protocol !== "https:" || next.username || next.password || next.port || !(next.hostname === "hq1.appsflyer.com" || next.hostname.endsWith(".appsflyer.com")) || next.href.includes(this.token)) throw new AppsFlyerError(502, "AppsFlyer returned an untrusted report URL. Credentials were not forwarded.");
        url = next;
      }
      if (!response) throw new AppsFlyerError(502, "AppsFlyer returned no response.");
      const retry = response.headers.get("retry-after");
      const seconds = retry ? (/^\d+$/.test(retry) ? Number(retry) : Math.max(0, Math.ceil((Date.parse(retry) - Date.now()) / 1000))) : undefined;
      const retryAfter = seconds !== undefined && Number.isFinite(seconds) ? seconds : undefined;
      if ([429, 502, 503, 504].includes(response.status) && attempt + 1 < this.attempts && (retryAfter ?? 0) <= 5) {
        await response.body?.cancel().catch(() => undefined); await this.sleep(Math.max((retryAfter ?? 0) * 1000, 250 * 2 ** attempt)); continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const messages: Record<number, string> = { 400: "AppsFlyer rejected the report fields, dates or provider quota. Read the native catalog.", 401: "The AppsFlyer API token is invalid, expired or revoked. Reconnect AppsFlyer.", 403: "AppsFlyer denied this report. Check application permissions, API subscription and the native report quota; Aggregate Pull allows one call per minute per app/report for periods of up to two days.", 404: "The AppsFlyer application or API is unavailable. Master/Cohort access requires the app owner's eligible subscription.", 416: "AppsFlyer rejected the groupings, fields or localization for this report.", 422: "AppsFlyer rejected the report parameters.", 429: "AppsFlyer is limiting requests. Respect Retry-After.", 503: "AppsFlyer reporting is temporarily unavailable." };
        throw new AppsFlyerError(response.status, messages[response.status] ?? "AppsFlyer reporting could not be completed.", retryAfter);
      }
      if (response.status === 204) throw new AppsFlyerError(502, "AppsFlyer returned no report schema. An empty response is not a verified zero.");
      const reader = response.body?.getReader(); if (!reader) throw new AppsFlyerError(502, "AppsFlyer returned an unreadable response.");
      const decoder = new TextDecoder(); let text = "", bytes = 0;
      try { while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 20 * 1024 * 1024) { await reader.cancel(); throw new AppsFlyerError(413, "The AppsFlyer report exceeds 20 MiB. Narrow the dates or breakdown."); } text += decoder.decode(chunk.value, { stream: true }); } text += decoder.decode(); }
      catch (error) { if (error instanceof AppsFlyerError) throw error; throw new AppsFlyerError(502, "The AppsFlyer response was interrupted. No complete report was returned."); }
      if (text.includes(this.token) || /Bearer\s+\S+/i.test(text)) throw new AppsFlyerError(502, "AppsFlyer returned credential text where reporting data was expected.");
      if (response.headers.get("content-type")?.includes("text/html") || /^\s*</.test(text)) throw new AppsFlyerError(502, "AppsFlyer returned a page instead of reporting data.");
      return text;
    }
    throw new AppsFlyerError(502, "AppsFlyer reporting could not be completed.");
  }
  private json(text: string): unknown {
    let v: unknown; try { v = JSON.parse(text); } catch { throw new AppsFlyerError(502, "AppsFlyer returned invalid JSON."); }
    const o = object(v);
    if (o && (o.error || Array.isArray(o.errors) && o.errors.length || o.success === false)) throw new AppsFlyerError(502, "AppsFlyer reported a failed request despite a successful HTTP status.");
    return v;
  }
  private table(text: string, limit = 1000, providerCap?: number): AppsFlyerTable {
    if (!Number.isInteger(limit) || limit < 1 || limit > 30000) throw new AppsFlyerError(400, "Use a display limit of 1–30,000 rows.");
    let columns: string[], rows: Record<string, AppsFlyerCell>[], warnings: string[] = [], partial = false;
    if (/^\s*[\[{]/.test(text)) {
      const v = this.json(text), o = object(v);
      const raw = Array.isArray(v) ? v : Array.isArray(o?.data) ? o.data : Array.isArray(o?.results) ? o.results : null;
      if (!raw || raw.some(r => !object(r))) throw new AppsFlyerError(502, "AppsFlyer returned an unsupported report structure.");
      columns = [...new Set(raw.flatMap(r => Object.keys(r)))];
      if (columns.some(c => ["__proto__", "constructor", "prototype"].includes(c))) throw new AppsFlyerError(502, "AppsFlyer returned an invalid column name.");
      rows = raw.map(r => Object.fromEntries(columns.map(c => [c, scalar(r[c])])));
      if (o?.warnings !== undefined) { warnings = (Array.isArray(o.warnings) ? o.warnings : [o.warnings]).map(v => this.clean(typeof v === "string" ? v : "AppsFlyer reported a data warning.")); partial = warnings.length > 0; }
      partial ||= o?.partial === true || o?.truncated === true || !!object(o?.links)?.next;
    } else ({ columns, rows } = parseAppsFlyerCsv(text));
    if (providerCap !== undefined && rows.length >= providerCap) { partial = true; warnings.push("The provider row cap was reached; completeness is unverified. Narrow the period or breakdown."); }
    return { columns, rows: rows.slice(0, limit), totalRows: rows.length, truncated: rows.length > limit, partial, warnings };
  }
  async apps(): Promise<AppsFlyerApp[]> {
    if (this.options.allowedAppIds?.length === 0) return [];
    if (this.inventory && this.inventory.until > Date.now()) return this.inventory.apps.map(a => ({ ...a }));
    if (!this.inventoryPending) this.inventoryPending = this.fetchApps().then(apps => {
      this.inventory = { apps, until: Date.now() + 60_000 }; return apps;
    }).finally(() => { this.inventoryPending = undefined; });
    return (await this.inventoryPending).map(a => ({ ...a }));
  }
  private async fetchApps(): Promise<AppsFlyerApp[]> {
    const result: AppsFlyerApp[] = [], seen = new Set<string>(); let offset = 0, total: number | undefined;
    for (let page = 0; page < 100; page++) {
      const payload = object(this.json(await this.request("/api/mng/apps", new URLSearchParams({ limit: "1000", offset: String(offset) }))));
      const data = payload?.data, count = object(payload?.meta)?.total_items;
      if (!Array.isArray(data) || !Number.isSafeInteger(count) || Number(count) < 0 || total !== undefined && count !== total) throw new AppsFlyerError(502, "AppsFlyer returned an invalid or changing app inventory. Retry discovery.");
      total = Number(count);
      for (const raw of data) {
        const app = object(raw), a = object(app?.attributes);
        if (!app || typeof app.id !== "string" || !validAppsFlyerAppId(app.id) || seen.has(app.id) || typeof a?.name !== "string") throw new AppsFlyerError(502, "AppsFlyer returned an invalid or repeated application.");
        seen.add(app.id);
        if (this.options.allowedAppIds !== undefined && !this.options.allowedAppIds.includes(app.id)) continue;
        result.push({ id: app.id, name: this.clean(a.name), platform: typeof a.platform === "string" ? this.clean(a.platform) : "unknown", currency: typeof a.currency === "string" && /^[A-Z]{3}$/.test(a.currency) ? a.currency : null, timezone: typeof a.time_zone === "string" ? this.clean(a.time_zone) : null });
      }
      offset += data.length;
      if (offset === total && !object(payload?.links)?.next) return result;
      if (!data.length || offset >= total) throw new AppsFlyerError(502, "AppsFlyer app pagination is inconsistent.");
    }
    throw new AppsFlyerError(413, "AppsFlyer application discovery is incomplete. Narrow the token's app access.");
  }
  async freshness(appId: string) {
    this.requireApp(appId);
    const text = (await this.request("/api/master-agg-data/lastupdate")).trim();
    const lastUpdate = text.startsWith('"') ? this.json(text) : text;
    if (typeof lastUpdate !== "string" || !date(lastUpdate)) throw new AppsFlyerError(502, "AppsFlyer returned an unsupported Master update marker.");
    return { appId, lastUpdate, checkedAt: new Date().toISOString(), scope: "Master service update marker; not a per-app accuracy or completeness guarantee.", documentation: "https://dev.appsflyer.com/hc/reference/master-lastupdate" };
  }
  async master(input: AppsFlyerMasterQuery): Promise<AppsFlyerReport> {
    this.requireApp(input.appId); range(input.startDate, input.endDate, 31); displayLimit(input.limit);
    if (!Array.isArray(input.groupings) || !input.groupings.length || input.groupings.length > APPSFLYER_GROUPINGS.length || input.groupings.some(v => !(APPSFLYER_GROUPINGS as readonly string[]).includes(v))) throw new AppsFlyerError(400, "Choose documented AppsFlyer Master groupings.");
    if (!Array.isArray(input.kpis) || !input.kpis.length || input.kpis.length > 500 || input.kpis.some(v => !validAppsFlyerMetric(v))) throw new AppsFlyerError(400, "Choose documented Master metrics or exact native event metric IDs.");
    if (input.kpis.includes("average_ecpi") && !["cost", "installs"].every(k => input.kpis.includes(k))) throw new AppsFlyerError(400, "AppsFlyer average_ecpi requires cost and installs in the same report.");
    if (input.groupings.includes("install_time") && input.kpis.some(k => k.startsWith("activity_")) && input.kpis.some(k => !k.startsWith("activity_"))) throw new AppsFlyerError(400, "Read activity-date and install-date metrics in separate date breakdowns.");
    const currencyMode = input.currency ?? "USD", timezoneMode = input.timezone ?? "UTC";
    if (!["USD", "preferred"].includes(currencyMode) || !["UTC", "preferred"].includes(timezoneMode)) throw new AppsFlyerError(400, "Choose USD/preferred currency and UTC/preferred timezone.");
    const groupings = [...new Set(["app_id", ...input.groupings])], kpis = [...new Set(input.kpis)];
    const params = new URLSearchParams({ from: input.startDate, to: input.endDate, groupings: groupings.join(","), kpis: kpis.join(","), format: "json", currency: currencyMode });
    if (timezoneMode === "preferred") params.set("timezone", "preferred");
    for (const [key, values] of Object.entries(input.filters ?? {})) {
      if (!["pid", "c", "af_prt", "af_channel", "af_siteid", "geo"].includes(key) || !Array.isArray(values) || !values.length || values.length > 100 || values.some(v => typeof v !== "string" || !v || v.length > 500 || /[,\u0000-\u001f]/u.test(v))) throw new AppsFlyerError(400, "Use documented Master filters with unambiguous values.");
      params.set(key, values.join(","));
    }
    const table = this.table(await this.request(`/api/master-agg-data/v4/app/${encodeURIComponent(input.appId)}`, params), input.limit);
    const nativeColumns = normalizeMasterColumns(table, [...groupings, ...kpis]);
    if (table.rows.some(r => r.app_id !== input.appId)) throw new AppsFlyerError(502, "AppsFlyer returned rows outside the selected application.");
    if (table.rows.some(r => groupings.some(g => typeof r[g] === "number" && !Number.isSafeInteger(r[g])))) throw new AppsFlyerError(502, "AppsFlyer returned an identifier that cannot be preserved exactly.");
    const seen = new Set<string>();
    for (const row of table.rows) {
      const identity = canonical(groupings.map(g => row[g] ?? null));
      if (seen.has(identity)) { table.partial = true; table.warnings.push("AppsFlyer returned duplicate grouping identities. No row aggregation was inferred."); break; }
      seen.add(identity);
    }
    const missing = [...groupings, ...kpis].filter(k => table.rows.length && !table.columns.includes(k));
    if (missing.length) { table.partial = true; table.warnings.push("AppsFlyer omitted requested columns. Missing values are not zero."); }
    if (!table.rows.length && !table.columns.length) { table.partial = true; table.warnings.push("Master returned no report schema or native totals. Data availability and freshness are unverified; an empty response is not a verified zero."); }
    table.rows = table.rows.map(r => ({ ...r, ...Object.fromEntries(kpis.map(k => [k, appsFlyerNumber(r[k])])) }));
    let app: AppsFlyerApp | undefined;
    if (currencyMode === "preferred" || timezoneMode === "preferred") app = (await this.apps()).find(a => a.id === input.appId);
    const currency = currencyMode === "USD" ? "USD" : app?.currency ?? null, timezone = timezoneMode === "UTC" ? "UTC" : app?.timezone ?? null;
    if (!currency || !timezone) { table.partial = true; table.warnings.push("The application's preferred currency or timezone could not be verified."); }
    const nativeTotal = groupings.length === 1 && !table.partial && !table.truncated && table.rows.length === 1;
    if (groupings.length === 1 && table.rows.length > 1) { table.partial = true; table.warnings.push("Multiple rows returned for the application total; totals are ambiguous."); }
    return { ...table, appId: input.appId, dateRange: { start: input.startDate, end: input.endDate }, groupings, kpis, currency, timezone,
      measurement: { api: "master", currencyMode, timezoneMode, nativeColumns, dateBasis: "LTV KPIs select installation dates; activity_* KPIs select activity dates (unified UA/retargeting).", freshness: "Master API updates daily, typically 24–48 hours after processing. LTV and cohort figures may evolve." },
      totals: Object.fromEntries(kpis.map(k => [k, nativeTotal ? appsFlyerNumber(table.rows[0][k]) : null])), totalsSource: nativeTotal ? "native_app_grouping" : "unavailable" };
  }
  async aggregate(input: { appId: string; startDate: string; endDate: string; reportType: typeof APPSFLYER_AGGREGATE_REPORTS[number]; mediaSource?: string; category?: "standard" | "facebook" | "organic"; attributionTouchType?: "impression"; retargeting?: boolean; timezone?: string; limit?: number }) {
    this.requireApp(input.appId); range(input.startDate, input.endDate, 366); displayLimit(input.limit);
    if (!(APPSFLYER_AGGREGATE_REPORTS as readonly string[]).includes(input.reportType) || input.category && !["standard", "facebook", "organic"].includes(input.category)) throw new AppsFlyerError(400, "Choose a documented aggregate report and category.");
    const params = new URLSearchParams({ from: input.startDate, to: input.endDate, category: input.category ?? "standard" });
    if (input.mediaSource) { if (input.mediaSource.length > 200) throw new AppsFlyerError(400, "Use a short exact media source."); params.set("media_source", input.mediaSource); }
    if (input.attributionTouchType) { if (input.attributionTouchType !== "impression") throw new AppsFlyerError(400, "Choose impression or omit the touch filter."); params.set("attribution_touch_type", "impression"); }
    if (input.retargeting) params.set("reattr", "true");
    if (input.timezone && input.timezone !== "UTC") { const app = (await this.apps()).find(a => a.id === input.appId); if (!app?.timezone || app.timezone !== input.timezone) throw new AppsFlyerError(400, "The aggregate timezone must match this application's configured timezone."); params.set("timezone", input.timezone); }
    return { ...this.table(await this.request(`/api/agg-data/export/app/${encodeURIComponent(input.appId)}/${input.reportType}/v5`, params), input.limit, 200000), appId: input.appId, dateRange: { start: input.startDate, end: input.endDate }, reportType: input.reportType, currencyMode: "app_specific", timezone: input.timezone ?? "UTC", attribution: input.retargeting ? "retargeting" : "user_acquisition", dateBasis: "LTV installation/conversion dates; in-app activity can occur later.", totals: null, notes: ["Native CSV columns are preserved. This API does not provide an independent grand total; do not sum ratios or unique counts.", "daily_report excludes in-app events. Use partners/geo reports for native event columns.", "Aggregate Pull API money uses the app-specific currency, regardless of a currency query parameter."] };
  }
  async cohort(input: AppsFlyerCohortQuery) {
    this.requireApp(input.appId); range(input.startDate, input.endDate, 31); displayLimit(input.limit);
    if (!["user_acquisition", "retargeting", "unified"].includes(input.cohortType) || !["cumulative", "on_day"].includes(input.aggregationType) || !input.kpi || input.kpi.length > 160 || /[,\u0000-\u001f]/u.test(input.kpi)) throw new AppsFlyerError(400, "Choose a native cohort type, KPI and aggregation type.");
    if (!input.groupings.length || input.groupings.length > 7 || input.groupings.some(v => !(APPSFLYER_COHORT_GROUPINGS as readonly string[]).includes(v))) throw new AppsFlyerError(400, "Choose 1–7 native Cohort groupings.");
    if (input.partialData && input.aggregationType !== "cumulative") throw new AppsFlyerError(400, "Partial cohort days are supported only with cumulative aggregation.");
    if (input.periods?.some(p => !Number.isInteger(p) || p < 0 || p > 180)) throw new AppsFlyerError(400, "Choose cohort periods from 0 through 180.");
    if (input.minCohortSize !== undefined && (!Number.isSafeInteger(input.minCohortSize) || input.minCohortSize < 1)) throw new AppsFlyerError(400, "The minimum cohort size must be positive.");
    for (const [key, values] of Object.entries(input.filters ?? {})) if (![...APPSFLYER_COHORT_GROUPINGS.filter(k => k !== "date"), "revenue_type"].includes(key as never) || !values.length || values.length > 100 || values.some(v => typeof v !== "string" || v.length > 500)) throw new AppsFlyerError(400, "Use native Cohort filters; period is supplied separately.");
    const body = { from: input.startDate, to: input.endDate, cohort_type: input.cohortType, kpis: [input.kpi], groupings: input.groupings, aggregation_type: input.aggregationType, granularity: "day", preferred_currency: input.preferredCurrency ?? false, preferred_timezone: input.preferredTimezone ?? false, partial_data: input.partialData ?? false, per_user: input.perUser ?? false, min_cohort_size: input.minCohortSize ?? 1, filters: { ...input.filters, ...(input.periods ? { period: input.periods } : {}) } };
    const text = await this.request(`/api/cohorts/v1/data/app/${encodeURIComponent(input.appId)}`, new URLSearchParams({ format: "json" }), body);
    const payload = /^\s*\{/.test(text) ? object(this.json(text)) : null;
    if (payload?.query) {
      const echoed = object(payload.query);
      if (!echoed || echoed.app_id !== undefined && echoed.app_id !== input.appId || Object.entries(body).some(([k, v]) => echoed[k] !== undefined && canonical(echoed[k]) !== canonical(v))) throw new AppsFlyerError(502, "AppsFlyer returned a different cohort measurement scope.");
    }
    const rawResults = payload?.results;
    if (rawResults !== undefined) {
      if (!Array.isArray(rawResults) || rawResults.some(r => !object(r) || !Array.isArray(r.measures) || input.groupings.some(g => !(g in r)) || r.measures.some((m: unknown) => !object(m) || !Number.isInteger(object(m)!.period) || Number(object(m)!.period) < 0 || Number(object(m)!.period) > 180 || input.periods && !input.periods.includes(Number(object(m)!.period))))) throw new AppsFlyerError(502, "AppsFlyer returned an invalid cohort report or unrequested periods.");
      const limit = input.limit ?? 1000; if (!Number.isInteger(limit) || limit < 1 || limit > 30000) throw new AppsFlyerError(400, "Use a display limit of 1–30,000 cohorts.");
      return { appId: input.appId, query: body, results: rawResults.slice(0, limit), totalRows: rawResults.length, truncated: rawResults.length > limit, partial: rawResults.length >= 30000 || input.partialData === true, warnings: ["Cohort days are calendar periods after attribution. Rates/per-user values and unique counts are not additive.", ...(input.partialData ? ["Includes immature/partial cohort days; do not compare them with mature cohort days."] : [])] };
    }
    return { ...this.table(text, input.limit, 30000), appId: input.appId, query: body, notes: ["Cohort days are calendar periods after attribution. Rates/per-user values and unique counts are not additive."] };
  }
  async skan(input: { appId: string; startDate: string; endDate: string; kind: "performance" | "postbacks"; skanVersion?: "3" | "4"; dateType?: "install" | "arrival"; viewType?: "acquisition" | "retargeting" | "unified"; modeledConversionValues?: boolean; limit?: number }) {
    this.requireApp(input.appId); displayLimit(input.limit); if (!/^id\d+$/.test(input.appId)) throw new AppsFlyerError(400, "SKAN reports require one selected iOS app ID.");
    range(input.startDate, input.endDate, input.kind === "postbacks" ? 60 : 90);
    if (!["performance", "postbacks"].includes(input.kind) || input.skanVersion && !["3", "4"].includes(input.skanVersion) || input.dateType && !["install", "arrival"].includes(input.dateType) || input.viewType && !["acquisition", "retargeting", "unified"].includes(input.viewType)) throw new AppsFlyerError(400, "Choose native SKAN options.");
    if (input.kind === "postbacks" && input.dateType && input.dateType !== "arrival") throw new AppsFlyerError(400, "Aggregated postbacks use arrival dates.");
    const params = new URLSearchParams({ start_date: input.startDate, end_date: input.endDate, modeled_conversion_values: String(input.modeledConversionValues ?? false) });
    if (input.kind === "performance") { params.set("date_type", input.dateType ?? "install"); params.set("view_type", input.viewType ?? "unified"); }
    const version = input.skanVersion === "3" ? "v2" : "v3", family = input.kind === "performance" ? "skadnetworks" : "skadnetworks-postbacks";
    return { ...this.table(await this.request(`/api/${family}/${version}/data/app/${input.appId}`, params), input.limit), appId: input.appId, dateRange: { start: input.startDate, end: input.endDate }, skanVersion: input.skanVersion ?? "4", dateType: input.kind === "postbacks" ? "arrival" : input.dateType ?? "install", viewType: input.viewType ?? "unified", modeledConversionValues: input.modeledConversionValues ?? false, notes: ["SKAN postbacks, inferred install dates, redownloads and SDK-attributed installs are different measurements. Do not add them.", "SKAN cost/click/impression data can cover all campaign traffic, including traffic outside SKAN. Null values remain unavailable."] };
  }
}
