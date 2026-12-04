import { z } from "zod";
import { aggregateMetrics, apiMetrics, metricDefinitions, normalizeMetricRow } from "./creative-metrics";
import { payloadWarnings, type ToolCall } from "./creative-performance";
import { PLATFORM_LABELS } from "./cockpit";
import { flattenAlertGoogle } from "./alert-sources";
import { entityStatuses, tiktokRowStatus, type Budget, type EntityStatus } from "./entity-status";

export const DRILL_PLATFORMS = ["meta_ads", "google_ads", "tiktok_ads"] as const;
export type DrillPlatform = (typeof DRILL_PLATFORMS)[number];
export type DrillLevel = "campaign" | "adset" | "ad" | "product";
export type ProductGroup = "product" | "brand" | "category";

export const entityFilters = {
  level: z.enum(["campaign", "adset", "ad", "product"]).describe("campaign, adset (Meta ad sets, Google ad groups and Performance Max asset groups, TikTok ad groups), ad, or product (Google Shopping)."),
  group_by: z.enum(["product", "brand", "category"]).optional().describe("Google Shopping only: product, brand or category (the merchant's product type)."),
  campaign_ids: z.array(z.string().min(1).max(64)).max(20).optional().describe("Only children of these campaigns."),
  adset_ids: z.array(z.string().min(1).max(64)).max(20).optional().describe("Only ads of these ad sets or ad groups."),
};

const METRICS = ["spend", "impressions", "clicks", "conversions", "revenue", "ctr", "cpc", "cpm", "cpa", "roas"];
const LIMIT = 1000;
const SHOWN = 200;

type Row = Record<string, unknown>;
type Period = { since: string; until: string };
type Values = Record<string, number | null>;
export type EntityRow = {
  id: string;
  name: string;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  kind?: "ad_group" | "asset_group";
  brand?: string | null;
  status?: EntityStatus | null;
  statusRaw?: string | null;
  thumbnail?: string | null;
  budget?: Budget | null;
  current: Values;
  previous: Values | null;
};

const obj = (v: unknown): Row => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(obj(v).data) ? (obj(v).data as unknown[]).map(obj) : []);
const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));

export const LEVEL_LABELS: Record<DrillPlatform, Record<DrillLevel, string>> = {
  meta_ads: { campaign: "Campaigns", adset: "Ad sets", ad: "Ads", product: "Products" },
  google_ads: { campaign: "Campaigns", adset: "Ad groups", ad: "Ads", product: "Products" },
  tiktok_ads: { campaign: "Campaigns", adset: "Ad groups", ad: "Ads", product: "Products" },
};
const PRODUCT_LABELS: Record<ProductGroup, string> = { product: "Products", brand: "Brands", category: "Product types" };
const PRODUCT_DIMENSIONS: Record<ProductGroup, string[]> = { product: ["productItemId", "productTitle", "productBrand"], brand: ["productBrand"], category: ["productTypeL1"] };

export function assetGroupQuery(p: Period, campaignIds?: string[]) {
  const ids = (campaignIds ?? []).filter((id) => /^\d+$/.test(id));
  return "SELECT campaign.id, campaign.name, asset_group.id, asset_group.name, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value "
    + `FROM asset_group WHERE segments.date BETWEEN '${p.since}' AND '${p.until}'`
    + (ids.length ? ` AND campaign.id IN (${ids.join(",")})` : "")
    + " ORDER BY metrics.cost_micros DESC LIMIT 1000";
}

function metricsFor(platform: DrillPlatform) {
  const known = new Map(metricDefinitions(platform).map((d) => [d.key, d]));
  return METRICS.filter((k) => known.has(k)).map((k) => known.get(k)!);
}

export function entityRequest(platform: DrillPlatform, accountId: string, level: DrillLevel, p: Period, filters: { campaign_ids?: string[]; adset_ids?: string[]; group_by?: ProductGroup }, limit = LIMIT): { name: string; arguments: Row } {
  const keys = metricsFor(platform).map((d) => d.key);
  const fields = apiMetrics(keys, platform);
  switch (platform) {
    case "meta_ads":
      return { name: "meta_get_insights", arguments: {
        adAccountId: accountId, level, metrics: fields, timeRange: p, timeIncrement: "all_days", limit,
        ...(filters.campaign_ids?.length ? { campaignIds: filters.campaign_ids } : {}),
        ...(level === "ad" && filters.adset_ids?.length ? { adsetIds: filters.adset_ids } : {}),
      } };
    case "google_ads": {
      if (level === "product") {
        const group = filters.group_by ?? "product";
        return { name: "google_ads_get_insights", arguments: {
          customerId: accountId, startDate: p.since, endDate: p.until, resource: "shopping_performance_view",
          metrics: fields.map((k) => k.replace(/^metrics\./, "")),
          dimensions: [...PRODUCT_DIMENSIONS[group], ...(filters.campaign_ids?.length ? ["campaignId"] : [])],
          limit, orderBy: "metrics.cost_micros",
        } };
      }
      const dimensions = level === "campaign" ? ["campaignId", "campaignName"]
        : level === "adset" ? ["campaignId", "campaignName", "adGroupId", "adGroupName"]
        : ["campaignId", "campaignName", "adGroupId", "adGroupName", "adId", "adName"];
      return { name: "google_ads_get_insights", arguments: {
        customerId: accountId, startDate: p.since, endDate: p.until,
        resource: level === "campaign" ? "campaign" : level === "adset" ? "ad_group" : "ad_group_ad",
        metrics: fields.map((k) => k.replace(/^metrics\./, "")), dimensions, limit, orderBy: "metrics.cost_micros",
      } };
    }
    case "tiktok_ads":
      return { name: "tiktok_get_insights", arguments: {
        advertiserId: accountId, startDate: p.since, endDate: p.until,
        dataLevel: level === "campaign" ? "AUCTION_CAMPAIGN" : level === "adset" ? "AUCTION_ADGROUP" : "AUCTION_AD",
        dimensions: [level === "campaign" ? "campaign_id" : level === "adset" ? "adgroup_id" : "ad_id"],
        metrics: fields, limit, orderField: "spend", orderType: "DESC",
      } };
  }
}

export function entityIdentity(row: Row, platform: DrillPlatform, level: DrillLevel): Omit<EntityRow, "current" | "previous"> | null {
  const g = (key: string) => str(row[key]);
  const campaignId = g("campaign_id") ?? g("campaign.id");
  const campaignName = g("campaign_name") ?? g("campaign.name");
  const assetGroupId = g("asset_group.id");
  const adsetId = g("adset_id") ?? g("adgroup_id") ?? g("ad_group.id") ?? assetGroupId;
  const adsetName = g("adset_name") ?? g("adgroup_name") ?? g("ad_group.name") ?? g("asset_group.name");
  const adId = g("ad_id") ?? g("ad_group_ad.ad.id");
  const adName = g("ad_name") ?? g("ad_group_ad.ad.name");
  if (level === "product") return productIdentity(row, campaignId);
  const id = level === "campaign" ? campaignId : level === "adset" ? adsetId : adId;
  if (!id) return null;
  const name = (level === "campaign" ? campaignName : level === "adset" ? adsetName : adName) ?? `${level === "ad" ? "Ad" : level === "adset" ? LEVEL_LABELS[platform].adset.slice(0, -1) : "Campaign"} ${id}`;
  return {
    id, name: name.slice(0, 300),
    campaignId: level === "campaign" ? id : campaignId, campaignName: level === "campaign" ? name : campaignName,
    adsetId: level === "ad" ? adsetId : null, adsetName: level === "ad" ? adsetName : null,
    ...(platform === "google_ads" && level === "adset" ? { kind: assetGroupId ? "asset_group" as const : "ad_group" as const } : {}),
  };
}

function productIdentity(row: Row, campaignId: string | null): Omit<EntityRow, "current" | "previous"> | null {
  const g = (key: string) => str(row[key]);
  const item = g("segments.product_item_id"), title = g("segments.product_title"), brand = g("segments.product_brand"), type = g("segments.product_type_l1");
  const id = item ?? (row["segments.product_brand"] !== undefined ? brand ?? "(no brand)" : type ?? "(no product type)");
  return { id, name: (item ? title ?? item : id).slice(0, 300), campaignId, campaignName: null, adsetId: null, adsetName: null, brand: item ? brand : null };
}

function values(raws: Row[], platform: DrillPlatform): Values {
  const keys = metricsFor(platform).map((d) => d.key);
  const rows = raws.map((raw) => normalizeMetricRow(platform === "tiktok_ads" ? { ...raw, conversions: raw.conversions ?? raw.conversion } : raw, keys, platform));
  const metrics = aggregateMetrics(rows, keys, platform);
  return { ...metrics, cpa: metrics.conversions !== null && metrics.conversions! > 0 && metrics.spend !== null ? metrics.spend! / metrics.conversions! : null };
}

export type EntityArgs = {
  platform: DrillPlatform;
  account_id: string;
  level: DrillLevel;
  campaign_ids?: string[];
  adset_ids?: string[];
  group_by?: ProductGroup;
  since: string;
  until: string;
  previous: Period | null;
  currency?: string | null;
  shown?: number;
  readLimit?: number;
  prevTotal?: boolean;
};

export async function accountEntities(call: ToolCall, args: EntityArgs) {
  const { platform, level } = args;
  const group = args.group_by ?? "product";
  const filters = { campaign_ids: args.campaign_ids, adset_ids: args.adset_ids, group_by: group };
  const period = { since: args.since, until: args.until };
  const label = level === "product" ? PRODUCT_LABELS[group] : LEVEL_LABELS[platform][level];
  const readLimit = args.readLimit ?? LIMIT, shownLimit = args.shown ?? SHOWN;
  const base = { platform, platformLabel: PLATFORM_LABELS[platform] ?? platform, accountId: args.account_id, level, levelLabel: label, labels: LEVEL_LABELS[platform], period, previous: args.previous };
  if (level === "product" && platform !== "google_ads") return { ...base, supported: false as const, message: "The product view is available for Google Ads Shopping." };
  const read = async (p: Period) => {
    const q = entityRequest(platform, args.account_id, level, p, filters, readLimit);
    const payload = await call(q.name, q.arguments);
    const o = obj(payload);
    if (o.error || o.success === false || o.status === "error") throw new Error("Source report failed.");
    const data = rows(payload), warnings = payloadWarnings(payload);
    if (platform === "google_ads" && level === "adset") {
      try {
        const groups = await call("google_ads_run_gaql", { customerId: args.account_id, query: assetGroupQuery(p, args.campaign_ids) });
        data.push(...rows(groups).map((row) => flattenAlertGoogle(row)));
      } catch { warnings.push("Performance Max asset groups could not be read; other ad groups are shown."); }
    }
    return { data, warnings, capped: rows(payload).length >= readLimit };
  };
  const [current, previous] = await Promise.allSettled([read(period), args.previous ? read(args.previous) : Promise.resolve(null)]);
  if (current.status === "rejected") throw current.reason;
  const warnings = [...current.value.warnings];
  const keep = (identity: Omit<EntityRow, "current" | "previous">) =>
    (!filters.campaign_ids?.length || (identity.campaignId !== null && filters.campaign_ids.includes(identity.campaignId)))
    && (level !== "ad" || !filters.adset_ids?.length || (identity.adsetId !== null && filters.adset_ids.includes(identity.adsetId)));
  const grouped = (data: Row[]) => {
    const out = new Map<string, { identity: Omit<EntityRow, "current" | "previous">; raws: Row[] }>();
    let unnamed = 0;
    for (const raw of data) {
      const identity = entityIdentity(raw, platform, level);
      if (!identity) { unnamed++; continue; }
      if (!keep(identity)) continue;
      const entry = out.get(identity.id) ?? { identity, raws: [] };
      entry.raws.push(raw);
      out.set(identity.id, entry);
    }
    return { out, unnamed };
  };

  const now = grouped(current.value.data);
  const joined = new Map<string, EntityRow>([...now.out].map(([id, e]) => {
    const state = platform === "tiktok_ads" && level !== "product" ? tiktokRowStatus(e.raws[0], level) : null;
    return [id, { ...e.identity, ...(level !== "product" ? { status: state?.status ?? null, statusRaw: state?.raw ?? null } : {}), current: values(e.raws, platform), previous: null }];
  }));
  let prevTotalSpend: number | null = null, prevCapped = false;
  if (args.previous) {
    if (previous.status === "fulfilled" && previous.value) {
      warnings.push(...previous.value.warnings);
      prevTotalSpend = 0; prevCapped = previous.value.capped;
      for (const [id, e] of grouped(previous.value.data).out) {
        const before = values(e.raws, platform);
        prevTotalSpend += before.spend ?? 0;
        const row = joined.get(id);
        if (row) row.previous = before;
      }
      for (const row of joined.values()) row.previous ??= Object.fromEntries(Object.keys(row.current).map((k) => [k, null]));
    } else warnings.push("The previous period could not be loaded; changes are not shown.");
  }
  if (now.unnamed) warnings.push(`${now.unnamed} report rows had no identity and were left out.`);
  if (level === "product" && joined.size === 0) return { ...base, supported: false as const, message: "No Shopping product data for this account in this period." };
  const all = [...joined.values()].sort((a, b) => (b.current.spend ?? 0) - (a.current.spend ?? 0) || a.name.localeCompare(b.name));
  const capped = current.value.capped;
  if (capped) warnings.push(`The report reached its ${readLimit}-row limit; lower-spend rows may be missing.`);
  if (platform !== "meta_ads" && level !== "campaign" && (filters.campaign_ids?.length || filters.adset_ids?.length) && capped)
    warnings.push("Rows were filtered after reading the account's top 1,000; some children of the chosen parents may be missing.");
  if (level === "product" && group === "category") warnings.push("Product types are the merchant's own product_type values, level 1.");
  const shown = all.slice(0, shownLimit);
  if (level !== "product" && (platform !== "tiktok_ads" || level !== "ad")) {
    const states = await entityStatuses(call, platform, args.account_id, level, shown.map((r) => r.id), { campaignIds: args.campaign_ids, adsetIds: args.adset_ids }, { currency: args.currency });
    for (const row of shown) {
      const state = states.get(row.id);
      if (platform !== "tiktok_ads") { row.status = state?.status ?? null; row.statusRaw = state?.raw ?? null; }
      if (state?.thumbnail) row.thumbnail = state.thumbnail;
      if (level !== "ad") row.budget = state?.budget ?? null;
    }
  }
  return {
    ...base,
    supported: true as const,
    metrics: metricsFor(platform).map((d) => ({ key: d.key, label: d.label, format: d.format })),
    rows: shown,
    total: all.length,
    totalSpend: all.reduce((sum, r) => sum + (r.current.spend ?? 0), 0),
    capped,
    readLimit,
    partial: capped || all.length > shownLimit,
    warnings: [...new Set(warnings)].slice(0, 8),
    ...(args.prevTotal ? { prevTotalSpend, prevCapped } : {}),
  };
}
