import { cachedGoogleToken, reportGoogleRefreshFailure, type GoogleRefreshFailureHook } from "@get-mcp-ads/db/google-oauth";
import { accountIsSelected } from "../../../../account-scope";

import {
  GSCTokenResponse,
  GSCRefreshTokenResponse,
  GSCSite,
  GSCSiteEntry,
  GSCSearchAnalyticsRequest,
  GSCSearchAnalyticsResponse,
  GSCInspectUrlRequest,
  GSCInspectUrlResponse,
  GSCSitemapListResponse,
  GSCApiException,
  GSC_API_BASE,
  GSC_WEBMASTERS_API_BASE,
  GOOGLE_OAUTH_AUTH_URL,
  GOOGLE_OAUTH_TOKEN_URL,
  GSC_OAUTH_SCOPE,
} from "./types.js";

export { GSCApiException } from "./types.js";

type GoogleOAuthError = {
  error?: string;
  error_description?: string;
};

function gscRouteClass(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname.endsWith("/searchAnalytics/query")) return "search_analytics";
    if (parsed.pathname.endsWith("/urlInspection/index:inspect")) return "url_inspection";
    if (parsed.pathname.includes("/sitemaps")) return "sitemaps";
    if (parsed.pathname.includes("/sites")) return "sites";
  } catch {
  }
  return "gsc_api";
}

function codeOwnedApiFailure(status: number): { message: string; status: string } {
  if (status === 401 || status === 403) {
    return { message: "GSC API authorization failed.", status: "AUTHORIZATION_FAILED" };
  }
  if (status === 429) {
    return { message: "GSC API rate limit was reached.", status: "RATE_LIMITED" };
  }
  if (status >= 500) {
    return { message: "GSC API is temporarily unavailable.", status: "UPSTREAM_UNAVAILABLE" };
  }
  return { message: "GSC API rejected the request.", status: "REQUEST_REJECTED" };
}

async function googleErrorReason(response: Response): Promise<{ googleStatus?: string; reason?: string }> {
  try {
    const body = await response.json() as { error?: { status?: unknown; errors?: Array<{ reason?: unknown }> } };
    const code = (v: unknown) => (typeof v === "string" && /^[A-Za-z_]{1,64}$/.test(v) ? v : undefined);
    return { googleStatus: code(body.error?.status), reason: code(body.error?.errors?.[0]?.reason) };
  } catch {
    return {};
  }
}

export const GSC_AUTO_PAGINATION_MAX_PAGES = 4;
export const GSC_AUTO_PAGINATION_MAX_ROWS = 100_000;
export const GSC_AUTO_PAGINATION_DEADLINE_MS = 30_000;
const GSC_SINGLE_REQUEST_TIMEOUT_MS = 90_000;

export function getAuthorizationUrl(
  clientId: string,
  redirectUri: string,
  state: string
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GSC_OAUTH_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  });

  return `${GOOGLE_OAUTH_AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForToken(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string
): Promise<GSCTokenResponse> {
  const response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as GoogleOAuthError;
    throw new GSCApiException(
      error.error_description || error.error || "Failed to exchange code for token",
      response.status,
      error.error
    );
  }

  return response.json() as Promise<GSCTokenResponse>;
}

export async function refreshAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
  onRefreshFailure?: GoogleRefreshFailureHook,
): Promise<GSCRefreshTokenResponse> {
  return cachedGoogleToken(clientId, refreshToken, () => requestAccessToken(refreshToken, clientId, clientSecret, onRefreshFailure));
}

async function requestAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
  onRefreshFailure?: GoogleRefreshFailureHook,
): Promise<GSCRefreshTokenResponse> {
  const response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as GoogleOAuthError;
    await reportGoogleRefreshFailure(onRefreshFailure, error);
    throw new GSCApiException(
      error.error_description || error.error || "Failed to refresh token",
      response.status,
      error.error
    );
  }

  return response.json() as Promise<GSCRefreshTokenResponse>;
}

export class GSCClient {
  private accessToken: string;

  constructor(accessToken: string, private readonly allowedAccountIds?: string[], private readonly renew?: () => Promise<string>) {
    this.accessToken = accessToken;
  }

  static getAuthorizationUrl = getAuthorizationUrl;
  static exchangeCodeForToken = exchangeCodeForToken;
  static refreshAccessToken = refreshAccessToken;

  private async request<T>(
    url: string,
    options: RequestInit = {},
    timeoutMs: number = GSC_SINGLE_REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    try {
      return await this.requestOnce<T>(url, options, timeoutMs);
    } catch (error) {
      if (!this.renew || !(error instanceof GSCApiException) || error.code !== 401) throw error;
      this.accessToken = await this.renew();
      return this.requestOnce<T>(url, options, timeoutMs);
    }
  }

  private async requestOnce<T>(
    url: string,
    options: RequestInit = {},
    timeoutMs: number = GSC_SINGLE_REQUEST_TIMEOUT_MS,
  ): Promise<T> {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
      throw new GSCApiException("GSC request deadline expired before dispatch", 408, "TIMEOUT");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
          ...options.headers,
        },
      });

      if (!response.ok) {
        const failure = codeOwnedApiFailure(response.status);
        const reason = await googleErrorReason(response);
        console.error("[GSCClient] API error", {
          status: response.status,
          route: gscRouteClass(url),
          ...reason,
        });

        throw new GSCApiException(
          reason.reason ? `${failure.message.replace(/\.$/, "")} (${reason.reason}).` : failure.message,
          response.status,
          failure.status,
        );
      }

      return await response.json() as T;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new GSCApiException(
          "GSC API request exceeded its bounded deadline",
          408,
          "TIMEOUT"
        );
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async listSites(): Promise<GSCSite[]> {
    const response = await this.request<{ siteEntry?: GSCSiteEntry[] }>(
      `${GSC_WEBMASTERS_API_BASE}/sites`
    );

    return (response.siteEntry || []).filter(entry => accountIsSelected("search_console", this.allowedAccountIds, entry.siteUrl)).map((entry) => ({
      siteUrl: entry.siteUrl,
      permissionLevel: entry.permissionLevel as GSCSite["permissionLevel"],
    }));
  }

  async querySearchAnalytics(
    siteUrl: string,
    request: GSCSearchAnalyticsRequest
  ): Promise<GSCSearchAnalyticsResponse> {
    const encodedSiteUrl = encodeURIComponent(siteUrl);
    const url = `${GSC_API_BASE}/webmasters/v3/sites/${encodedSiteUrl}/searchAnalytics/query`;

    const MAX_ROWS_PER_REQUEST = 25000;
    const rowLimit = request.rowLimit ?? MAX_ROWS_PER_REQUEST;
    const autoPaginate = request.rowLimit === undefined;
    const paginationDeadline = Date.now() + GSC_AUTO_PAGINATION_DEADLINE_MS;
    const remainingPaginationMs = (): number => {
      const remaining = paginationDeadline - Date.now();
      if (remaining < 1) {
        throw new GSCApiException(
          "GSC auto-pagination exceeded its 30-second total deadline",
          408,
          "PAGINATION_DEADLINE",
        );
      }
      return remaining;
    };

    const firstResponse = await this.request<GSCSearchAnalyticsResponse>(url, {
      method: "POST",
      body: JSON.stringify({
        ...request,
        rowLimit: Math.min(rowLimit, MAX_ROWS_PER_REQUEST),
        startRow: request.startRow ?? 0,
      }),
    }, autoPaginate ? remainingPaginationMs() : GSC_SINGLE_REQUEST_TIMEOUT_MS);
    if (autoPaginate) remainingPaginationMs();

    const returnedRows = firstResponse.rows?.length ?? 0;

    if (request.rowLimit || returnedRows < MAX_ROWS_PER_REQUEST) {
      return {
        ...firstResponse,
        pagination: {
          mode: autoPaginate ? "bounded_auto" : "single_page",
          pageCount: 1,
          rowCount: returnedRows,
          maximumPages: autoPaginate ? GSC_AUTO_PAGINATION_MAX_PAGES : 1,
          maximumRows: autoPaginate ? GSC_AUTO_PAGINATION_MAX_ROWS : rowLimit,
          deadlineMs: autoPaginate ? GSC_AUTO_PAGINATION_DEADLINE_MS : GSC_SINGLE_REQUEST_TIMEOUT_MS,
          truncated: false,
        },
      };
    }

    const allRows = [...(firstResponse.rows ?? [])];
    let currentOffset = (request.startRow ?? 0) + returnedRows;
    let pageCount = 1;
    let lastPageWasFull = returnedRows === MAX_ROWS_PER_REQUEST;

    while (
      pageCount < GSC_AUTO_PAGINATION_MAX_PAGES
      && allRows.length < GSC_AUTO_PAGINATION_MAX_ROWS
    ) {
      const remainingRows = GSC_AUTO_PAGINATION_MAX_ROWS - allRows.length;
      const requestedRows = Math.min(MAX_ROWS_PER_REQUEST, remainingRows);
      const pageResponse = await this.request<GSCSearchAnalyticsResponse>(url, {
        method: "POST",
        body: JSON.stringify({
          ...request,
          rowLimit: requestedRows,
          startRow: currentOffset,
        }),
      }, remainingPaginationMs());
      remainingPaginationMs();

      const pageRows = pageResponse.rows?.length ?? 0;
      pageCount += 1;
      lastPageWasFull = pageRows === requestedRows;
      if (pageRows === 0) break;

      allRows.push(...(pageResponse.rows ?? []).slice(0, remainingRows));
      currentOffset += pageRows;

      if (pageRows < requestedRows) break;
    }

    remainingPaginationMs();
    return {
      ...firstResponse,
      rows: allRows.slice(0, GSC_AUTO_PAGINATION_MAX_ROWS),
      pagination: {
        mode: "bounded_auto",
        pageCount,
        rowCount: Math.min(allRows.length, GSC_AUTO_PAGINATION_MAX_ROWS),
        maximumPages: GSC_AUTO_PAGINATION_MAX_PAGES,
        maximumRows: GSC_AUTO_PAGINATION_MAX_ROWS,
        deadlineMs: GSC_AUTO_PAGINATION_DEADLINE_MS,
        truncated: lastPageWasFull && (
          pageCount >= GSC_AUTO_PAGINATION_MAX_PAGES
          || allRows.length >= GSC_AUTO_PAGINATION_MAX_ROWS
        ),
      },
    };
  }

  async inspectUrl(
    inspectionUrl: string,
    siteUrl: string,
    languageCode?: string
  ): Promise<GSCInspectUrlResponse> {
    const url = `${GSC_API_BASE}/v1/urlInspection/index:inspect`;

    const body: GSCInspectUrlRequest = {
      inspectionUrl,
      siteUrl,
      ...(languageCode && { languageCode }),
    };

    return this.request<GSCInspectUrlResponse>(url, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async listSitemaps(siteUrl: string): Promise<GSCSitemapListResponse> {
    const encodedSiteUrl = encodeURIComponent(siteUrl);
    const url = `${GSC_WEBMASTERS_API_BASE}/sites/${encodedSiteUrl}/sitemaps`;

    return this.request<GSCSitemapListResponse>(url);
  }
}

export function createGSCClient(accessToken: string): GSCClient {
  return new GSCClient(accessToken);
}
