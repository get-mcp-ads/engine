export const META_ADS_PER_ADSET = 50;
export const RANKINGS = ["cpa", "roas", "ctr", "spend"] as const;
export type Ranking = (typeof RANKINGS)[number];
export type RotationSettings = {
  freeSlots: number;
  lookbackDays: number;
  protectDays: number;
  rankBy: Ranking;
  includeActive: boolean;
};
export const DEFAULT_SETTINGS: RotationSettings = { freeSlots: 10, lookbackDays: 28, protectDays: 14, rankBy: "cpa", includeActive: false };

export type AdFacts = {
  id: string; name: string; status: string; effectiveStatus: string; createdTime?: string;
  spend: number; impressions: number; clicks: number; purchases: number; revenue: number;
};
export type AdSetFacts = { id: string; name: string; campaignId: string; campaignName?: string; status: string; ads: AdFacts[] };
export type Retirement = AdFacts & { tier: "rejected" | "no_delivery" | "paused" | "active"; reason: string; metric: number | null };
export type AdSetRotation = {
  id: string; name: string; campaignId: string; campaignName?: string; ads: number; limit: number; freeAfter: number;
  state: "full" | "near" | "ok"; retire: Retirement[]; protected: number; short: number; shortReason?: string;
};

const DAY = 86_400_000;
const IN_REVIEW = new Set(["PENDING_REVIEW", "IN_PROCESS", "PREAPPROVED", "PENDING_BILLING_INFO"]);
export function metricOf(ad: AdFacts, rankBy: Ranking): number | null {
  if (rankBy === "cpa") return ad.purchases > 0 ? ad.spend / ad.purchases : ad.spend > 0 ? Number.POSITIVE_INFINITY : null;
  if (rankBy === "roas") return ad.spend > 0 ? ad.revenue / ad.spend : null;
  if (rankBy === "ctr") return ad.impressions > 0 ? ad.clicks / ad.impressions : null;
  return ad.spend;
}
function badness(ad: AdFacts, rankBy: Ranking): number {
  const m = metricOf(ad, rankBy);
  if (m === null) return Number.POSITIVE_INFINITY;
  return rankBy === "cpa" ? m : -m;
}
const money = (n: number) => (Math.round(n * 100) / 100).toString();
function reasonOf(ad: AdFacts, tier: Retirement["tier"], s: RotationSettings) {
  const m = metricOf(ad, s.rankBy);
  if (tier === "rejected") return "Rejected by Meta: it cannot deliver.";
  if (tier === "no_delivery") return `Paused, no impression in the last ${s.lookbackDays} days.`;
  const figure = m === null ? "no data" : s.rankBy === "cpa" ? (Number.isFinite(m) ? `CPA ${money(m)}` : `${money(ad.spend)} spent without a purchase`)
    : s.rankBy === "roas" ? `ROAS ${money(m)}` : s.rankBy === "ctr" ? `CTR ${(m * 100).toFixed(2)} %` : `${money(m)} spent`;
  return `${tier === "paused" ? "Paused" : "Still on"}, among the weakest of its ad set over ${s.lookbackDays} days (${figure}).`;
}
const age = (ad: AdFacts, now: number) => (ad.createdTime ? now - Date.parse(ad.createdTime) : Number.POSITIVE_INFINITY);

export function chooseRetirements(sets: AdSetFacts[], settings: RotationSettings, now = Date.now(), limit = META_ADS_PER_ADSET): AdSetRotation[] {
  const keep = Math.max(0, limit - settings.freeSlots);
  return sets.map(set => {
    const need = Math.max(0, set.ads.length - keep);
    const young = (ad: AdFacts) => IN_REVIEW.has(ad.effectiveStatus) || age(ad, now) < settings.protectDays * DAY;
    const tiers: Record<Retirement["tier"], AdFacts[]> = { rejected: [], no_delivery: [], paused: [], active: [] };
    let protectedCount = 0;
    for (const ad of set.ads) {
      if (young(ad)) { protectedCount++; continue; }
      if (ad.effectiveStatus === "DISAPPROVED") tiers.rejected.push(ad);
      else if (ad.status !== "ACTIVE") (ad.impressions > 0 ? tiers.paused : tiers.no_delivery).push(ad);
      else tiers.active.push(ad);
    }
    const oldest = (a: AdFacts, b: AdFacts) => age(b, now) - age(a, now) || a.id.localeCompare(b.id);
    const weakest = (a: AdFacts, b: AdFacts) => badness(b, settings.rankBy) - badness(a, settings.rankBy) || oldest(a, b);
    tiers.rejected.sort(oldest); tiers.no_delivery.sort(oldest); tiers.paused.sort(weakest); tiers.active.sort(weakest);
    const order: Retirement["tier"][] = settings.includeActive ? ["rejected", "no_delivery", "paused", "active"] : ["rejected", "no_delivery", "paused"];
    const retire: Retirement[] = [];
    for (const tier of order) for (const ad of tiers[tier]) if (retire.length < need) retire.push({ ...ad, tier, reason: reasonOf(ad, tier, settings), metric: metricOf(ad, settings.rankBy) });
    const short = need - retire.length;
    const shortReason = !short ? undefined : !settings.includeActive && tiers.active.length ? `${short} more place(s) would mean archiving ads still switched on: ask before including them (include_active).`
      : `${short} more place(s) are held by ads younger than ${settings.protectDays} days or in review.`;
    return {
      id: set.id, name: set.name, campaignId: set.campaignId, ...(set.campaignName ? { campaignName: set.campaignName } : {}),
      ads: set.ads.length, limit, freeAfter: limit - set.ads.length + retire.length,
      state: set.ads.length >= limit ? "full" : need > 0 ? "near" : "ok",
      retire, protected: protectedCount, short, ...(shortReason ? { shortReason } : {}),
    };
  });
}
