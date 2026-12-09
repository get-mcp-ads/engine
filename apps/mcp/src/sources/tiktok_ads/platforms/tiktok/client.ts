import { accountIsSelected } from "../../../../account-scope";

import { logger } from "../../core/logger.js";
import { RateLimiter } from "../../core/rate-limiter.js";
import {
  TikTokApiRequest,
  TikTokApiResponse,
  TikTokInsightRow,
  TikTokAdvertisersResponse,
  TikTokQueryPlan,
  TikTokPageInfo,
  TIKTOK_API_BASE_URL,
} from "./types.js";
import { mergeResults, buildRequestBody } from "./query-planner.js";
import { enrichWithCalculatedMetrics } from "./calculated-metrics.js";
import { findMissingMetricsInRow, getNativeMetrics } from "./metric-catalog.js";
import { NO_REDIRECT, refuseRedirect } from "../../../../redirects";
import { parseTikTokJson } from "../../../../tiktok-json";
import { tiktokAdFormat } from "../../../../creative-format";
import type { CreativeFormat } from "../../../../creatives";

type TikTokAdDetails = { name: string; assets: string[]; adgroupId?: string; campaignId?: string; status?: string; secondaryStatus?: string; format?: CreativeFormat };

type TikTokEnvironment = "production" | "sandbox";
type TikTokReadScope = { tiktokEnvironment?: TikTokEnvironment; sandboxAdvertiserId?: string };
function apiBase(environment: TikTokEnvironment): string {
  if (environment === "production") return TIKTOK_API_BASE_URL;
  if (environment === "sandbox") return "https://sandbox-ads.tiktok.com/open_api/v1.3";
  throw new Error("Invalid TikTok environment.");
}

export function assertSafeTikTokApiUrl(rawEndpoint: string, environment: TikTokEnvironment = "production"): URL {
  const base = apiBase(environment);
  let url: URL;
  try {
    if (/^https?:\/\//i.test(rawEndpoint)) {
      url = new URL(rawEndpoint);
    } else {
      const relative = rawEndpoint
        .replace(/^\/+/, "")
        .replace(/^open_api\/v1\.3\//, "");
      url = new URL(relative, `${base}/`);
    }
  } catch {
    throw new Error("TikTok endpoint must be a valid relative path or official API URL.");
  }

  if (
    url.protocol !== "https:" ||
    url.hostname !== new URL(base).hostname ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error("TikTok API reads are restricted to the configured environment's official host.");
  }
  if (!url.pathname.startsWith("/open_api/v1.3/")) {
    throw new Error("TikTok API reads are restricted to /open_api/v1.3/.");
  }
  return url;
}

export type ReportSlot = <T>(task: () => Promise<T>) => Promise<T>;

export const REPORT_CONCURRENCY = 4;

export async function settledInOrder<T>(work: Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(work);
  const failed = settled.find((result) => result.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
  return settled.map((result) => (result as PromiseFulfilledResult<T>).value);
}

export function reportSlots(limit = REPORT_CONCURRENCY): ReportSlot {
  let active = 0;
  let failure: { error: unknown } | null = null;
  const waiting: (() => void)[] = [];
  return <T>(task: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    const run = () => {
      if (failure) {
        reject(failure.error);
        waiting.shift()?.();
        return;
      }
      active++;
      Promise.resolve().then(task).then(resolve, (error) => {
        failure ??= { error };
        reject(error);
      }).finally(() => {
        active--;
        waiting.shift()?.();
      });
    };
    if (active < limit) run();
    else waiting.push(run);
  });
}

export class TikTokApiException extends Error {
  code: number;
  requestId: string;

  constructor(message: string, code: number, requestId: string) {
    super(message);
    this.name = "TikTokApiException";
    this.code = code;
    this.requestId = requestId;
  }
}

export const ERROR_CODES = {
  OK: 0,
  SYSTEM_ERROR: 40001,
  INVALID_PARAMS: 40002,
  AUTHENTICATION_ERROR: 40100,
  NO_PERMISSION: 40101,
  RATE_LIMIT_EXCEEDED: 40301,
  RESOURCE_NOT_FOUND: 40400,
} as const;

function flattenTikTokRow(row: TikTokInsightRow): TikTokInsightRow {
  const flattened: TikTokInsightRow = {};

  if (row.metrics && typeof row.metrics === "object") {
    Object.entries(row.metrics).forEach(([key, value]) => {
      flattened[key] = value;
    });
  }

  if (row.dimensions && typeof row.dimensions === "object") {
    Object.entries(row.dimensions).forEach(([key, value]) => {
      flattened[key] = value;
    });
  }

  Object.entries(row).forEach(([key, value]) => {
    if (key !== "metrics" && key !== "dimensions") {
      flattened[key] = value;
    }
  });

  return flattened;
}

const API_FIELD_TO_CANONICAL_METRIC = new Map(
  getNativeMetrics()
    .filter((metric) => metric.apiField && metric.apiField !== metric.key)
    .map((metric) => [metric.apiField, metric.key] as const),
);

function canonicalizeMetricAliases(row: TikTokInsightRow): TikTokInsightRow {
  const canonicalized: TikTokInsightRow = { ...row };
  for (const [apiField, canonicalKey] of API_FIELD_TO_CANONICAL_METRIC.entries()) {
    if (canonicalized[apiField] !== undefined && canonicalized[canonicalKey] === undefined) {
      canonicalized[canonicalKey] = canonicalized[apiField];
    }
    if (apiField === "total_complete_payment_rate" && canonicalKey === "total_complete_payment_value") {
      delete canonicalized[apiField];
    }
  }
  return canonicalized;
}

function redactSecrets(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/([?&](?:access_token|secret|app_secret)=)[^&]+/gi, "$1[redacted]")
      .replace(/(Access-Token["']?\s*:\s*["'])[^"']+/gi, "$1[redacted]");
  }

  if (Array.isArray(value)) {
    return value.map(redactSecrets);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        /token|secret/i.test(key) ? "[redacted]" : redactSecrets(entry),
      ])
    );
  }

  return value;
}

export class TikTokClient {
  private accessToken: string;
  private apiVersion: string;
  public readonly defaultAdvertiserId?: string;
  public readonly appId?: string;
  public readonly appSecret?: string;
  private rateLimiter = new RateLimiter();
  private readonly environment: TikTokEnvironment;
  private readonly sandboxAdvertiserId?: string;

  constructor(accessToken: string, defaultAdvertiserId?: string, apiVersion: string = "v1.3", appId?: string, appSecret?: string, private readonly allowedAccountIds?: string[], scope: TikTokReadScope = {}) {
    this.environment = scope.tiktokEnvironment === undefined ? "production" : scope.tiktokEnvironment;
    this.sandboxAdvertiserId = scope.sandboxAdvertiserId;
    this.accessToken = accessToken;
    this.defaultAdvertiserId = defaultAdvertiserId ?? (this.environment === "sandbox" ? this.sandboxAdvertiserId : undefined);
    this.apiVersion = apiVersion;
    this.appId = appId;
    this.appSecret = appSecret;
  }

  public assertAdvertiserScope(ids: string[]): void {
    apiBase(this.environment);
    if (this.environment === "sandbox" && (typeof this.sandboxAdvertiserId !== "string" || !/^\d+$/.test(this.sandboxAdvertiserId) ||
      !accountIsSelected("tiktok_ads", this.allowedAccountIds, this.sandboxAdvertiserId) || this.defaultAdvertiserId !== this.sandboxAdvertiserId)) {
      throw new Error("TikTok sandbox requires a selected, bound advertiser ID.");
    }
    if (this.environment === "sandbox" && (!ids.length || ids.some(id => id !== this.sandboxAdvertiserId))) {
      throw new Error("TikTok sandbox reads are restricted to the bound advertiser.");
    }
  }

  private scopedUrl(endpoint: string): URL {
    const url = assertSafeTikTokApiUrl(endpoint, this.environment);
    if (this.environment === "sandbox") {
      const ids = url.searchParams.getAll("advertiser_id");
      for (const raw of url.searchParams.getAll("advertiser_ids")) {
        let values: unknown;
        try { values = JSON.parse(raw); } catch { throw new Error("Invalid TikTok advertiser_ids."); }
        if (!Array.isArray(values) || !values.length || values.some(id => typeof id !== "string")) throw new Error("Invalid TikTok advertiser_ids.");
        ids.push(...values);
      }
      this.assertAdvertiserScope(ids);
      if (/^\/open_api\/v1\.3\/(?:oauth2|bc)\//.test(url.pathname)) throw new Error("TikTok sandbox discovery is limited to the bound advertiser.");
    }
    return url;
  }

  private async request<T>(
    endpoint: string,
    method: "GET" | "POST" = "GET",
    body?: Record<string, unknown>
  ): Promise<T> {
    const url = this.scopedUrl(endpoint).toString();
    return this.rateLimiter.execute(async () => {

      logger.debug("tiktok", `${method} ${redactSecrets(url)}`);
      if (body) {
        logger.debug("tiktok", `Body: ${JSON.stringify(redactSecrets(body), null, 2)}`);
      }

      const headers: Record<string, string> = {
        "Access-Token": this.accessToken,
        "Content-Type": "application/json",
      };

      const options: RequestInit = {
        method,
        headers,
        redirect: NO_REDIRECT,
      };

      if (body && method === "POST") {
        options.body = JSON.stringify(body);
      }

      logger.debug("tiktok", `Making request to: ${redactSecrets(url)}`);
      logger.debug("tiktok", "Access-Token: [redacted]");

      const response = await fetch(url, options);
      refuseRedirect(response, "TikTok Business API");
      logger.debug("tiktok", `Response status: ${response.status}`);

      if (!response.ok) {
        let errorBody = "";
        try {
          errorBody = await response.text();
          logger.error("tiktok", `Error response body: ${errorBody}`);
        } catch {
          logger.error("tiktok", "Could not read error body");
        }
        throw new TikTokApiException(
          `HTTP error ${response.status}: ${response.statusText}. Body: ${errorBody.substring(0, 200)}`,
          response.status,
          ""
        );
      }

      const data = parseTikTokJson(await response.text()) as Record<string, unknown>;
      logger.debug("tiktok", `Response code: ${data.code}`);

      if (data.code !== 0) {
        throw new TikTokApiException(
          (data.message as string) || "Unknown API error",
          data.code as number,
          (data.request_id as string) || ""
        );
      }

      return data as T;
    });
  }

  public async searchTargeting(body: Record<string, unknown>): Promise<unknown> {
    const ids = typeof body.advertiser_id === "string" ? [body.advertiser_id] : [];
    if (this.environment === "sandbox") this.assertAdvertiserScope(ids);
    return this.request<unknown>("/tool/targeting/search/", "POST", body);
  }

  public async previewExistingAd(advertiserId: string, adId: string, kind: "regular" | "smart_plus"): Promise<unknown> {
    if (!/^\d+$/.test(advertiserId) || !/^\d+$/.test(adId)) throw new Error("TikTok preview needs a numeric advertiser ID and ad ID.");
    if (!accountIsSelected("tiktok_ads", this.allowedAccountIds, advertiserId)) throw new Error("This TikTok advertiser is not selected for this connection.");
    if (this.environment === "sandbox") this.assertAdvertiserScope([advertiserId]);
    return kind === "smart_plus"
      ? this.request<unknown>("/smart_plus/ad/preview/", "POST", { advertiser_id: advertiserId, preview_type: "AD", smart_plus_ad_id: adId })
      : this.request<unknown>("/creative/ads_preview/create/", "POST", { advertiser_id: advertiserId, preview_type: "AD", ad_id: adId });
  }

  public async fetchUrl(endpoint: string): Promise<unknown> {
    const url = this.scopedUrl(endpoint);
    return this.rateLimiter.execute(async () => {

      const safeUrl = String(redactSecrets(url.toString()));
      logger.debug("tiktok", `fetchUrl GET ${safeUrl.slice(0, 120)}`);

      const headers: Record<string, string> = {
        "Access-Token": this.accessToken,
        "Content-Type": "application/json",
      };

      const response = await fetch(url, { method: "GET", headers, redirect: NO_REDIRECT });
      refuseRedirect(response, "TikTok Business API");

      if (!response.ok) {
        let errorBody = "";
        try {
          errorBody = await response.text();
        } catch {
        }
        throw new TikTokApiException(
          `HTTP error ${response.status}: ${response.statusText}. Body: ${errorBody.substring(0, 200)}`,
          response.status,
          ""
        );
      }

      const data = parseTikTokJson(await response.text()) as Record<string, unknown>;

      if (data.code !== undefined && data.code !== 0) {
        throw new TikTokApiException(
          (data.message as string) || "Unknown API error",
          data.code as number,
          (data.request_id as string) || ""
        );
      }

      return data;
    });
  }

  async getAdvertisers(): Promise<TikTokAdvertisersResponse> {
    if (this.environment === "sandbox") {
      const response = await this.request<TikTokAdvertisersResponse>(`advertiser/info/?${new URLSearchParams({ advertiser_ids: JSON.stringify([this.sandboxAdvertiserId]) })}`);
      return { ...response, data: { list: response.data.list.filter(account => account.advertiser_id === this.sandboxAdvertiserId) } };
    }
    const params: Record<string, string> = {
      access_token: this.accessToken,
    };
    if (this.appId) params.app_id = this.appId;
    if (this.appSecret) params.secret = this.appSecret;
    const qs = new URLSearchParams(params).toString();
    const response = await this.request<TikTokAdvertisersResponse>(
      `oauth2/advertiser/get/?${qs}`, "GET"
    );
    return { ...response, data: { list: (response.data?.list ?? []).filter(account => accountIsSelected("tiktok_ads", this.allowedAccountIds, account.advertiser_id)) } };
  }

  async getAdvertiserInfo(advertiserIds: string | string[]): Promise<{
    code: number;
    message: string;
    data: {
      list: Array<{
        advertiser_id: string;
        advertiser_name: string;
        status: string;
        currency: string;
        timezone: string;
        create_time: number;
      }>;
    };
  }> {
    const ids = Array.isArray(advertiserIds) ? advertiserIds : [advertiserIds];
    return this.request(
      `advertiser/info/?${new URLSearchParams({ advertiser_ids: JSON.stringify(ids) })}`,
      "GET"
    );
  }

  private async inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
    const out: R[] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
    }
    return out;
  }

  async getCampaignNames(advertiserId: string, campaignIds: string[], statuses?: Map<string, string>, settings?: Map<string, Record<string, unknown>>): Promise<Map<string, string>> {
    const nameMap = new Map<string, string>();
    if (campaignIds.length === 0) return nameMap;

    const chunks = [];
    for (let i = 0; i < campaignIds.length; i += 100) {
      chunks.push(campaignIds.slice(i, i + 100));
    }

    await this.inBatches(chunks, 4, async (chunk) => {
      try {
        const params = new URLSearchParams();
        params.set("advertiser_id", advertiserId);
        params.set("filtering", JSON.stringify({ campaign_ids: chunk }));
        params.set("fields", JSON.stringify(["campaign_id", "campaign_name", "operation_status", ...(settings ? ["secondary_status", "budget", "budget_mode"] : [])]));
        params.set("page_size", "100");

        const response = await this.request<{
          code: number;
          data: { list: Array<{ campaign_id: string; campaign_name: string; operation_status?: string } & Record<string, unknown>> };
        }>(`campaign/get/?${params.toString()}`, "GET");

        response.data?.list?.forEach((c) => {
          if (statuses && c.operation_status) statuses.set(String(c.campaign_id), String(c.operation_status));
          settings?.set(String(c.campaign_id), { campaign_secondary_status: c.secondary_status, campaign_budget: c.budget, campaign_budget_mode: c.budget_mode });
          nameMap.set(String(c.campaign_id), c.campaign_name);
        });
      } catch (e) {
        logger.warn("tiktok", "Failed to fetch campaign names", e);
      }
    });
    return nameMap;
  }

  async getAdGroupNames(advertiserId: string, adGroupIds: string[], campaigns?: Map<string, string>, statuses?: Map<string, string>, settings?: Map<string, Record<string, unknown>>): Promise<Map<string, string>> {
    const nameMap = new Map<string, string>();
    if (adGroupIds.length === 0) return nameMap;

    const chunks = [];
    for (let i = 0; i < adGroupIds.length; i += 100) {
      chunks.push(adGroupIds.slice(i, i + 100));
    }

    await this.inBatches(chunks, 4, async (chunk) => {
      try {
        const params = new URLSearchParams();
        params.set("advertiser_id", advertiserId);
        params.set("filtering", JSON.stringify({ adgroup_ids: chunk }));
        params.set("fields", JSON.stringify(["adgroup_id", "adgroup_name", "campaign_id", "operation_status", ...(settings ? ["secondary_status", "budget", "budget_mode", "schedule_start_time", "schedule_end_time"] : [])]));
        params.set("page_size", "100");

        const response = await this.request<{
          code: number;
          data: { list: Array<{ adgroup_id: string; adgroup_name: string; campaign_id?: string; operation_status?: string } & Record<string, unknown>> };
        }>(`adgroup/get/?${params.toString()}`, "GET");

        response.data?.list?.forEach((g) => {
          settings?.set(String(g.adgroup_id), { adgroup_secondary_status: g.secondary_status, adgroup_budget: g.budget, adgroup_budget_mode: g.budget_mode, adgroup_schedule_start_time: g.schedule_start_time, adgroup_schedule_end_time: g.schedule_end_time });
          nameMap.set(String(g.adgroup_id), g.adgroup_name);
          if (campaigns && g.campaign_id) campaigns.set(String(g.adgroup_id), String(g.campaign_id));
          if (statuses && g.operation_status) statuses.set(String(g.adgroup_id), String(g.operation_status));
        });
      } catch (e) {
        logger.warn("tiktok", "Failed to fetch adgroup names", e);
      }
    });
    return nameMap;
  }

  async getAdDetails(
    advertiserId: string,
    adIds: string[],
  ): Promise<Map<string, TikTokAdDetails>> {
    const details = new Map<string, TikTokAdDetails>();
    if (adIds.length === 0) return details;

    const chunks = [];
    for (let i = 0; i < adIds.length; i += 100) {
      chunks.push(adIds.slice(i, i + 100));
    }

    await this.inBatches(chunks, 4, async (chunk) => {
      try {
        const params = new URLSearchParams();
        params.set("advertiser_id", advertiserId);
        params.set("filtering", JSON.stringify({ ad_ids: chunk, primary_status: "STATUS_ALL" }));
        params.set("fields", JSON.stringify(["ad_id", "ad_name", "video_id", "image_ids", "adgroup_id", "campaign_id", "operation_status", "secondary_status",
          "ad_format", "catalog_id", "tiktok_item_id", "smart_plus_ad_id", "campaign_automation_type"]));
        params.set("page_size", "100");

        const response = await this.request<{
          code: number;
          data: {
            list: Array<{ ad_id: string; ad_name: string; video_id?: string; image_ids?: string[]; adgroup_id?: string; campaign_id?: string; operation_status?: string } & Record<string, unknown>>;
          };
        }>(`ad/get/?${params.toString()}`, "GET");

        response.data?.list?.forEach((a) => {
          const assets: string[] = [];
          const video = typeof a.video_id === "string" && a.video_id ? a.video_id : null;
          if (video) assets.push(video);

          if (!video && Array.isArray(a.image_ids)) {
            assets.push(...a.image_ids.map(String).filter(Boolean));
          }
          const format = tiktokAdFormat(a);
          details.set(String(a.ad_id), { name: a.ad_name, assets, ...(a.adgroup_id ? { adgroupId: String(a.adgroup_id) } : {}), ...(a.campaign_id ? { campaignId: String(a.campaign_id) } : {}), ...(a.operation_status ? { status: String(a.operation_status) } : {}), ...(a.secondary_status ? { secondaryStatus: String(a.secondary_status) } : {}), ...(format ? { format } : {}) });
        });
      } catch (e) {
        logger.warn("tiktok", "Failed to fetch ad details", e);
      }
    });
    return details;
  }

  async enrichWithEntityNames(
    rows: TikTokInsightRow[],
    advertiserId: string,
    parents = false,
  ): Promise<TikTokInsightRow[]> {
    if (rows.length === 0) return rows;

    const sampleRow = rows[0];
    const hasCampaignId = "campaign_id" in sampleRow;
    const hasAdGroupId = "adgroup_id" in sampleRow;
    const hasAdId = "ad_id" in sampleRow;

    const campaignIds = hasCampaignId ? [...new Set(rows.map((r) => String(r.campaign_id)).filter(Boolean))] : [];
    const adGroupIds = hasAdGroupId ? [...new Set(rows.map((r) => String(r.adgroup_id)).filter(Boolean))] : [];
    const adIds = hasAdId ? [...new Set(rows.map((r) => String(r.ad_id)).filter(Boolean))] : [];

    logger.info("tiktok", `Enriching: ${campaignIds.length} campaigns, ${adGroupIds.length} adgroups, ${adIds.length} ads`);

    const adGroupCampaigns = new Map<string, string>();
    const campaignStatuses = new Map<string, string>();
    const adGroupStatuses = new Map<string, string>();
    const campaignSettings = parents ? new Map<string, Record<string, unknown>>() : undefined;
    const adGroupSettings = parents ? new Map<string, Record<string, unknown>>() : undefined;
    const [campaignNames, adGroupNames, adNames] = await Promise.all([
      campaignIds.length > 0 ? this.getCampaignNames(advertiserId, campaignIds, campaignStatuses, campaignSettings) : new Map<string, string>(),
      adGroupIds.length > 0 ? this.getAdGroupNames(advertiserId, adGroupIds, adGroupCampaigns, adGroupStatuses, adGroupSettings) : new Map<string, string>(),
      adIds.length > 0
        ? this.getAdDetails(advertiserId, adIds)
        : new Map<string, TikTokAdDetails>(),
    ]);
    if (parents) {
      const missing = (ids: (string | undefined)[], known: Map<string, string>) => [...new Set(ids.filter((id): id is string => !!id && !known.has(id)))];
      const groups = missing([...adNames.values()].map((a) => a.adgroupId), adGroupNames);
      const campaigns = missing([...[...adNames.values()].map((a) => a.campaignId), ...adGroupCampaigns.values()], campaignNames);
      const [moreGroups, moreCampaigns] = await Promise.all([
        this.getAdGroupNames(advertiserId, groups, adGroupCampaigns, adGroupStatuses, adGroupSettings),
        this.getCampaignNames(advertiserId, campaigns, campaignStatuses, campaignSettings),
      ]);
      moreGroups.forEach((v, k) => adGroupNames.set(k, v));
      moreCampaigns.forEach((v, k) => campaignNames.set(k, v));
    }
    const defined = (o: Record<string, unknown> | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined));

    return rows.map((row) => {
      const enriched = { ...row };
      if (hasAdId && row.ad_id) {
        const ad = adNames.get(String(row.ad_id));
        enriched.ad_name = ad?.name ?? "";
        if (!hasAdGroupId && ad?.adgroupId) enriched.adgroup_id = ad.adgroupId;
        if (!hasCampaignId && ad?.campaignId) enriched.campaign_id = ad.campaignId;
        if (ad?.status) enriched.ad_operation_status = ad.status;
        if (parents && ad?.secondaryStatus) enriched.ad_secondary_status = ad.secondaryStatus;
        if (ad && ad.assets.length > 0) enriched.asset_ids = ad.assets;
        if (ad?.format) enriched.creative_format = ad.format;
      }
      const group = enriched.adgroup_id ? String(enriched.adgroup_id) : undefined;
      if (group && (hasAdGroupId || parents)) {
        enriched.adgroup_name = adGroupNames.get(group) || "";
        const campaign = adGroupCampaigns.get(group);
        if (!enriched.campaign_id && campaign) enriched.campaign_id = campaign;
        const status = adGroupStatuses.get(group);
        if (status) enriched.adgroup_operation_status = status;
        Object.assign(enriched, defined(adGroupSettings?.get(group)));
      }
      const campaign = enriched.campaign_id ? String(enriched.campaign_id) : undefined;
      if (campaign && (hasCampaignId || parents)) {
        enriched.campaign_name = campaignNames.get(campaign) || "";
        const status = campaignStatuses.get(campaign);
        if (status) enriched.campaign_operation_status = status;
        Object.assign(enriched, defined(campaignSettings?.get(campaign)));
      }
      return enriched;
    });
  }

  async fetchBasicReport(request: TikTokApiRequest): Promise<TikTokApiResponse> {
    const body = buildRequestBody(request);
    logger.debug("tiktok", `fetchBasicReport params: ${JSON.stringify(body, null, 2)}`);

    const params = new URLSearchParams();
    params.set("advertiser_id", String(body.advertiser_id));
    params.set("service_type", String(body.service_type || "AUCTION"));
    params.set("report_type", String(body.report_type || "BASIC"));
    params.set("data_level", String(body.data_level));
    params.set("dimensions", JSON.stringify(body.dimensions));
    params.set("metrics", JSON.stringify(body.metrics));

    if (body.start_date) {
      params.set("start_date", String(body.start_date));
    }
    if (body.end_date) {
      params.set("end_date", String(body.end_date));
    }
    if (body.page) {
      params.set("page", String(body.page));
    }
    if (body.page_size) {
      params.set("page_size", String(body.page_size));
    }
    if (body.query_lifetime) {
      params.set("query_lifetime", "true");
    }
    if (body.filtering && Array.isArray(body.filtering) && body.filtering.length > 0) {
      params.set("filtering", JSON.stringify(body.filtering));
    }
    if (body.order_field) {
      params.set("order_field", String(body.order_field));
      params.set("order_type", String(body.order_type || "DESC"));
    }

    logger.debug("tiktok", `Request URL params: ${params.toString()}`);

    return this.request<TikTokApiResponse>(
      `report/integrated/get/?${params.toString()}`,
      "GET"
    );
  }

  async fetchAllPages(request: TikTokApiRequest, slot: ReportSlot = reportSlots()): Promise<TikTokInsightRow[]> {
    const maxRows = typeof request.max_rows === "number" && !Number.isNaN(request.max_rows) ? request.max_rows : Infinity;
    const MAX_PAGES = 8;
    const allRows: TikTokInsightRow[] = [];
    const first = await slot(() => this.fetchBasicReport({ ...request, page: 1 }));
    if (first.data?.list) allRows.push(...first.data.list);
    const pageInfo = first.data?.page_info;
    if (pageInfo) logger.info("tiktok", `Pagination: total_page=${pageInfo.total_page}, total_number=${pageInfo.total_number}, page_size=${pageInfo.page_size}`);
    const totalPages = pageInfo ? Math.ceil(Number(pageInfo.total_page)) : 1;
    const lastPage = Math.min(Number.isFinite(totalPages) ? totalPages : 1, MAX_PAGES);
    const perPage = Math.max(1, Number(pageInfo?.page_size) || first.data?.list?.length || 1);
    let used = 1;
    let next = 2;
    let more = Boolean(pageInfo) && allRows.length < maxRows;
    while (more && next <= lastPage) {
      const batch = Number.isFinite(maxRows) ? Math.max(1, Math.ceil((maxRows - allRows.length) / perPage)) : lastPage - next + 1;
      const pages = Array.from({ length: Math.min(batch, lastPage - next + 1) }, (_, i) => next + i);
      const responses = await settledInOrder(pages.map((page) => slot(() => this.fetchBasicReport({ ...request, page }))));
      for (const response of responses) {
        if (response.data?.list) allRows.push(...response.data.list);
        used++;
        if (!response.data?.page_info || allRows.length >= maxRows) {
          more = false;
          break;
        }
      }
      next += pages.length;
    }
    if (more && totalPages > MAX_PAGES) logger.warn("tiktok", `Stopped at ${MAX_PAGES} pages to stay inside the Worker subrequest budget`);
    logger.info("tiktok", `fetchAllPages complete: ${allRows.length} total rows across ${used} pages`);
    return allRows;
  }

  async executeQueryPlan(
    plan: TikTokQueryPlan,
    fetchAll: boolean = false
  ): Promise<{
    data: TikTokInsightRow[];
    debug: {
      requestCount: number;
      totalRows: number;
      executionTimeMs: number;
      warnings: string[];
    };
  }> {
    const startTime = Date.now();
    const resultSets: TikTokInsightRow[][] = [];

    const slot = reportSlots();
    try {
      resultSets.push(...await settledInOrder(plan.requests.map(async (request) => fetchAll
        ? this.fetchAllPages(request, slot)
        : (await slot(() => this.fetchBasicReport(request))).data?.list || [])));
    } catch (error) {
      logger.error("tiktok", "Error executing TikTok API request", error);
      throw error;
    }

    logger.debug("tiktok", `Raw result sets count: ${resultSets.length}`);
    if (resultSets.length > 0 && resultSets[0].length > 0) {
      logger.debug("tiktok", `Raw first row before flatten: ${JSON.stringify(resultSets[0][0], null, 2)}`);
    }

    const flattenedResults = resultSets.map(rows =>
      rows.map(row => flattenTikTokRow(row))
    );

    if (flattenedResults.length > 0 && flattenedResults[0].length > 0) {
      logger.debug("tiktok", `First row after flatten: ${JSON.stringify(flattenedResults[0][0], null, 2)}`);
    }

    let mergedData = mergeResults(flattenedResults, plan.joinKeys);
    logger.debug("tiktok", `Merged data rows: ${mergedData.length}`);
    if (mergedData.length > 0) {
      logger.debug("tiktok", `Merged row keys: ${Object.keys(mergedData[0])}`);
    }

    logger.debug("tiktok", `Calculated metrics to add: ${plan.calculatedMetrics}`);
    if (plan.calculatedMetrics.length > 0) {
      mergedData = enrichWithCalculatedMetrics(mergedData, plan.calculatedMetrics);
      logger.debug("tiktok", `After enrichment, row keys: ${mergedData.length > 0 ? Object.keys(mergedData[0]) : []}`);
    }

    mergedData = mergedData.map(row => canonicalizeMetricAliases(row));

    if (mergedData.length > 0) {
      const allRequestedMetrics = plan.requests.flatMap((r) => r.metrics);
      const missingMetrics = findMissingMetricsInRow(allRequestedMetrics, mergedData[0]);
      if (missingMetrics.length > 0) {
        logger.warn("tiktok", `Metrics with no data in response: ${missingMetrics}`);
      } else {
        logger.debug("tiktok", "All requested metrics have data in response");
      }
    }

    const executionTimeMs = Date.now() - startTime;

    return {
      data: mergedData,
      debug: {
        requestCount: plan.requests.length,
        totalRows: mergedData.length,
        executionTimeMs,
        warnings: plan.warnings,
      },
    };
  }
}
