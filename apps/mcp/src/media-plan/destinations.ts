import type { CampaignPlan } from "./translate";

const MAX_URLS = 40;
const TIMEOUT_MS = 8000;
const MISSING = new Set([404, 410]);

function fetchable(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  const host = u.hostname.toLowerCase();
  return host.includes(".") && !/^[\d.]+$/.test(host) && !host.includes(":") && !/(^|\.)(localhost|local|internal)$/.test(host);
}

const appStoreRetry = (url: string) => { const m = url.match(/^https?:\/\/(?:apps|itunes)\.apple\.com\/app\/(.+)$/); return m ? `https://apps.apple.com/us/app/${m[1]}` : undefined; };

export async function brokenDestinations(campaigns: CampaignPlan[], fetchPage: typeof fetch = fetch): Promise<Map<string, string>> {
  const lines = new Map<string, Set<string>>();
  for (const c of campaigns) for (const s of c.adSets) for (const ad of s.ads) if (ad.url && fetchable(ad.url)) lines.set(ad.url, (lines.get(ad.url) ?? new Set()).add(s.lineId));
  const broken = new Map<string, string>();
  await Promise.all([...lines.keys()].slice(0, MAX_URLS).map(async url => {
    let why: string | undefined;
    try {
      const read = async (u: string) => { const r = await fetchPage(u, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": "Mozilla/5.0 (compatible; GetMCPAdsLinkCheck/1.0)" } }); await r.body?.cancel(); return r; };
      let res = await read(url);
      const retry = MISSING.has(res.status) ? appStoreRetry(url) : undefined;
      if (retry) res = await read(retry);
      if (MISSING.has(res.status)) why = `${url.split("?")[0]} answers ${res.status}: the platforms refuse an ad whose page is missing. Correct this line's destination in the plan.`;
    } catch (e) {
      if ((e as Error)?.name !== "TimeoutError" && (e as Error)?.name !== "AbortError") why = `${url.split("?")[0]} does not answer (${(e as Error)?.message ?? "no response"}): the platforms refuse an ad whose page cannot be reached. Correct this line's destination in the plan.`;
    }
    if (why) for (const id of lines.get(url)!) broken.set(id, why);
  }));
  return broken;
}
