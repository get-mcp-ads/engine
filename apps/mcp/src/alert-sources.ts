import {createRtbAlertReader} from "./alert-rtb";
import {createRedditAlertReader} from "./alert-reddit";
import {createSnapAlertReader} from "./alert-snap";
import { createXAlertReader } from "./alert-x";
import { createAppleAlertReader } from "./alert-apple";
import type { AlertReportJobs } from "./alert-report-jobs";
import { createPinterestAlertReader } from "./alert-pinterest";
import { createBingAlertReader } from "./alert-bing";
import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  googleAlertResource,
  GOOGLE_CATALOG_BREAKDOWNS,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_ALERT_FIELDS } from "@get-mcp-ads/data/catalog";
import { finiteNumber } from "@get-mcp-ads/data/meta-values";
import { planQuery as planGoogle } from "./sources/google_ads/platforms/google-ads/query-planner";
import { calculateMetrics as calculateGoogle } from "./sources/google_ads/platforms/google-ads/calculated-metrics";
import { planQuery as planTikTok } from "./sources/tiktok_ads/platforms/tiktok/query-planner";
import { calculateMetric as calculateTikTok } from "./sources/tiktok_ads/platforms/tiktok/calculated-metrics";
import {
  getApiFieldsForMetrics,
  getRequiredFieldsForMetrics,
} from "./sources/tiktok_ads/platforms/tiktok/metric-catalog";

type Row = Record<string, any>;
export type AlertSourceCall = (name: string, args: Row) => Promise<Row>;
const fields = NATIVE_ALERT_FIELDS;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
const ratio = (a: number | null, b: number | null, scale = 1) =>
  a !== null && b !== null && b > 0 ? (a / b) * scale : null;
const googleAliases: Record<string, string[]> = {
  spend: ["costMicros"],
  cpc: ["costMicros", "clicks"],
  cpm: ["costMicros", "impressions"],
  cpa: ["costMicros", "conversions"],
};

export function flattenAlertGoogle(row: Row, prefix = "", out: Row = {}): Row {
  for (const [key, value] of Object.entries(row)) {
    const path = [prefix, key.replace(/[A-Z]/g, (x) => "_" + x.toLowerCase())]
      .filter(Boolean)
      .join(".");
    if (value && typeof value === "object" && !Array.isArray(value))
      flattenAlertGoogle(value, path, out);
    else out[path] = path.startsWith("metrics.") ? finiteNumber(value) : value;
  }
  return out;
}
export function sourceAlertValue(
  source: "google_ads" | "tiktok_ads",
  key: string,
  row: Row,
  totalSpend?: number | null,
): number | null {
  const f = fields[source].metrics[key];
  if (source === "google_ads") {
    const cost = finiteNumber(row["metrics.cost_micros"]);
    if (key === "spend") return cost === null ? null : cost / 1e6;
    if (["cpc", "cpm", "cpa"].includes(key))
      return ratio(
        cost,
        finiteNumber(
          row[
            `metrics.${key === "cpc" ? "clicks" : key === "cpm" ? "impressions" : "conversions"}`
          ],
        ),
        key === "cpm" ? 1e-3 : 1e-6,
      );
    if (!f) return null;
    if (f.type !== "calculated") return finiteNumber(row[f.apiField]);
    if (
      f.requiredFields?.some(
        (k) =>
          finiteNumber(row[fields.google_ads.metrics[k]?.apiField ?? k]) ===
          null,
      )
    )
      return null;
    if (key === "spendShare")
      return ratio(cost === null ? null : cost / 1e6, totalSpend ?? null, 100);
    if (key === "costDollars") return cost === null ? null : cost / 1e6;
    if (key === "costPerConversionDollars")
      return ratio(cost, finiteNumber(row["metrics.conversions"]), 1e-6);
    if (key === "averageCpcDollars" || key === "averageCpmDollars") {
      const n = finiteNumber(
        row[
          key === "averageCpcDollars"
            ? "metrics.average_cpc"
            : "metrics.average_cpm"
        ],
      );
      return n === null ? null : n / 1e6;
    }
    if (key === "impressionShareLostTotal")
      return (
        (Number(row["metrics.search_budget_lost_impression_share"]) +
          Number(row["metrics.search_rank_lost_impression_share"])) *
        100
      );
    return finiteNumber((calculateGoogle(row) as Row)[key]);
  }
  if (!f) return null;
  if (f.type !== "calculated") return finiteNumber(row[f.apiField] ?? row[key]);
  const native = (k: string) =>
    finiteNumber(row[fields.tiktok_ads.metrics[k]?.apiField ?? k] ?? row[k]);
  if (key === "aovCombined") {
    for (const [value, count] of [
      ["total_purchase_value", "purchase"],
      ["total_complete_payment_value", "complete_payment"],
      ["onsite_complete_payment_value", "complete_payment_shop"],
    ]) {
      if ((native(count) ?? 0) > 0) return ratio(native(value), native(count));
    }
    return null;
  }
  const deps = f.requiredFields ?? [];
  if (
    deps.some((k) => native(k) === null) ||
    (native(deps[deps.length - 1]) ?? 0) <= 0
  )
    return null;
  const normalized = { ...row };
  for (const dep of deps) {
    normalized[dep] = native(dep);
    normalized[fields.tiktok_ads.metrics[dep]?.apiField ?? dep] = native(dep);
  }
  return finiteNumber(calculateTikTok(normalized, key));
}
function requireRows(body: Row): Row[] {
  if (body.error || body.errors?.length || !Array.isArray(body.data))
    return fail("The source did not return a complete report.");
  if (body.data.length > 1000)
    return fail(
      "This rule exceeds 1,000 entity/segment rows. Narrow its scope; no partial alert was evaluated.",
    );
  return body.data;
}
const googleEntityFields: Record<string, string[]> = {
  account: ["customerId", "customerName"],
  campaign: ["campaignId", "campaignName"],
  ad_group: ["campaignId", "campaignName", "adGroupId", "adGroupName"],
  ad: [
    "campaignId",
    "campaignName",
    "adGroupId",
    "adGroupName",
    "adId",
    "adName",
  ],
};
export function googleAlertPlan(c: AlertConfig, w: Window) {
  const level = alertLevel(c);
  const catalogue = googleAlertResource(c) === "shopping_performance_view";
  const filters: any[] = [];
  for (const f of c.catalog_filters ?? [])
    filters.push({
      field: fields.google_ads.dimensions[f.field].apiField,
      operator: "IN",
      value: f.values.map((v) => v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")),
    });
  for (const [key, field] of [
    ["campaign_id", "campaign.id"],
    ["ad_group_id", "ad_group.id"],
    ["ad_id", "ad_group_ad.ad.id"],
  ])
    if ((c as Row)[key])
      filters.push({ field, operator: "=", value: (c as Row)[key] });
  if (c.scope === "all_active") {
    for (const field of [
      "campaign.status",
      ...(["ad_group", "ad"].includes(level) ? ["ad_group.status"] : []),
      ...(level === "ad" ? ["ad_group_ad.status"] : []),
    ])
      filters.push({ field, operator: "=", value: "ENABLED" });
  }
  const plan = planGoogle({
    customerId: c.account_id,
    resource: googleAlertResource(c) as any,
    metrics: [
      ...new Set(["costMicros", ...(googleAliases[c.metric] ?? [c.metric])]),
    ],
    dimensions: [
      ...(catalogue && level === "account" ? [] : googleEntityFields[level]),
      ...(catalogue && c.scope === "all_active"
        ? ["campaignStatus", ...(level === "ad_group" ? ["adGroupStatus"] : [])]
        : []),
      ...(c.breakdowns ?? []),
    ],
    filters,
    startDate: w.since,
    endDate: w.until,
    limit: 1001,
  });
  if (plan.errors.length || plan.queries.length !== 1)
    throw new DataError(
      "INVALID_ALERT_FIELDS",
      plan.errors.join("; ") ||
        "These metrics and segments require separate reports. Choose a compatible combination; aggregate values are never broadcast to segments.",
      422,
    );
  return plan;
}
function googleRows(raw: Row[], c: AlertConfig, totalSpend?: number | null) {
  return raw.map((original) => {
    const row = flattenAlertGoogle(original);
    const result: Row = {
      account_id: c.account_id,
      account_name: row["customer.descriptive_name"],
      campaign_id: row["campaign.id"],
      campaign_name: row["campaign.name"],
      ad_group_id: row["ad_group.id"],
      ad_group_name: row["ad_group.name"],
      ad_id: row["ad_group_ad.ad.id"],
      ad_name: row["ad_group_ad.ad.name"],
      spend: sourceAlertValue("google_ads", "spend", row),
      _alert_value: sourceAlertValue("google_ads", c.metric, row, totalSpend),
    };
    for (const key of c.breakdowns ?? [])
      result[key] =
        row[fields.google_ads.dimensions[key].apiField] ??
        (googleAlertResource(c) === "shopping_performance_view" &&
        GOOGLE_CATALOG_BREAKDOWNS.includes(key)
          ? ""
          : undefined);
    for (const filter of c.catalog_filters ?? [])
      if (!filter.values.includes(String(result[filter.field])))
        return fail(
          "Google returned a product outside the requested catalogue filters.",
        );
    return result;
  });
}
function nativePage(body: Row): { rows: Row[]; info: Row } {
  const envelope = body.data;
  if (envelope?.code && envelope.code !== 0)
    return fail("TikTok refused the requested report.");
  const data = envelope?.data ?? envelope;
  if (!Array.isArray(data?.list) || !data.page_info)
    return fail(
      "TikTok pagination information is missing; no partial report was evaluated.",
    );
  const pages = Number(data.page_info.total_page),
    total = Number(data.page_info.total_number);
  if (
    !Number.isInteger(pages) ||
    !Number.isInteger(total) ||
    pages < 0 ||
    total < data.list.length ||
    (pages <= 1 && total !== data.list.length)
  )
    return fail(
      "TikTok pagination totals are incomplete or inconsistent; no partial report was evaluated.",
    );
  return { rows: data.list, info: data.page_info };
}
export async function createAlertSourceReader(
  call: AlertSourceCall,
  c: AlertConfig,
  jobs?: AlertReportJobs,
) {
  if (c.source === "rtb_house") return createRtbAlertReader(call,c);
  if (c.source === "reddit_ads") return createRedditAlertReader(call,c);
  if (c.source === "snapchat_ads") return createSnapAlertReader(call,c);
  if (c.source === "x_ads") return createXAlertReader(call, c);
  if (c.source === "apple_ads") return createAppleAlertReader(call, c);
  if (c.source === "pinterest_ads") return createPinterestAlertReader(call, c);
  if (c.source === "bing_ads")
    return createBingAlertReader(call, c, undefined, jobs);
  if (c.source === "google_ads") {
    const details = await call("google_ads_get_account_details", {
      customerId: c.account_id,
    });
    return {
      metadata: { currency: details.currencyCode, timezone: details.timeZone },
      read: async (w: Window) => {
        const plan = googleAlertPlan(c, w);
        const raw = requireRows(
          await call("google_ads_run_gaql", {
            customerId: c.account_id,
            query: plan.queries[0].gaql,
          }),
        );
        let total: number | null = null;
        if (c.metric === "spendShare") {
          const totals = requireRows(
            await call("google_ads_run_gaql", {
              customerId: c.account_id,
              query: `SELECT metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${w.since}' AND '${w.until}' LIMIT 2`,
            }),
          );
          if (totals.length > 1)
            return fail("Account spend did not return a single period total.");
          total = sourceAlertValue(
            "google_ads",
            "spend",
            flattenAlertGoogle(totals[0] ?? {}),
          );
        }
        return {
          data: googleRows(raw, c, total),
          reporting_context: { pagination_exhausted: true },
        };
      },
    };
  }
  const details = await call("tiktok_get_advertiser_info", {
    advertiserIds: [c.account_id],
  });
  const advertiser = details.data?.list?.find(
    (a: Row) => String(a.advertiser_id) === c.account_id,
  );
  const level = alertLevel(c);
  const entityField = {
    account: "advertiser_id",
    campaign: "campaign_id",
    ad_group: "adgroup_id",
    ad: "ad_id",
  }[level]!;
  const dataLevel = {
    account: "AUCTION_ADVERTISER",
    campaign: "AUCTION_CAMPAIGN",
    ad_group: "AUCTION_ADGROUP",
    ad: "AUCTION_AD",
  }[level]!;
  const entityCache = new Map<string, Row>();
  const entities = async (kind: string, ids: string[]) => {
    const missing = [...new Set(ids)].filter(
      (id) => !entityCache.has(`${kind}:${id}`),
    );
    for (let i = 0; i < missing.length; i += 100) {
      const batch = missing.slice(i, i + 100);
      const fields = [
        `${kind}_id`,
        `${kind}_name`,
        "operation_status",
        ...(kind !== "campaign" ? ["campaign_id"] : []),
        ...(kind === "ad" ? ["adgroup_id"] : []),
      ];
      const response = await call("tiktok_get_entities_raw", {
        advertiserId: c.account_id,
        entityType: kind,
        fields,
        filtering: { [`${kind}_ids`]: batch, primary_status: "STATUS_ALL" },
        page: 1,
        pageSize: 1000,
      });
      const p = nativePage(response);
      if (Number(p.info.total_page) > 1 || p.rows.length >= 1000)
        return fail("TikTok entity membership is incomplete.");
      for (const row of p.rows) {
        const id = String(row[`${kind}_id`]);
        if (!batch.includes(id))
          return fail(
            "TikTok returned an entity outside the requested account scope.",
          );
        entityCache.set(`${kind}:${id}`, row);
      }
      if (batch.some((id) => !entityCache.has(`${kind}:${id}`)))
        return fail(
          "TikTok did not return every entity; active membership is unknown.",
        );
    }
  };
  return {
    metadata: {
      currency: advertiser?.currency,
      timezone: advertiser?.timezone,
    },
    read: async (w: Window) => {
      const dimensions = [entityField, ...(c.breakdowns ?? [])];
      const selected = ["spend", c.metric];
      const metrics = getApiFieldsForMetrics(
        getRequiredFieldsForMetrics(selected),
      );
      const audience = (c.breakdowns ?? []).some(
        (d) => d === "age" || d === "gender",
      );
      if (audience && c.breakdowns?.length !== 1)
        throw new DataError(
          "INVALID_ALERT_FIELDS",
          "TikTok age and gender are separate reports, not a joint distribution.",
          422,
        );
      if (!audience) {
        const plan = planTikTok({
          advertiserId: c.account_id,
          serviceType: "AUCTION",
          reportType: "BASIC",
          dataLevel: dataLevel as any,
          dimensions,
          metrics: selected,
          startDate: w.since,
          endDate: w.until,
        });
        if (plan.errors.length || plan.requests.length !== 1)
          throw new DataError(
            "INVALID_ALERT_FIELDS",
            plan.errors.join("; ") ||
              "This selection requires separate native reports; choose compatible dimensions.",
            422,
          );
      }
      const filtering = [
        ["campaign_ids", c.campaign_id],
        ["adgroup_ids", c.ad_group_id],
        ["ad_ids", c.ad_id],
      ]
        .filter(([, id]) => id)
        .map(([field_name, id]) => ({
          field_name,
          filter_type: "IN",
          filter_value: JSON.stringify([id]),
        }));
      const response = await call("tiktok_get_report_raw", {
        advertiserId: c.account_id,
        reportType: audience ? "AUDIENCE" : "BASIC",
        dataLevel,
        dimensions,
        metrics,
        startDate: w.since,
        endDate: w.until,
        filtering,
        page: 1,
        pageSize: 1000,
      });
      const page = nativePage(response);
      if (
        Number(page.info.total_page) > 1 ||
        Number(page.info.total_number) > 1000
      )
        return fail(
          "This TikTok alert exceeds 1,000 rows. Narrow the scope; no partial alert was evaluated.",
        );
      const rows = page.rows
        .map((r) => ({ ...r, ...r.dimensions, ...r.metrics }))
        .filter((r) => c.scope !== "all_active" || finiteNumber(r.spend) !== 0);
      if (level !== "account") {
        await entities(
          level === "ad_group" ? "adgroup" : level,
          rows.map((r) => String(r[entityField])),
        );
        if (level === "ad")
          await entities(
            "adgroup",
            rows.map((r) =>
              String(entityCache.get(`ad:${r.ad_id}`)?.adgroup_id),
            ),
          );
        if (level !== "campaign")
          await entities(
            "campaign",
            rows.map((r) =>
              String(
                entityCache.get(
                  `${level === "ad_group" ? "adgroup" : level}:${r[entityField]}`,
                )?.campaign_id,
              ),
            ),
          );
      }
      const normalized: Row[] = [];
      for (const row of rows) {
        const entity =
          level === "account"
            ? {}
            : entityCache.get(
                `${level === "ad_group" ? "adgroup" : level}:${row[entityField]}`,
              )!;
        const campaign =
          level === "campaign"
            ? entity
            : entityCache.get(`campaign:${entity.campaign_id}`);
        const group =
          level === "ad_group"
            ? entity
            : entityCache.get(`adgroup:${entity.adgroup_id}`);
        if (c.scope === "all_active") {
          const chain = [
            entity,
            ...(level !== "campaign" ? [campaign] : []),
            ...(level === "ad" ? [group] : []),
          ];
          if (chain.some((e) => !e?.operation_status))
            return fail(
              "TikTok active status is unavailable; no incident was resolved.",
            );
          if (chain.some((e) => e?.operation_status !== "ENABLE")) continue;
        }
        normalized.push({
          ...row,
          account_id: c.account_id,
          account_name: advertiser?.name,
          campaign_id:
            level === "campaign" ? row.campaign_id : entity.campaign_id,
          campaign_name: campaign?.campaign_name,
          ad_group_id:
            level === "ad_group" ? row.adgroup_id : entity.adgroup_id,
          ad_group_name: group?.adgroup_name,
          ad_name: entity.ad_name,
          spend: finiteNumber(row.spend),
          _alert_value: sourceAlertValue("tiktok_ads", c.metric, row),
        });
      }
      return {
        data: normalized,
        reporting_context: { pagination_exhausted: true },
      };
    },
  };
}
