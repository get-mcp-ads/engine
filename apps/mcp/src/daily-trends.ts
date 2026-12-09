import { ADAPTERS, type CreativePerformance, type ToolCall } from "./creative-performance";
import { creativesFrom, type Creative } from "./creatives";
import { metricDefinitions } from "./creative-metrics";
import { getCreativeTrends } from "./creative-trends";
import { trendsArgs, type TrendsInput } from "./creative-workspace-schema";
import { PLATFORM_LABELS } from "./cockpit";
import { builtOnce, zodToJsonSchema } from "./json-schema";

export const DAILY_TRENDS_TOOL = "open_daily_trends";

const PREFERRED: Record<string, string[][]> = {
  meta_ads: [["spend"], ["purchase_roas", "roas"], ["inline_link_click_ctr", "ctr"]],
  reddit_ads: [["spend"], ["ctr"], ["impressions"]],
};
export function dashboardMetrics(platform: string): string[] {
  const known = new Set(metricDefinitions(platform).map((m) => m.key));
  const slots = PREFERRED[platform] ?? [["spend"], ["roas"], ["ctr"]];
  return [...new Set(slots.map((slot) => slot.find((key) => known.has(key))).filter((key): key is string => Boolean(key)))];
}

export function dailyTrendsInput(args: Record<string, unknown>) {
  const platform = typeof args.platform === "string" ? args.platform : "";
  const metrics = Array.isArray(args.metrics) && args.metrics.length ? args.metrics : dashboardMetrics(platform);
  return trendsArgs.safeParse({ ...args, metrics });
}

function dailyTrendsSchema() {
  const schema = zodToJsonSchema(trendsArgs, { $refStrategy: "none" }) as { properties?: Record<string, Record<string, unknown>> };
  const { default: _default, ...metrics } = schema.properties?.metrics ?? {};
  return {
    ...schema,
    properties: {
      ...schema.properties,
      metrics: { ...metrics, description: "KPI keys to show, up to 8; the first three are the headline totals. Omit to open on the platform's spend, return on spend and click rate (Meta: purchase ROAS and link CTR; Reddit: impressions instead of ROAS)." },
    },
  };
}

export const DAILY_TRENDS_TOOL_DEFINITION = {
  name: DAILY_TRENDS_TOOL,
  title: "Daily trends",
  description:
    "Show the Daily trends dashboard: one creative's (or up to 10 ads') results day by day, the period totals, and the change against the previous period of the same length, in an interactive view where the person switches KPIs and periods. " +
    "Team and Enterprise plans. Use it when the person wants to see or follow how an ad or creative performs over time. " +
    "Same arguments and figures as get_creative_trends: explicit ad IDs (ChatGPT Ads, TikTok, Meta, Pinterest, Snapchat, Reddit, Amazon Sponsored Products) or one Google Performance Max asset in its asset groups, 1 to 90 days (Amazon: 31). " +
    "Find the IDs first with get_creative_performance (relatedAds, relatedAssetGroups) or the account's ad reads; never guess them. KPIs default to spend, return on spend and click rate when the platform has them. " +
    "Missing days stay empty, not zero; whole-ad results do not isolate one visual; first delivery and fatigue are not inferred. For the numbers alone, without the dashboard, use get_creative_trends.",
  get inputSchema() { return builtOnce(this, dailyTrendsSchema); },
  annotations: { title: "Daily trends", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

export type TrendsSubject = {
  title: string;
  ads: { id: string; name: string | null }[];
  thumbnail: string | null;
  kind: "image" | "video" | null;
  platformLabel: string;
  account: { id: string; name: string | null };
};

const intersects = (a: string[] | undefined, b: string[]) => Boolean(a?.some((id) => b.includes(id)));
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

type Visual = Pick<Creative, "name" | "thumbnail" | "kind">;

async function metaLibrary(call: ToolCall, accountId: string, ids: string[]) {
  const payload = await call("meta_get_creative_assets", { adAccountId: accountId, adIds: ids });
  const names = new Map<string, string>();
  for (const raw of Array.isArray(record(payload)?.assets) ? record(payload)!.assets as unknown[] : []) {
    const row = record(raw);
    const id = String(row?.ad_id ?? "");
    if (ids.includes(id) && typeof row?.ad_name === "string" && row.ad_name.trim()) names.set(id, row.ad_name);
  }
  const visual: Visual | undefined = creativesFrom("meta_get_creative_assets", payload).find((c) => ids.includes(c.relatedAds?.[0]?.id ?? ""));
  return { names, visual };
}

export async function trendsSubject(call: ToolCall, input: TrendsInput, accountName: string | null): Promise<TrendsSubject> {
  const ids = input.subject.ids;
  const fallback: TrendsSubject = {
    title: ids.length === 1 ? `Ad ${ids[0]}` : `${ids.length} ads`,
    ads: ids.map((id) => ({ id, name: null })),
    thumbnail: null,
    kind: null,
    platformLabel: PLATFORM_LABELS[input.platform] ?? input.platform,
    account: { id: input.account_id, name: accountName },
  };
  const adapter = ADAPTERS[input.platform];
  if (!adapter || input.platform === "amazon_ads") return fallback;
  const google = input.platform === "google_ads";
  const cards = await adapter(call, {
    accountId: input.account_id, since: input.since, until: input.until, metrics: ["spend"], limit: 24, includeCurrency: false,
    filters: google ? { adsetIds: ids } : { adIds: ids },
  }).then((result) => result.creatives.filter((c: CreativePerformance) => google
    ? intersects(c.relatedAssetGroups?.map((g) => g.id), ids) && (!input.subject.asset_id || c.nativeAssetId === input.subject.asset_id || c.id === input.subject.asset_id)
    : intersects(c.adIds, ids)), () => [] as CreativePerformance[]);
  const names = new Map<string, string>();
  for (const card of cards) for (const ref of card.relatedAds ?? []) if (ids.includes(ref.id) && ref.name) names.set(ref.id, ref.name);
  let visual: Visual | undefined = cards[0];
  if (input.platform === "meta_ads" && ids.some((id) => !names.has(id))) {
    const library = await metaLibrary(call, input.account_id, ids.filter((id) => !names.has(id))).catch(() => null);
    for (const [id, name] of library?.names ?? []) names.set(id, name);
    visual ??= library?.visual;
  }
  if (!names.size && !visual) return fallback;
  const ads = ids.map((id) => ({ id, name: names.get(id) ?? null }));
  const named = ads.filter((a) => a.name);
  return {
    ...fallback,
    title: ids.length === 1 ? (named[0]?.name ?? visual?.name ?? fallback.title) : cards.length === 1 && cards[0].name ? cards[0].name : fallback.title,
    ads,
    thumbnail: visual?.thumbnail ?? null,
    kind: visual?.kind ?? null,
  };
}

export async function openDailyTrends(call: ToolCall, input: TrendsInput, accountName: string | null) {
  const [trends, subject] = input.platform === "openai_ads"
    ? [await getCreativeTrends(call, input), await trendsSubject(call, input, accountName)] as const
    : await Promise.all([getCreativeTrends(call, input), trendsSubject(call, input, accountName)]);
  return { displayMode: "daily_trends" as const, ...trends, display: { ...subject, metricCatalog: metricDefinitions(input.platform) } };
}

export function dailyTrendsModelText(data: Awaited<ReturnType<typeof openDailyTrends>>) {
  const { metricCatalog: _catalog, ...display } = data.display;
  return { ...data, display };
}
