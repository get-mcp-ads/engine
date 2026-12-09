import { requireDataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import {
  extractAdditionalSource,
  additionalSources,
  type ReportState,
} from "./data-report-sources";
import type { Job } from "@get-mcp-ads/data/store";
import { segmentRange } from "@get-mcp-ads/data/policy";
import {
  DataError,
  grantsFor,
  reportSchema,
  requireAccounts,
  type Column,
  type DataRow,
  type Principal,
  type ReportQuery,
  type ReportResult,
  type Sql as DataSql,
} from "@get-mcp-ads/data";
import {
  validateReportFields,
  reportField,
  NATIVE_REPORT_FIELDS,
} from "@get-mcp-ads/data/catalog";
import {
  metaMetricValue,
  metaRequestedMetrics,
  requireMetaGranularity,
  expandMetaActionRows,
} from "@get-mcp-ads/data/meta-values";
import { matchesFilters, requireComplete } from "@get-mcp-ads/data/format";
import { callTool } from "./gateway";
import { sourceReportError } from "./data-provider-errors";
import type { Sql } from "./db";
import type { Env } from "./types";
import { extractAdjustReport } from "./adjust-data";
import { extractAppsFlyerReport } from "./appsflyer-data";
import { parseNativeArguments } from "./registry";

type Row = Record<string, any>;
export type ReportCall = (
  name: string,
  args: Record<string, unknown>,
) => Promise<Row>;
const METRICS: Record<string, Record<string, string>> = {
  google_ads: { spend: "cost_micros" },
  rtb_house: {
    spend: "campaignCost",
    impressions: "impsCount",
    clicks: "clicksCount",
  },
};
const GOOGLE_PATHS: Record<string, string> = {
  date: "segments.date",
  campaign_id: "campaign.id",
  campaign_name: "campaign.name",
  ad_group_id: "ad_group.id",
  ad_group_name: "ad_group.name",
  ad_id: "ad_group_ad.ad.id",
  ad_name: "ad_group_ad.ad.name",
  device: "segments.device",
  ad_network_type: "segments.ad_network_type",
};
const META_HOUR = "hourly_stats_aggregated_by_advertiser_time_zone";
const DERIVED = new Set(["ctr", "cpc", "cpm"]);
function nativeMetrics(q: ReportQuery): string[] {
  const metrics =
    q.source === "meta_ads" ? metaRequestedMetrics(q.metrics) : [...q.metrics];
  if (
    !["ga4", "search_console"].includes(q.source) &&
    metrics.some((m) => DERIVED.has(m))
  )
    metrics.push("spend", "impressions", "clicks");
  return [
    ...new Set(
      metrics
        .filter(
          (m) =>
            ["ga4", "search_console"].includes(q.source) || !DERIVED.has(m),
        )
        .map((m) => METRICS[q.source]?.[m] ?? m),
    ),
  ];
}
function warningsOf(body: Row): string[] {
  return [
    ...(Array.isArray(body.warnings) ? body.warnings : []),
    ...(Array.isArray(body.debug?.warnings) ? body.debug.warnings : []),
  ].map((v) =>
    typeof v === "string"
      ? v
      : String(v?.message ?? "The source reported a warning."),
  );
}
function number(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export async function extractSourceReport(
  call: ReportCall,
  raw: unknown,
  accountId: string,
  date: string,
  accountMetadata: { currency?: string; timezone?: string } = {},
  reportState?: ReportState,
): Promise<ReportResult> {
  const q = reportSchema.parse(raw);
  validateReportFields(q);
  if (
    !q.account_ids.includes(accountId) ||
    date < q.date_range.start ||
    date > q.date_range.end
  )
    throw new DataError(
      "INVALID_SEGMENT",
      "The extraction segment is outside this report.",
    );
  const range = segmentRange(q, date);
  if (q.source === "adjust") return extractAdjustReport(call, q, accountId, range, accountMetadata);
  if (q.source === "appsflyer") return extractAppsFlyerReport(call, q, accountId, range);
  const daily = q.dimensions.includes("date");
  const metrics = nativeMetrics(q),
    max = 10000;
  let body: Row,
    rows: Row[],
    complete = true;
  if (additionalSources.has(q.source)) {
    body = await extractAdditionalSource(
      call,
      q,
      accountId,
      range,
      accountMetadata,
      reportState,
    );
    rows = body.rows;
    complete = !body.truncated && !body.partial;
  } else if (q.source === "meta_ads") {
    body = await call("meta_get_insights", {
      adAccountId: accountId,
      level: q.level === "ad_group" ? "adset" : q.level,
      metrics,
      dimensions: q.dimensions
        .filter(
          (d) =>
            !["date", "hour"].includes(d) &&
            !NATIVE_REPORT_FIELDS.meta_ads.breakdowns?.[d],
        )
        .map((d) => reportField(q.source, d, "dimensions").key),
      breakdowns: q.dimensions
        .filter(
          (d) =>
            d === "hour" ||
            (NATIVE_REPORT_FIELDS.meta_ads.breakdowns?.[d] &&
              NATIVE_REPORT_FIELDS.meta_ads.breakdowns[d].category !==
                "action"),
        )
        .map((d) => (d === "hour" ? META_HOUR : d)),
      actionBreakdowns: q.dimensions.filter(
        (d) =>
          NATIVE_REPORT_FIELDS.meta_ads.breakdowns?.[d]?.category === "action",
      ),
      timeRange: { since: range.start, until: range.end },
      timeIncrement: daily ? 1 : "all_days",
      limit: 5000,
      attributionMode: "account",
      actionReportTime: "impression",
      includeAccountTotals: false,
    });
    requireMetaGranularity(
      body,
      q.dimensions
        .filter(
          (d) =>
            d === "hour" ||
            (NATIVE_REPORT_FIELDS.meta_ads.breakdowns?.[d] &&
              NATIVE_REPORT_FIELDS.meta_ads.breakdowns[d].category !==
                "action"),
        )
        .map((d) => (d === "hour" ? META_HOUR : d)),
    );
    rows = Array.isArray(body.data)
      ? expandMetaActionRows(
          body.data,
          q.dimensions.filter(
            (d) =>
              NATIVE_REPORT_FIELDS.meta_ads.breakdowns?.[d]?.category ===
              "action",
          ),
        )
      : body.data;
    complete = body.reporting_context?.pagination_exhausted === true;
  } else if (q.source === "google_ads") {
    body = await call("google_ads_get_insights", {
      customerId: accountId,
      resource:
        q.resource ??
        {
          account: "customer",
          campaign: "campaign",
          ad_group: "ad_group",
          ad: "ad_group_ad",
        }[q.level],
      metrics,
      dimensions: q.dimensions.map(
        (d) => reportField(q.source, d, "dimensions").key,
      ),
      startDate: range.start,
      endDate: range.end,
      limit: max,
    });
    rows = body.data;
    complete = Array.isArray(rows) && rows.length < max;
  } else if (q.source === "tiktok_ads") {
    const entityId = {
      account: "advertiser_id",
      campaign: "campaign_id",
      ad_group: "adgroup_id",
      ad: "ad_id",
    }[q.level];
    const selected = q.dimensions
      .filter(
        (d) => !["date", "hour", "stat_time_day", "stat_time_hour"].includes(d),
      )
      .map((d) => reportField(q.source, d, "dimensions").key);
    const attributes = selected.filter(
      (d) =>
        ["id", "name"].includes(
          NATIVE_REPORT_FIELDS.tiktok_ads.dimensions[d]?.category ?? "",
        ) && d !== entityId,
    );
    const audience = selected.some((d) => ["age", "gender"].includes(d));
    const dims = [
      ...new Set([
        entityId,
        ...(audience
          ? []
          : [
              q.dimensions.includes("hour") ||
              q.dimensions.includes("stat_time_hour")
                ? "stat_time_hour"
                : "stat_time_day",
            ].filter(
              (d) =>
                d === "stat_time_hour" ||
                daily ||
                q.dimensions.includes("stat_time_day"),
            )),
        ...selected.filter((d) => !attributes.includes(d)),
      ]),
    ];
    body = await call("tiktok_get_insights", {
      advertiserId: accountId,
      metrics: [...new Set([...metrics, ...attributes])],
      dimensions: dims,
      dataLevel: {
        account: "AUCTION_ADVERTISER",
        campaign: "AUCTION_CAMPAIGN",
        ad_group: "AUCTION_ADGROUP",
        ad: "AUCTION_AD",
      }[q.level],
      startDate: range.start,
      endDate: range.end,
      limit: 1000,
    });
    rows = body.data;
    complete =
      Array.isArray(rows) &&
      rows.length < 1000 &&
      !body.truncated &&
      !body.nextPage &&
      !body.debug?.truncated;
  } else if (q.source === "ga4") {
    body = await call("ga4_run_report", {
      propertyId: accountId,
      metrics,
      dimensions: q.dimensions,
      startDate: range.start,
      endDate: range.end,
      limit: max,
      offset: 0,
      autoPaginate: false,
    });
    rows = body.data;
    complete =
      Array.isArray(rows) &&
      Number(body.totalRowCount ?? rows.length) === rows.length;
  } else if (q.source === "search_console") {
    body = await call("gsc_query_search_analytics", {
      siteUrl: accountId,
      metrics,
      dimensions: q.dimensions,
      dateRange: { startDate: range.start, endDate: range.end },
      limit: max,
      startRow: 0,
      autoPaginate: false,
    });
    rows = body.data;
    complete = Array.isArray(rows) && rows.length < max;
  } else if (q.source === "rtb_house") {
    body = await call("rtb_house_get_insights", {
      advertiserId: accountId,
      dayFrom: range.start,
      dayTo: range.end,
      groupBy: q.dimensions.map((d) =>
        d === "date" ? "day" : d === "campaign_id" ? "subcampaign" : d,
      ),
      metrics,
      limit: 5000,
      utcOffsetHours: 0,
      countConvention: q.count_convention,
    });
    rows = body.rows;
    complete = !body.truncated && !body.partial;
  } else
    throw new DataError(
      "SOURCE_REPORT_UNAVAILABLE",
      "This source has no Data report adapter.",
      422,
    );
  if (
    !Array.isArray(rows) ||
    body.error ||
    body.status === "error" ||
    body.success === false ||
    (Array.isArray(body.errors) && body.errors.length)
  )
    throw sourceReportError(q, {
      ...body,
      ...(body.error === undefined && Array.isArray(body.errors) && body.errors.length
        ? { error: body.errors[0]?.message ?? body.errors[0] }
        : {}),
    }, []);
  const warnings = warningsOf(body);
  if (q.dimensions.includes("hour"))
    warnings.push(
      "Hours use the advertiser account timezone, not the refresh timezone. Today and the current hour may be incomplete and revised by the provider.",
    );
  if (
    body.metadata?.subjectToThresholding ||
    body.metadata?.samplingMetadatas?.length
  )
    warnings.push(
      "GA4 privacy thresholding or sampling applies to this report.",
    );
  if (q.source === "search_console")
    warnings.push(
      "Search Console reports exclude anonymized queries and remain subject to Google's reporting limits.",
    );
  const currency = body.currency ?? accountMetadata.currency ?? null;
  const timezone =
    q.source === "rtb_house"
      ? "UTC"
      : (body.timezone ?? accountMetadata.timezone ?? null);
  if (q.metrics.includes("spend") && !currency)
    warnings.push("Account currency was not supplied by the source metadata.");
  if (q.dimensions.includes("hour") && !timezone)
    warnings.push(
      "The account timezone is unavailable; do not interpret these hours as the schedule timezone or combine them across accounts.",
    );
  const columns: Column[] = [
    { name: "source", type: "string" },
    { name: "account_id", type: "string" },
    { name: "currency", type: "string" },
    { name: "timezone", type: "string" },
    ...q.dimensions
      .filter(
        (name) =>
          !["source", "account_id", "currency", "timezone"].includes(name),
      )
      .map((name) => ({
        name,
        type: name === "date" ? ("date" as const) : ("string" as const),
      })),
    ...q.metrics.map(
      (name): Column => ({
        name,
        type:
          reportField(q.source, name, "metrics").definition?.format === "json"
            ? "string"
            : "number",
      }),
    ),
  ];
  const normalized = rows
    .map((original) => {
      const row = {
        ...original,
        ...(original.dimensions ?? {}),
        ...(original.metrics ?? {}),
      };
      const out: DataRow = {
        source: q.source,
        account_id: accountId,
        currency,
        timezone,
      };
      for (const field of q.dimensions) {
        if (["source", "account_id", "currency", "timezone"].includes(field))
          continue;
        if (field === "date") {
          out.date = date;
          continue;
        }
        if (field === "hour" && ["meta_ads", "tiktok_ads"].includes(q.source)) {
          const nativeHour =
            q.source === "meta_ads" ? row[META_HOUR] : row.stat_time_hour;
          const match =
            typeof nativeHour === "string" &&
            (q.source === "meta_ads"
              ? /^(\d{2}):\d{2}:\d{2}/.exec(nativeHour)
              : /^\d{4}-\d{2}-\d{2}[ T](\d{2}):\d{2}:\d{2}/.exec(nativeHour));
          if (!match || Number(match[1]) > 23)
            throw new DataError(
              "SOURCE_REPORT_FAILED",
              "The provider did not return the requested hourly breakdown. No daily totals were substituted.",
              502,
            );
          out.hour = match[1] + ":00";
          continue;
        }
        let value: unknown = row[field];
        if (q.source === "google_ads")
          value =
            row[
              reportField(q.source, field, "dimensions").definition?.apiField ??
                GOOGLE_PATHS[field]
            ] ?? row[reportField(q.source, field, "dimensions").key];
        if (q.source === "meta_ads")
          value =
            row[reportField(q.source, field, "dimensions").key] ??
            row[
              reportField(q.source, field, "dimensions").definition?.apiField ??
                field
            ];
        if (q.source === "tiktok_ads")
          value =
            row[
              reportField(q.source, field, "dimensions").definition?.apiField ??
                field
            ];
        if (q.source === "rtb_house" && field === "campaign_id")
          value = row.subcampaign;
        out[field] =
          value == null
            ? null
            : typeof value === "object"
              ? JSON.stringify(value)
              : String(value);
      }
      const native = (m: string) => {
        const field = METRICS[q.source]?.[m] ?? m;
        const definition = reportField(q.source, m, "metrics").definition;
        const value = number(
          q.source === "google_ads"
            ? (row[definition?.apiField ?? "metrics." + field] ??
                row[field] ??
                row["metrics." + field])
            : (row[field] ?? row[definition?.apiField ?? field]),
        );
        return q.source === "google_ads" && m === "spend" && value !== null
          ? value / 1e6
          : value;
      };
      for (const metric of q.metrics) {
        if (additionalSources.has(q.source)) {
          const value = row[metric];
          out[metric] =
            value == null
              ? null
              : typeof value === "object"
                ? JSON.stringify(value)
                : typeof value === "string" && !Number.isFinite(Number(value))
                  ? value
                  : number(value);
        } else if (q.source === "meta_ads" && !DERIVED.has(metric)) {
          out[metric] = metaMetricValue(
            row,
            metric,
            q.purchase_event ?? "offsite_conversion.fb_pixel_purchase",
          );
        } else if (
          !["ga4", "search_console"].includes(q.source) &&
          DERIVED.has(metric)
        ) {
          const spend = native("spend"),
            impressions = native("impressions"),
            clicks = native("clicks");
          out[metric] =
            metric === "ctr"
              ? clicks !== null && impressions
                ? (clicks / impressions) * 100
                : null
              : metric === "cpc"
                ? spend !== null && clicks
                  ? spend / clicks
                  : null
                : spend !== null && impressions
                  ? (spend / impressions) * 1000
                  : null;
        } else out[metric] = native(metric);
      }
      return out;
    })
    .filter((row) => matchesFilters(row, q));
  for (const column of columns)
    if (
      q.metrics.includes(column.name) &&
      normalized.some((row) => typeof row[column.name] === "string")
    )
      column.type = "string";
  normalized.sort((a, b) =>
    JSON.stringify(q.dimensions.map((d) => a[d])).localeCompare(
      JSON.stringify(q.dimensions.map((d) => b[d])),
    ),
  );
  const result: ReportResult = {
    schema_version: "1",
    columns,
    rows: normalized,
    metadata: {
      source: q.source,
      account_ids: [accountId],
      extracted_at: new Date().toISOString(),
      complete,
      warnings: [...new Set(warnings)],
      date_range: range,
      row_count: normalized.length,
      ...(q.source === "openai_ads" ? {openai_ads: body.openai_ads} : {}),
    },
  };
  requireComplete(result);
  return result;
}

export async function runDataReport(
  sql: DataSql,
  env: Env,
  principal: Principal,
  query: ReportQuery,
  accountId: string,
  date: string,
  job?: Job,
  stateOverride?: ReportState,
): Promise<ReportResult> {
  requireDataSourceEnabled(query.source, env);
  requireAccounts(principal, grantsFor(query));
  const [connection] = await sql<{
    metadata: Row;
  }>`SELECT metadata FROM ad_connections WHERE org_id=${principal.orgId} AND platform=${query.source} AND status='active' AND account_ids ? ${accountId} ORDER BY created_at,id LIMIT 1`;
  const account = connection?.metadata?.available?.find(
    (a: Row) => String(a.id) === accountId,
  );
  const call: ReportCall = async (name, args) => {
    const validated = parseNativeArguments(name, args);
    const response = await callTool(
      name,
      validated,
      {
        orgId: principal.orgId,
        workspaceId: principal.workspaceId,
        userId: principal.userId,
        permission: "read",
        clerkUserId: "data_service",
        plan: principal.plan as import("@get-mcp-ads/db/plans").Plan,
        orgCreatedAt: principal.orgCreatedAt,
        extraAccounts: principal.extraAccounts,
        dev: false,
      },
      sql as unknown as Sql,
      env,
      undefined,
      { ui: false },
    );
    const first = response.content.find((b) => b.type === "text");
    let payload: Row = {};
    try {
      payload = first?.type === "text" ? JSON.parse(first.text) : {};
    } catch {
    }
    if (response.isError) {
      for (const block of response.content) {
        if (block.type !== "text") continue;
        try {
          const structured = JSON.parse(block.text);
          if (structured.error?.code || structured.code) {
            payload = structured;
            break;
          }
        } catch {
        }
      }
      if (query.source === "openai_ads") {
        const diagnostic = payload.error ?? {};
        throw new DataError(String(diagnostic.code ?? "OPENAI_ADS_REQUEST_FAILED"), "ChatGPT Ads could not complete this request. Automated retries are paused. Check the connection or contact OpenAI Ads Support.", [401, 403, 429].includes(diagnostic.status) ? diagnostic.status : 422);
      }
      throw sourceReportError(
        query,
        payload,
        response.content,
        gatewayRetryDelay(response._meta?.gatewayRetryAt),
      );
    }
    return payload;
  };
  const openaiMetadata = query.source === "openai_ads" && connection?.metadata?.openaiAdAccountId === accountId
    ? connection.metadata : undefined;
  const metadata = {
    currency: account?.currency ?? openaiMetadata?.currency,
    timezone: account?.timezone ?? account?.timeZone ?? account?.timezone_name ?? openaiMetadata?.timezone,
  };
  if (
    (query.dimensions.includes("hour") && (!metadata.currency || !metadata.timezone)) ||
    (query.metrics.includes("spend") && !metadata.currency && ["meta_ads", "tiktok_ads"].includes(query.source))
  ) {
    if (query.source === "meta_ads") {
      const details = await call("meta_get_account_details", {
        adAccountId: accountId,
      });
      metadata.currency ||= details.currency;
      metadata.timezone ||= details.timezone_name;
    } else if (query.source === "tiktok_ads") {
      const details = await call("tiktok_get_advertiser_info", {
        advertiserIds: [accountId],
      });
      const advertiser = details.data?.list?.find(
        (a: Row) => String(a.advertiser_id) === accountId,
      );
      metadata.currency ||= advertiser?.currency;
      metadata.timezone ||= advertiser?.timezone;
    }
  }
  const reportState: ReportState | undefined = job
    ? {
        state:
          job.source_checkpoint?.step === job.checkpoint
            ? job.source_checkpoint.state
            : {},
        async save(state) {
          const changed =
            await sql`UPDATE data_jobs SET source_checkpoint=${JSON.stringify({ step: job.checkpoint, state })}::jsonb WHERE id=${job.id} AND state='running' AND lease_token=${job.lease_token} AND lease_until>now() AND checkpoint=${job.checkpoint} RETURNING id`;
          if (!changed.length)
            throw new DataError(
              "JOB_NOT_ACTIVE",
              "The extraction lease expired.",
              409,
            );
          this.state = state;
        },
      }
    : undefined;
  return extractSourceReport(
    call,
    query,
    accountId,
    date,
    metadata,
    stateOverride ?? reportState,
  );
}

export function gatewayRetryDelay(retryAt: unknown, now = Date.now()): number {
  const at = typeof retryAt === "string" ? Date.parse(retryAt) : NaN;
  return Number.isFinite(at) ? Math.max(1, Math.ceil((at - now) / 1000)) : 60;
}
