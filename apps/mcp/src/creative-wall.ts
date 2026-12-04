import { z } from "zod";
import { aggregateMetrics, apiMetrics, metricDefinitions, normalizeMetricRow, type MetricValues } from "./creative-metrics";
import { payloadWarnings, type ToolCall } from "./creative-performance";
import { THUMBNAIL_LINK_TTL_MS, bareAccountId, type ThumbnailSealer } from "./creative-thumbnails";
import { metaCreativeMedia, type MetaMedia } from "./sources/meta_ads/platforms/meta/creative-media";

export const WALL_TOOL = "get_creative_wall";
export const WALL_PLATFORMS = ["meta_ads"] as const;
export const WALL_ADS = { default: 60, max: 100 } as const;
export const WALL_MAX_GROUPS = 40;
export const WALL_ADS_PER_GROUP = 6;
export const WALL_MAX_CHARS = 40_000;
const REPORT_ROWS = 1000;
const METRICS = ["spend", "impressions", "clicks", "conversions", "revenue"];
const CREATIVE_DIMS = ["ad_effective_status", "creative_id", "creative_object_story_spec", "creative_asset_feed_spec", "creative_video_id", "creative_object_type"];
const STORY_CONTENT = ["link_data", "video_data", "photo_data", "template_data", "text_data"];

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD.");
const ids = z.array(z.string().regex(/^\d{1,30}$/, "IDs are digits.")).max(20);
export const wallArgs = z.object({
  platform: z.enum(WALL_PLATFORMS),
  account_id: z.string().regex(/^(act_)?\d{1,30}$/, "account_id is a Meta ad account ID."),
  since: date,
  until: date,
  campaign_ids: ids.optional(),
  adset_ids: ids.optional(),
  limit: z.number().int().min(1).max(WALL_ADS.max).optional(),
});
export type WallArgs = z.infer<typeof wallArgs>;

export const WALL_DEFINITION = {
  name: WALL_TOOL,
  title: "Creative wall",
  description:
    "Data for a creative wall on a Claude whiteboard: the ads of one Meta ad account over a period, optionally only some campaigns or ad sets, " +
    "grouped by creative (ads sharing the same image, video or set of them). Each group has its format (image or video, single, carousel, flexible or collection), " +
    "spend, website purchases, purchase value, CPA and ROAS added up over its ads, its ads with names, IDs, status and their own figures, an Ads Manager link, " +
    "and a thumbnail link on this server: a JPEG, PNG or WebP of about 480 px and at most 75,000 bytes, read from Meta when opened, valid 7 days. " +
    "A whiteboard shows only uploaded files or data: images, never a remote URL: download the thumbnail link, then upload it or embed it as a data: image. " +
    `The top ${WALL_ADS.default} ads by spend by default, ${WALL_ADS.max} at most; the rest is counted with its spend. Read-only.`,
  inputSchema: {
    type: "object",
    properties: {
      platform: { type: "string", enum: [...WALL_PLATFORMS], description: "Meta for now." },
      account_id: { type: "string", description: "The ad account, from list_accounts." },
      since: { type: "string", description: "First day of the period, YYYY-MM-DD." },
      until: { type: "string", description: "Last day of the period, YYYY-MM-DD." },
      campaign_ids: { type: "array", items: { type: "string" }, maxItems: 20, description: "Only the ads of these campaigns." },
      adset_ids: { type: "array", items: { type: "string" }, maxItems: 20, description: "Only the ads of these ad sets." },
      limit: { type: "integer", minimum: 1, maximum: WALL_ADS.max, description: `Ads read in detail, highest spend first. Default ${WALL_ADS.default}.` },
    },
    required: ["platform", "account_id", "since", "until"],
    additionalProperties: false,
  },
  annotations: { title: "Creative wall", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
} as const;

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v !== null && typeof v === "object" && !Array.isArray(v) ? v as Row : {});
const inner = (payload: unknown): Row => obj(obj(payload).result ?? payload);
const list = (payload: unknown, key: string): Row[] => { const v = inner(payload)[key] ?? obj(payload)[key]; return Array.isArray(v) ? v.map(obj) : []; };
const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : null);
const round = (v: number | null, digits = 2) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const ratio = (a: number | null, b: number | null) => (a === null || b === null || b <= 0 ? null : a / b);

type Ad = { id: string; name: string | null; campaign: string | null; adset: string | null; values: MetricValues };
type Figures = { spend: number | null; impressions: number | null; clicks: number | null; results: number | null; revenue: number | null; cpa: number | null; roas: number | null };

function figures(values: MetricValues): Figures {
  const spend = values.spend ?? null, results = values.conversions ?? null, revenue = values.revenue ?? null;
  return { spend: round(spend), impressions: values.impressions ?? null, clicks: values.clicks ?? null, results: round(results),
    revenue: round(revenue), cpa: round(ratio(spend, results)), roas: round(ratio(revenue, spend)) };
}
const sum = (ads: Ad[]) => aggregateMetrics(ads.map((a) => a.values), METRICS, "meta_ads");

export function creativeOf(config: Row | undefined): { key: string | null; kind: "image" | "video" | null; format: string | null; media: MetaMedia[]; catalog: boolean } {
  if (!config) return { key: null, kind: null, format: null, media: [], catalog: false };
  const story = obj(config.creative_object_story_spec), feed = obj(config.creative_asset_feed_spec);
  const m = metaCreativeMedia({ object_story_spec: story, asset_feed_spec: feed } as Row);
  const video = str(config.creative_video_id);
  if (m.format === "catalog_dpa") return { key: null, kind: null, format: "catalog", media: [], catalog: true };
  const flexible = !STORY_CONTENT.some((k) => k in story) && Object.keys(feed).length > 0 && m.format !== "collection";
  const media = m.media.filter((x) => x.video_id || x.image_hash);
  if (video && !media.some((x) => x.video_id === video)) media.unshift({ media_id: `video:${video}`, video_id: video });
  const keys = [...new Set(media.map((x) => x.video_id ? `video:${x.video_id}` : `image:${x.image_hash!.toLowerCase()}`))].sort();
  const kind = media.some((x) => x.video_id) || str(config.creative_object_type) === "VIDEO" ? "video" : media.length ? "image" : null;
  return { key: keys.length === 1 ? keys[0] : keys.length ? `set:${keys.join("|")}` : null, kind, format: flexible ? "flexible" : m.format, media, catalog: false };
}

async function groupId(key: string): Promise<string> {
  if (!key.startsWith("set:")) return key;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return `set:${Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export const adsManagerUrl = (accountId: string, adId: string) =>
  `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${bareAccountId(accountId)}&selected_ad_ids=${adId}`;

export type WallGroup = {
  rank: number; id: string; kind: "image" | "video" | null; format: string | null; media: number; videoId: string | null;
  thumbnailUrl: string | null; adsManagerUrl: string; ads: number;
} & Figures & { adList: ({ id: string; name: string | null; status: string | null; campaign: string | null; adset: string | null } & Figures)[]; moreAds: number };

export async function creativeWall(call: ToolCall, args: WallArgs, seal: ThumbnailSealer | null, now = Date.now()) {
  if (args.since > args.until) throw new WallError("since must be on or before until.");
  const limit = args.limit ?? WALL_ADS.default;
  const accountId = args.account_id.startsWith("act_") ? args.account_id : `act_${args.account_id}`;
  const period = { since: args.since, until: args.until };
  const filters = { ...(args.campaign_ids?.length ? { campaignIds: args.campaign_ids } : {}), ...(args.adset_ids?.length ? { adsetIds: args.adset_ids } : {}) };
  const [report, account] = await Promise.all([
    call("meta_get_insights", { adAccountId: accountId, level: "ad", metrics: apiMetrics(METRICS, "meta_ads"), timeRange: period, timeIncrement: "all_days", limit: REPORT_ROWS, ...filters }),
    call("meta_get_account_details", { adAccountId: accountId }).catch(() => null),
  ]);
  const warnings = [...payloadWarnings(report)];
  const raw = list(report, "data");
  const byId = new Map<string, Ad>();
  for (const r of raw) {
    const id = str(r.ad_id, 40);
    if (!id) continue;
    if (args.campaign_ids?.length && !args.campaign_ids.includes(String(r.campaign_id ?? ""))) continue;
    if (args.adset_ids?.length && !args.adset_ids.includes(String(r.adset_id ?? ""))) continue;
    const values = normalizeMetricRow(r, METRICS, "meta_ads");
    if ((values.spend ?? 0) <= 0 && (values.impressions ?? 0) <= 0) continue;
    byId.set(id, { id, name: str(r.ad_name), campaign: str(r.campaign_name), adset: str(r.adset_name), values });
  }
  const delivered = [...byId.values()].sort((a, b) => (b.values.spend ?? 0) - (a.values.spend ?? 0) || a.id.localeCompare(b.id));
  const shown = delivered.slice(0, limit), rest = delivered.slice(limit);
  if (raw.length >= REPORT_ROWS) warnings.push(`The report reached its ${REPORT_ROWS}-ad limit: totals and the ranking may miss lower-spend ads.`);

  const configs = new Map<string, Row>();
  if (shown.length) {
    try {
      const read = await call("meta_get_insights", { adAccountId: accountId, level: "ad", metrics: ["spend"], timeRange: period, timeIncrement: "all_days", limit: REPORT_ROWS,
        dimensions: CREATIVE_DIMS, adIds: shown.map((a) => a.id) });
      for (const r of list(read, "data")) { const id = str(r.ad_id, 40); if (id) configs.set(id, r); }
    } catch {
      warnings.push("The ads' creatives could not be read: each ad is its own group, without its format.");
    }
  }

  const groups = new Map<string, { key: string; creative: ReturnType<typeof creativeOf>; formats: Set<string | null>; ads: Ad[] }>();
  let catalog = 0, catalogSpend = 0;
  for (const ad of shown) {
    const creative = creativeOf(configs.get(ad.id));
    if (creative.catalog) { catalog++; catalogSpend += ad.values.spend ?? 0; continue; }
    const key = creative.key ?? `ad:${ad.id}`;
    const group = groups.get(key) ?? { key, creative, formats: new Set<string | null>(), ads: [] };
    group.ads.push(ad);
    group.formats.add(creative.format);
    groups.set(key, group);
  }
  if (catalog) warnings.push(`${catalog} catalog ${catalog === 1 ? "ad is" : "ads are"} left out: their visuals are the product feed's. Their spend stays in the totals.`);

  const ranked = [...groups.values()].map((g) => ({ ...g, totals: sum(g.ads) }))
    .sort((a, b) => (b.totals.spend ?? 0) - (a.totals.spend ?? 0) || a.key.localeCompare(b.key));
  const out: WallGroup[] = [];
  for (const [i, g] of ranked.slice(0, WALL_MAX_GROUPS).entries()) {
    const top = g.ads[0];
    const status = (ad: Ad) => str(configs.get(ad.id)?.ad_effective_status, 40);
    out.push({
      rank: i + 1, id: await groupId(g.key), kind: g.creative.kind, format: g.formats.size === 1 ? g.creative.format : null, media: g.creative.media.length,
      videoId: g.creative.media.find((m) => m.video_id)?.video_id ?? null,
      thumbnailUrl: seal ? await seal(top.id) : null, adsManagerUrl: adsManagerUrl(accountId, top.id),
      ads: g.ads.length, ...figures(g.totals),
      adList: g.ads.slice(0, WALL_ADS_PER_GROUP).map((ad) => ({ id: ad.id, name: ad.name, status: status(ad), campaign: ad.campaign, adset: ad.adset, ...figures(ad.values) })),
      moreAds: Math.max(0, g.ads.length - WALL_ADS_PER_GROUP),
    });
  }
  if (out.some((g) => g.format === "carousel" || g.format === "flexible")) warnings.push("Carousel and flexible ads report whole-ad figures: a group of several media counts each ad once.");

  const leftOutSpend = rest.reduce((s, a) => s + (a.values.spend ?? 0), 0);
  const conversions = metricDefinitions("meta_ads").find((d) => d.key === "conversions");
  const result = {
    wall: {
      platform: args.platform, platformLabel: "Meta", account_id: accountId, currency: str(inner(account).currency ?? obj(account).currency, 3),
      period, scope: { campaign_ids: args.campaign_ids ?? [], adset_ids: args.adset_ids ?? [] },
      resultLabel: conversions?.label ?? "Website purchases",
    },
    totals: { ads: delivered.length, ...figures(sum(delivered)) },
    groups: out,
    coverage: {
      adsWithDelivery: delivered.length, adsRead: shown.length, groups: ranked.length, groupsShown: out.length,
      leftOutAds: rest.length, leftOutSpend: round(leftOutSpend), catalogAdsLeftOut: catalog, catalogSpend: round(catalogSpend), reportCapped: raw.length >= REPORT_ROWS,
    },
    thumbnails: {
      expiresAt: new Date(now + THUMBNAIL_LINK_TTL_MS).toISOString(),
      note: seal
        ? "Each thumbnailUrl is read from Meta when opened: JPEG, PNG or WebP, about 480 px, at most 75,000 bytes, 404 when the account or the ad is no longer reachable."
        : "Thumbnail links are unavailable on this connection: the wall carries names, figures and links only.",
    },
    warnings: [...new Set(warnings)].slice(0, 8),
  };
  return bounded(result);
}

export function bounded<T extends { groups: WallGroup[]; coverage: { groupsShown: number } }>(result: T): T & { coverage: { trimmed: boolean } } {
  let out = { ...result, groups: result.groups.map((g) => ({ ...g })) };
  const size = () => JSON.stringify(out).length;
  let trimmed = false;
  for (const cap of [3, 1]) {
    if (size() <= WALL_MAX_CHARS) break;
    trimmed = true;
    out.groups = out.groups.map((g) => g.adList.length > cap ? { ...g, adList: g.adList.slice(0, cap), moreAds: g.moreAds + g.adList.length - cap } : g);
  }
  while (out.groups.length && size() > WALL_MAX_CHARS) { trimmed = true; out.groups = out.groups.slice(0, -1); }
  out = { ...out, coverage: { ...out.coverage, groupsShown: out.groups.length } };
  return { ...out, coverage: { ...out.coverage, trimmed } };
}

export class WallError extends Error {}
