import { TIKTOK_METRIC_CATALOG, getCategoryDisplayName } from "./sources/tiktok_ads/platforms/tiktok/metric-catalog";
import { METRIC_CATALOG as META_METRICS } from "./sources/meta_ads/platforms/meta/metric-catalog";
import { GOOGLE_ADS_METRIC_CATALOG } from "./sources/google_ads/platforms/google-ads/metric-catalog";
import { PMAX_METRIC_FIELDS } from "./sources/google_ads/platforms/google-ads/pmax-metrics";
import { PINTEREST_METRIC_CATALOG } from "./sources/pinterest_ads/platforms/pinterest/catalog/metrics";
import { PINTEREST_REPORTING_COLUMN_SET } from "./sources/pinterest_ads/platforms/pinterest/catalog/api-v5.generated";

export type MetricValues = Record<string, number | null>;
export type MetricDefinition = {
  key: string; label: string; format: "number" | "currency" | "percent" | "ratio" | "duration";
  aggregation: "sum" | "derived" | "single";
  category?: string; description?: string; attributionType?: string;
};
type Ratio = [numerator: string, denominator: string, factor: number, complement?: boolean];
type Spec = MetricDefinition & { apiField?: string; actionType?: string; scale?: number; hidden?: boolean; ratio?: Ratio };
const COMMON: Spec[] = [
  { key: "spend", label: "Spend", format: "currency", aggregation: "sum" },
  { key: "impressions", label: "Impressions", format: "number", aggregation: "sum" },
  { key: "clicks", label: "Clicks", format: "number", aggregation: "sum" },
  { key: "conversions", label: "Conversions", format: "number", aggregation: "sum" },
  { key: "revenue", label: "Conversion value", format: "currency", aggregation: "sum" },
  { key: "cpa", label: "CPA", format: "currency", aggregation: "derived", ratio: ["spend", "conversions", 1] },
  { key: "cpc", label: "CPC", format: "currency", aggregation: "derived", ratio: ["spend", "clicks", 1] },
  { key: "cpm", label: "CPM", format: "currency", aggregation: "derived", ratio: ["spend", "impressions", 1000] },
  { key: "ctr", label: "CTR", format: "percent", aggregation: "derived", ratio: ["clicks", "impressions", 100] },
  { key: "cvr", label: "CVR (clicks)", format: "percent", aggregation: "derived", ratio: ["conversions", "clicks", 100] },
  { key: "roas", label: "ROAS", format: "ratio", aggregation: "derived", ratio: ["revenue", "spend", 1] },
];
const TIKTOK_RATIOS: Record<string, Ratio> = {
  hookRate: ["video_views_p25", "impressions", 100], thumbstopRate: ["video_play_actions", "impressions", 100],
  holdRate: ["video_views_p50", "video_views_p25", 100], completionRate: ["video_views_p100", "video_views_p25", 100],
  engagementRate: ["engagements", "impressions", 100], aov: ["total_purchase_value", "purchase", 1],
  aovWebsite: ["total_complete_payment_value", "complete_payment", 1], aovShop: ["onsite_complete_payment_value", "complete_payment_shop", 1],
  clickToAtcRatio: ["add_to_cart", "clicks", 100], atcToPurchaseRatio: ["purchase", "add_to_cart", 100], clickToPurchaseRatio: ["purchase", "clicks", 100],
  costPerEngagement: ["spend", "engagements", 1], costPerVideoView: ["spend", "video_play_actions", 1], costPer1000VideoViews: ["spend", "video_play_actions", 1000],
  cost_per_engaged_view_through_conversion: ["spend", "engaged_view_through_conversions", 1],
  purchase_roas: ["total_purchase_value", "spend", 1],
  complete_payment_roas: ["total_complete_payment_value", "spend", 1],
  vta_complete_payment_roas: ["vta_complete_payment_value", "spend", 1],
};
for (const [name, count] of Object.entries({ likeRate: "likes", commentRate: "comments", shareRate: "shares", followRate: "follows" })) TIKTOK_RATIOS[name] = [count, "impressions", 100];
for (const q of [25, 50, 75, 100]) TIKTOK_RATIOS[`videoP${q}Rate`] = [`video_views_p${q}`, "impressions", 100];
for (const [a, b] of [[25, 50], [50, 75], [75, 100]]) TIKTOK_RATIOS[`dropOffP${a}ToP${b}`] = [`video_views_p${b}`, `video_views_p${a}`, 100, true];

const META_RATIOS: Record<string, Ratio> = {
  hookRate: ["video_views_3s", "impressions", 100], thumbstopRate: ["video_plays", "impressions", 100],
  holdRate: ["thruplay", "impressions", 100], completionRate: ["video_p100", "video_p25", 100],
  aov: ["purchase_value", "purchases", 1], aovWebsite: ["website_purchase_value", "website_purchases", 1],
  aovApp: ["app_purchase_value", "app_purchases", 1], aovShop: ["shop_purchase_value", "shop_purchases", 1],
  clickToAtcRatio: ["add_to_cart", "link_clicks", 100], atcToPurchaseRatio: ["purchases", "add_to_cart", 100],
  clickToPurchaseRatio: ["purchases", "link_clicks", 100], engagementRate: ["inline_post_engagement", "impressions", 100],
  purchase_roas: ["omni_purchase_value", "spend", 1], website_purchase_roas: ["website_purchase_value", "spend", 1], mobile_app_purchase_roas: ["app_purchase_value", "spend", 1],
  costPerAtc: ["spend", "add_to_cart", 1],
};
for (const [suffix, count] of Object.entries({page_like:"page_likes", messaging_conversation:"messaging_conversations_started", lead:"leads", purchase:"purchases", add_to_cart:"add_to_cart", initiate_checkout:"initiate_checkout", app_install:"app_installs", landing_page_view:"landing_page_views", "3s_video_view":"video_views_3s"})) META_RATIOS[`cost_per_${suffix}`] = ["spend", count, 1];
for (const q of [25, 50, 75, 95, 100]) META_RATIOS[`videoP${q}Rate`] = [`video_p${q}`, "impressions", 100];
for (const [a, b] of [[25, 50], [50, 75], [75, 95], [75, 100], [95, 100]]) META_RATIOS[`dropOffP${a}ToP${b}`] = [`video_p${b}`, `video_p${a}`, 100, true];

function format(value: string): MetricDefinition["format"] {
  return value === "percentage" ? "percent" : value === "micro_currency" ? "currency" : ["currency", "ratio", "duration"].includes(value) ? value as MetricDefinition["format"] : "number";
}
function title(value: string): string { return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()); }
const NON_ADDITIVE_TIKTOK = new Set(["reach", "frequency", "live_unique_views", "ix_average_page_view_per_user", "onsite_unique_purchase"]);
const CACHE = new Map<string, Map<string, Spec>>();
function specs(platform: string): Map<string, Spec> {
  const cached = CACHE.get(platform); if (cached) return cached;
  const all = new Map<string, Spec>(COMMON.map((m) => [m.key, { ...m, category: "Overview" }]));
  const add = (m: Spec) => { if (!all.has(m.key)) all.set(m.key, m); };
  if (platform === "tiktok_ads") {
    all.get("revenue")!.label = "Website purchase value";
    all.get("revenue")!.apiField = "total_complete_payment_value";
    const nativeKeys = new Set(TIKTOK_METRIC_CATALOG.filter(m => m.type === "native").map(m => m.key));
    for (const m of TIKTOK_METRIC_CATALOG.filter(m => m.compatibleDimensions.includes("ad_id") && !m.incompatibleDimensions?.includes("ad_id"))) {
      const count = m.key.replace(/^cost_per_/, "");
      const ratio = TIKTOK_RATIOS[m.key] ?? (m.key.startsWith("cost_per_") && nativeKeys.has(count) ? ["spend", count, 1] as Ratio : undefined);
      if (m.type !== "native" && !ratio) continue;
      add({ key: m.key, label: m.name, description: m.description, category: getCategoryDisplayName(m.category), attributionType: m.attributionType,
        format: m.key === "frequency" ? "ratio" : format(m.format), ratio,
        aggregation: ratio ? "derived" : !NON_ADDITIVE_TIKTOK.has(m.key) && (m.format === "number" || (m.format === "currency" && !/cost|value_per/.test(m.key))) ? "sum" : "single" });
    }
  } else if (platform === "google_ads") {
    const aliases: Record<string, string> = { spend: "metrics.cost_micros", impressions: "metrics.impressions", clicks: "metrics.clicks", conversions: "metrics.conversions", revenue: "metrics.conversions_value" };
    for (const [key, apiField] of Object.entries(aliases)) Object.assign(all.get(key)!, { apiField, scale: key === "spend" ? 1e-6 : 1 });
    const seen = new Set(Object.values(aliases));
    for (const m of GOOGLE_ADS_METRIC_CATALOG) {
      if (!m.apiField || !(PMAX_METRIC_FIELDS as readonly string[]).includes(m.apiField) || seen.has(m.apiField) || m.type !== "api") continue;
      seen.add(m.apiField);
      add({ key: m.key, label: m.name, description: m.description, category: title(m.category), apiField: m.apiField,
        format: format(m.format), scale: m.format === "micro_currency" ? 1e-6 : m.format === "percentage" ? 100 : 1,
        aggregation: m.format === "number" || ["metrics.all_conversions_value", "metrics.cross_device_conversions_value"].includes(m.apiField) ? "sum" : "single" });
    }
  } else if (platform === "meta_ads") {
    Object.assign(all.get("conversions")!, { label: "Website purchases", apiField: "actions", actionType: "offsite_conversion.fb_pixel_purchase" });
    Object.assign(all.get("revenue")!, { label: "Website purchase value", apiField: "action_values", actionType: "offsite_conversion.fb_pixel_purchase" });
    const excluded = new Set(["actions", "action_values", "cost_per_action_type", "results", "result_rate", "cost_per_result", "quality_ranking", "engagement_rate_ranking", "conversion_rate_ranking"]);
    for (const m of META_METRICS) {
      if (m.isDeprecated || excluded.has(m.key) || (m.levelRestrictions && !m.levelRestrictions.includes("ad"))) continue;
      const ratio = META_RATIOS[m.key];
      if (m.type !== "native" && !ratio) continue;
      add({ key: m.key, label: m.name, description: m.description, category: title(m.category), apiField: m.apiField ?? m.key, actionType: m.actionType,
        ratio, format: format(m.format), aggregation: ratio ? "derived" : m.format === "number" && !/reach|unique|recall/.test(m.key) || m.apiField === "action_values" ? "sum" : "single" });
    }
  } else if (platform === "openai_ads") {
    Object.assign(all.get("conversions")!, {label:"Goal conversions",description:"Native goal conversions; default attribution is 30-day click / 1-day view, ad-event time."});
    Object.assign(all.get("revenue")!, {label:"Attributed sales",apiField:"order_created_attributed_sales",description:"Attributed order_created purchase value, including goal and non-goal purchases, in account currency."});
    all.delete("cvr");
    add({key:"order_created_attributed_sales",label:"Attributed sales",format:"currency",aggregation:"sum",category:"ChatGPT Ads"});
    add({key:"order_created_roas",label:"Purchase ROAS",format:"ratio",aggregation:"derived",ratio:["order_created_attributed_sales","spend",1],category:"ChatGPT Ads"});
    add({key:"post_click_cvr",label:"Post-click conversion rate",format:"percent",aggregation:"single",scale:100,category:"ChatGPT Ads",description:"Native post-click CVR × 100. Unavailable across multiple ads because its click-attributed numerator is not exposed."});
  } else if (platform === "amazon_ads") {
    Object.assign(all.get("conversions")!,{label:"Click-attributed purchases",description:"Purchases attributed to clicks in the selected Amazon window. Brands/Display use 14 days."});
    Object.assign(all.get("revenue")!,{label:"Click-attributed sales",description:"Native sales in profile currency, for the same click attribution as purchases."});
    add({key:"acos",label:"ACOS",format:"percent",aggregation:"derived",ratio:["spend","revenue",100],category:"Amazon Ads",description:"Ad cost divided by click-attributed sales. Unavailable when sales are zero or missing."});
  } else if (platform === "reddit_ads") {
    Object.assign(all.get("spend")!,{apiField:"spend",scale:1e-6});
    Object.assign(all.get("conversions")!,{apiField:"conversion_purchase_clicks",label:"Click-attributed purchases",description:"Reddit purchases attributed to ad clicks; view-attributed purchases are separate."});
    Object.assign(all.get("cpa")!,{label:"Cost per click-attributed purchase",description:"Spend divided by click-attributed purchases; excludes view-attributed purchases."});
    all.delete("revenue"); all.delete("roas");
    add({key:"view_purchases",label:"View-attributed purchases",format:"number",aggregation:"sum",apiField:"conversion_purchase_views",category:"Reddit attribution"});
  } else if (platform === "snapchat_ads") {
    Object.assign(all.get("spend")!,{scale:1e-6});
    Object.assign(all.get("clicks")!,{apiField:"swipes",label:"Swipes"});
    Object.assign(all.get("conversions")!,{apiField:"conversion_purchases",label:"Purchases"});
    Object.assign(all.get("revenue")!,{apiField:"conversion_purchases_value",scale:1e-6,label:"Purchase value"});
    for(const key of ["video_views","quartile_1","quartile_2","quartile_3","view_completion","conversion_add_cart","conversion_sign_ups"]) add({key,label:title(key),format:"number",aggregation:"sum",apiField:key,category:"Snapchat"});
  } else if (platform === "pinterest_ads") {
    const aliases: Record<string, string> = { spend: "SPEND_IN_DOLLAR", impressions: "IMPRESSION_1", clicks: "CLICKTHROUGH_1", conversions: "TOTAL_CHECKOUT", revenue: "TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR" };
    for (const [key, apiField] of Object.entries(aliases)) Object.assign(all.get(key)!, { apiField, scale: key === "revenue" ? 1e-6 : 1 });
    all.get("conversions")!.label = "Checkouts"; all.get("revenue")!.label = "Checkout value";
    for (const m of PINTEREST_METRIC_CATALOG) {
      let ratio: Ratio | undefined;
      if (m.type === "calculated") {
        if (!m.dependencies || m.dependencies.length !== 2 || m.dependencies.some(d => !PINTEREST_REPORTING_COLUMN_SET.has(d))) continue;
        ratio = [m.dependencies[0], m.dependencies[1], m.format === "percentage" ? 100 : m.dependencies[0].includes("MICRO_DOLLAR") ? 1e-6 : 1];
        for (const key of m.dependencies) add({ key, label: key, format: "number", aggregation: "sum", apiField: key, hidden: true });
      }
      add({ key: m.key, label: m.name, description: m.description, category: title(m.category), apiField: m.apiField,
        ratio, format: format(m.format), scale: m.format === "currency" && m.apiField?.includes("MICRO_DOLLAR") ? 1e-6 : m.format === "percentage" ? 100 : 1,
        aggregation: ratio ? "derived" : m.format === "number" && m.key !== "reach" || m.apiField?.includes("VALUE_IN_MICRO") ? "sum" : "single" });
    }
  }
  CACHE.set(platform, all); return all;
}

export function metricDefinitions(platform: string): MetricDefinition[] {
  return [...specs(platform).values()].filter(m => !m.hidden).map(({key,label,format,aggregation,category,description,attributionType}) => ({key,label,format,aggregation,category,description,attributionType}));
}
export function numeric(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const result = typeof value === "number" ? value : Number(value.replace(/,/g, "").replace(/%$/, "").trim());
  return Number.isFinite(result) ? result : null;
}
export function upstreamMetrics(metrics: string[], platform = "tiktok_ads"): string[] {
  const definitions = specs(platform);
  const expand = (key: string): string[] => { const ratio = definitions.get(key)?.ratio; return ratio ? [...expand(ratio[0]), ...expand(ratio[1])] : [key]; };
  return [...new Set(["spend", "impressions", ...metrics.flatMap(expand)])];
}
export function apiMetrics(metrics: string[], platform: string): string[] {
  return [...new Set(upstreamMetrics(metrics, platform).map(key => {
    if (platform === "meta_ads") return key === "conversions" ? "purchases" : key === "revenue" ? "purchase_value" : key;
    const field = specs(platform).get(key)?.apiField ?? key;
    return platform === "reddit_ads" ? field.toUpperCase() : field;
  }))];
}
export function normalizeMetricRow(row: Record<string, unknown>, metrics: string[], platform: string): MetricValues {
  return Object.fromEntries(upstreamMetrics(metrics, platform).map(key => {
    const spec = specs(platform).get(key);
    const field = spec?.apiField ?? key;
    const rawKey = field.replace(/^metrics\./, "");
    const camel = rawKey.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    let raw = row[field] ?? row[rawKey] ?? row[camel];
    if (raw === undefined && spec?.actionType && (row.spend !== undefined || row.impressions !== undefined)) raw = [];
    if (Array.isArray(raw)) {
      if (spec?.actionType) {
        const match = raw.find(item => item?.action_type === spec.actionType);
        raw = match ? match.value : 0;
      } else if (raw.length === 1 && raw[0]?.value !== undefined) raw = raw[0].value;
      else raw = null;
    }
    const value = numeric(raw);
    return [key, value === null ? null : value * (spec?.scale ?? 1)];
  }));
}
export function aggregateMetrics(rows: Record<string, unknown>[], metrics: string[], platform: string): MetricValues {
  const definitions = specs(platform); const values: MetricValues = {};
  for (const key of upstreamMetrics(metrics, platform)) {
    const items = rows.map(r => numeric(r[key]));
    values[key] = !items.length || items.some(v => v === null) || definitions.get(key)?.aggregation === "single" && items.length > 1
      ? null : items.reduce<number>((sum, v) => sum + v!, 0);
  }
  const calculate = (key: string): number | null => {
    const ratio = definitions.get(key)?.ratio;
    if (!ratio) return values[key] ?? null;
    const numerator = calculate(ratio[0]); const denominator = calculate(ratio[1]);
    if (numerator === null || denominator === null || denominator <= 0) return null;
    const value = numerator / denominator * ratio[2];
    return ratio[3] ? 100 - value : value;
  };
  return Object.fromEntries(metrics.map(key => [key, calculate(key)]));
}
