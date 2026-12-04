import { amazonPerformance } from "./sources/amazon_ads/performance";
import {snapMidnight,snapReportRows} from "./sources/snapchat_ads/report";
import { PINTEREST_SYNC_REPORTING_COLUMN_SET } from "./sources/pinterest_ads/platforms/pinterest/catalog/api-v5.generated";
import type { Creative, CreativeFormat, CreativeReference } from "./creatives";
import { creativeFormat, creativesFrom, withBusinessNames } from "./creatives";
import { demandGenFormat, sharedFormat } from "./creative-format";
import type { PlatformKey } from "./registry";
import { aggregateMetrics, apiMetrics, normalizeMetricRow, numeric, upstreamMetrics, type MetricValues } from "./creative-metrics";
import { OPENAI_ADS_REPORT_NOTES } from "@get-mcp-ads/db/openai-ads";
import { redditDays } from "./sources/reddit_ads/window";
export { upstreamMetrics } from "./creative-metrics";

export type CreativePerformance = Creative & {
  metrics: MetricValues;
  adIds: string[];
  ads: number;
  assetGroups?: number;
  sharesAdWith: number;
};

export const DEFAULT_METRICS = ["spend", "impressions", "cpa"] as const;

export type ToolCall = (name: string, args: Record<string, unknown>) => Promise<unknown>;

type Row = Record<string, unknown>;

function record(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

function rows(payload: unknown, key: string): Row[] {
  const body = record(payload);
  const list = body?.[key];
  return Array.isArray(list) ? list.filter((r): r is Row => record(r) !== null) : [];
}

export function periodTotals(perAd: { adId: string; row: Row }[], metrics: string[], platform = "tiktok_ads"): MetricValues {
  return aggregateMetrics([...new Map(perAd.map(({ adId, row }) => [adId, row])).values()], metrics, platform);
}

export type PerformanceQuery = {
  adProduct?: "SP" | "SB" | "SD";
  reportJobToken?: string;
  attributionDays?: "1" | "7" | "14" | "30";
  accountId: string;
  since: string;
  until: string;
  metrics: string[];
  limit: number;
  offset?: number;
  filters?: EntityFilters;
  includeCurrency?: boolean;
};

export type AdapterResult = {
  reportPending?: { status: string; reportJobToken: string; retryAfterSeconds: number; attributionDays: string };
  creatives: CreativePerformance[];
  currency?: string;
  totals?: MetricValues;
  warnings: string[];
  coverage: { scope: string; reportedAds?: number; matchedAds?: number; reportedAssetGroups?: number; matchedAssetGroups?: number; matchedAssets: number; returnedAssets: number; partial: boolean };
  nextOffset?: number | null;
};

export type EntityFilters = { campaignIds?: string[]; adsetIds?: string[]; adIds?: string[] };
const has = (list?: string[]) => Boolean(list?.length);
export function inEntities(f: EntityFilters | undefined, ids: { campaign?: unknown; adset?: unknown; ad?: unknown }): boolean {
  if (!f) return true;
  const ok = (list: string[] | undefined, value: unknown) => !has(list) || (value !== undefined && value !== null && list!.includes(String(value)));
  return ok(f.campaignIds, ids.campaign) && ok(f.adsetIds, ids.adset) && ok(f.adIds, ids.ad);
}

export const nextPage = (start: number, consumed: number, available: number) => (start + consumed < available ? start + consumed : null);

export function payloadWarnings(payload: unknown): string[] {
  const body = record(payload);
  const warnings = body?.warnings ?? record(body?.debug)?.warnings;
  return Array.isArray(warnings) ? warnings.map((w) => typeof w === "string" ? w : String(record(w)?.message ?? "Upstream warning")) : [];
}

export function openaiAppWarnings(...warnings: string[][]): string[] {
  return [...new Set([...warnings.flat(), ...OPENAI_ADS_REPORT_NOTES].map(note =>
    note === OPENAI_ADS_REPORT_NOTES[1]
      ? "CTR and post-click CVR are displayed as percentages (for example, 3.2 means 3.2%). Missing or unavailable values remain null, never zero."
      : note))];
}

function coverage(perAd: { adId: string; row: Row }[], assets: Map<string, string[]>, returned: number, scope: string, partial = false) {
  const reported = new Set(perAd.map((r) => r.adId));
  return { scope, reportedAds: reported.size, matchedAds: [...reported].filter((id) => (assets.get(id)?.length ?? 0) > 0).length,
    matchedAssets: new Set([...assets.values()].flat()).size, returnedAssets: returned, partial };
}

export type Adapter = (call: ToolCall, query: PerformanceQuery) => Promise<AdapterResult>;

function currencyCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : undefined;
}

export function aggregate(
  perAd: { adId: string; row: Row }[], assetsOfAd: Map<string, string[]>, metrics: string[], limit: number,
  platform = "tiktok_ads",
): { assetId: string; totals: MetricValues; ads: number; adIds: string[]; sharesAdWith: number }[] {
  const byAsset = new Map<string, Map<string, Row>>();
  for (const { adId, row } of perAd) {
    for (const assetId of new Set(assetsOfAd.get(adId) ?? [])) {
      const ads = byAsset.get(assetId) ?? new Map<string, Row>();
      ads.set(adId, row);
      byAsset.set(assetId, ads);
    }
  }
  return [...byAsset].map(([assetId, ads]) => {
    const siblings = new Set([...ads.keys()].flatMap((id) => assetsOfAd.get(id) ?? []).filter((id) => id !== assetId));
    const values = [...ads.values()];
    return { assetId, totals: aggregateMetrics(values, metrics, platform), ads: ads.size,
      adIds: [...ads.keys()], sharesAdWith: siblings.size,
      spend: values.reduce((sum, row) => sum + (numeric(row.spend) ?? 0), 0) };
  }).sort((a, b) => b.spend - a.spend || a.assetId.localeCompare(b.assetId))
    .slice(0, limit).map(({ spend: _spend, ...entry }) => entry);
}

const tiktok: Adapter = async (call, query) => {
  const [insights, advertiser] = await Promise.all([
    call("tiktok_get_insights", {
      advertiserId: query.accountId,
      dataLevel: "AUCTION_AD",
      dimensions: ["ad_id"],
      metrics: upstreamMetrics(query.metrics).map((m) => m === "revenue" ? "total_complete_payment_value" : m),
      startDate: query.since,
      endDate: query.until,
      limit: 1000,
    }),
    query.includeCurrency === false ? Promise.resolve(null) : call("tiktok_get_advertiser_info", { advertiserIds: [query.accountId] }),
  ]);

  const currency = currencyCode(rows(record(advertiser)?.data, "list")[0]?.currency);

  const warnings = [...payloadWarnings(insights), ...payloadWarnings(advertiser)];
  const reportRows = rows(insights, "data");
  const perAd: { adId: string; row: Row }[] = [];
  const assetsOfAd = new Map<string, string[]>();
  const namesOfAd = new Map<string, string | null>();
  const formatOfAd = new Map<string, CreativeFormat | undefined>();
  for (const row of reportRows) {
    const adId = String(row.ad_id ?? "");
    if (!adId) continue;
    if (!inEntities(query.filters, { campaign: row.campaign_id, adset: row.adgroup_id, ad: adId })) continue;
    if ((numeric(row.spend) ?? 0) <= 0 && (numeric(row.impressions) ?? 0) <= 0) continue;
    perAd.push({ adId, row: { ...row, conversions: row.conversions ?? row.conversion, revenue: row.revenue ?? row.total_complete_payment_value } });
    assetsOfAd.set(adId, Array.isArray(row.asset_ids) ? row.asset_ids.map(String) : []);
    namesOfAd.set(adId, typeof row.ad_name === "string" && row.ad_name.trim() ? row.ad_name : null);
    formatOfAd.set(adId, creativeFormat(row.creative_format));
  }

  const start = query.offset ?? 0;
  const everyAsset = aggregate(perAd, assetsOfAd, query.metrics, Number.MAX_SAFE_INTEGER);
  const ranked = everyAsset.slice(start, start + query.limit);
  const nextOffset = nextPage(start, query.limit, everyAsset.length);
  const incomplete = reportRows.length >= 1000;
  if (incomplete) warnings.push("The report reached its 1,000-ad safety limit. Rankings and totals cover these returned ads, not necessarily the whole account.");
  const matched = coverage(perAd, assetsOfAd, 0, "Ads with delivery in the selected period using each asset", incomplete);
  matched.partial ||= matched.matchedAds < matched.reportedAds;
  if (matched.matchedAds < matched.reportedAds) warnings.push(`${matched.reportedAds - matched.matchedAds} reporting ads have no readable library asset (including catalog ads or unavailable ad metadata).`);
  const totals = periodTotals(perAd, query.metrics);
  if (ranked.length === 0) return { creatives: [], currency, totals, warnings, coverage: matched, nextOffset: null };

  const ids = ranked.map((entry) => entry.assetId);
  const videoIds = ids.filter((id) => !id.includes("/")).slice(0, 60);
  const imageIds = ids.filter((id) => id.includes("/")).slice(0, 100);

  const [videoAssets, imageAssets] = await Promise.all([
    videoIds.length > 0
      ? call("tiktok_get_asset_urls", { advertiserId: query.accountId, videoIds })
      : Promise.resolve(null),
    imageIds.length > 0
      ? call("tiktok_get_asset_urls", { advertiserId: query.accountId, imageIds })
      : Promise.resolve(null),
  ]);

  warnings.push(...payloadWarnings(videoAssets), ...payloadWarnings(imageAssets));
  const library = new Map(
    [
      ...creativesFrom("tiktok_list_ad_videos", videoAssets),
      ...creativesFrom("tiktok_list_ad_images", imageAssets),
    ].map((creative) => [creative.id, creative]),
  );

  const creatives = ranked
    .map(({ assetId, totals, ads, adIds, sharesAdWith }) => {
      const creative = library.get(assetId);
      if (!creative) warnings.push(`Media unavailable for asset ${assetId}; its performance is retained.`);
      const fallback: Creative = { id: assetId, name: assetId, platform: "tiktok_ads", kind: assetId.includes("/") ? "image" : "video", thumbnail: null, link: null };
      const format = sharedFormat(adIds.map((id) => formatOfAd.get(id)));
      return { ...withBusinessNames(creative ?? fallback, adIds.map((id) => ({ id, name: namesOfAd.get(id) ?? null })), "ad"),
        ...(format ? { format } : {}), metrics: totals, ads, adIds, sharesAdWith };
    })
    .filter((entry): entry is CreativePerformance => entry !== null);

  return { creatives, currency, totals, warnings, coverage: { ...matched, returnedAssets: creatives.length, partial: incomplete || matched.matchedAds < matched.reportedAds }, nextOffset };
};

const googleAds: Adapter = async (call, query) => {
  const skipPmax = has(query.filters?.adIds);
  const [payload, account, demandGen] = await Promise.all([
    skipPmax ? Promise.resolve(null) : call("google_ads_get_pmax_assets", {
      customerId: query.accountId,
      metrics: apiMetrics(query.metrics, "google_ads"),
      startDate: query.since,
      endDate: query.until,
      limit: 1000,
      ...(query.filters?.campaignIds?.length === 1 ? { campaignId: query.filters.campaignIds[0] } : {}),
      ...(has(query.filters?.adsetIds) && query.filters!.adsetIds!.length <= 10 ? { assetGroupIds: query.filters!.adsetIds } : {}),
    }),
    query.includeCurrency === false ? Promise.resolve(null) : call("google_ads_get_account_details", { customerId: query.accountId }),
    demandGenReport(call, query),
  ]);

  const totals = new Map<
    string,
    { creative: Creative; rows: Map<string, Row>; groups: Map<string, CreativeReference> }
  >();

  const inputRows = rows(payload, "pmaxAssets").filter((row) => inEntities(query.filters && { campaignIds: query.filters.campaignIds, adsetIds: query.filters.adsetIds },
    { campaign: (record(row.campaign))?.id, adset: (record(row.assetGroup) ?? record(row.asset_group))?.id }));
  const pmaxWarnings = payloadWarnings(payload);
  const warnings = [...pmaxWarnings, ...demandGen.warnings];
  for (const row of inputRows) {
    const [creative] = creativesFrom("google_ads_list_image_assets", { imageAssets: [row] });
    const [video] = creativesFrom("google_ads_list_video_assets", {
      videoAssets: [{ ...row, derivedUrls: youtubeUrls(row) }],
    });
    const found = creative ?? video;
    if (!found) continue;

    const metricsRow = record(row.metrics) ?? {};
    const normalised: Row = normalizeMetricRow(metricsRow, query.metrics, "google_ads");
    if (metricsRow.cost !== undefined) normalised.spend = numeric(metricsRow.cost);
    if ((numeric(normalised.spend) ?? 0) <= 0 && (numeric(normalised.impressions) ?? 0) <= 0) continue;

    const group = record(row.assetGroup) ?? record(row.asset_group);
    const entry = totals.get(found.id) ?? { creative: found, rows: new Map<string, Row>(), groups: new Map<string, CreativeReference>() };
    const groupId = String(group?.id ?? "");
    entry.rows.set(groupId, normalised);
    entry.groups.set(groupId, { id: groupId, name: typeof group?.name === "string" && group.name.trim() ? group.name : null });
    totals.set(found.id, entry);
  }

  type Unit = { spend: number; id: string; pmax?: CreativePerformance; ad?: DemandGenAd };
  const units: Unit[] = [
    ...[...totals.values()].map((entry) => {
      const metrics = aggregateMetrics([...entry.rows.values()], query.metrics, "google_ads");
      const pmax: CreativePerformance = {
        ...withBusinessNames(entry.creative, [...entry.groups.values()], "asset_group"), format: "asset",
        metrics, adIds: [], ads: entry.groups.size, assetGroups: entry.groups.size, sharesAdWith: 0,
      };
      return { spend: [...entry.rows.values()].reduce((sum, r) => sum + (numeric(r.spend) ?? 0), 0), id: entry.creative.id, pmax };
    }),
    ...demandGen.cardAds.map((ad) => ({ spend: numeric(ad.row.spend) ?? 0, id: ad.adId, ad })),
  ].sort((a, b) => b.spend - a.spend || a.id.localeCompare(b.id));
  const start = query.offset ?? 0;
  const page = units.slice(start, start + query.limit);
  const pageAds = page.flatMap((unit) => unit.ad ? [unit.ad] : []);
  const media = pageAds.length ? await demandGenMedia(call, query, pageAds) : { creatives: [] as Creative[], warnings: [] as string[] };
  warnings.push(...media.warnings);
  const cardsOfAd = new Map(pageAds.map((ad) => [ad.adId, adCards([ad], media.creatives, { ...query, limit: 1 }, "google_ads")
    .map((card) => ({ ...card, ...(card.format ? {} : ad.format ? { format: ad.format } : {}) }))]));
  const creatives = page.flatMap((unit) => unit.pmax ? [unit.pmax] : cardsOfAd.get(unit.ad!.adId) ?? []);

  const scopes = [totals.size || !demandGen.perAd.length ? "Performance Max assets" : "", demandGen.perAd.length ? "Demand Gen ads (whole-ad metrics)" : ""].filter(Boolean);
  warnings.push(`Google coverage is ${scopes.join(" and ")}; other campaign types are not creative cards.${totals.size ? " PMax asset metrics can overlap within an ad; do not sum cards into account spend or compare them as an A/B test." : ""}`);
  if (inputRows.length >= 1000) warnings.push("The PMax report reached its 1,000-row limit; the displayed ranking may be incomplete.");
  if (creatives.some((c) => c.format !== "asset" && c.sharesAdWith > 0)) warnings.push("The videos or images of one Demand Gen ad share its whole-ad metrics. Do not sum their cards or attribute ad results to one of them.");
  if (creatives.some((c) => c.format !== "asset" && !c.thumbnail)) warnings.push("Some Demand Gen previews are unavailable (carousel cards included); their ad-level performance is retained.");
  const pmaxPartial = inputRows.length >= 1000 || pmaxWarnings.length > 0;
  return { creatives, currency: currencyCode(record(account)?.currencyCode),
    ...(demandGen.perAd.length && !totals.size ? { totals: periodTotals(demandGen.perAd, query.metrics, "google_ads") } : {}),
    warnings,
    coverage: { scope: scopes.join(" and ") + (scopes.length === 1 && totals.size ? " only" : ""),
      reportedAssetGroups: new Set(inputRows.map((r) => String((record(r.assetGroup) ?? record(r.asset_group))?.id ?? ""))).size, matchedAssetGroups: new Set([...totals.values()].flatMap((e) => [...e.groups.keys()])).size,
      ...(demandGen.perAd.length ? { reportedAds: demandGen.perAd.length, matchedAds: new Set(creatives.filter((c) => c.format !== "asset" && c.thumbnail).flatMap((c) => c.adIds)).size } : {}),
      matchedAssets: totals.size + demandGen.cardAds.length, returnedAssets: creatives.length,
      partial: pmaxPartial || demandGen.partial || media.warnings.length > 0 || creatives.some((c) => c.format !== "asset" && !c.thumbnail) },
    nextOffset: nextPage(start, query.limit, units.length) };
};

type DemandGenAd = { adId: string; row: Row; name: string | null; format?: CreativeFormat; campaignId: string };

const NOT_ON_AD_GROUP_AD = new Set(["metrics.all_conversions_from_interactions_value_per_interaction", "metrics.all_conversions_value_per_cost",
  "metrics.conversions_from_interactions_value_per_interaction", "metrics.conversions_value_per_cost", "metrics.cross_device_conversions_value"]);
const DEMAND_GEN_ROWS = 1000;
const gaqlIds = (list?: string[]) => list?.filter((id) => /^\d+$/.test(id));

async function demandGenReport(call: ToolCall, query: PerformanceQuery) {
  const empty = { perAd: [] as DemandGenAd[], cardAds: [] as DemandGenAd[], warnings: [] as string[], partial: false };
  const where = ["campaign.advertising_channel_type = 'DEMAND_GEN'", `segments.date BETWEEN '${query.since}' AND '${query.until}'`];
  for (const [field, list] of [["campaign.id", query.filters?.campaignIds], ["ad_group.id", query.filters?.adsetIds], ["ad_group_ad.ad.id", query.filters?.adIds]] as const) {
    if (!has(list)) continue;
    const ids = gaqlIds(list)!;
    if (!ids.length) return empty;
    where.push(`${field} IN (${ids.join(", ")})`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.since) || !/^\d{4}-\d{2}-\d{2}$/.test(query.until)) return empty;
  const fields = apiMetrics(query.metrics, "google_ads").filter((f) => f.startsWith("metrics.") && !NOT_ON_AD_GROUP_AD.has(f));
  let report: unknown;
  try {
    report = await call("google_ads_run_gaql", { customerId: query.accountId, query:
      `SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, ${fields.join(", ")} ` +
      `FROM ad_group_ad WHERE ${where.join(" AND ")} ORDER BY metrics.cost_micros DESC LIMIT ${DEMAND_GEN_ROWS}` });
  } catch {
    return { ...empty, warnings: ["Demand Gen ads could not be read; Google cards cover Performance Max only."], partial: true };
  }
  const perAd = new Map<string, DemandGenAd>();
  for (const raw of rows(report, "data")) {
    const ad = record(record(raw.adGroupAd)?.ad) ?? {};
    const adId = String(ad.id ?? "");
    const campaignId = String(record(raw.campaign)?.id ?? "");
    if (!adId || !inEntities(query.filters, { campaign: campaignId, adset: record(raw.adGroup)?.id, ad: adId })) continue;
    const row = normalizeMetricRow(record(raw.metrics) ?? {}, query.metrics, "google_ads");
    if ((row.spend ?? 0) <= 0 && (row.impressions ?? 0) <= 0) continue;
    perAd.set(adId, { adId, row, campaignId, name: typeof ad.name === "string" && ad.name.trim() ? ad.name : null, format: demandGenFormat(ad.type) });
  }
  const all = [...perAd.values()];
  const cardAds = all.filter((ad) => ad.format !== "catalog");
  const warnings = [...payloadWarnings(report)];
  if (all.length > cardAds.length) warnings.push(`${all.length - cardAds.length} Demand Gen product ads excluded from creative cards (their visuals come from the product feed); their metrics remain in the reported ad totals.`);
  const truncated = rows(report, "data").length >= DEMAND_GEN_ROWS;
  if (truncated) warnings.push("The Demand Gen report reached its 1,000-ad limit. Rankings and totals may be incomplete.");
  return { perAd: all, cardAds, warnings, partial: truncated };
}

async function demandGenMedia(call: ToolCall, query: PerformanceQuery, ads: DemandGenAd[]) {
  const campaigns = [...new Set(ads.map((ad) => ad.campaignId))];
  const library = await call("google_ads_get_demand_gen_assets", {
    customerId: query.accountId, limit: 1000, ...(campaigns.length === 1 && /^\d+$/.test(campaigns[0]) ? { campaignId: campaigns[0] } : {}) });
  const wanted = new Set(ads.map((ad) => ad.adId));
  return { creatives: creativesFrom("google_ads_get_demand_gen_assets", library).filter((c) => wanted.has(c.relatedAds?.[0]?.id ?? "")),
    warnings: payloadWarnings(library) };
}

function youtubeUrls(row: Row): Row | undefined {
  const asset = record(row.asset);
  const youtube = record(asset?.youtubeVideoAsset) ?? record(asset?.youtube_video_asset);
  const id = youtube?.youtubeVideoId ?? youtube?.youtube_video_id;
  if (typeof id !== "string" || id === "") return undefined;
  return {
    watch_url: `https://www.youtube.com/watch?v=${id}`,
    embed_url: `https://www.youtube.com/embed/${id}`,
    thumbnail_url: `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
    thumbnail_fallback_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

function adCards(perAd: { adId: string; row: Row; name: string | null }[], media: Creative[], query: PerformanceQuery, platform: PlatformKey): CreativePerformance[] {
  return perAd.slice(0, query.limit).flatMap(({ adId, row, name }) => {
    const matches = media.filter(c => (c.relatedAds?.[0]?.id ?? c.id) === adId);
    const visuals = matches.length ? matches : [{id:adId,platform,name:adId,kind:"image" as const,thumbnail:null,link:null}];
    return visuals.map(visual => ({
      ...withBusinessNames(visual,[{id:adId,name: visual.relatedAds?.find(ref => ref.id === adId)?.name ?? name}],"ad"),
      metrics:aggregateMetrics([row],query.metrics,platform),adIds:[adId],ads:1,sharesAdWith:Math.max(0,matches.length-1),
    }));
  });
}
function rankedAds(payload: unknown, key: string, query: PerformanceQuery, platform: string) {
  const perAd = new Map<string, {adId: string; name: string | null; row: Row}>();
  for (const raw of rows(payload, key)) {
    const adId = String(raw.ad_id ?? raw.AD_ID ?? raw.PIN_PROMOTION_ID ?? "");
    if (!inEntities(query.filters, { campaign: raw.campaign_id ?? raw.CAMPAIGN_ID, adset: raw.adset_id ?? raw.adgroup_id ?? raw.AD_GROUP_ID, ad: adId })) continue;
    const row = normalizeMetricRow(raw, query.metrics, platform);
    if (!adId || (row.spend ?? 0) <= 0 && (row.impressions ?? 0) <= 0) continue;
    const name = raw.ad_name ?? raw.AD_NAME ?? raw.PIN_PROMOTION_NAME;
    perAd.set(adId, {adId, row, name: typeof name === "string" && name.trim() ? name : null});
  }
  return [...perAd.values()].sort((a, b) => (numeric(b.row.spend) ?? 0) - (numeric(a.row.spend) ?? 0) || a.adId.localeCompare(b.adId));
}
const meta: Adapter = async (call, query) => {
  const [report, account] = await Promise.all([
    call("meta_get_insights", { adAccountId: query.accountId, level: "ad", metrics: apiMetrics(query.metrics, "meta_ads"), timeRange: {since: query.since, until: query.until}, timeIncrement: "all_days", limit: 1000,
      ...(has(query.filters?.campaignIds) ? { campaignIds: query.filters!.campaignIds } : {}),
      ...(has(query.filters?.adsetIds) ? { adsetIds: query.filters!.adsetIds } : {}),
      ...(has(query.filters?.adIds) ? { adIds: query.filters!.adIds } : {}) }),
    query.includeCurrency === false ? Promise.resolve(null) : call("meta_get_account_details", {adAccountId: query.accountId}),
  ]);
  const perAd = rankedAds(report, "data", query, "meta_ads");
  const warnings = payloadWarnings(report);
  const start = query.offset ?? 0;
  const candidates = perAd.slice(start, start + Math.min(60, query.limit * 2));
  const media = candidates.length ? await call("meta_get_creative_assets", {adAccountId: query.accountId, adIds: candidates.map(a => a.adId)}) : null;
  warnings.push(...payloadWarnings(media));
  const excluded = new Set(rows(media,"assets").filter(a => a.creative_format === "catalog_dpa").map(a => String(a.ad_id)));
  const included = candidates.filter(ad => !excluded.has(ad.adId));
  const used = included.slice(0, query.limit);
  const consumed = used.length === query.limit ? candidates.indexOf(used[used.length - 1]) + 1 : candidates.length;
  const creatives = adCards(used, creativesFrom("meta_get_creative_assets", media), query, "meta_ads");
  if (excluded.size) warnings.push(`${excluded.size} catalog-only ads excluded from creative cards; their metrics remain in the reported ad totals.`);
  if (creatives.some(c => c.sharesAdWith > 0)) warnings.push("Carousel/flexible media share whole-ad metrics. Do not sum their cards or attribute ad results to an individual component.");
  const incomplete = rows(report, "data").length >= 1000;
  if (incomplete) warnings.push("The report reached its 1,000-ad limit. Rankings and totals may be incomplete.");
  if (creatives.some(c => !c.thumbnail)) warnings.push("Some ad previews are unavailable; their ad-level performance is retained.");
  return { creatives, currency: currencyCode(record(account)?.currency), totals: periodTotals(perAd, query.metrics, "meta_ads"), warnings,
    coverage: {scope: "Meta ad-linked media with delivery; catalog-only ads excluded, collection covers retained; whole-ad metrics", reportedAds: perAd.length, excludedCatalogAds: excluded.size, matchedAds: new Set(creatives.filter(c => c.thumbnail).flatMap(c=>c.adIds)).size, matchedAssets: creatives.length, returnedAssets: creatives.length, partial: incomplete || warnings.length > 0},
    nextOffset: nextPage(start, consumed, perAd.length) };
};
const pinterest: Adapter = async (call, query) => {
  const parents = has(query.filters?.campaignIds) || has(query.filters?.adsetIds) ? ["CAMPAIGN_ID", "AD_GROUP_ID"] : [];
  const columns = [...new Set(["AD_ID", "AD_NAME", ...parents, ...apiMetrics(query.metrics, "pinterest_ads")])];
  const [report, accounts] = await Promise.all([
    call("pinterest_run_report", {adAccountId: query.accountId, level: "AD", startDate: query.since, endDate: query.until, granularity: "TOTAL", columns,
      executionMode: columns.every(c => PINTEREST_SYNC_REPORTING_COLUMN_SET.has(c)) ? "auto" : "async", limit: 1000}),
    query.includeCurrency === false ? Promise.resolve(null) : call("pinterest_list_ad_accounts", {}),
  ]);
  const perAd = rankedAds(report, "rows", query, "pinterest_ads");
  const warnings = payloadWarnings(report);
  const page = perAd.slice(query.offset ?? 0, (query.offset ?? 0) + query.limit);
  const media = page.length ? await call("pinterest_list_ad_creatives", {adAccountId: query.accountId, adIds: page.map(a => a.adId), includeArchived: true, excludeCatalogFormats: false, maxAds: query.limit, maxPins: Math.min(query.limit, 24)}) : null;
  warnings.push(...payloadWarnings(media));
  const library = creativesFrom("pinterest_list_ad_creatives", media);
  for (const ad of page) ad.name ??= library.find(c => c.relatedAds?.some(ref => ref.id === ad.adId))?.relatedAds?.find(ref => ref.id === ad.adId)?.name ?? null;
  const creatives = adCards(page, library, query, "pinterest_ads");
  const incomplete = record(report)?.truncated === true || rows(report, "rows").length >= 1000;
  if (incomplete) warnings.push("The report reached its 1,000-ad limit. Rankings and totals may be incomplete.");
  if (creatives.some(c => !c.thumbnail)) warnings.push("Some ad previews are unavailable; their ad-level performance is retained.");
  warnings.push("Pinterest attribution uses 30-day click, 30-day engagement and 1-day view windows, reported by ad action time.");
  return {creatives, currency: currencyCode(rows(accounts, "accounts").find(a => String(a.id) === query.accountId)?.currency), totals: periodTotals(perAd, query.metrics, "pinterest_ads"), warnings,
    coverage: {scope: "One card per Pinterest ad with delivery in the selected period; whole-ad metrics", reportedAds: perAd.length, matchedAds: creatives.length, matchedAssets: perAd.length, returnedAssets: creatives.length, partial: incomplete || warnings.length > 1},
    nextOffset: nextPage(query.offset ?? 0, query.limit, perAd.length) };
};

const snapchat: Adapter = async (call,query) => {
 const info=record(await call("snapchat_health_check",{adAccountId:query.accountId})) ?? {};
 const timezone=String(info.timezone ?? "UTC");
 const end=new Date(Date.parse(query.until)+86400000).toISOString().slice(0,10);
 const report=record(await call("snapchat_get_insights",{adAccountId:query.accountId,startTime:snapMidnight(query.since,timezone),endTime:snapMidnight(end,timezone),breakdown:"ad",fields:[...new Set([...apiMetrics(query.metrics,"snapchat_ads"),"spend","impressions"])]})) ?? {};
 const native=snapReportRows(record(report.data) ?? {});
 const perAd=rankedAds({rows:native},"rows",query,"snapchat_ads");
 const page=perAd.slice(query.offset??0,(query.offset??0)+query.limit);
 const library=page.length?await call("snapchat_list_ad_creatives",{adAccountId:query.accountId,adIds:page.map(a=>a.adId),limit:query.limit}):null;
 const creatives=adCards(page,creativesFrom("snapchat_list_ad_creatives",library),query,"snapchat_ads");
 const warnings=[...payloadWarnings(library),"Whole-ad metrics, not isolated visual contribution. Snapchat attribution defaults apply. Test-account zero results are not live performance evidence."];
 return {creatives,currency:currencyCode(info.currency),totals:periodTotals(perAd,query.metrics,"snapchat_ads"),warnings,coverage:{scope:"Snapchat ad delivery in the requested account timezone",reportedAds:perAd.length,matchedAds:creatives.length,matchedAssets:creatives.length,returnedAssets:creatives.length,partial:Boolean(record(report.data)?.paging)||payloadWarnings(library).length>0},nextOffset:nextPage(query.offset??0,query.limit,perAd.length)};
};

const reddit: Adapter = async (call,query) => {
 const w=redditDays(query.since,query.until,["AD_ID"]);
 const raw=record(await call("reddit_get_insights",{adAccountId:query.accountId,startsAt:w.startsAt,endsAt:w.endsAt,fields:apiMetrics(query.metrics,"reddit_ads"),breakdowns:w.breakdowns,limit:100}))??{};
 const report:Record<string,unknown>={...raw,rows:w.keep(Array.isArray(raw.rows)?raw.rows as Record<string,unknown>[]:[])};
 const perAd=rankedAds(report,"rows",query,"reddit_ads");
 const page=perAd.slice(query.offset??0,(query.offset??0)+query.limit);
 const library=page.length?await call("reddit_list_ad_creatives",{adAccountId:query.accountId,adIds:page.slice(0,20).map(a=>a.adId),limit:20}):null;
 const creatives=adCards(page,creativesFrom("reddit_list_ad_creatives",library),query,"reddit_ads");
 const account=query.includeCurrency===false?{}:record(record(await call("reddit_health_check",{adAccountId:query.accountId}))?.account)??{};
 const warnings=[...payloadWarnings(library),"Reddit UTC reporting days; whole-ad metrics shared by carousel components. CPA uses click-attributed purchases only. Empty reports do not validate delivery."];
 if(report.truncated)warnings.push("Reddit report is paginated; rankings and totals cover this page only.");
 return {creatives,currency:currencyCode(account.currency),totals:periodTotals(perAd,query.metrics,"reddit_ads"),warnings,coverage:{scope:"Reddit ad-level delivery, first report page, UTC",reportedAds:perAd.length,matchedAds:new Set(creatives.flatMap(c=>c.adIds)).size,matchedAssets:creatives.length,returnedAssets:creatives.length,partial:report.truncated===true||payloadWarnings(library).length>0||perAd.length>20},nextOffset:nextPage(query.offset??0,query.limit,perAd.length)};
};

const openai: Adapter = async (call,query) => {
  if(has(query.filters?.campaignIds)||has(query.filters?.adsetIds))throw new Error("ChatGPT Ads ad reports do not expose parent IDs. Filter by exact ad IDs instead.");
  const account=query.includeCurrency===false?null:record(await call("openai_ads_get_account",{adAccountId:query.accountId}));
  if(account && account.id!==query.accountId)throw new Error("ChatGPT Ads returned a different account. Performance was not rendered.");
  const report=record(await call("openai_ads_get_insights",{adAccountId:query.accountId,since:query.since,until:query.until,level:"ad",metrics:apiMetrics(query.metrics,"openai_ads"),timeGranularity:"none",maxRows:10000}));
  if(!report || !Array.isArray(report.rows))throw new Error("ChatGPT Ads did not return a readable ad report.");
  const seen=new Map<string,string>();
  for(const row of rows(report,"rows")) {
    if(typeof row.ad_id!=="string"||!/^ad_[A-Za-z0-9_-]{1,128}$/.test(row.ad_id))throw new Error("ChatGPT Ads returned a report without verified ad IDs.");
    const normalized=JSON.stringify(normalizeMetricRow(row,query.metrics,"openai_ads"));
    if(seen.has(row.ad_id)&&seen.get(row.ad_id)!==normalized)throw new Error("ChatGPT Ads returned conflicting totals for the same ad.");
    seen.set(row.ad_id,normalized);
  }
  const perAd=rankedAds(report,"rows",query,"openai_ads"),start=query.offset??0;
  const page=perAd.slice(start,start+query.limit);
  const library=page.length?await call("openai_ads_list_ad_creatives",{adAccountId:query.accountId,adIds:page.map(a=>a.adId)}):null;
  const creatives=adCards(page,creativesFrom("openai_ads_list_ad_creatives",library),query,"openai_ads");
  const incomplete=report.truncated===true||report.partial===true;
  const warnings=openaiAppWarnings(payloadWarnings(report),payloadWarnings(library));
  warnings.push("Totals aggregate ad-level report rows; they can differ from the provider's account-level report.");
  if(incomplete)warnings.push("The ChatGPT Ads report is incomplete; rankings and totals cover only the returned rows.");
  if(creatives.some(c=>!c.thumbnail))warnings.push("Some ads have no image preview (including catalogue templates); their ad-level performance is retained.");
  return {creatives,currency:currencyCode(account?.currency_code),totals:periodTotals(perAd,query.metrics,"openai_ads"),warnings,
    coverage:{scope:"ChatGPT Ads whole-ad delivery in account-local dates; catalogue templates can have no image preview",reportedAds:perAd.length,matchedAds:creatives.filter(c=>c.thumbnail).length,matchedAssets:perAd.length,returnedAssets:creatives.length,partial:incomplete||record(library)?.partial===true},
    nextOffset:nextPage(start,query.limit,perAd.length)};
};

export const ADAPTERS: Partial<Record<PlatformKey, Adapter>> = {
  openai_ads: openai,
  amazon_ads: amazonPerformance,
  tiktok_ads: tiktok,
  google_ads: googleAds,
  meta_ads: meta,
  pinterest_ads: pinterest,
  snapchat_ads: snapchat,
  reddit_ads: reddit,
};
