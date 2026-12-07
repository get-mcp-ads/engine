import type { LaunchPlan, Step, Target } from "./schema";
import { fetchable, readPage } from "../media-plan/destinations";

export type UtmLookup = (platform: string, accountId: string) => { clientKey: string; utm: Record<string, string> } | null;

const URL_KEYS = new Set(["link", "website_url", "finalUrls", "final_urls", "landing_page_url", "landing_page_urls", "destination_url", "click_url"]);
const STORE_HOSTS = /(^|\.)(apps\.apple\.com|itunes\.apple\.com|play\.google\.com)$/i;
const MACROS: Record<string, Record<string, string>> = {
  meta_ads: { campaign: "{{campaign.name}}", adset: "{{adset.name}}", ad: "{{ad.name}}" },
  tiktok_ads: { campaign: "__CAMPAIGN_NAME__", adset: "__AID_NAME__", ad: "__CID_NAME__" },
};
const ALIASES: Record<string, string> = { campaign: "campaign", campaignname: "campaign", adset: "adset", adsetname: "adset", adgroup: "adset", ad: "ad", adname: "ad" };
export const DESTINATION_READS = 20;

const encode = (value: string) => encodeURIComponent(value).replace(/%7B/gi, "{").replace(/%7D/gi, "}");

export function renderUtm(platform: string, template: Record<string, string>) {
  const params: [string, string][] = [], skipped: string[] = [];
  for (const [param, value] of Object.entries(template)) {
    let ok = true;
    const rendered = value.replace(/\{([a-zA-Z]+)\}/g, (_, token: string) => {
      const macro = MACROS[platform]?.[ALIASES[token.toLowerCase()] ?? ""];
      if (!macro) ok = false;
      return macro ?? "";
    });
    if (ok) params.push([param, rendered]); else skipped.push(param);
  }
  return { params, skipped };
}

export function withParams(url: string, params: [string, string][]) {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  if (!/^https?:$/.test(u.protocol) || STORE_HOSTS.test(u.hostname)) return url;
  const missing = params.filter(([k]) => !u.searchParams.has(k));
  if (!missing.length) return url;
  const hash = url.indexOf("#");
  const [head, frag] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  const join = head.includes("?") ? (head.endsWith("?") || head.endsWith("&") ? "" : "&") : "?";
  return `${head}${join}${missing.map(([k, v]) => `${encode(k)}=${encode(v)}`).join("&")}${frag}`;
}

const pointer = (parts: (string | number)[]) => parts.map((p) => "/" + String(p).replace(/~/g, "~0").replace(/\//g, "~1")).join("");

function rewrite(node: unknown, apply: (url: string, at: string) => string, found: string[], changed: string[], at: (string | number)[] = []): unknown {
  if (Array.isArray(node)) return node.map((v, i) => rewrite(v, apply, found, changed, [...at, i]));
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (URL_KEYS.has(key) && typeof value === "string" && /^https?:\/\//i.test(value)) { const here = pointer([...at, key]), next = apply(value, here); found.push(next); if (next !== value) changed.push(here); out[key] = next; }
    else if (URL_KEYS.has(key) && Array.isArray(value) && value.every((v) => typeof v === "string")) out[key] = (value as string[]).map((v, i) => { if (!/^https?:\/\//i.test(v)) return v; const here = pointer([...at, key, i]), next = apply(v, here); found.push(next); if (next !== v) changed.push(here); return next; });
    else out[key] = rewrite(value, apply, found, changed, [...at, key]);
  }
  return out;
}

export function withClientUtm(plan: LaunchPlan, lookup: UtmLookup | null, keep: (target: Target, step: Step) => boolean = () => false) {
  const out = structuredClone(plan);
  const notes: string[] = [], urls: string[] = [];
  const bound = new Set((out.requirements?.fields ?? []).map((f) => `${f.targetId}/${f.stepId}${f.path}`)), exact = new Set<string>();
  const provenance = { ...(out.provenance ?? {}) };
  for (const target of out.targets) {
    let saved: ReturnType<UtmLookup> = null;
    try { saved = lookup ? lookup(target.platform, target.accountId) : null; } catch (error) { notes.push(error instanceof Error ? error.message : String(error)); }
    const { params, skipped } = saved ? renderUtm(target.platform, saved.utm) : { params: [], skipped: [] };
    let changed = 0;
    for (const step of target.steps) {
      const found: string[] = [], touched: string[] = [];
      const apply = (url: string, at: string) => {
        if (keep(target, step) || !params.length) return url;
        if (bound.has(`${target.id}/${step.id}${at}`)) { if (withParams(url, params) !== url) exact.add(`${target.id}/${step.id}${at}`); return url; }
        return withParams(url, params);
      };
      step.arguments = rewrite(step.arguments, apply, found, touched) as Step["arguments"];
      urls.push(...found);
      changed += touched.length;
      if (saved) for (const at of touched) provenance[`${target.id}/${step.id}${at}`] = { source: "client_settings", reference: `UTM parameters of ${saved.clientKey}: ${params.map(([k]) => k).join(", ")}`.slice(0, 300) };
    }
    if (saved && changed) notes.push(`${target.platform}: the UTM parameters of ${saved.clientKey} were added to ${changed} destination URL${changed > 1 ? "s" : ""}, without replacing a parameter already there.`);
    if (saved && skipped.length) notes.push(`${target.platform}: ${skipped.join(", ")} not added: the template names a value this platform cannot fill in the URL. Write it in the ad's URL.`);
  }
  if (exact.size) notes.push(`${[...exact].join(", ")}: the client's UTM parameters were not added, because the request requires this exact URL. Add them to the URL in the request if they should be there.`);
  if (Object.keys(provenance).length) out.provenance = provenance;
  return { plan: out, notes, urls: [...new Set(urls)] };
}

export async function destinationNotes(urls: string[], fetchPage: typeof fetch = fetch) {
  const readable = urls.filter(fetchable);
  const chosen = readable.slice(0, DESTINATION_READS);
  const pages = await Promise.all(chosen.map((url) => readPage(url, fetchPage)));
  const notes = chosen.flatMap((url, i) => pages[i].state === "missing"
    ? [`${url.split("?")[0]} answers ${pages[i].status}: the platform will refuse the ad, or send people to a missing page. Correct the destination before approving.`]
    : pages[i].state === "unreachable" ? [`${url.split("?")[0]} does not answer: correct the destination before approving.`] : []);
  if (readable.length > chosen.length) notes.push(`${readable.length - chosen.length} more destination URLs were not read.`);
  return notes;
}
