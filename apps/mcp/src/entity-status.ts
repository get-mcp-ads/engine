import type { ToolCall } from "./creative-performance";
import { platformImageUrl } from "./creatives";

export type EntityStatus = "active" | "paused" | "archived" | "pending" | "issue";
export type Budget = { amount: number; period: "daily" | "lifetime" | "unlimited"; from: "self" | "campaign"; shared?: boolean };
export type StatusInfo = { status: EntityStatus; raw: string; thumbnail?: string | null; budget?: Budget | null };
type Row = Record<string, unknown>;
type Level = "campaign" | "adset" | "ad";

const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const list = (v: unknown, ...keys: string[]): Row[] => {
  for (const key of keys) { const value = obj(v)[key]; if (Array.isArray(value)) return value.map(obj); }
  return Array.isArray(v) ? v.map(obj) : [];
};

export function normalizeStatus(raw: unknown): EntityStatus | null {
  const s = String(raw ?? "").toUpperCase();
  if (!s) return null;
  if (["ACTIVE", "ENABLED", "ENABLE", "CAMPAIGN_STATUS_ENABLE", "ADGROUP_STATUS_DELIVERY_OK", "AD_STATUS_DELIVERY_OK"].includes(s)) return "active";
  if (/PAUSED|DISABLE|NOT_DELIVER/.test(s)) return "paused";
  if (/ARCHIVED|DELETED|DELETE|REMOVED/.test(s)) return "archived";
  if (/PENDING_REVIEW|IN_PROCESS|PREAPPROVED|LEARNING|AUDIT|REVIEW/.test(s)) return "pending";
  if (/DISAPPROVED|WITH_ISSUES|PENDING_BILLING|REJECT|ERROR/.test(s)) return "issue";
  return null;
}

const info = (raw: unknown): StatusInfo | null => { const status = normalizeStatus(raw); return status ? { status, raw: String(raw) } : null; };

export function tiktokRowStatus(row: Row, level: Level): StatusInfo | null {
  return info(row[level === "campaign" ? "campaign_operation_status" : level === "adset" ? "adgroup_operation_status" : "ad_operation_status"]);
}

const numericIds = (ids: string[]) => [...new Set(ids.filter((id) => /^\d+$/.test(id)))].slice(0, 200);

const amount = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
export function minorFactor(currency: string | null | undefined): number {
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return 100;
  try { return 10 ** (new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2); } catch { return 100; }
}
function metaBudget(row: Row, factor: number, from: Budget["from"]): Budget | null {
  const daily = amount(row.daily_budget), lifetime = amount(row.lifetime_budget);
  if (daily !== null && daily > 0) return { amount: daily / factor, period: "daily", from };
  if (lifetime !== null && lifetime > 0) return { amount: lifetime / factor, period: "lifetime", from };
  return null;
}
function tiktokBudget(row: Row): Budget | null {
  const mode = String(row.budget_mode ?? ""), value = amount(row.budget);
  if (mode === "BUDGET_MODE_INFINITE") return { amount: 0, period: "unlimited", from: "self" };
  if (value === null || value <= 0) return null;
  return { amount: value, period: mode === "BUDGET_MODE_TOTAL" ? "lifetime" : "daily", from: "self" };
}
const put = (out: Map<string, StatusInfo>, id: string, patch: Partial<StatusInfo>) => { const prev = out.get(id); if (prev) out.set(id, { ...prev, ...patch }); else if (patch.status) out.set(id, patch as StatusInfo); };

export async function entityStatuses(call: ToolCall, platform: string, accountId: string, level: Level, ids: string[], parent: { campaignIds?: string[]; adsetIds?: string[] } = {}, options: { currency?: string | null } = {}): Promise<Map<string, StatusInfo>> {
  const out = new Map<string, StatusInfo>();
  if (!ids.length) return out;
  try {
    if (platform === "meta_ads") {
      const factor = minorFactor(options.currency);
      const tool = level === "campaign" ? "meta_get_campaigns" : level === "adset" ? "meta_get_adsets" : "meta_get_ads";
      const args: Row = { adAccountId: accountId, limit: 500 };
      if (level === "adset") args.compact = true;
      if (level === "adset" && parent.campaignIds?.length === 1) args.campaignId = parent.campaignIds[0];
      if (level === "ad" && parent.adsetIds?.length === 1) args.adsetId = parent.adsetIds[0];
      const orphans = new Map<string, string>();
      for (const row of list(await call(tool, args), "data", "campaigns", "adsets", "ads")) {
        const found = info(row.effective_status ?? row.status);
        if (!row.id || !found) continue;
        const id = String(row.id);
        const thumb = level === "ad" ? obj(row.creative).thumbnail_url : null;
        const budget = level === "ad" ? undefined : metaBudget(row, factor, "self");
        out.set(id, { ...found, ...(typeof thumb === "string" && thumb ? { thumbnail: platformImageUrl(thumb) } : {}), ...(level === "ad" ? {} : { budget }) });
        if (level === "adset" && !budget && row.campaign_id) orphans.set(id, String(row.campaign_id));
      }
      const wanted = new Set(ids);
      if ([...orphans.keys()].some((id) => wanted.has(id))) {
        const campaigns = new Map<string, Budget | null>();
        for (const row of list(await call("meta_get_campaigns", { adAccountId: accountId, limit: 500 }), "data", "campaigns")) if (row.id) campaigns.set(String(row.id), metaBudget(row, factor, "campaign"));
        for (const [id, campaignId] of orphans) { const b = campaigns.get(campaignId); if (b) put(out, id, { budget: b }); }
      }
    } else if (platform === "google_ads") {
      const wanted = numericIds(ids);
      if (!wanted.length) return out;
      const queries = level === "campaign" ? [`SELECT campaign.id, campaign.status, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.period FROM campaign WHERE campaign.id IN (${wanted.join(",")})`]
        : level === "adset" ? [`SELECT ad_group.id, ad_group.status FROM ad_group WHERE ad_group.id IN (${wanted.join(",")})`, `SELECT asset_group.id, asset_group.status FROM asset_group WHERE asset_group.id IN (${wanted.join(",")})`]
        : [`SELECT ad_group_ad.ad.id, ad_group_ad.status FROM ad_group_ad WHERE ad_group_ad.ad.id IN (${wanted.join(",")})`];
      for (const query of queries) {
        for (const row of list(await call("google_ads_run_gaql", { customerId: accountId, query }), "data")) {
          const entity = level === "campaign" ? obj(row.campaign) : level === "ad" ? obj(row.adGroupAd) : Object.keys(obj(row.adGroup)).length ? obj(row.adGroup) : obj(row.assetGroup);
          const id = level === "ad" ? obj(entity.ad).id : entity.id;
          const found = info(entity.status);
          if (!id || !found) continue;
          const b = level === "campaign" ? obj(row.campaignBudget) : {};
          const micros = amount(b.amountMicros);
          const budget: Budget | null = level !== "campaign" ? null : micros !== null && micros > 0 && String(b.period ?? "DAILY") === "DAILY"
            ? { amount: micros / 1_000_000, period: "daily", from: "self", shared: b.explicitlyShared === true } : null;
          out.set(String(id), level === "campaign" ? { ...found, budget } : found);
        }
      }
    } else if (platform === "tiktok_ads" && level === "campaign") {
      const payload = obj(await call("tiktok_get_campaigns", { advertiserId: accountId, limit: 1000 }));
      for (const row of list(Array.isArray(payload.list) ? payload : obj(payload.data), "list", "campaigns")) {
        const found = info(row.operation_status ?? row.status);
        if (row.campaign_id && found) out.set(String(row.campaign_id), { ...found, budget: tiktokBudget(row) });
      }
    } else if (platform === "tiktok_ads" && level === "adset") {
      const wanted = numericIds(ids);
      const underCampaign = new Map<string, string>();
      for (let i = 0; i < wanted.length; i += 100) {
        const payload = obj(await call("tiktok_get_adgroups", { advertiserId: accountId, adgroupIds: wanted.slice(i, i + 100), limit: 100 }));
        for (const row of list(Array.isArray(payload.list) ? payload : obj(payload.data), "list", "adgroups")) {
          const found = info(row.operation_status ?? row.status);
          if (!row.adgroup_id || !found) continue;
          const budget = tiktokBudget(row);
          out.set(String(row.adgroup_id), { ...found, budget });
          if (budget?.period === "unlimited" && row.campaign_id) underCampaign.set(String(row.adgroup_id), String(row.campaign_id));
        }
      }
      if (underCampaign.size) {
        const payload = obj(await call("tiktok_get_campaigns", { advertiserId: accountId, limit: 1000 }));
        const campaigns = new Map<string, Budget | null>();
        for (const row of list(Array.isArray(payload.list) ? payload : obj(payload.data), "list", "campaigns")) if (row.campaign_id) campaigns.set(String(row.campaign_id), tiktokBudget(row));
        for (const [id, campaignId] of underCampaign) {
          const b = campaigns.get(campaignId);
          if (b && b.period !== "unlimited") put(out, id, { budget: { ...b, from: "campaign" } });
        }
      }
    }
  } catch {
  }
  return out;
}
