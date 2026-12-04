import type { ToolCall } from "./creative-performance";
import { CAMPAIGN_STATUSES, GROUP_STATUSES } from "./sources/linkedin_ads/platforms/linkedin/tools";

export const LISTED_PLATFORMS = ["pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "x_ads", "apple_ads", "amazon_ads", "bing_ads", "openai_ads"] as const;
export type ListedPlatform = (typeof LISTED_PLATFORMS)[number];
export type ListLevel = "campaign" | "adset" | "ad";

export type Listed = {
  id: string; name: string; status: string | null;
  campaignId: string | null; campaignName: string | null; adsetId: string | null; adsetName: string | null;
  details?: Record<string, string>;
};
export type ListResult = { supported: true; rows: Listed[]; capped: boolean; warnings: string[] } | { supported: false; message: string };

export const LIST_ROWS = 1000;
const LIST_CALLS = 60;

type Row = Record<string, unknown>;
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? v as Row : {});
const arr = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const GONE = /^(deleted|removed|pending_deletion|archived|canceled|cancelled)$/i;
const unwrap = (p: Row): Row => (p.result && typeof p.result === "object" && !Array.isArray(p.result) ? obj(p.result) : p);

class Budget {
  calls = 0; capped = false;
  constructor(readonly warnings: string[]) {}
  spend() { if (this.calls >= LIST_CALLS) { this.capped = true; return false; } this.calls++; return true; }
}

async function pages(call: ToolCall, budget: Budget, tool: string, args: Row, rowsOf: (p: Row) => Row[], next: (p: Row) => Row | null, have: () => number): Promise<Row[]> {
  const out: Row[] = [];
  let extra: Row = {};
  for (;;) {
    if (have() + out.length >= LIST_ROWS) { budget.capped = true; break; }
    if (!budget.spend()) break;
    const page = unwrap(obj(await call(tool, { ...args, ...extra })));
    out.push(...rowsOf(page));
    const more = next(page);
    if (!more) break;
    extra = more;
  }
  return out;
}

const listed = (r: Partial<Listed> & { id: string; name: string }): Listed => ({
  status: null, campaignId: null, campaignName: null, adsetId: null, adsetName: null, ...r,
});

export class NameLister {
  private cache = new Map<string, Promise<Listed[]>>();
  constructor(private call: ToolCall, private platform: ListedPlatform, private accountId: string) {}

  async list(level: ListLevel, campaignIds?: string[]): Promise<ListResult> {
    const why = unsupported(this.platform, level);
    if (why) return { supported: false, message: why };
    const warnings: string[] = [];
    const budget = new Budget(warnings);
    const all = await this.level(level, budget);
    const rows = campaignIds?.length ? all.filter((r) => (level === "campaign" ? campaignIds.includes(r.id) : r.campaignId !== null && campaignIds.includes(r.campaignId))) : all;
    if (budget.capped) warnings.push(`Only the first ${Math.min(all.length, LIST_ROWS)} ${level === "campaign" ? "campaigns" : level === "adset" ? "ad groups" : "ads"} were read; the rest of the account is not checked.`);
    return { supported: true, rows: rows.slice(0, LIST_ROWS), capped: budget.capped, warnings: [...new Set([...warnings, ...budget.warnings])] };
  }

  private level(level: ListLevel, budget: Budget): Promise<Listed[]> {
    const key = level;
    if (!this.cache.has(key)) this.cache.set(key, READERS[this.platform](this.call, this.accountId, level, budget, (l) => this.level(l, new Budget(budget.warnings))));
    return this.cache.get(key)!;
  }
}

type Reader = (call: ToolCall, account: string, level: ListLevel, budget: Budget, parents: (level: ListLevel) => Promise<Listed[]>) => Promise<Listed[]>;

function unsupported(platform: ListedPlatform, level: ListLevel): string | null {
  if (level !== "ad") return null;
  switch (platform) {
    case "x_ads": return "X promoted posts have no name: the ad is the post itself.";
    case "bing_ads": return "Microsoft Advertising ads have no name.";
    case "apple_ads": return "Apple Ads ads are not listed by the API this connection uses.";
    default: return null;
  }
}

const byId = (rows: Listed[]) => new Map(rows.map((r) => [r.id, r]));
const withParents = async (rows: Listed[], parents: (l: ListLevel) => Promise<Listed[]>, level: ListLevel): Promise<Listed[]> => {
  if (level === "campaign") return rows;
  const campaigns = byId(await parents("campaign"));
  const adsets = level === "ad" ? byId(await parents("adset")) : new Map<string, Listed>();
  return rows.map((r) => {
    const adset = r.adsetId ? adsets.get(r.adsetId) : undefined;
    const campaignId = r.campaignId ?? adset?.campaignId ?? null;
    return { ...r, campaignId, campaignName: r.campaignName ?? (campaignId ? campaigns.get(campaignId)?.name ?? null : null), adsetName: r.adsetName ?? adset?.name ?? null };
  });
};
const keep = (rows: Listed[]) => rows.filter((r) => r.name && !(r.status && GONE.test(r.status)));

const READERS: Record<ListedPlatform, Reader> = {
  async pinterest_ads(call, account, level, budget, parents) {
    const entity = level === "campaign" ? "CAMPAIGN" : level === "adset" ? "AD_GROUP" : "AD";
    const rows = await pages(call, budget, "pinterest_get_account_entities", { adAccountId: account, entity, entityStatuses: ["ACTIVE", "PAUSED"], pageSize: 250 },
      (p) => arr(p.items), (p) => (p.bookmark && p.hasMore !== false ? { bookmark: p.bookmark } : null), () => 0);
    return withParents(keep(rows.map((r) => listed({ id: String(r.id), name: String(r.name ?? ""), status: str(r.status),
      campaignId: str(r.campaign_id), adsetId: level === "ad" ? str(r.ad_group_id) : null }))), parents, level);
  },
  async snapchat_ads(call, account, level, budget, parents) {
    const kind = level === "campaign" ? "campaign" : level === "adset" ? "adsquad" : "ad";
    const rows = await pages(call, budget, `snapchat_get_${kind}s`, { adAccountId: account, limit: 1000 },
      (p) => arr(p[`${kind}s`]).map((w) => obj(w[kind])), (p) => {
        const link = str(obj(p.paging).next_link);
        const cursor = link ? new URL(link).searchParams.get("cursor") : null;
        return cursor ? { cursor } : null;
      }, () => 0);
    return withParents(keep(rows.map((r) => listed({ id: String(r.id), name: String(r.name ?? ""), status: str(r.status),
      campaignId: level === "adset" ? str(r.campaign_id) : null, adsetId: level === "ad" ? str(r.ad_squad_id) : null }))), parents, level);
  },
  async linkedin_ads(call, account, level, budget, parents) {
    const num = (urn: unknown) => { const s = str(urn); return s ? s.split(":").pop()! : null; };
    const live = (statuses: readonly string[]) => statuses.filter((s) => !GONE.test(s));
    if (level === "campaign" || level === "adset") {
      const [tool, items, status] = level === "campaign" ? ["linkedin_get_campaign_groups", "campaignGroups", live(GROUP_STATUSES)] as const : ["linkedin_get_campaigns", "campaigns", live(CAMPAIGN_STATUSES)] as const;
      const rows = await pages(call, budget, tool, { adAccountId: account, status: [...status], pageSize: 100 },
        (p) => arr(p[items]), (p) => (p.nextPageToken ? { pageToken: p.nextPageToken } : null), () => 0);
      return withParents(keep(rows.map((r) => listed({ id: String(num(r.id) ?? r.id), name: String(r.name ?? ""), status: str(r.status),
        campaignId: level === "adset" ? num(r.campaignGroup) : null }))), parents, level);
    }
    const creatives = await pages(call, budget, "linkedin_get_creatives", { adAccountId: account, intendedStatuses: ["ACTIVE", "PAUSED", "DRAFT"], pageSize: 100 },
      (p) => arr(p.creatives), (p) => (p.nextPageToken ? { pageToken: p.nextPageToken } : null), () => 0);
    const named: Listed[] = [];
    for (const c of creatives) {
      if (!budget.spend()) break;
      const entity = obj(unwrap(obj(await call("linkedin_get_entity", { adAccountId: account, kind: "creatives", entityId: String(c.id) }))).entity);
      const name = str(entity.name);
      if (name) named.push(listed({ id: String(num(c.id) ?? c.id), name, status: str(c.intendedStatus), adsetId: num(c.campaign) }));
    }
    if (named.length < creatives.length) budget.warnings.push(`${creatives.length - named.length} LinkedIn creatives have no name or were not read.`);
    return withParents(keep(named), parents, level);
  },
  async reddit_ads(call, account, level, budget, parents) {
    const tool = level === "campaign" ? "reddit_get_campaigns" : level === "adset" ? "reddit_get_ad_groups" : "reddit_get_ads";
    const rows = await pages(call, budget, tool, { adAccountId: account, limit: 100 }, (p) => arr(p.data), (p) => (p.next_cursor ? { cursor: p.next_cursor } : null), () => 0);
    return withParents(keep(rows.map((r) => listed({ id: String(r.id), name: String(r.name ?? ""), status: str(r.effective_status ?? r.configured_status),
      campaignId: str(r.campaign_id), adsetId: level === "ad" ? str(r.ad_group_id) : null }))), parents, level);
  },
  async x_ads(call, account, level, budget, parents) {
    const tool = level === "campaign" ? "x_ads_list_campaigns" : "x_ads_list_line_items";
    const rows = await pages(call, budget, tool, { account_id: account, count: 1000, with_draft: true }, (p) => arr(p.data), (p) => (p.next_cursor ? { cursor: p.next_cursor } : null), () => 0);
    return withParents(keep(rows.filter((r) => r.deleted !== true).map((r) => listed({ id: String(r.id), name: String(r.name ?? ""), status: str(r.entity_status),
      campaignId: level === "adset" ? str(r.campaign_id) : null }))), parents, level);
  },
  async apple_ads(call, account, level, budget, parents) {
    const offsetPages = (tool: string, args: Row, have: () => number) => pages(call, budget, tool, { ...args, limit: 1000 }, (p) => arr(p.result), (p) => {
      const pg = obj(p.pagination), next = Number(pg.offset ?? 0) + arr(p.result).length;
      return arr(p.result).length && next < Number(pg.totalCount ?? 0) ? { offset: next } : null;
    }, have);
    if (level === "campaign") {
      const rows = await offsetPages("apple_ads_get_campaigns", { adAccountId: account }, () => 0);
      return keep(rows.filter((r) => r.deleted !== true).map((r) => listed({ id: String(r.id), name: String(r.name ?? ""), status: str(r.status) })));
    }
    const out: Listed[] = [];
    for (const c of await parents("campaign")) {
      const rows = await offsetPages("apple_ads_get_adgroups", { adAccountId: account, campaignId: c.id }, () => out.length);
      out.push(...rows.filter((r) => r.deleted !== true).map((r) => listed({ id: String(r.id), name: String(r.name ?? ""), status: str(r.status), campaignId: c.id, campaignName: c.name })));
      if (budget.capped) break;
    }
    return keep(out);
  },
  async amazon_ads(call, account, level, budget, parents) {
    const products = level === "ad"
      ? [{ tool: "amazon_ads_get_sb_ads", items: "ads", product: "SPONSORED_BRANDS", sd: false }]
      : [
        { tool: level === "campaign" ? "amazon_ads_get_campaigns" : "amazon_ads_get_ad_groups", items: level === "campaign" ? "campaigns" : "adGroups", product: "SPONSORED_PRODUCTS", sd: false },
        { tool: level === "campaign" ? "amazon_ads_get_sb_campaigns" : "amazon_ads_get_sb_ad_groups", items: level === "campaign" ? "campaigns" : "adGroups", product: "SPONSORED_BRANDS", sd: false },
        { tool: level === "campaign" ? "amazon_ads_get_sd_campaigns" : "amazon_ads_get_sd_ad_groups", items: level === "campaign" ? "campaigns" : "adGroups", product: "SPONSORED_DISPLAY", sd: true },
      ];
    const out: Listed[] = [];
    for (const p of products) {
      try {
        const rows = p.sd
          ? await pages(call, budget, p.tool, { accountId: account, count: 100 }, (b) => arr(b[p.items]), (b) => (b.nextStartIndex !== undefined && b.nextStartIndex !== null && arr(b[p.items]).length ? { startIndex: b.nextStartIndex } : null), () => out.length)
          : await pages(call, budget, p.tool, { accountId: account, maxResults: 100, states: ["ENABLED", "PAUSED"] }, (b) => arr(b[p.items]), (b) => (b.nextToken ? { nextToken: b.nextToken } : null), () => out.length);
        out.push(...rows.filter((r) => !/archived/i.test(String(r.state ?? ""))).map((r) => listed({
          id: String(level === "campaign" ? r.campaignId : level === "adset" ? r.adGroupId : r.adId), name: String(r.name ?? ""), status: str(r.state),
          campaignId: level === "campaign" ? null : str(r.campaignId), adsetId: level === "ad" ? str(r.adGroupId) : null,
          ...(level === "ad" ? {} : { details: { adProduct: p.product } }),
        })));
      } catch (error) {
        budget.warnings.push(`Amazon ${p.product.toLowerCase().replace(/_/g, " ")} could not be read: ${error instanceof Error ? error.message.slice(0, 160) : "no answer"}.`);
      }
    }
    if (level === "ad") budget.warnings.push("Amazon Sponsored Products and Display product ads have no name: only Sponsored Brands ads are checked.");
    return withParents(keep(out), parents, level);
  },
  async bing_ads(call, account, level, budget, parents) {
    if (level === "campaign") {
      const out: Listed[] = [];
      for (const type of ["Search", "Shopping", "Audience", "PerformanceMax", "Hotel", "App"]) {
        if (!budget.spend()) break;
        try {
          const body = unwrap(obj(await call("bing_get_campaigns", { accountId: account, campaignType: type })));
          out.push(...arr(body.Campaigns).map((r) => listed({ id: String(r.Id), name: String(r.Name ?? ""), status: str(r.Status), details: { campaignType: String(r.CampaignType ?? type).split(/[\s,]+/)[0] || type } })));
        } catch { /* An account without this campaign type answers with an error: the others are still read. */ }
      }
      return keep(out);
    }
    const out: Listed[] = [];
    for (const c of await parents("campaign")) {
      if (c.details?.campaignType === "PerformanceMax") continue;
      if (out.length >= LIST_ROWS) { budget.capped = true; break; }
      if (!budget.spend()) break;
      const body = unwrap(obj(await call("bing_get_ad_groups", { accountId: account, campaignId: c.id, campaignType: c.details?.campaignType ?? "Search" })));
      out.push(...arr(body.AdGroups).map((r) => listed({ id: String(r.Id), name: String(r.Name ?? ""), status: str(r.Status), campaignId: c.id, campaignName: c.name,
        details: { campaignType: c.details?.campaignType ?? "Search", campaignId: c.id } })));
    }
    if ((await parents("campaign")).some((c) => c.details?.campaignType === "PerformanceMax")) budget.warnings.push("Performance Max asset groups are not checked: Microsoft Advertising has no rename for them here.");
    return keep(out);
  },
  async openai_ads(call, account, level, budget, parents) {
    const list = (tool: string, args: Row, have: () => number) => pages(call, budget, tool, { adAccountId: account, limit: 500, ...args }, (p) => arr(p.data), (p) => (p.has_more && p.last_id ? { after: p.last_id } : null), have);
    const row = (r: Row, extra: Partial<Listed>) => listed({ id: String(r.id), name: String(r.name ?? ""), status: str(r.status), ...extra });
    if (level === "campaign") return keep((await list("openai_ads_get_campaigns", {}, () => 0)).map((r) => row(r, {})));
    const out: Listed[] = [];
    const owners = await parents(level === "adset" ? "campaign" : "adset");
    for (const p of owners) {
      const rows = level === "adset"
        ? await list("openai_ads_get_ad_groups", { campaignId: p.id }, () => out.length)
        : await list("openai_ads_get_ads", { adGroupId: p.id }, () => out.length);
      out.push(...rows.map((r) => row(r, level === "adset" ? { campaignId: p.id, campaignName: p.name } : { adsetId: p.id, adsetName: p.name, campaignId: p.campaignId, campaignName: p.campaignName })));
      if (budget.capped) break;
    }
    return keep(out);
  },
};
