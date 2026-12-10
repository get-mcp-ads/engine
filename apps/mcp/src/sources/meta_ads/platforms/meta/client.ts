import { accountIsSelected } from "../../../../account-scope";
import { measurementParams } from "./reporting-context.js";

import { logger } from "../../core/logger.js";
import { RateLimiter } from "../../core/rate-limiter.js";

const META_GRAPH_API_BASE = "https://graph.facebook.com";
const DEFAULT_API_VERSION = "v26.0";
const DEFAULT_LIMIT = 500;
const META_REQUEST_TIMEOUT_MS = 15_000;
const MAX_PAGINATION_PAGES = 20;
const MAX_PAGINATION_ROWS = 10_000;
const MAX_PAGE_ROWS = 1_000;
const MAX_SEARCH_ENTITY_ROWS = 500;

function trustedMetaGraphUrl(
  rawUrl: string,
  apiVersion: string,
  expectedPathname?: string,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Meta Graph URL is invalid.");
  }

  const versionSegment = parsed.pathname.split("/").filter(Boolean)[0];
  if (
    parsed.protocol !== "https:"
    || parsed.origin !== META_GRAPH_API_BASE
    || parsed.username
    || parsed.password
    || parsed.port
    || parsed.hash
    || versionSegment !== apiVersion
    || (expectedPathname !== undefined && parsed.pathname !== expectedPathname)
  ) {
    throw new Error("Meta Graph URL failed the trusted origin, API-version, and route policy.");
  }

  parsed.searchParams.delete("access_token");
  return parsed;
}

export interface MetaApiError {
  message: string;
  type: string;
  code: number;
  error_subcode?: number;
  error_user_msg?: string;
  error_user_title?: string;
  fbtrace_id?: string;
}

export interface MetaAppCredentials {
  appId?: string;
  appSecret?: string;
}

export interface MetaTokenInfo {
  app_id?: string;
  user_id?: string;
  type?: string;
  expires_at?: number;
  data_access_expires_at?: number;
  is_valid: boolean;
  scopes?: string[];
}

export interface MetaAdAccount {
  id: string;
  account_id: string;
  name: string;
  currency: string;
  timezone_name: string;
  account_status: number;
}

interface MetaAdAccountsResponse {
  data: MetaAdAccount[];
  paging?: { cursors?: { before: string; after: string }; next?: string };
}

export interface MetaApiRequest {
  type: string;
  fields: string[];
  level: string;
  limit?: number;
  timeRange?: { since: string; until: string };
  datePreset?: string;
  timeIncrement?: number | string;
  breakdowns?: string[];
  actionBreakdowns?: string[];
  attributionWindows?: string[];
  attributionMode?: "account" | "adset" | "explicit";
  actionReportTime?: "impression" | "conversion" | "mixed";
  filtering?: Array<{ field: string; operator: string; value: unknown }>;
}

export interface InsightRow {
  [key: string]: unknown;
}

interface InsightsApiResponse {
  data: InsightRow[];
  paging?: { cursors?: { before: string; after: string }; next?: string };
}

export interface QueryPlan {
  requests: MetaApiRequest[];
  joinKeys: string[];
  calculatedMetrics: string[];
  errors: string[];
  warnings: string[];
}

export interface QueryDebugInfo {
  requestCount: number;
  rawRequests: MetaApiRequest[];
  calculatedMetrics: string[];
  joinKeys: string[];
  executionTimeMs: number;
  rowCount: number;
  warnings: string[];
}

export interface InsightsResponse {
  data: InsightRow[];
  debug: QueryDebugInfo;
}

export interface AdStudy {
  id: string;
  name?: string;
  type?: string;
  description?: string;
  created_time?: string;
  start_time?: string;
  end_time?: string;
  results_first_available_date?: string;
  canceled_time?: string;
  observation_end_time?: string;
  cooldown_start_time?: string;
}

export interface AdStudyCell {
  id: string;
  name?: string;
  treatment_percentage?: number;
  control_percentage?: number;
  ad_entities_count?: number;
}

export interface AdStudyObjective {
  id: string;
  name?: string;
  type?: string;
  is_primary?: boolean;
  last_updated_results?: string;
  results?: unknown;
  custom_attributes?: unknown;
}

interface AdStudiesResponse {
  data: AdStudy[];
  paging?: { next?: string };
}

interface AdStudyCellsResponse {
  data: AdStudyCell[];
  paging?: { next?: string };
}

interface AdStudyObjectivesResponse {
  data: AdStudyObjective[];
  paging?: { next?: string };
}

export class MetaApiException extends Error {
  public readonly code: number;
  public readonly type: string;
  public readonly subcode?: number;
  public readonly userMessage?: string;
  public readonly userTitle?: string;
  public readonly fbtraceId?: string;

  constructor(error: MetaApiError) {
    const fullMessage = error.error_user_msg
      ? `${error.message} — ${error.error_user_msg}`
      : error.message;
    super(fullMessage);
    this.name = "MetaApiException";
    this.code = error.code;
    this.type = error.type;
    this.subcode = error.error_subcode;
    this.userMessage = error.error_user_msg;
    this.userTitle = error.error_user_title;
    this.fbtraceId = error.fbtrace_id;
  }

  get isRateLimitError(): boolean {
    return this.code === 613 || this.code === 17;
  }

  get isAuthError(): boolean {
    return this.code === 190 || this.code === 102;
  }

  get isPermissionError(): boolean {
    return this.code === 200 || this.code === 10;
  }

  get isInvalidParameterError(): boolean {
    return this.code === 100;
  }

  get suggestion(): string {
    if (this.isRateLimitError) {
      return "Rate limit exceeded. Wait and retry with exponential backoff.";
    }
    if (this.isAuthError) {
      return "Authentication failed. Refresh the access token.";
    }
    if (this.isPermissionError) {
      return "Permission denied. Verify ad account access permissions.";
    }
    if (this.isInvalidParameterError) {
      return "Invalid parameter. Check metric/breakdown compatibility.";
    }
    return "Check the Meta API documentation for error details.";
  }
}

function normalizeInsightRow(row: InsightRow): InsightRow {
  const normalized = { ...row };

  if (normalized.ad_format_asset !== undefined) {
    const value = normalized.ad_format_asset as unknown;
    if (typeof value === "object" && value !== null) {
      const obj = value as Record<string, unknown>;
      if ("name" in obj && typeof obj.name === "string") {
        normalized.ad_format_asset = obj.name;
      } else if ("id" in obj) {
        normalized.ad_format_asset = String(obj.id);
      }
    }
  }

  if (normalized.media_type !== undefined) {
    const value = normalized.media_type as unknown;
    if (typeof value === "object" && value !== null) {
      const obj = value as Record<string, unknown>;
      if ("name" in obj && typeof obj.name === "string") {
        normalized.media_type = obj.name;
      } else if ("value" in obj && typeof obj.value === "string") {
        normalized.media_type = obj.value;
      }
    }
  }

  if (normalized.media_format !== undefined) {
    const value = normalized.media_format as unknown;
    if (typeof value === "object" && value !== null) {
      const obj = value as Record<string, unknown>;
      if ("name" in obj && typeof obj.name === "string") {
        normalized.media_format = obj.name;
      } else if ("value" in obj && typeof obj.value === "string") {
        normalized.media_format = obj.value;
      }
    }
  }

  return normalized;
}

export class MetaClient {
  private accessToken: string;
  public readonly apiVersion: string;
  private rateLimiter: RateLimiter;

  constructor(accessToken: string, apiVersion: string = DEFAULT_API_VERSION, private readonly allowedAccountIds?: string[], private readonly appCredentials?: MetaAppCredentials) {
    this.accessToken = accessToken;
    this.apiVersion = apiVersion;
    this.rateLimiter = new RateLimiter("meta");
  }

  setAccessToken(token: string): void {
    this.accessToken = token;
  }

  getAccessToken(): string {
    return this.accessToken;
  }

  private getBaseUrl(): string {
    return `${META_GRAPH_API_BASE}/${this.apiVersion}`;
  }

  private safeApiError(error: MetaApiError, fallbackCode: number, credential = this.accessToken): MetaApiError {
    const redact = (value: unknown): string | undefined => typeof value === "string"
      ? [credential, this.accessToken, this.appCredentials?.appSecret]
        .filter((secret): secret is string => Boolean(secret))
        .reduce((text, secret) => text.replaceAll(secret, "[redacted]"), value)
      : undefined;
    return {
      message: redact(error.message) ?? `Meta HTTP ${fallbackCode}`,
      type: redact(error.type) ?? "OAuthException",
      code: typeof error.code === "number" ? error.code : fallbackCode,
      error_subcode: typeof error.error_subcode === "number" ? error.error_subcode : undefined,
      error_user_msg: redact(error.error_user_msg),
      error_user_title: redact(error.error_user_title),
      fbtrace_id: redact(error.fbtrace_id),
    };
  }

  async fetchUrl(url: string): Promise<Record<string, unknown>> {
    const trustedUrl = trustedMetaGraphUrl(url, this.apiVersion);
    return this.rateLimiter.execute(async () => {
      logger.debug("meta", `fetchUrl: ${trustedUrl.origin}${trustedUrl.pathname}`);
      let response: Response;
      try {
        response = await fetch(trustedUrl, {
          headers: { Authorization: `Bearer ${this.accessToken}` },
          signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new Error("Meta could not be reached for this read-only request.");
      }
      if (!response.ok) {
        const errorData = await response.json().catch(() => null) as Record<string, unknown> | null;
        const errorInfo = (errorData?.error ?? {}) as Record<string, unknown>;
        throw new MetaApiException(this.safeApiError({
          message: (errorInfo.message as string) ?? `HTTP ${response.status}`,
          type: (errorInfo.type as string) ?? "OAuthException",
          code: (errorInfo.code as number) ?? response.status,
          error_subcode: errorInfo.error_subcode as number | undefined,
          error_user_msg: errorInfo.error_user_msg as string | undefined,
          error_user_title: errorInfo.error_user_title as string | undefined,
          fbtrace_id: errorInfo.fbtrace_id as string | undefined,
        }, response.status));
      }
      try { return await response.json() as Record<string, unknown>; }
      catch { throw new Error("Meta returned an unreadable response to this read-only request."); }
    });
  }

  private async request<T>(
    endpoint: string,
    params?: Record<string, string>,
    credential = this.accessToken,
  ): Promise<T> {
    return this.rateLimiter.execute(async () => {
      const url = new URL(`${this.getBaseUrl()}${endpoint}`);

      if (params) {
        for (const [key, value] of Object.entries(params)) {
          url.searchParams.append(key, value);
        }
      }

      logger.debug("meta", `GET ${endpoint}`, {
        fields: params?.fields?.slice(0, 120) ?? "(none)",
      });

      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${credential}`,
          },
          signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new Error("Meta could not be reached for this read-only request.");
      }

      let data: Record<string, unknown>;
      try { data = await response.json() as Record<string, unknown>; }
      catch { throw new Error("Meta returned an unreadable response to this read-only request."); }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Meta returned an invalid response to this read-only request.");
      }

      if (!response.ok || data.error) {
        const safeError = this.safeApiError((data.error ?? {}) as MetaApiError, response.status, credential);
        logger.error("meta", `API error on ${endpoint}`, safeError);
        throw new MetaApiException(safeError);
      }

      return data as T;
    });
  }

  async debugToken(): Promise<MetaTokenInfo> {
    const { appId, appSecret } = this.appCredentials ?? {};
    if (!appId || !appSecret) {
      throw new Error("Meta token metadata is unavailable because the server app credentials are not configured. This does not establish token expiry or missing permissions.");
    }
    const response = await this.request<{ data?: MetaTokenInfo }>("/debug_token", {
      input_token: this.accessToken,
    }, `${appId}|${appSecret}`);
    const data = response.data;
    if (!data || typeof data.is_valid !== "boolean" || (data.is_valid && data.app_id !== appId)) {
      throw new Error("Meta token inspection returned incomplete or mismatched app metadata. Token validity and permissions remain unverified.");
    }
    return {
      is_valid: data.is_valid,
      ...(typeof data.app_id === "string" ? { app_id: data.app_id } : {}),
      ...(typeof data.user_id === "string" ? { user_id: data.user_id } : {}),
      ...(typeof data.type === "string" ? { type: data.type } : {}),
      ...(typeof data.expires_at === "number" ? { expires_at: data.expires_at } : {}),
      ...(typeof data.data_access_expires_at === "number" ? { data_access_expires_at: data.data_access_expires_at } : {}),
      ...(Array.isArray(data.scopes) && data.scopes.every(scope => typeof scope === "string") ? { scopes: data.scopes } : {}),
    };
  }

  async getGrantedPermissions(): Promise<string[]> {
    type PermissionPage = { data?: { permission: string; status: string }[]; paging?: { next?: string } };
    const grants = new Set<string>();
    let page = await this.request<PermissionPage>("/me/permissions", { limit: "100" });
    for (let count = 1; count <= MAX_PAGINATION_PAGES; count++) {
      if (!Array.isArray(page.data) || page.data.some(row => !row || typeof row.permission !== "string" || !["granted", "declined", "expired"].includes(row.status))) {
        throw new Error("Meta permission inspection returned incomplete data. Granted permissions remain unknown.");
      }
      for (const row of page.data) if (row.status === "granted") grants.add(row.permission);
      if (!page.paging?.next) return [...grants];
      if (count === MAX_PAGINATION_PAGES) break;
      const url = trustedMetaGraphUrl(page.paging.next, this.apiVersion, `/${this.apiVersion}/me/permissions`);
      page = await this.fetchUrl(url.toString()) as PermissionPage;
    }
    throw new Error("Meta permission inspection was incomplete. Granted permissions remain unknown.");
  }

  async getCurrentUserIdentity(): Promise<{ id: string; name?: string }> {
    const data = await this.request<{ id?: unknown; name?: unknown }>("/me", { fields: "id,name" });
    if (typeof data.id !== "string" || !data.id) throw new Error("Meta did not return the connecting user's identity.");
    return { id: data.id, ...(typeof data.name === "string" ? { name: data.name } : {}) };
  }

  async getAdAccounts(): Promise<MetaAdAccount[]> {
    const allAccounts: MetaAdAccount[] = [];
    let nextUrl: string | undefined;
    let pageCount = 1;
    const expectedPathname = `/${this.apiVersion}/me/adaccounts`;

    const firstResponse = await this.request<MetaAdAccountsResponse>(
      "/me/adaccounts",
      {
        fields:
          "id,account_id,name,currency,timezone_name,account_status",
        limit: "100",
      },
    );

    allAccounts.push(...firstResponse.data.slice(0, MAX_PAGINATION_ROWS));
    nextUrl = firstResponse.paging?.next;

    while (
      nextUrl
      && pageCount < MAX_PAGINATION_PAGES
      && allAccounts.length < MAX_PAGINATION_ROWS
    ) {
      const paginatedData = await this.fetchPaginatedUrl<
        MetaAdAccountsResponse & { error?: MetaApiError }
      >(nextUrl, expectedPathname);

      if (paginatedData.error) {
        throw new MetaApiException(paginatedData.error);
      }

      const remainingRows = MAX_PAGINATION_ROWS - allAccounts.length;
      allAccounts.push(...paginatedData.data.slice(0, remainingRows));
      nextUrl = paginatedData.paging?.next;
      pageCount += 1;
    }

    if (nextUrl) {
      throw new Error("Meta ad-account pagination exceeded its page or row safety cap.");
    }

    return allAccounts.filter(account => accountIsSelected("meta_ads", this.allowedAccountIds, account.id));
  }

  async getAdAccount(adAccountId: string): Promise<MetaAdAccount> {
    const accountId = adAccountId.startsWith("act_")
      ? adAccountId
      : `act_${adAccountId}`;

    return this.request<MetaAdAccount>(`/${accountId}`, {
      fields:
        "id,account_id,name,currency,timezone_name,account_status",
    });
  }

  async fetchInsights(
    adAccountId: string,
    apiRequest: MetaApiRequest,
  ): Promise<InsightRow[]> {
    const accountId = adAccountId.startsWith("act_")
      ? adAccountId
      : `act_${adAccountId}`;

    const allRows: InsightRow[] = [];
    let nextUrl: string | undefined;
    let pageCount = 1;
    const expectedPathname = `/${this.apiVersion}/${accountId}/insights`;

    const params: Record<string, string> = {
      fields: apiRequest.fields.join(","),
      level: apiRequest.level,
      limit: String(Math.min(Math.max(apiRequest.limit || DEFAULT_LIMIT, 1), MAX_PAGE_ROWS)),
    };

    if (apiRequest.timeRange) {
      params.time_range = JSON.stringify({
        since: apiRequest.timeRange.since,
        until: apiRequest.timeRange.until,
      });
    } else if (apiRequest.datePreset) {
      params.date_preset = apiRequest.datePreset;
    }

    if (apiRequest.timeIncrement) {
      params.time_increment = String(apiRequest.timeIncrement);
    }

    if (apiRequest.breakdowns && apiRequest.breakdowns.length > 0) {
      params.breakdowns = apiRequest.breakdowns.join(",");
    }

    if (
      apiRequest.actionBreakdowns &&
      apiRequest.actionBreakdowns.length > 0
    ) {
      params.action_breakdowns = apiRequest.actionBreakdowns.join(",");
    }

    Object.assign(params, measurementParams(apiRequest));

    if (apiRequest.filtering && apiRequest.filtering.length > 0) {
      params.filtering = JSON.stringify(apiRequest.filtering);
    }

    logger.info("meta", "Fetching insights", {
      type: apiRequest.type,
      accountId,
      breakdowns: params.breakdowns || "(none)",
      action_breakdowns: params.action_breakdowns || "(none)",
      fieldCount: apiRequest.fields.length,
    });

    const firstResponse = await this.request<InsightsApiResponse>(
      `/${accountId}/insights`,
      params,
    );

    allRows.push(...firstResponse.data.slice(0, MAX_PAGINATION_ROWS).map(normalizeInsightRow));
    nextUrl = firstResponse.paging?.next;

    while (
      nextUrl
      && pageCount < MAX_PAGINATION_PAGES
      && allRows.length < MAX_PAGINATION_ROWS
    ) {
      const data = await this.fetchPaginatedUrl<
        InsightsApiResponse & { error?: MetaApiError }
      >(nextUrl, expectedPathname);

      if (data.error) {
        throw new MetaApiException(data.error);
      }

      const remainingRows = MAX_PAGINATION_ROWS - allRows.length;
      allRows.push(...data.data.slice(0, remainingRows).map(normalizeInsightRow));
      nextUrl = data.paging?.next;
      pageCount += 1;
    }

    if (nextUrl) {
      throw new Error("Meta insights pagination exceeded its page or row safety cap.");
    }

    return allRows;
  }

  async executeQueryPlan(
    adAccountId: string,
    plan: QueryPlan,
    mergeResults: (
      results: Record<string, unknown>[][],
      joinKeys: string[],
    ) => Record<string, unknown>[],
  ): Promise<{ data: InsightRow[]; debug: QueryDebugInfo }> {
    const startTime = Date.now();

    if (plan.errors.length > 0) {
      throw new Error(`Query plan has errors: ${plan.errors.join(", ")}`);
    }

    const results: InsightRow[][] = [];

    for (const request of plan.requests) {
      const rows = await this.fetchInsights(adAccountId, request);
      results.push(rows);
    }

    const mergedData = mergeResults(
      results as Record<string, unknown>[][],
      plan.joinKeys,
    ) as InsightRow[];

    const executionTimeMs = Date.now() - startTime;

    return {
      data: mergedData,
      debug: {
        requestCount: plan.requests.length,
        rawRequests: plan.requests,
        calculatedMetrics: plan.calculatedMetrics,
        joinKeys: plan.joinKeys,
        executionTimeMs,
        rowCount: mergedData.length,
        warnings: plan.warnings,
      },
    };
  }

  async fetchEntityMetadata(
    entityIds: string[],
    fields: string[],
  ): Promise<Map<string, Record<string, unknown>>> {
    const result = new Map<string, Record<string, unknown>>();
    if (entityIds.length === 0 || fields.length === 0) return result;

    const BATCH_SIZE = 50;
    const fieldsStr = fields.join(",");

    for (let i = 0; i < entityIds.length; i += BATCH_SIZE) {
      const batch = entityIds.slice(i, i + BATCH_SIZE);
      const idsStr = batch.join(",");

      const data = await this.request<
        Record<string, Record<string, unknown>>
      >("", { ids: idsStr, fields: fieldsStr });

      for (const [entityId, metadata] of Object.entries(data)) {
        if (metadata && typeof metadata === "object") {
          result.set(entityId, metadata);
        }
      }
    }

    return result;
  }

  async getAsyncReportStatus(reportRunId: string): Promise<{
    id: string;
    async_status:
      | "Job Not Started"
      | "Job Started"
      | "Job Running"
      | "Job Completed"
      | "Job Failed"
      | "Job Skipped";
    async_percent_completion: number;
    account_id?: string;
  }> {
    return this.request(`/${reportRunId}`, {
      fields: "id,account_id,async_status,async_percent_completion",
    });
  }

  async getAsyncReportResults(
    reportRunId: string,
    { pageSize = 500, maxRows = MAX_PAGINATION_ROWS, maxPages = MAX_PAGINATION_PAGES }: { pageSize?: number; maxRows?: number; maxPages?: number } = {},
  ): Promise<InsightRow[]> {
    const allRows: InsightRow[] = [];
    let nextUrl: string | undefined;
    let pageCount = 1;
    const expectedPathname = `/${this.apiVersion}/${reportRunId}/insights`;

    const firstResponse = await this.request<InsightsApiResponse>(
      `/${reportRunId}/insights`,
      { limit: String(pageSize) },
    );

    allRows.push(...firstResponse.data.slice(0, maxRows));
    nextUrl = firstResponse.paging?.next;

    while (
      nextUrl
      && pageCount < maxPages
      && allRows.length < maxRows
    ) {
      const data = await this.fetchPaginatedUrl<
        InsightsApiResponse & { error?: MetaApiError }
      >(nextUrl, expectedPathname);

      if (data.error) {
        throw new MetaApiException(data.error);
      }

      const remainingRows = maxRows - allRows.length;
      allRows.push(...data.data.slice(0, remainingRows));
      nextUrl = data.paging?.next;
      pageCount += 1;
    }

    if (nextUrl) {
      throw new Error("Meta async-report pagination exceeded its page or row safety cap.");
    }

    return allRows;
  }

  async downloadAsyncReportCsv(reportRunId: string): Promise<ReadableStream<Uint8Array>> {
    if (!/^\d+$/.test(reportRunId)) throw new Error("Invalid report run ID.");
    const run = (await this.request(`/${reportRunId}`, { fields: "async_report_url" })) as { async_report_url?: unknown };
    let url: URL;
    const source = typeof run.async_report_url === "string" && /^https:\/\//.test(run.async_report_url) ? "async_report_url" : "export_report";
    if (source === "async_report_url" && typeof run.async_report_url === "string") {
      url = new URL(run.async_report_url);
    } else {
      url = new URL("https://www.facebook.com/ads/ads_insights/export_report");
      url.searchParams.set("report_run_id", reportRunId);
      url.searchParams.set("format", "csv");
    }
    if (url.hostname === "facebook.com" || url.hostname.endsWith(".facebook.com")) url.searchParams.set("access_token", this.accessToken);
    return this.rateLimiter.execute(async () => {
      for (let hop = 0; hop < 4; hop++) {
        const host = url.hostname;
        const trusted = url.protocol === "https:" && (host === "www.facebook.com" || host.endsWith(".facebook.com") || host.endsWith(".fbcdn.net") || host.endsWith(".fbsbx.com"));
        if (!trusted) throw new Error("Meta redirected the report download to an untrusted host.");
        if (host !== "facebook.com" && !host.endsWith(".facebook.com")) url.searchParams.delete("access_token");
        let response: Response;
        try {
          const meta = host === "facebook.com" || host.endsWith(".facebook.com");
          response = await fetch(url.toString(), { redirect: "manual", signal: AbortSignal.timeout(120_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; GetMCPAds/1.0; +https://www.getmcpads.com)", Accept: "text/csv,*/*", ...(meta ? { Authorization: `Bearer ${this.accessToken}` } : {}) } });
        } catch {
          throw new Error("Meta could not be reached to download this report.");
        }
        if (response.status >= 300 && response.status < 400) {
          const next = response.headers.get("location");
          await response.body?.cancel();
          if (!next) throw new Error("Meta redirected the report download without a location.");
          url = new URL(next, url);
          continue;
        }
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new MetaApiException(this.safeApiError({ message: `Meta refused the report download (HTTP ${response.status}).`, type: "OAuthException", code: response.status }, response.status));
        }
        const type = response.headers.get("content-type") ?? "";
        if (type.includes("text/html") || type.includes("json")) {
          const head = (await response.text().catch(() => "")).slice(0, 20_000);
          const title = (/<title[^>]*>([^<]{0,120})/i.exec(head)?.[1] ?? "").replace(/\s+/g, " ").trim();
          throw new Error(`Meta answered the report download with something other than a CSV file (${type.split(";")[0] || "no content type"} from ${url.hostname}${url.pathname}, via ${source}, ${hop} redirects${title ? `, page "${title}"` : ""}).`);
        }
        return response.body;
      }
      throw new Error("Meta redirected the report download too many times.");
    });
  }

  async startAsyncInsights(adAccountId: string, params: Record<string, string>): Promise<string> {
    const accountId = adAccountId.startsWith("act_") ? adAccountId : `act_${adAccountId}`;
    return this.rateLimiter.execute(async () => {
      let response: Response;
      try {
        response = await fetch(`${this.getBaseUrl()}/${accountId}/insights`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Bearer ${this.accessToken}`,
          },
          body: new URLSearchParams(params).toString(),
          signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new Error("Meta could not be reached to start this report.");
      }
      let data: Record<string, unknown>;
      try { data = await response.json() as Record<string, unknown>; }
      catch { throw new Error("Meta returned an unreadable response when starting this report."); }
      if (!response.ok || data?.error) {
        const safeError = this.safeApiError((data?.error ?? {}) as MetaApiError, response.status);
        logger.error("meta", `API error starting async insights on ${accountId}`, safeError);
        throw new MetaApiException(safeError);
      }
      const id = data.report_run_id;
      if (typeof id !== "string" && typeof id !== "number") throw new Error("Meta did not return a report run ID.");
      return String(id);
    });
  }

  async waitForAsyncReport(
    reportRunId: string,
    pollIntervalMs: number = 2000,
    maxWaitMs: number = 300000,
  ): Promise<InsightRow[]> {
    const startTime = Date.now();

    while (Date.now() - startTime < maxWaitMs) {
      const status = await this.getAsyncReportStatus(reportRunId);

      if (status.async_status === "Job Completed") {
        return this.getAsyncReportResults(reportRunId);
      }

      if (status.async_status === "Job Failed") {
        throw new Error(`Async report failed: ${reportRunId}`);
      }

      if (status.async_status === "Job Skipped") {
        throw new Error(`Async report was skipped: ${reportRunId}`);
      }

      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    throw new Error(`Async report timed out after ${maxWaitMs}ms`);
  }

  async getAdStudies(adAccountId: string): Promise<AdStudy[]> {
    const accountId = adAccountId.startsWith("act_")
      ? adAccountId
      : `act_${adAccountId}`;

    const fields = [
      "id",
      "name",
      "type",
      "description",
      "created_time",
      "start_time",
      "end_time",
      "results_first_available_date",
      "canceled_time",
      "observation_end_time",
      "cooldown_start_time",
    ].join(",");

    const seenIds = new Set<string>();
    const allStudies: AdStudy[] = [];
    let remainingPageBudget = MAX_PAGINATION_PAGES;

    const fetchFromEdge = async (endpoint: string) => {
      try {
        if (remainingPageBudget < 1 || allStudies.length >= MAX_PAGINATION_ROWS) return;
        remainingPageBudget -= 1;
        const firstResponse = await this.request<AdStudiesResponse>(
          endpoint,
          { fields, limit: "100" },
        );

        for (const study of firstResponse.data.slice(0, MAX_PAGINATION_ROWS - allStudies.length)) {
          if (!seenIds.has(study.id)) {
            seenIds.add(study.id);
            allStudies.push(study);
          }
        }

        let nextUrl = firstResponse.paging?.next;
        const expectedPathname = `/${this.apiVersion}${endpoint}`;
        while (
          nextUrl
          && remainingPageBudget > 0
          && allStudies.length < MAX_PAGINATION_ROWS
        ) {
          remainingPageBudget -= 1;
          const data = await this.fetchPaginatedUrl<
            AdStudiesResponse & { error?: MetaApiError }
          >(nextUrl, expectedPathname);
          if (data.error) break;
          for (const study of data.data.slice(0, MAX_PAGINATION_ROWS - allStudies.length)) {
            if (!seenIds.has(study.id)) {
              seenIds.add(study.id);
              allStudies.push(study);
            }
          }
          nextUrl = data.paging?.next;
        }
      } catch (e) {
        logger.warn(
          "meta",
          `Failed to fetch from ${endpoint}`,
          e instanceof Error ? e.message : e,
        );
      }
    };

    await fetchFromEdge(`/${accountId}/ad_studies`);

    try {
      const accountInfo = await this.request<{
        business?: { id: string };
      }>(`/${accountId}`, { fields: "business{id}" });
      if (accountInfo.business?.id) {
        await fetchFromEdge(`/${accountInfo.business.id}/ad_studies`);
      }
    } catch (e) {
      logger.warn(
        "meta",
        "Failed to fetch business for ad account",
        e instanceof Error ? e.message : e,
      );
    }

    await fetchFromEdge("/me/ad_studies");

    return allStudies;
  }

  async getAdStudyCells(studyId: string): Promise<AdStudyCell[]> {
    const fields = [
      "id",
      "name",
      "treatment_percentage",
      "control_percentage",
      "ad_entities_count",
    ].join(",");

    const response = await this.request<AdStudyCellsResponse>(
      `/${studyId}/cells`,
      { fields, limit: "100" },
    );

    return response.data;
  }

  async getAdStudyObjectives(
    studyId: string,
    breakdowns?: string[],
  ): Promise<AdStudyObjective[]> {
    const fields = [
      "id",
      "name",
      "type",
      "is_primary",
      "last_updated_results",
      "results",
    ].join(",");

    const params: Record<string, string> = { fields, limit: "100" };
    if (breakdowns && breakdowns.length > 0) {
      params.breakdowns = JSON.stringify(breakdowns);
    }

    const response = await this.request<AdStudyObjectivesResponse>(
      `/${studyId}/objectives`,
      params,
    );

    return response.data;
  }

  async getAdStudyObjectivesBasic(
    studyId: string,
  ): Promise<AdStudyObjective[]> {
    const fields = ["id", "name", "type", "is_primary"].join(",");

    const response = await this.request<AdStudyObjectivesResponse>(
      `/${studyId}/objectives`,
      { fields, limit: "100" },
    );

    return response.data;
  }

  async getStudyCellEntities(
    cellId: string,
    entityType: "campaigns" | "adsets" | "adaccounts",
  ): Promise<Array<{ id: string; name?: string }>> {
    const response = await this.request<{
      data: Array<{ id: string; name?: string }>;
    }>(`/${cellId}/${entityType}`, { fields: "id,name", limit: "200" });

    return response.data;
  }

  async getPages(): Promise<
    Array<{ id: string; name: string; picture?: string }>
  > {
    const pages: Array<{
      id: string;
      name: string;
      picture?: string;
    }> = [];
    let nextUrl: string | null = null;
    let pageCount = 1;
    const expectedPathname = `/${this.apiVersion}/me/accounts`;

    const firstPage = await this.request<{
      data: Array<{
        id: string;
        name: string;
        picture?: { data?: { url?: string } };
      }>;
      paging?: { next?: string };
    }>("/me/accounts", {
      fields: "id,name,picture{url}",
      limit: "200",
    });

    for (const p of (firstPage.data || []).slice(0, MAX_PAGINATION_ROWS)) {
      pages.push({
        id: p.id,
        name: p.name,
        picture: p.picture?.data?.url,
      });
    }
    nextUrl = firstPage.paging?.next || null;

    while (
      nextUrl
      && pageCount < MAX_PAGINATION_PAGES
      && pages.length < MAX_PAGINATION_ROWS
    ) {
      const data = await this.fetchPaginatedUrl<{
        data: Array<{
          id: string;
          name: string;
          picture?: { data?: { url?: string } };
        }>;
        paging?: { next?: string };
        error?: MetaApiError;
      }>(nextUrl, expectedPathname);
      if (data.error) break;
      for (const p of (data.data || []).slice(0, MAX_PAGINATION_ROWS - pages.length)) {
        pages.push({
          id: p.id,
          name: p.name,
          picture: p.picture?.data?.url,
        });
      }
      nextUrl = data.paging?.next || null;
      pageCount += 1;
    }

    if (nextUrl) {
      throw new Error("Meta managed-page pagination exceeded its page or row safety cap.");
    }

    return pages;
  }

  async getInstagramAccounts(
    accountId: string,
  ): Promise<
    Array<{ id: string; username: string; profilePicture?: string }>
  > {
    const formattedId = accountId.startsWith("act_")
      ? accountId
      : `act_${accountId}`;
    const accounts: Array<{
      id: string;
      username: string;
      profilePicture?: string;
    }> = [];

    try {
      const result = await this.request<{
        data: Array<{
          id: string;
          username?: string;
          profile_picture_url?: string;
        }>;
        paging?: { next?: string };
      }>(`/${formattedId}/instagram_accounts`, {
        fields: "id,username,profile_picture_url",
      });

      for (const a of result.data || []) {
        accounts.push({
          id: a.id,
          username: a.username || a.id,
          profilePicture: a.profile_picture_url,
        });
      }
    } catch {
    }

    return accounts;
  }

  async searchEntities(
    accountId: string,
    entityType: "campaign" | "adset" | "ad",
    options: {
      nameFilter?: string;
      statusFilter?: string[];
      fields?: string[];
      limit?: number;
    } = {},
  ): Promise<Array<Record<string, unknown>>> {
    const formattedId = accountId.startsWith("act_")
      ? accountId
      : `act_${accountId}`;
    const edge =
      entityType === "campaign"
        ? "campaigns"
        : entityType === "adset"
          ? "adsets"
          : "ads";

    const defaultFields: Record<string, string[]> = {
      campaign: [
        "name",
        "status",
        "effective_status",
        "objective",
        "daily_budget",
        "lifetime_budget",
        "created_time",
        "updated_time",
      ],
      adset: [
        "name",
        "status",
        "effective_status",
        "campaign_id",
        "daily_budget",
        "lifetime_budget",
        "optimization_goal",
        "billing_event",
        "targeting",
        "created_time",
      ],
      ad: [
        "name",
        "status",
        "effective_status",
        "adset_id",
        "campaign_id",
        "creative{id,name,thumbnail_url}",
        "created_time",
      ],
    };

    const fields = options.fields?.length
      ? options.fields
      : defaultFields[entityType];
    const limit = Math.min(Math.max(options.limit ?? 50, 1), MAX_SEARCH_ENTITY_ROWS);

    const params: Record<string, string> = {
      fields: fields!.join(","),
      limit: String(limit),
    };

    const filters: Array<{
      field: string;
      operator: string;
      value: string | string[];
    }> = [];
    if (options.nameFilter) {
      filters.push({
        field: "name",
        operator: "CONTAIN",
        value: options.nameFilter,
      });
    }
    if (options.statusFilter?.length) {
      filters.push({
        field: "effective_status",
        operator: "IN",
        value: options.statusFilter,
      });
    }
    if (filters.length > 0) {
      params.filtering = JSON.stringify(filters);
    }

    const results: Array<Record<string, unknown>> = [];
    let nextUrl: string | null = null;
    let pageCount = 1;
    const expectedPathname = `/${this.apiVersion}/${formattedId}/${edge}`;

    const firstPage = await this.request<{
      data: Array<Record<string, unknown>>;
      paging?: { next?: string };
    }>(`/${formattedId}/${edge}`, params);

    results.push(...(firstPage.data || []));
    nextUrl = firstPage.paging?.next || null;

    while (nextUrl && results.length < limit && pageCount < MAX_PAGINATION_PAGES) {
      const data = await this.fetchPaginatedUrl<{
        data: Array<Record<string, unknown>>;
        paging?: { next?: string };
        error?: MetaApiError;
      }>(nextUrl, expectedPathname);
      if (data.error) break;
      results.push(...(data.data || []));
      nextUrl = data.paging?.next || null;
      pageCount += 1;
    }

    if (nextUrl && results.length < limit && pageCount >= MAX_PAGINATION_PAGES) {
      throw new Error("Meta pagination exceeded the 20-page safety cap.");
    }

    return results.slice(0, limit);
  }

  async getAdPreview(
    adId: string,
    format: string = "DESKTOP_FEED_STANDARD",
  ): Promise<{ body: string }> {
    const response = await this.request<{
      data: Array<{ body: string }>;
    }>(`/${adId}/previews`, { ad_format: format });
    return response.data[0] || { body: "" };
  }

  async getCampaign(
    campaignId: string,
  ): Promise<Record<string, unknown>> {
    return this.request(`/${campaignId}`, {
      fields:
        "id,name,status,daily_budget,lifetime_budget,objective,bid_strategy,spend_cap,special_ad_categories",
    });
  }

  async getAdSet(adSetId: string): Promise<Record<string, unknown>> {
    return this.request(`/${adSetId}`, {
      fields:
        "id,name,status,daily_budget,lifetime_budget,bid_amount,billing_event,optimization_goal,targeting,start_time,end_time",
    });
  }

  async getAd(adId: string): Promise<Record<string, unknown>> {
    return this.request(`/${adId}`, {
      fields:
        "id,name,status,effective_status,creative{id,name,object_story_spec,call_to_action_type,link_url,image_url,video_id,thumbnail_url}",
    });
  }

  async getCreative(
    creativeId: string,
  ): Promise<Record<string, unknown>> {
    return this.request(`/${creativeId}`, {
      fields:
        "id,name,object_story_spec,asset_feed_spec,call_to_action_type,link_url,image_url,video_id,thumbnail_url,effective_object_story_id,object_type",
    });
  }

  private async fetchPaginatedUrl<T>(url: string, expectedPathname: string): Promise<T> {
    const trustedUrl = trustedMetaGraphUrl(url, this.apiVersion, expectedPathname);
    return this.rateLimiter.execute(async () => {
      const response = await fetch(trustedUrl, {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
        signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS),
      });
      return (await response.json()) as T;
    });
  }
}

export function getDateRangeFromPreset(
  preset: string,
): { since: string; until: string } | null {
  const today = new Date();
  const formatDate = (d: Date): string => d.toISOString().split("T")[0]!;

  switch (preset) {
    case "today":
      return { since: formatDate(today), until: formatDate(today) };

    case "yesterday": {
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      return {
        since: formatDate(yesterday),
        until: formatDate(yesterday),
      };
    }

    case "last_7d": {
      const d = new Date(today);
      d.setDate(d.getDate() - 7);
      return { since: formatDate(d), until: formatDate(today) };
    }

    case "last_14d": {
      const d = new Date(today);
      d.setDate(d.getDate() - 14);
      return { since: formatDate(d), until: formatDate(today) };
    }

    case "last_28d": {
      const d = new Date(today);
      d.setDate(d.getDate() - 28);
      return { since: formatDate(d), until: formatDate(today) };
    }

    case "last_30d": {
      const d = new Date(today);
      d.setDate(d.getDate() - 30);
      return { since: formatDate(d), until: formatDate(today) };
    }

    case "last_90d": {
      const d = new Date(today);
      d.setDate(d.getDate() - 90);
      return { since: formatDate(d), until: formatDate(today) };
    }

    case "this_month": {
      const firstOfMonth = new Date(
        today.getFullYear(),
        today.getMonth(),
        1,
      );
      return {
        since: formatDate(firstOfMonth),
        until: formatDate(today),
      };
    }

    case "last_month": {
      const firstOfLastMonth = new Date(
        today.getFullYear(),
        today.getMonth() - 1,
        1,
      );
      const lastOfLastMonth = new Date(
        today.getFullYear(),
        today.getMonth(),
        0,
      );
      return {
        since: formatDate(firstOfLastMonth),
        until: formatDate(lastOfLastMonth),
      };
    }

    default:
      return null;
  }
}
