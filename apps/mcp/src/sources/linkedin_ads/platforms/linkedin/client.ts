import type { LinkedInConfig } from "../../config.js";
import { LinkedInMcpError } from "../../core/errors.js";
import type {
  LinkedInAdAccount,
  LinkedInAnalyticsRow,
  LinkedInCampaign,
  LinkedInCampaignGroup,
  LinkedInCreative,
  LinkedInDateRange,
  LinkedInPage,
} from "./types.js";

const LINKEDIN_API_BASE = "https://api.linkedin.com/rest";
const LINKEDIN_TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";

export const READ_ENDPOINT_ALLOWLIST = [
  "/adAccounts",
  "/adAccountUsers",
  "/adAnalytics",
  "/adBudgetPricing",
  "/adCampaignGroups",
  "/adCampaigns",
  "/adExperimentResults",
  "/adExperiments",
  "/adLiftTestResults",
  "/adLiftTests",
  "/adPageSets",
  "/adPublisherRestrictions",
  "/adSegmentSources",
  "/adSegments",
  "/adSupplyForecasts",
  "/adTargetTemplates",
  "/adTargetingEntities",
  "/adTargetingFacets",
  "/audienceCounts",
  "/brandPageStatistics",
  "/brandsLookup",
  "/campaignConversions",
  "/conversions",
  "/creatives",
  "/degrees",
  "/dmpSegments",
  "/fieldsOfStudy",
  "/functions",
  "/geo",
  "/globalPublisherList",
  "/iabCategories",
  "/industries",
  "/insightTagDomains",
  "/insightTags",
  "/leadForms",
  "/me",
  "/organizationAcls",
  "/organizationPageStatistics",
  "/organizationalEntityFollowerStatistics",
  "/organizationalEntityShareStatistics",
  "/organizations",
  "/organizationsLookup",
  "/posts",
  "/seniorities",
  "/skills",
  "/standardizedTitles",
  "/titles",
  "/videoAnalytics",
] as const;

export class LinkedInClient {
  private accessToken?: string;
  private readonly version: string;

  constructor(private readonly config: LinkedInConfig) {
    this.accessToken = config.accessToken;
    this.version = config.apiVersion || "202608";
  }

  get apiVersion(): string {
    return this.version;
  }

  async searchAdAccounts(
    options: { status?: string[]; ids?: string[]; test?: boolean; pageSize?: number; pageToken?: string } = {},
  ): Promise<LinkedInPage<LinkedInAdAccount>> {
    const criteria: string[] = [];
    if (options.status?.length) criteria.push(`status:(values:${plainList(options.status)})`);
    if (options.ids?.length) criteria.push(`id:(values:${plainList(options.ids.map(accountId))})`);
    if (options.test !== undefined) criteria.push(`test:${options.test}`);
    return this.get("/adAccounts", {
      q: "search",
      ...(criteria.length > 0 ? { search: `(${criteria.join(",")})` } : {}),
      pageSize: options.pageSize ?? 100,
      pageToken: options.pageToken,
    });
  }

  async getAdAccount(id: string): Promise<LinkedInAdAccount> {
    return this.get(`/adAccounts/${accountId(id)}`, {});
  }

  async getAdAccountUsers(id: string): Promise<LinkedInPage<Record<string, unknown>>> {
    return this.get("/adAccountUsers", {
      q: "accounts",
      accounts: urnList([accountUrn(id)]),
    });
  }

  async searchCampaignGroups(
    id: string,
    options: { status?: string[]; name?: string[]; test?: boolean; pageSize?: number; pageToken?: string } = {},
  ): Promise<LinkedInPage<LinkedInCampaignGroup>> {
    return this.get(`/adAccounts/${accountId(id)}/adCampaignGroups`, {
      q: "search",
      ...searchClause(options),
      sortOrder: "DESCENDING",
      pageSize: options.pageSize ?? 100,
      pageToken: options.pageToken,
    });
  }

  async searchCampaigns(
    id: string,
    options: {
      status?: string[];
      type?: string[];
      name?: string[];
      test?: boolean;
      pageSize?: number;
      pageToken?: string;
    } = {},
  ): Promise<LinkedInPage<LinkedInCampaign>> {
    return this.get(`/adAccounts/${accountId(id)}/adCampaigns`, {
      q: "search",
      ...searchClause(options),
      sortOrder: "DESCENDING",
      pageSize: options.pageSize ?? 100,
      pageToken: options.pageToken,
    });
  }

  async searchCreatives(
    id: string,
    options: {
      campaigns?: string[];
      intendedStatuses?: string[];
      pageSize?: number;
      pageToken?: string;
    } = {},
  ): Promise<LinkedInPage<LinkedInCreative>> {
    return this.get(
      `/adAccounts/${accountId(id)}/creatives`,
      {
        q: "criteria",
        ...(options.campaigns?.length ? { campaigns: urnList(options.campaigns.map(campaignUrn)) } : {}),
        ...(options.intendedStatuses?.length
          ? { intendedStatuses: plainList(options.intendedStatuses) }
          : {}),
        sortOrder: "DESCENDING",
        pageSize: options.pageSize ?? 100,
        pageToken: options.pageToken,
      },
      { "X-RestLi-Method": "FINDER" },
    );
  }

  async analytics(params: {
    pivot?: string;
    pivots?: string[];
    dateRange: LinkedInDateRange;
    timeGranularity: string;
    fields: string[];
    accounts?: string[];
    campaigns?: string[];
    campaignGroups?: string[];
    creatives?: string[];
    shares?: string[];
    campaignType?: string;
    objectiveType?: string;
    sortField?: string;
    sortOrder?: string;
  }): Promise<LinkedInPage<LinkedInAnalyticsRow>> {
    const query: Record<string, string | number | undefined> = {
      q: params.pivots ? "statistics" : "analytics",
      dateRange: dateRange(params.dateRange),
      timeGranularity: params.timeGranularity,
      fields: params.fields.join(","),
    };
    if (params.pivots) query.pivots = plainList(params.pivots);
    else if (params.pivot) query.pivot = params.pivot;
    if (params.accounts?.length) query.accounts = urnList(params.accounts.map(accountUrn));
    if (params.campaigns?.length) query.campaigns = urnList(params.campaigns.map(campaignUrn));
    if (params.campaignGroups?.length) {
      query.campaignGroups = urnList(params.campaignGroups.map(campaignGroupUrn));
    }
    if (params.creatives?.length) query.creatives = urnList(params.creatives.map(creativeUrn));
    if (params.shares?.length) query.shares = urnList(params.shares);
    if (params.campaignType) query.campaignType = params.campaignType;
    if (params.objectiveType) query.objectiveType = params.objectiveType;
    if (params.sortField) {
      query["sortBy.field"] = params.sortField;
      query["sortBy.order"] = params.sortOrder ?? "DESCENDING";
    }
    return this.get("/adAnalytics", query);
  }

  async revenueAttribution(params: {
    account: string;
    pivots: string[];
    dateRange: LinkedInDateRange;
    campaigns?: string[];
    campaignGroups?: string[];
  }): Promise<LinkedInPage<LinkedInAnalyticsRow>> {
    return this.get("/adAnalytics", {
      q: "attributedRevenueMetrics",
      account: encodeURIComponent(accountUrn(params.account)),
      pivots: plainList(params.pivots),
      dateRange: dateRange(params.dateRange),
      fields: "revenueAttributionMetrics,dateRange,pivotValues",
      ...(params.campaigns?.length ? { campaigns: urnList(params.campaigns.map(campaignUrn)) } : {}),
      ...(params.campaignGroups?.length
        ? { campaignGroups: urnList(params.campaignGroups.map(campaignGroupUrn)) }
        : {}),
    });
  }

  async targetingFacets(): Promise<LinkedInPage<Record<string, unknown>>> {
    return this.get("/adTargetingFacets", {});
  }

  async targetingEntities(params: {
    finder: "adTargetingFacet" | "typeahead" | "similarEntities" | "urns";
    facet?: string;
    query?: string;
    entities?: string[];
    urns?: string[];
    entityType?: string;
    locale?: { language: string; country: string };
  }): Promise<LinkedInPage<Record<string, unknown>>> {
    const locale = params.locale ?? { language: "en", country: "US" };
    return this.get("/adTargetingEntities", {
      q: params.finder,
      queryVersion: "QUERY_USES_URNS",
      ...(params.facet ? { facet: encodeURIComponent(params.facet) } : {}),
      ...(params.query ? { query: encodeURIComponent(params.query) } : {}),
      ...(params.entities?.length ? { entities: urnList(params.entities) } : {}),
      ...(params.urns?.length ? { urns: urnList(params.urns) } : {}),
      ...(params.entityType ? { entityType: params.entityType } : {}),
      locale: `(language:${locale.language},country:${locale.country})`,
    });
  }

  async audienceCounts(targetingCriteria: string): Promise<LinkedInPage<Record<string, unknown>>> {
    return this.get("/audienceCounts", {
      q: "targetingCriteriaV2",
      targetingCriteria,
    });
  }

  async budgetPricing(params: {
    account: string;
    campaignType: string;
    bidType: string;
    matchType: string;
    targetingCriteria: string;
    currency?: string;
    countryCode?: string;
    objectiveType?: string;
    optimizationTargetType?: string;
    dailyBudget?: { amount: number; currencyCode: string };
  }): Promise<LinkedInPage<Record<string, unknown>>> {
    return this.get("/adBudgetPricing", {
      q: "criteriaV2",
      account: encodeURIComponent(accountUrn(params.account)),
      campaignType: params.campaignType,
      bidType: params.bidType,
      matchType: params.matchType,
      targetingCriteria: params.targetingCriteria,
      ...(params.currency ? { currency: params.currency } : {}),
      ...(params.countryCode ? { countryCode: params.countryCode } : {}),
      ...(params.objectiveType ? { objectiveType: params.objectiveType } : {}),
      ...(params.optimizationTargetType
        ? { optimizationTargetType: params.optimizationTargetType }
        : {}),
      ...(params.dailyBudget
        ? {
            dailyBudget: `(amount:${params.dailyBudget.amount},currencyCode:${params.dailyBudget.currencyCode})`,
          }
        : {}),
    });
  }

  async readEndpoint<T = unknown>(
    endpoint: string,
    params: Record<string, string | number | undefined> = {},
  ): Promise<T> {
    assertAllowedPath(endpoint);
    assertNoCredentials(params);
    return this.get<T>(endpoint, params);
  }

  private async get<T>(
    endpoint: string,
    params: Record<string, string | number | boolean | undefined>,
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const query = buildQuery(params);
    return this.request<T>(`${endpoint}${query ? `?${query}` : ""}`, { headers: extraHeaders });
  }

  private async request<T>(
    path: string,
    options: RequestInit = {},
    didRefresh = false,
    retryAttempt = 0,
  ): Promise<T> {
    const token = await this.ensureAccessToken();
    let response: Response;
    try {
      response = await fetch(`${LINKEDIN_API_BASE}${path}`, {
        ...options,
        redirect: "manual",
        headers: {
          Authorization: `Bearer ${token}`,
          "LinkedIn-Version": this.version,
          "X-Restli-Protocol-Version": "2.0.0",
          "Content-Type": "application/json",
          ...options.headers,
        },
      });
    } catch (error) {
      const method = String(options.method || "GET").toUpperCase();
      if (method === "GET" && retryAttempt < 2) {
        await delay(250 * 2 ** retryAttempt);
        return this.request<T>(path, options, didRefresh, retryAttempt + 1);
      }
      throw error;
    }

    if (response.status === 401 && !didRefresh && this.config.refreshToken) {
      this.accessToken = undefined;
      await this.refreshAccessToken();
      return this.request<T>(path, options, true, retryAttempt);
    }

    const method = String(options.method || "GET").toUpperCase();
    const retryable = response.status === 429 || (method === "GET" && response.status >= 500);
    if (retryable && retryAttempt < 2) {
      await delay(retryDelayMs(response.headers.get("retry-after"), retryAttempt));
      return this.request<T>(path, options, didRefresh, retryAttempt + 1);
    }

    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      throw new LinkedInMcpError(
        typeof body.message === "string"
          ? body.message
          : `LinkedIn API request failed: ${response.status} ${response.statusText}`,
        response.status,
        typeof body.serviceErrorCode === "number" || typeof body.serviceErrorCode === "string"
          ? body.serviceErrorCode
          : undefined,
      );
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private async ensureAccessToken(): Promise<string> {
    if (this.accessToken) return this.accessToken;
    return this.refreshAccessToken();
  }

  private async refreshAccessToken(): Promise<string> {
    const { refreshToken, clientId, clientSecret } = this.config;
    if (!refreshToken || !clientId || !clientSecret) {
      throw new LinkedInMcpError(
        "The LinkedIn access token is missing and no refresh credentials are configured. " +
          "LinkedIn only issues refresh tokens to apps approved for them; otherwise the " +
          "connection has to be re-authorised every 60 days.",
        401,
      );
    }

    const response = await fetch(LINKEDIN_TOKEN_URL, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || typeof payload.access_token !== "string") {
      throw new LinkedInMcpError(
        typeof payload.error_description === "string"
          ? payload.error_description
          : "Failed to refresh the LinkedIn access token.",
        response.status,
      );
    }
    this.accessToken = payload.access_token;
    return this.accessToken;
  }
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${encodeURIComponent(key)}=${value}`)
    .join("&");
}

export function plainList(values: string[]): string {
  return `List(${values.join(",")})`;
}

export function urnList(values: string[]): string {
  return `List(${values.map((v) => encodeURIComponent(v)).join(",")})`;
}

export function dateRange(range: LinkedInDateRange): string {
  const part = (d: { year: number; month: number; day: number }) =>
    `(year:${d.year},month:${d.month},day:${d.day})`;
  return range.end
    ? `(start:${part(range.start)},end:${part(range.end)})`
    : `(start:${part(range.start)})`;
}

function searchClause(options: {
  status?: string[];
  type?: string[];
  name?: string[];
  test?: boolean;
}): Record<string, string> {
  const criteria: string[] = [];
  if (options.status?.length) criteria.push(`status:(values:${plainList(options.status)})`);
  if (options.type?.length) criteria.push(`type:(values:${plainList(options.type)})`);
  if (options.name?.length) {
    criteria.push(`name:(values:${plainList(options.name.map((n) => encodeURIComponent(n)))})`);
  }
  if (options.test !== undefined) criteria.push(`test:${options.test}`);
  return criteria.length > 0 ? { search: `(${criteria.join(",")})` } : {};
}

export function accountId(value: string): string {
  return String(value).replace(/^urn:li:sponsoredAccount:/, "").trim();
}

export function accountUrn(value: string): string {
  return `urn:li:sponsoredAccount:${accountId(value)}`;
}

export function campaignUrn(value: string): string {
  return `urn:li:sponsoredCampaign:${String(value).replace(/^urn:li:sponsoredCampaign:/, "").trim()}`;
}

export function campaignGroupUrn(value: string): string {
  return `urn:li:sponsoredCampaignGroup:${String(value).replace(/^urn:li:sponsoredCampaignGroup:/, "").trim()}`;
}

export function creativeUrn(value: string): string {
  return `urn:li:sponsoredCreative:${String(value).replace(/^urn:li:sponsoredCreative:/, "").trim()}`;
}

export function urnId(value: string): string {
  const parts = String(value).split(":");
  return parts.length > 1 ? parts[parts.length - 1]! : String(value);
}

function assertAllowedPath(endpoint: string): void {
  if (!endpoint.startsWith("/") || endpoint.includes("://") || endpoint.includes("..")) {
    throw new LinkedInMcpError("The LinkedIn endpoint must be a relative /rest path.", 400);
  }
  const root = `/${endpoint.split("/").filter(Boolean)[0] ?? ""}`;
  if (!(READ_ENDPOINT_ALLOWLIST as readonly string[]).includes(root)) {
    throw new LinkedInMcpError(
      `${root} is not a readable LinkedIn resource on this gateway. ` +
        `Allowed roots: ${READ_ENDPOINT_ALLOWLIST.join(", ")}.`,
      400,
    );
  }
}

function assertNoCredentials(params: Record<string, unknown>): void {
  const blocked = new Set(["access_token", "authorization", "client_secret", "oauth2_access_token"]);
  for (const key of Object.keys(params)) {
    if (blocked.has(key.toLowerCase())) {
      throw new LinkedInMcpError(`Credential field ${key} is not accepted in tool input.`, 400);
    }
  }
}

function retryDelayMs(retryAfter: string | null, retryAttempt: number): number {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1_000, 10_000);
    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) return Math.min(Math.max(retryAt - Date.now(), 0), 10_000);
  }
  return Math.min(500 * 2 ** retryAttempt, 4_000);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
