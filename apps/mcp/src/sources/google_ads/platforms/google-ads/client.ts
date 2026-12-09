import { cachedGoogleToken, forgetGoogleToken, reportGoogleRefreshFailure, type GoogleRefreshFailureHook } from "@get-mcp-ads/db/google-oauth";
import { accountIsSelected, normalizeAccountId } from "../../../../account-scope";

import {
  GoogleAdsCustomer,
  GoogleAdsRow,
  GoogleAdsInsightRow,
  GoogleAdsQueryRequest,
  GoogleAdsQueryDebugInfo,
  GoogleAdsApiException,
  EngineGoogleAdsCalculatedMetrics,
  GOOGLE_ADS_API_BASE_URL,
  MICRO_CURRENCY_FACTOR,
  CAMEL_TO_SNAKE_METRIC_MAP,
  CAMEL_TO_SNAKE_SEGMENT_MAP,
  stripCustomerId,
  GenerateKeywordHistoricalMetricsRequest,
  GenerateKeywordHistoricalMetricsResponse,
  GenerateKeywordIdeasRequest,
  GenerateKeywordIdeasResponse,
  GenerateKeywordForecastMetricsRequest,
  GenerateKeywordForecastMetricsResponse,
  GenerateAdGroupThemesRequest,
  GenerateAdGroupThemesResponse,
  SearchGoogleAdsFieldsRequest,
  SearchGoogleAdsFieldsResponse,
  SuggestGeoTargetConstantsRequest,
  SuggestGeoTargetConstantsResponse,
} from "./types.js";

interface GoogleAdsRefreshTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

export { GoogleAdsApiException } from "./types.js";
import { planQuery } from "./query-planner.js";
import { calculateMetrics } from "./calculated-metrics.js";
import { logger } from "../../core/logger.js";
import { KeywordPlannerRateLimiter, RateLimiter } from "../../core/rate-limiter.js";
import { isGoogleAdsReadOnlyServicePath } from "./read-rpc.js";
import { NO_REDIRECT, refuseRedirect } from "../../../../redirects";

const DEFAULT_GOOGLE_ADS_REQUEST_TIMEOUT_MS = 30_000;

function googleAdsRequestTimeoutMs(): number {
  const parsed = Number(process.env["GOOGLE_ADS_REQUEST_TIMEOUT_MS"]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_GOOGLE_ADS_REQUEST_TIMEOUT_MS;
}

export interface GoogleAdsClientConfig {
  allowedAccountIds?: string[];
  loginCustomers?: Record<string, string>;
  developerToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  loginCustomerId?: string;
  onRefreshFailure?: GoogleRefreshFailureHook;
}

const REFRESH_FAILURES = new WeakSet<Error>();

export class GoogleAdsClient {
  private developerToken: string;
  private clientId: string;
  private clientSecret: string;
  private refreshToken: string;
  private loginCustomerId?: string;
  private accessToken: string = "";
  private tokenExpiresAt: number = 0;
  private rateLimiter = new RateLimiter();
  private keywordPlannerRateLimiter = new KeywordPlannerRateLimiter();

  constructor(private readonly config: GoogleAdsClientConfig) {
    this.developerToken = config.developerToken;
    this.clientId = config.clientId;
    this.clientSecret = config.clientSecret;
    this.refreshToken = config.refreshToken;
    this.loginCustomerId = config.loginCustomerId
      ? stripCustomerId(config.loginCustomerId)
      : undefined;
  }

  private async refreshAccessToken(): Promise<GoogleAdsRefreshTokenResponse> {
    return cachedGoogleToken(this.clientId, this.refreshToken, () => this.requestAccessToken());
  }

  private async requestAccessToken(): Promise<GoogleAdsRefreshTokenResponse> {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: this.refreshToken,
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }),
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({})) as Record<string, string>;
      await reportGoogleRefreshFailure(this.config.onRefreshFailure, errBody);
      const failure = new GoogleAdsApiException(
        errBody.error_description || errBody.error || "Failed to refresh token",
        response.status,
        errBody.error
      );
      REFRESH_FAILURES.add(failure);
      throw failure;
    }

    return response.json() as Promise<GoogleAdsRefreshTokenResponse>;
  }

  private async ensureValidToken(): Promise<void> {
    if (!this.accessToken || Date.now() >= this.tokenExpiresAt - 60_000) {
      logger.info("google-ads", "Refreshing access token");
      const tokenResponse = await this.refreshAccessToken();
      this.accessToken = tokenResponse.access_token;
      this.tokenExpiresAt = Date.now() + (tokenResponse.expires_in ?? 3600) * 1000;
      logger.info("google-ads", "Access token refreshed successfully");
    }
  }

  private getHeaders(url?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.accessToken}`,
      "developer-token": this.developerToken,
      "Content-Type": "application/json",
    };

    const customerId = url?.match(/\/customers\/(\d+)(?:[/:]|$)/)?.[1];
    const manager = customerId ? this.config.loginCustomers?.[customerId] ?? this.loginCustomerId : this.loginCustomerId;
    if (manager) headers["login-customer-id"] = manager;

    return headers;
  }

  private async request<T>(
    url: string,
    options: RequestInit = {},
    beforeAttempt?: () => Promise<void>,
    deadlineAtMs?: number
  ): Promise<T> {
    try {
      return await this.requestOnce<T>(url, options, beforeAttempt, deadlineAtMs);
    } catch (error) {
      if (!(error instanceof GoogleAdsApiException) || error.code !== 401 || REFRESH_FAILURES.has(error)) throw error;
      await forgetGoogleToken(this.clientId, this.refreshToken);
      this.accessToken = "";
      this.tokenExpiresAt = 0;
      return this.requestOnce<T>(url, options, beforeAttempt, deadlineAtMs);
    }
  }

  private async requestOnce<T>(
    url: string,
    options: RequestInit = {},
    beforeAttempt?: () => Promise<void>,
    deadlineAtMs?: number
  ): Promise<T> {
    await this.ensureValidToken();

    return this.rateLimiter.execute<T>(async () => {
      await beforeAttempt?.();

      const controller = new AbortController();
      const configuredTimeoutMs = googleAdsRequestTimeoutMs();
      const remainingTimeMs = deadlineAtMs === undefined
        ? configuredTimeoutMs
        : deadlineAtMs - Date.now();
      if (remainingTimeMs <= 0) {
        throw new GoogleAdsApiException(
          "Google Ads request skipped because the MCP tool time budget was exhausted",
          408,
          "TIME_BUDGET_EXHAUSTED"
        );
      }
      const timeoutMs = Math.min(configuredTimeoutMs, remainingTimeMs);
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetch(url, {
          ...options,
          signal: controller.signal,
          headers: {
            ...this.getHeaders(url),
            ...options.headers,
          },
        });
        refuseRedirect(response, "Google Ads API");

        if (!response.ok) {
          const errorBody = await response.json().catch(() => ({})) as any;
          const errorDetails = errorBody?.error;

          logger.debug("google-ads", `API Error: ${response.status}`, errorBody);

          const gaErrors = errorDetails?.details?.[0]?.errors
            ?? errorBody?.[0]?.error?.details?.[0]?.errors;
          const requestId = errorDetails?.details?.[0]?.requestId
            ?? errorBody?.[0]?.error?.details?.[0]?.requestId;
          const detailedMessage = gaErrors?.[0]?.message
            || errorDetails?.message
            || `Request failed: ${response.statusText}`;

          throw new GoogleAdsApiException(
            detailedMessage,
            response.status,
            errorDetails?.status,
            requestId,
            gaErrors
          );
        }

        return response.json() as Promise<T>;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          throw new GoogleAdsApiException(
            `Google Ads API request timed out after ${Math.round(timeoutMs / 1000)} seconds`,
            408,
            "TIMEOUT"
          );
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    });
  }

  async searchStream(customerId: string, gaqlQuery: string): Promise<GoogleAdsRow[]> {
    const cleanCustomerId = stripCustomerId(customerId);
    const url = `${GOOGLE_ADS_API_BASE_URL}/customers/${cleanCustomerId}/googleAds:searchStream`;

    const response = await this.request<Array<{ results?: GoogleAdsRow[]; fieldMask?: string; requestId?: string }>>(
      url,
      {
        method: "POST",
        body: JSON.stringify({ query: gaqlQuery }),
      }
    );

    const allRows: GoogleAdsRow[] = [];
    for (const batch of response) {
      if (batch.results) {
        allRows.push(...batch.results.filter(row => {
          const customer = row.customerClient as Record<string, unknown> | undefined;
          return !customer || accountIsSelected("google_ads", this.config.allowedAccountIds, String(customer.id ?? customer.clientCustomer ?? ""));
        }));
      }
    }

    return allRows;
  }

  async search(
    customerId: string,
    gaqlQuery: string,
    pageToken?: string
  ): Promise<{ results: GoogleAdsRow[]; nextPageToken?: string; totalResultsCount?: string }> {
    const cleanCustomerId = stripCustomerId(customerId);
    const url = `${GOOGLE_ADS_API_BASE_URL}/customers/${cleanCustomerId}/googleAds:search`;

    const body: Record<string, unknown> = { query: gaqlQuery };
    if (pageToken) body.pageToken = pageToken;

    return this.request(url, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async generateKeywordHistoricalMetrics(
    customerId: string,
    body: GenerateKeywordHistoricalMetricsRequest
  ): Promise<GenerateKeywordHistoricalMetricsResponse> {
    const cleanCustomerId = stripCustomerId(customerId);
    const url = `${GOOGLE_ADS_API_BASE_URL}/customers/${cleanCustomerId}:generateKeywordHistoricalMetrics`;
    return this.request(
      url,
      { method: "POST", body: JSON.stringify(body) },
      () => this.keywordPlannerRateLimiter.acquire(cleanCustomerId)
    );
  }

  async generateKeywordIdeas(
    customerId: string,
    body: GenerateKeywordIdeasRequest
  ): Promise<GenerateKeywordIdeasResponse> {
    const cleanCustomerId = stripCustomerId(customerId);
    const url = `${GOOGLE_ADS_API_BASE_URL}/customers/${cleanCustomerId}:generateKeywordIdeas`;
    return this.request(
      url,
      { method: "POST", body: JSON.stringify(body) },
      () => this.keywordPlannerRateLimiter.acquire(cleanCustomerId)
    );
  }

  async generateKeywordForecastMetrics(
    customerId: string,
    body: GenerateKeywordForecastMetricsRequest,
    deadlineAtMs?: number
  ): Promise<GenerateKeywordForecastMetricsResponse> {
    const cleanCustomerId = stripCustomerId(customerId);
    const url = `${GOOGLE_ADS_API_BASE_URL}/customers/${cleanCustomerId}:generateKeywordForecastMetrics`;
    return this.request(
      url,
      { method: "POST", body: JSON.stringify(body) },
      () => this.keywordPlannerRateLimiter.acquire(cleanCustomerId),
      deadlineAtMs
    );
  }

  async searchGoogleAdsFields(
    body: SearchGoogleAdsFieldsRequest
  ): Promise<SearchGoogleAdsFieldsResponse> {
    const url = `${GOOGLE_ADS_API_BASE_URL}/googleAdsFields:search`;
    return this.request(url, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async suggestGeoTargetConstants(
    body: SuggestGeoTargetConstantsRequest
  ): Promise<SuggestGeoTargetConstantsResponse> {
    const url = `${GOOGLE_ADS_API_BASE_URL}/geoTargetConstants:suggest`;
    return this.request(url, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async generateAdGroupThemes(
    customerId: string,
    body: GenerateAdGroupThemesRequest
  ): Promise<GenerateAdGroupThemesResponse> {
    const cleanCustomerId = stripCustomerId(customerId);
    const url = `${GOOGLE_ADS_API_BASE_URL}/customers/${cleanCustomerId}:generateAdGroupThemes`;
    return this.request(
      url,
      { method: "POST", body: JSON.stringify(body) },
      () => this.keywordPlannerRateLimiter.acquire(cleanCustomerId)
    );
  }

  async runReadOnlyService<T = Record<string, unknown>>(
    relativePath: string,
    method: "GET" | "POST",
    body?: Record<string, unknown>,
    query?: Record<string, string | number | boolean | undefined>
  ): Promise<T> {
    if (method !== "GET" && method !== "POST") {
      throw new Error("Google Ads read-only services support only GET or POST.");
    }
    const path = relativePath.replace(/^\/+|\/+$/g, "");
    if (!path || path.length > 300 || path.includes("..") || /[?#]/.test(path)) {
      throw new Error("Invalid Google Ads read-only service path.");
    }
    if (!/^[A-Za-z0-9_:/.-]+$/.test(path)) {
      throw new Error("Google Ads read-only service path contains unsupported characters.");
    }
    if (/\b(?:mutate|create|update|delete|remove|upload|apply|dismiss|start|book|resolve|cancel|run)\b/i.test(path.replace(/([a-z])([A-Z])/g, "$1 $2"))) {
      throw new Error("Mutation-like Google Ads service paths are blocked.");
    }
    if (!isGoogleAdsReadOnlyServicePath(path, method)) {
      throw new Error("Google Ads service path is not in the read-only service allowlist.");
    }
    if (method === "GET" && !/\/(?:getIdentityVerification|invoices|paymentsAccounts)$/.test(path)) {
      throw new Error("GET is only allowed for identity verification, invoices, and payments accounts.");
    }
    if (method === "POST" && /\/(?:getIdentityVerification|invoices|paymentsAccounts)$/.test(path)) {
      throw new Error("This Google Ads read endpoint requires GET.");
    }

    const url = new URL(path.startsWith(":")
      ? `${GOOGLE_ADS_API_BASE_URL}${path}`
      : `${GOOGLE_ADS_API_BASE_URL}/${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return this.request<T>(url.toString(), {
      method,
      redirect: NO_REDIRECT,
      ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
    });
  }

  async listAccessibleCustomers(): Promise<string[]> {
    if (this.config.allowedAccountIds !== undefined) {
      return this.config.allowedAccountIds.map(id => `customers/${normalizeAccountId("google_ads", id)}`);
    }
    const url = `${GOOGLE_ADS_API_BASE_URL}/customers:listAccessibleCustomers`;

    const response = await this.request<{ resourceNames: string[] }>(url);
    return response.resourceNames;
  }

  async getCustomer(customerId: string): Promise<GoogleAdsCustomer> {
    const cleanCustomerId = stripCustomerId(customerId);
    const gaql = `
      SELECT
        customer.id,
        customer.descriptive_name,
        customer.currency_code,
        customer.time_zone,
        customer.manager,
        customer.test_account
      FROM customer
      LIMIT 1
    `;

    const rows = await this.searchStream(cleanCustomerId, gaql);
    if (rows.length === 0) {
      throw new GoogleAdsApiException(
        `Customer ${customerId} not found`,
        404,
        "NOT_FOUND"
      );
    }

    const row = rows[0];
    return {
      id: String(row.customer?.id || cleanCustomerId),
      descriptiveName: row.customer?.descriptiveName || "Unknown Account",
      currencyCode: row.customer?.currencyCode || "",
      timeZone: row.customer?.timeZone || "",
      manager: row.customer?.manager || false,
      testAccount: row.customer?.testAccount || false,
      resourceName: row.customer?.resourceName || `customers/${cleanCustomerId}`,
    };
  }

  async getAllCustomers(): Promise<GoogleAdsCustomer[]> {
    const resourceNames = await this.listAccessibleCustomers();
    const customers: GoogleAdsCustomer[] = [];

    for (const resourceName of resourceNames) {
      const customerId = resourceName.replace("customers/", "");
      try {
        const customer = await this.getCustomer(customerId);
        customers.push(customer);
      } catch (error) {
        logger.warn("google-ads", `Skipping customer ${customerId}: ${error instanceof Error ? error.message : error}`);
      }
    }

    return customers;
  }

  async getClientAccounts(mccId: string): Promise<GoogleAdsCustomer[]> {
    const cleanMccId = stripCustomerId(mccId);
    const gaql = `
      SELECT
        customer_client.id,
        customer_client.descriptive_name,
        customer_client.currency_code,
        customer_client.time_zone,
        customer_client.manager,
        customer_client.test_account,
        customer_client.level,
        customer_client.status
      FROM customer_client
      WHERE customer_client.level <= 1
        AND customer_client.status = 'ENABLED'
    `;

    const rows = await this.searchStream(cleanMccId, gaql);
    const clients: GoogleAdsCustomer[] = [];

    for (const row of rows) {
      const cc = row.customerClient as Record<string, unknown> | undefined;
      if (!cc) continue;

      const id = String(cc.id || "");
      if (id === cleanMccId || !accountIsSelected("google_ads", this.config.allowedAccountIds, id)) continue;

      clients.push({
        id,
        descriptiveName: (cc.descriptiveName as string) || "Unnamed Account",
        currencyCode: (cc.currencyCode as string) || "USD",
        timeZone: (cc.timeZone as string) || "America/New_York",
        manager: (cc.manager as boolean) || false,
        testAccount: (cc.testAccount as boolean) || false,
        resourceName: `customers/${id}`,
      });
    }

    return clients;
  }

  async executeQuery(
    request: GoogleAdsQueryRequest
  ): Promise<{
    data: (GoogleAdsInsightRow & Partial<EngineGoogleAdsCalculatedMetrics>)[];
    debug: GoogleAdsQueryDebugInfo;
  }> {
    const startTime = Date.now();
    const plan = planQuery(request);

    const errors: string[] = [...plan.errors];
    const warnings: string[] = [...plan.warnings];
    const gaqlQueries: string[] = [];

    if (plan.errors.length > 0) {
      return {
        data: [],
        debug: {
          requestCount: 0,
          totalRows: 0,
          executionTimeMs: Date.now() - startTime,
          errors,
          warnings,
          rawRequests: [],
          rawResponses: [],
          calculatedMetrics: plan.calculatedMetrics,
          joinKeys: plan.joinKeys,
          gaqlQueries: [],
        },
      };
    }

    const rawRequests: unknown[] = [];
    const rawResponses: unknown[] = [];
    const queryResults: GoogleAdsInsightRow[][] = [];

    for (const query of plan.queries) {
      gaqlQueries.push(query.gaql);
      rawRequests.push({ gaql: query.gaql, resource: query.resource });

      try {
        const apiRows = (await this.search(request.customerId, query.gaql)).results ?? [];
        rawResponses.push(apiRows.slice(0, 5));

        const flatRows = apiRows.map((row) => flattenGoogleAdsRow(row));
        queryResults.push(flatRows);
      } catch (error) {
        rawResponses.push({
          error: error instanceof Error ? error.message : "Unknown error",
        });
        errors.push(
          error instanceof Error ? error.message : "Query execution failed"
        );
        queryResults.push([]);
      }
    }

    let allRows: GoogleAdsInsightRow[];

    if (plan.mergeStrategy === "join" && queryResults.length > 1 && plan.joinKeys.length > 0) {
      allRows = [...(queryResults[0] || [])];

      for (let qi = 1; qi < queryResults.length; qi++) {
        const supplementaryRows = queryResults[qi];
        if (supplementaryRows.length === 0) continue;

        const lookup = new Map<string, GoogleAdsInsightRow>();
        for (const row of supplementaryRows) {
          const compositeKey = plan.joinKeys
            .map((jk) => String(row[jk] ?? ""))
            .join("|||");
          lookup.set(compositeKey, row);
        }

        for (const baseRow of allRows) {
          const compositeKey = plan.joinKeys
            .map((jk) => String(baseRow[jk] ?? ""))
            .join("|||");
          const match = lookup.get(compositeKey);
          if (match) {
            for (const [key, value] of Object.entries(match)) {
              if (!(key in baseRow)) {
                (baseRow as Record<string, unknown>)[key] = value;
              }
            }
          }
        }
      }
    } else if (queryResults.length === 1) {
      allRows = queryResults[0] || [];
    } else {
      allRows = queryResults.flat();
    }

    const requestedCalc = new Set(plan.calculatedMetrics);
    const enrichedRows = requestedCalc.size > 0
      ? allRows.map((row) => {
          const all = calculateMetrics(row);
          const picked: Record<string, unknown> = {};
          for (const key of requestedCalc) {
            if (key in all && (all as Record<string, unknown>)[key] !== null) {
              picked[key] = (all as Record<string, unknown>)[key];
            }
          }
          return { ...row, ...picked };
        })
      : allRows;

    return {
      data: enrichedRows,
      debug: {
        requestCount: plan.queries.length,
        totalRows: enrichedRows.length,
        executionTimeMs: Date.now() - startTime,
        errors,
        warnings,
        rawRequests,
        rawResponses,
        calculatedMetrics: plan.calculatedMetrics,
        joinKeys: plan.joinKeys,
        gaqlQueries,
      },
    };
  }
}

const KNOWN_MICRO_FIELDS = new Set([
  "campaign_budget.amount_micros",
  "campaign_budget.total_amount_micros",
  "campaign.target_cpa.target_cpa_micros",
  "campaign.maximize_conversions.target_cpa_micros",
  "campaign.target_impression_share.cpc_bid_ceiling_micros",
  "campaign.target_impression_share.location_fraction_micros",
]);

function convertValueIfNumeric(flatKey: string, value: unknown): unknown {
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) {
    const num = parseFloat(value);
    if (KNOWN_MICRO_FIELDS.has(flatKey)) {
      return num / MICRO_CURRENCY_FACTOR;
    }
    return num;
  }
  return value;
}

export function flattenGoogleAdsRow(row: GoogleAdsRow): GoogleAdsInsightRow {
  const flat: GoogleAdsInsightRow = {};

  for (const [topKey, topValue] of Object.entries(row)) {
    if (topValue === null || topValue === undefined) continue;
    if (typeof topValue !== "object") continue;

    const obj = topValue as Record<string, unknown>;

    const resourceName = camelToSnakeResource(topKey);

    for (const [fieldKey, fieldValue] of Object.entries(obj)) {
      if (fieldValue === null || fieldValue === undefined) continue;

      let snakeField: string;
      if (topKey === "metrics" && CAMEL_TO_SNAKE_METRIC_MAP[fieldKey]) {
        snakeField = CAMEL_TO_SNAKE_METRIC_MAP[fieldKey];
      } else if (topKey === "segments" && CAMEL_TO_SNAKE_SEGMENT_MAP[fieldKey]) {
        snakeField = CAMEL_TO_SNAKE_SEGMENT_MAP[fieldKey];
      } else {
        snakeField = camelToSnake(fieldKey);
      }

      const flatKey = `${resourceName}.${snakeField}`;

      if (topKey === "metrics") {
        const numValue =
          typeof fieldValue === "string" ? parseFloat(fieldValue) : fieldValue;
        flat[flatKey] = numValue;

        if (snakeField === "cost_micros" && typeof numValue === "number") {
          flat["metrics.cost"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "average_cpc" && typeof numValue === "number") {
          flat["metrics.average_cpc"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "average_cpm" && typeof numValue === "number") {
          flat["metrics.average_cpm"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "cost_per_conversion" && typeof numValue === "number") {
          flat["metrics.cost_per_conversion"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "cost_per_all_conversions" && typeof numValue === "number") {
          flat["metrics.cost_per_all_conversions"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "active_view_cpm" && typeof numValue === "number") {
          flat["metrics.active_view_cpm"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "average_cost" && typeof numValue === "number") {
          flat["metrics.average_cost"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "average_cpe" && typeof numValue === "number") {
          flat["metrics.average_cpe"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "average_cpv" && typeof numValue === "number") {
          flat["metrics.average_cpv"] = numValue / MICRO_CURRENCY_FACTOR;
        } else if (snakeField === "trueview_average_cpv" && typeof numValue === "number") {
          flat["metrics.trueview_average_cpv"] = numValue / MICRO_CURRENCY_FACTOR;
        }
      } else if (typeof fieldValue === "object" && !Array.isArray(fieldValue)) {
        const nested = fieldValue as Record<string, unknown>;
        for (const [nestedKey, nestedValue] of Object.entries(nested)) {
          if (nestedValue === null || nestedValue === undefined) continue;
          if (typeof nestedValue === "object" && !Array.isArray(nestedValue)) {
            const deepNested = nestedValue as Record<string, unknown>;
            for (const [deepKey, deepValue] of Object.entries(deepNested)) {
              if (deepValue === null || deepValue === undefined) continue;
              const deepFlatKey = `${resourceName}.${snakeField}.${camelToSnake(nestedKey)}.${camelToSnake(deepKey)}`;
              flat[deepFlatKey] = convertValueIfNumeric(deepFlatKey, deepValue);
            }
          } else {
            const nestedFlatKey = `${resourceName}.${snakeField}.${camelToSnake(nestedKey)}`;
            flat[nestedFlatKey] = convertValueIfNumeric(nestedFlatKey, nestedValue);
          }
        }
      } else {
        flat[flatKey] = convertValueIfNumeric(flatKey, fieldValue);
      }
    }
  }

  return flat;
}

function camelToSnake(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function camelToSnakeResource(key: string): string {
  const map: Record<string, string> = {
    campaign: "campaign",
    adGroup: "ad_group",
    adGroupAd: "ad_group_ad",
    adGroupCriterion: "ad_group_criterion",
    adGroupAdAssetView: "ad_group_ad_asset_view",
    adGroupAsset: "ad_group_asset",
    campaignAsset: "campaign_asset",
    keywordView: "keyword_view",
    searchTermView: "search_term_view",
    dynamicSearchAdsSearchTermView: "dynamic_search_ads_search_term_view",
    paidOrganicSearchTermView: "paid_organic_search_term_view",
    shoppingPerformanceView: "shopping_performance_view",
    shoppingProduct: "shopping_product",
    geographicView: "geographic_view",
    userLocationView: "user_location_view",
    landingPageView: "landing_page_view",
    expandedLandingPageView: "expanded_landing_page_view",
    detailPlacementView: "detail_placement_view",
    managedPlacementView: "managed_placement_view",
    topicView: "topic_view",
    displayKeywordView: "display_keyword_view",
    campaignAudienceView: "campaign_audience_view",
    adGroupAudienceView: "ad_group_audience_view",
    ageRangeView: "age_range_view",
    genderView: "gender_view",
    parentalStatusView: "parental_status_view",
    incomeRangeView: "income_range_view",
    campaignCriterion: "campaign_criterion",
    assetGroup: "asset_group",
    assetGroupAsset: "asset_group_asset",
    assetGroupListingGroupFilter: "asset_group_listing_group_filter",
    assetGroupSignal: "asset_group_signal",
    campaignSearchTermInsight: "campaign_search_term_insight",
    video: "video",
    customer: "customer",
    customerClient: "customer_client",
    campaignBudget: "campaign_budget",
    biddingStrategy: "bidding_strategy",
    campaignSimulation: "campaign_simulation",
    adGroupSimulation: "ad_group_simulation",
    biddingStrategySimulation: "bidding_strategy_simulation",
    conversionAction: "conversion_action",
    changeEvent: "change_event",
    changeStatus: "change_status",
    label: "label",
    experiment: "experiment",
    metrics: "metrics",
    segments: "segments",
  };
  return map[key] || camelToSnake(key);
}
