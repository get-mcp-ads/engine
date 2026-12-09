import { z } from "zod";
import { accountEntities } from "./entity-drilldown";
import type { ToolCall } from "./creative-performance";
import { flattenAlertGoogle } from "./alert-sources";
import { fetchable, readPage, type PageReading } from "./media-plan/destinations";

export const DESTINATIONS_TOOL = "check_ad_destinations";
export const DESTINATIONS_PLATFORMS = ["meta_ads", "google_ads", "tiktok_ads"] as const;
type Platform = (typeof DESTINATIONS_PLATFORMS)[number];
export const DESTINATIONS_MAX_PAGES = 25;
export const DESTINATIONS_MAX_ROWS = 300;
export const DESTINATIONS_MAX_CHARS = 40_000;
const READ_LIMIT = 1000;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD.");
export const destinationsArgs = z.object({
  platform: z.enum(DESTINATIONS_PLATFORMS),
  account_id: z.string().min(1).max(64),
  since: date,
  until: date,
  campaign_ids: z.array(z.string().min(1).max(64)).max(20).optional(),
  utm: z.record(z.string(), z.string().max(500)).optional(),
  check_pages: z.boolean().optional(),
}).strict();
export type DestinationsArgs = z.infer<typeof destinationsArgs>;

export const DESTINATIONS_DEFINITION = {
  name: DESTINATIONS_TOOL,
  title: "Check ad destinations",
  description:
    "Audits the landing pages and UTM parameters of the ads of one Meta, Google Ads or TikTok account that delivered over a period, with their spend. Each ad comes back with its destination URLs as the platform serves them (the creative's link plus Meta's URL parameters, or Google's final URL suffix), whether each page answers (a 404 or 410, or no answer, is broken; the 25 pages with the most spend are read, the rest are listed as not checked), and how its UTM parameters compare with the client's UTM template: the one saved with save_launcher_client_settings for this account, or one passed in the call to check before saving it. Template values may use {campaign}, {adset} and {ad}, filled with the ad's own names. Without a template, ads with no UTM parameter at all are flagged. Broken pages come first, then UTM problems, by spend; 300 rows at most, the rest counted. Read-only: fixing a URL is a separate, confirmed change.",
  inputSchema: {
    type: "object",
    properties: {
      platform: { type: "string", enum: [...DESTINATIONS_PLATFORMS], description: "Source of the account." },
      account_id: { type: "string", description: "Selected ad account." },
      since: { type: "string", description: "First day of the period, YYYY-MM-DD; the ads that delivered in it are read." },
      until: { type: "string", description: "Last day of the period, YYYY-MM-DD." },
      campaign_ids: { type: "array", items: { type: "string" }, maxItems: 20, description: "Only the ads of these campaigns." },
      utm: { type: "object", additionalProperties: { type: "string" }, description: "A UTM template, parameter to value (for example utm_source: facebook, utm_campaign: {campaign}), to check against instead of the saved one (nothing is saved)." },
      check_pages: { type: "boolean", description: "Read each landing page; true by default. False checks the UTM parameters only." },
    },
    required: ["platform", "account_id", "since", "until"],
    additionalProperties: false,
  },
  annotations: { title: "Check ad destinations", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
} as const;

export class DestinationsError extends Error {}

export type UtmLookup = (platform: Platform, accountId: string) => Promise<{ clientKey: string; utm: Record<string, string> } | null>;

type Row = Record<string, unknown>;
type Ad = { level: "ad" | "asset_group"; id: string; name: string; status: string | null; spend: number | null; campaign: string | null; adset: string | null };
type Found = { urls: string[]; kind?: "catalog" | "hosted" };
export type PageState = PageReading["state"] | "not_checked" | "not_fetchable";
export type UtmCheck = { missing: string[]; mismatched: { param: string; found: string; expected: string }[]; dynamic: string[]; none?: true };
export type Destination = { url: string; page: PageState; status?: number; utm: UtmCheck };
export type Verdict = "broken" | "utm" | "no_destination" | "catalog" | "hosted" | "ok";
export type DestinationRow = Ad & { verdict: Verdict; destinations: Destination[] };

const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const httpUrl = (v: unknown) => { const s = str(v); return s && /^https?:\/\//i.test(s) ? s : undefined; };
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export function withQuery(url: string, extra: string | undefined) {
  const tail = extra?.trim().replace(/^[?&]+/, "");
  if (!tail) return url;
  const hash = url.indexOf("#");
  const [head, frag] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  return `${head}${head.includes("?") ? (head.endsWith("?") || head.endsWith("&") ? "" : "&") : "?"}${tail}${frag}`;
}

export function metaUrls(ad: Row): string[] {
  const c = obj(ad.creative), spec = obj(c.object_story_spec), link = obj(spec.link_data), video = obj(spec.video_data), template = obj(spec.template_data);
  const cta = (v: unknown) => httpUrl(obj(obj(obj(v).value)).link);
  const urls = [
    httpUrl(c.link_url), httpUrl(link.link), cta(link.call_to_action),
    ...list(link.child_attachments).map((a) => httpUrl(obj(a).link)),
    cta(video.call_to_action), httpUrl(template.link), cta(template.call_to_action),
    ...list(obj(c.asset_feed_spec).link_urls).map((l) => httpUrl(obj(l).website_url)),
  ].filter((u): u is string => Boolean(u));
  return [...new Set(urls.map((u) => withQuery(u, str(c.url_tags))))];
}

export function templateQuery(template: string | undefined) {
  const match = template?.match(/\{(?:lpurl|unescapedlpurl|escapedlpurl|lpurl\+\d)\}([?&][^#]*)?/i);
  return match?.[1];
}

export function googleUrls(flat: Row): string[] {
  const finals = [...list(flat["ad_group_ad.ad.final_urls"]), ...list(flat["asset_group.final_urls"])].map(httpUrl).filter((u): u is string => Boolean(u));
  const first = (...keys: string[]) => keys.map((k) => str(flat[k])).find(Boolean);
  const suffix = first("ad_group_ad.ad.final_url_suffix", "ad_group.final_url_suffix", "campaign.final_url_suffix", "customer.final_url_suffix");
  const tracking = templateQuery(first("ad_group_ad.ad.tracking_url_template", "ad_group.tracking_url_template", "campaign.tracking_url_template", "customer.tracking_url_template"));
  return [...new Set(finals.map((u) => withQuery(withQuery(u, suffix), tracking)))];
}

const GOOGLE_CATALOG_ADS = /^SHOPPING_/;

export function tiktokUrls(ad: Row): string[] {
  return [...new Set([httpUrl(ad.landing_page_url), ...list(ad.landing_page_urls).map(httpUrl)].filter((u): u is string => Boolean(u)))];
}

export function withUtmParams(url: string, params: unknown) {
  let present: URLSearchParams;
  try { present = new URL(url).searchParams; } catch { return url; }
  const extra = list(params).map(obj).filter((p) => str(p.key) && str(p.value) && !present.has(String(p.key)))
    .map((p) => `${encodeURIComponent(String(p.key))}=${encodeURIComponent(String(p.value))}`);
  return extra.length ? withQuery(url, extra.join("&")) : url;
}

const smartPlusId = (ad: Row) => { const id = str(ad.smart_plus_ad_id); return id && id !== "0" && /^\d+$/.test(id) ? id : undefined; };
const tiktokCatalog = (ad: Row, configuration: Row = {}) =>
  /^CATALOG/i.test(String(ad.ad_format ?? "")) || (str(ad.dynamic_destination) !== undefined && ad.dynamic_destination !== "UNSET")
  || configuration.product_info_enabled === "CATALOG" || (str(configuration.product_set_id) !== undefined && configuration.product_set_id !== "0")
  || (str(ad.product_set_id) !== undefined && ad.product_set_id !== "0") || Boolean(str(ad.catalog_id));

export function tiktokFound(ad: Row): Found {
  const urls = tiktokUrls(ad).map((u) => withUtmParams(u, ad.utm_params));
  if (urls.length) return { urls };
  if (tiktokCatalog(ad)) return { urls, kind: "catalog" };
  if (str(ad.page_id) || /APP/i.test(String(ad.ad_format ?? ""))) return { urls, kind: "hosted" };
  return { urls };
}

export function smartPlusFound(parent: Row, adId: string): Found {
  const configuration = obj(parent.ad_configuration);
  const urls = [...new Set(list(parent.landing_page_url_list).map((l) => httpUrl(obj(l).landing_page_url)).filter((u): u is string => Boolean(u)))]
    .map((u) => withUtmParams(u, configuration.utm_params));
  if (urls.length) return { urls };
  const creative = list(parent.creative_list).map(obj).find((c) => String(c.smart_plus_creative_id ?? "") === adId);
  if (tiktokCatalog(obj(creative?.creative_info), configuration)) return { urls, kind: "catalog" };
  return { urls };
}

export function metaFound(ad: Row): Found {
  const urls = metaUrls(ad);
  if (urls.length) return { urls };
  const c = obj(ad.creative), spec = obj(c.object_story_spec);
  const catalog = Object.keys(obj(spec.template_data)).length > 0 || Boolean(str(c.product_set_id)) || Boolean(str(obj(ad.adset).product_set_id));
  return catalog ? { urls, kind: "catalog" } : { urls };
}

async function readMeta(call: ToolCall, accountId: string, ids: string[]) {
  const found = new Map<string, Found>();
  for (const chunk of chunks(ids, 500)) {
    const payload = obj(await call("meta_get_creatives", { adAccountId: accountId, adIds: chunk }));
    for (const id of chunk) if (payload[id]) found.set(id, metaFound(obj(payload[id])));
  }
  return found;
}

export async function readGoogle(call: ToolCall, accountId: string, ads: string[], groups: string[]) {
  const found = new Map<string, Found>();
  const customerId = accountId.replace(/-/g, "");
  for (const chunk of chunks(ads, 300)) {
    const payload = obj(await call("google_ads_run_gaql", { customerId, query: `SELECT ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.ad.final_url_suffix, ad_group_ad.ad.tracking_url_template, ad_group.final_url_suffix, ad_group.tracking_url_template, campaign.final_url_suffix, campaign.tracking_url_template, customer.final_url_suffix, customer.tracking_url_template FROM ad_group_ad WHERE ad_group_ad.ad.id IN (${chunk.join(",")})` }));
    for (const row of list(payload.data)) {
      const flat = flattenAlertGoogle(obj(row)); const id = String(flat["ad_group_ad.ad.id"] ?? "");
      if (!id) continue;
      const urls = googleUrls(flat);
      found.set(id, !urls.length && GOOGLE_CATALOG_ADS.test(String(flat["ad_group_ad.ad.type"] ?? "")) ? { urls, kind: "catalog" } : { urls });
    }
  }
  for (const chunk of chunks(groups, 300)) {
    const payload = obj(await call("google_ads_run_gaql", { customerId, query: `SELECT asset_group.id, asset_group.final_urls, campaign.final_url_suffix, campaign.tracking_url_template, customer.final_url_suffix, customer.tracking_url_template FROM asset_group WHERE asset_group.id IN (${chunk.join(",")})` }));
    for (const row of list(payload.data)) { const flat = flattenAlertGoogle(obj(row)); const id = String(flat["asset_group.id"] ?? ""); if (id) found.set(`asset_group:${id}`, { urls: googleUrls(flat) }); }
  }
  return found;
}

export const TIKTOK_DESTINATION_FIELDS = ["ad_id", "ad_format", "landing_page_url", "landing_page_urls", "catalog_id", "product_set_id", "page_id", "dynamic_destination", "smart_plus_ad_id", "campaign_automation_type", "utm_params"];

const tiktokList = (payload: Row): Row[] => {
  const body = obj(payload.result ?? payload), data = obj(body.data), inner = obj(data.data);
  return (list(inner.list).length ? list(inner.list) : list(data.list).length ? list(data.list) : list(body.list)).map(obj);
};

export async function readTiktok(call: ToolCall, accountId: string, ids: string[]) {
  const found = new Map<string, Found>();
  const children = new Map<string, string[]>();
  for (const chunk of chunks(ids, 100)) {
    const payload = obj(await call("tiktok_get_entities_raw", { advertiserId: accountId, entityType: "ad", fields: TIKTOK_DESTINATION_FIELDS, filtering: { ad_ids: chunk, primary_status: "STATUS_ALL" }, pageSize: 100 }));
    for (const ad of tiktokList(payload)) {
      const id = String(ad.ad_id ?? "");
      if (!id || !chunk.includes(id)) continue;
      const parent = smartPlusId(ad);
      if (parent && !tiktokUrls(ad).length) children.set(parent, [...(children.get(parent) ?? []), id]);
      else found.set(id, tiktokFound(ad));
    }
  }
  for (const chunk of chunks([...children.keys()], 100)) {
    const payload = obj(await call("tiktok_get_read_endpoint", { endpoint: "smart_plus/ad/get", parameters: { advertiser_id: accountId, filtering: { smart_plus_ad_ids: chunk, primary_status: "STATUS_ALL" }, page_size: 100 } }));
    for (const parent of tiktokList(payload)) {
      const id = String(parent.smart_plus_ad_id ?? "");
      if (!chunk.includes(id) || (parent.advertiser_id !== undefined && String(parent.advertiser_id) !== accountId)) continue;
      for (const child of children.get(id) ?? []) found.set(child, smartPlusFound(parent, child));
    }
  }
  return found;
}

const DYNAMIC = /\{\{[^}]*\}\}|\{[a-z_]+\}|__[A-Z][A-Z0-9_]*__/i;

export function checkUtm(url: string, template: Record<string, string> | null, names: Record<string, string | null>): UtmCheck {
  const check: UtmCheck = { missing: [], mismatched: [], dynamic: [] };
  let params: URLSearchParams;
  try { params = new URL(url).searchParams; } catch { return check; }
  if (!template || !Object.keys(template).length) {
    if (![...params.keys()].some((k) => k.toLowerCase().startsWith("utm_"))) check.none = true;
    return check;
  }
  for (const [param, value] of Object.entries(template)) {
    const found = params.get(param);
    if (found === null || found === "") { check.missing.push(param); continue; }
    if (DYNAMIC.test(found)) { check.dynamic.push(param); continue; }
    let resolved = true;
    const expected = value.replace(/\{([a-zA-Z]+)\}/g, (_, key: string) => {
      const name = names[key.toLowerCase()];
      if (!name) { resolved = false; return ""; }
      return name;
    });
    if (resolved && found.toLowerCase() !== expected.toLowerCase()) check.mismatched.push({ param, found, expected });
  }
  return check;
}

const namesOf = (ad: Ad): Record<string, string | null> => ({
  campaign: ad.campaign, campaignname: ad.campaign,
  adset: ad.adset, adsetname: ad.adset, adgroup: ad.adset,
  ad: ad.name, adname: ad.name,
});

export async function checkDestinations(call: ToolCall, args: DestinationsArgs, saved: UtmLookup, fetchPage: typeof fetch = fetch, limits: { rows: number; chars: number } = { rows: DESTINATIONS_MAX_ROWS, chars: DESTINATIONS_MAX_CHARS }) {
  if (args.since > args.until) throw new DestinationsError("since must be on or before until.");
  let template: Record<string, string> | null = null, source: string;
  if (args.utm) { template = args.utm; source = "passed in the call, not saved"; }
  else {
    const found = await saved(args.platform, args.account_id);
    if (found && Object.keys(found.utm).length) { template = found.utm; source = `saved for client ${found.clientKey}`; }
    else source = "none saved for this account: only whether each URL carries UTM parameters is checked";
  }
  const warnings: string[] = [];
  const read = async (level: "ad" | "adset") => {
    const result = await accountEntities(call, { platform: args.platform, account_id: args.account_id, level, since: args.since, until: args.until, campaign_ids: args.campaign_ids, previous: null, shown: READ_LIMIT, readLimit: READ_LIMIT });
    if (!result.supported) throw new DestinationsError(result.message);
    warnings.push(...((result as { warnings?: string[] }).warnings ?? []));
    if ((result as { capped?: boolean }).capped) warnings.push(`More than ${READ_LIMIT} ${level === "ad" ? "ads" : "ad groups"} delivered: the ${READ_LIMIT} with the most spend are checked.`);
    return result.rows;
  };
  const adRows = (await read("ad")).filter((e) => e.current.spend !== 0);
  const ads: Ad[] = adRows.map((e) => ({ level: "ad" as const, id: e.id, name: e.name, status: e.status ?? e.statusRaw ?? null, spend: e.current.spend ?? null, campaign: e.campaignName, adset: e.adsetName }));
  if (args.platform === "google_ads") {
    const groups = (await read("adset")).filter((e) => e.kind === "asset_group");
    ads.push(...groups.filter((e) => e.current.spend !== 0).map((e) => ({ level: "asset_group" as const, id: e.id, name: e.name, status: e.status ?? e.statusRaw ?? null, spend: e.current.spend ?? null, campaign: e.campaignName, adset: null })));
  }
  const ids = ads.filter((a) => a.level === "ad").map((a) => a.id);
  const found = args.platform === "meta_ads" ? await readMeta(call, args.account_id, ids)
    : args.platform === "google_ads" ? await readGoogle(call, args.account_id, ids, ads.filter((a) => a.level === "asset_group").map((a) => a.id))
      : await readTiktok(call, args.account_id, ids);
  const foundOf = (ad: Ad) => found.get(ad.level === "asset_group" ? `asset_group:${ad.id}` : ad.id);
  const urlsOf = (ad: Ad) => foundOf(ad)?.urls ?? [];

  const spendByUrl = new Map<string, number>();
  for (const ad of ads) for (const url of urlsOf(ad)) spendByUrl.set(url, (spendByUrl.get(url) ?? 0) + (ad.spend ?? 0));
  const pages = new Map<string, PageReading>();
  const checkPages = args.check_pages !== false;
  if (checkPages) {
    const order = [...spendByUrl.entries()].filter(([url]) => fetchable(url)).sort((a, b) => b[1] - a[1]).map(([url]) => url);
    const chosen = order.slice(0, DESTINATIONS_MAX_PAGES);
    const readings = await Promise.all(chosen.map((url) => readPage(url, fetchPage)));
    chosen.forEach((url, i) => pages.set(url, readings[i]));
    if (order.length > chosen.length) warnings.push(`${order.length - chosen.length} more landing pages were not read: the ${DESTINATIONS_MAX_PAGES} with the most spend were.`);
  }

  const rows: DestinationRow[] = ads.map((ad) => {
    const destinations: Destination[] = urlsOf(ad).map((url) => {
      const page = pages.get(url);
      return { url, page: page?.state ?? (!fetchable(url) ? "not_fetchable" : checkPages ? "not_checked" : "not_checked"), ...(page?.status ? { status: page.status } : {}), utm: checkUtm(url, template, namesOf(ad)) };
    });
    const verdict: Verdict = !destinations.length ? (foundOf(ad)?.kind ?? "no_destination")
      : destinations.some((d) => d.page === "missing" || d.page === "unreachable") ? "broken"
        : destinations.some((d) => d.utm.missing.length || d.utm.mismatched.length || d.utm.none) ? "utm" : "ok";
    return { ...ad, verdict, destinations };
  });
  const order: Record<Verdict, number> = { broken: 0, utm: 1, no_destination: 2, catalog: 3, hosted: 4, ok: 5 };
  rows.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.spend ?? 0) - (a.spend ?? 0) || a.name.localeCompare(b.name));
  const tally = (v: Verdict) => { const of = rows.filter((r) => r.verdict === v); return { ads: of.length, spend: round(of.reduce((s, r) => s + (r.spend ?? 0), 0)) }; };
  const states = [...pages.values()].map((p) => p.state);
  const summary = {
    ads: rows.length,
    broken: tally("broken"), utm: tally("utm"), noDestination: tally("no_destination"), catalog: tally("catalog"), hosted: tally("hosted"), ok: tally("ok"),
    pages: { urls: spendByUrl.size, read: states.length, ok: states.filter((s) => s === "ok").length, missing: states.filter((s) => s === "missing").length, unreachable: states.filter((s) => s === "unreachable").length, slow: states.filter((s) => s === "slow").length },
  };
  const base = {
    platform: args.platform, account_id: args.account_id, period: { since: args.since, until: args.until },
    utmTemplate: { source, params: template },
    summary,
    scope: `Ads${args.platform === "google_ads" ? " and Performance Max asset groups" : ""} that spent from ${args.since} to ${args.until}. Ads without spend in the period are not read. A slow page is not counted as broken. Catalog ads whose destination is the product page from the feed (catalog), and destinations hosted by the platform such as instant pages or app stores (hosted), are listed apart and are not problems.`,
    next: "Changing a destination or its parameters is a separate change, previewed and confirmed by the person; never change one from this result alone.",
  };
  let kept = rows.slice(0, limits.rows);
  const size = (xs: DestinationRow[]) => JSON.stringify({ ...base, rows: xs }).length;
  while (kept.length && size(kept) > limits.chars) kept = kept.slice(0, Math.floor(kept.length * 0.85));
  return { ...base, rows: kept, coverage: { ads: rows.length, shown: kept.length, leftOut: rows.length - kept.length }, warnings: [...new Set(warnings)] };
}

const round = (n: number) => Math.round(n * 100) / 100;
