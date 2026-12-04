import { z } from "zod";
import { brandMatcher, brandTokens, foldBrand, singular, tokenPattern, type BrandMatcher } from "./brand-match";

export const BRAND_TERMS_TOOL = "detect_brand_terms";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
export const brandTermsArgs = z.object({
  site_url: z.string().min(1).max(200).optional(),
  google_ads_account_id: z.string().min(1).max(100).optional(),
  since: isoDate.optional(),
  until: isoDate.optional(),
  names: z.array(z.string().trim().min(2).max(80)).max(5).optional(),
}).strict();
export type BrandTermsArgs = z.infer<typeof brandTermsArgs>;

export const BRAND_TERMS_DEFINITION = {
  name: BRAND_TERMS_TOOL,
  description:
    "Detects the advertiser's own brand search terms: from the Search Console property (its domain name, " +
    "the queries carrying it, their real variants and misspellings) and Google Ads when connected (brand campaigns, keywords, search terms). " +
    "Picks the workspace's Search Console site and Google Ads account when not given. Never takes the brands the client sells or product words. " +
    "Answers brand_terms ready to reuse, each candidate with its evidence and confidence, what was left out and why, and a hand-over line. Read-only.",
  inputSchema: {
    type: "object",
    properties: {
      site_url: { type: "string", description: "Search Console site from list_accounts; omit it to use the workspace's own." },
      google_ads_account_id: { type: "string", description: "Google Ads account from list_accounts; omit it to use the workspace's own, or none to skip paid search." },
      since: { type: "string", description: "First day read, YYYY-MM-DD (default: 90 days ending 3 days ago)." },
      until: { type: "string", description: "Last day read, YYYY-MM-DD." },
      names: { type: "array", items: { type: "string" }, maxItems: 5, description: "Brand names the person already gave; checked against the searches like the others." },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

export const CANDIDATE_COLUMNS = ["term", "kind", "confidence", "use", "covered_by", "found_in", "organic_impressions", "organic_clicks", "organic_ctr",
  "organic_position", "brand_share", "alone_impressions", "alone_ctr", "paid_impressions", "paid_clicks", "paid_cost", "brand_keyword", "examples"];
export const EXCLUDED_COLUMNS = ["term", "reason", "organic_impressions", "organic_clicks", "paid_impressions", "paid_clicks", "campaign"];

type Payload = Record<string, unknown>;
type Call = (tool: string, args: Payload) => Promise<Payload>;
type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;

const list = (payload: Payload, key: string) => {
  const inner = (payload.result ?? payload) as Payload;
  const value = inner[key] ?? payload[key];
  return Array.isArray(value) ? (value as Payload[]) : [];
};
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const ratio = (a: number | null, b: number | null) => (a === null || b === null || b <= 0 ? null : Math.round((a / b) * 10000) / 10000);
const round = (v: number | null, d = 2) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const compact = (text: string) => foldBrand(text).replace(/ /g, "");

const STOP = new Set("a an and at by for from in my of on or s the to with your our".split(" "));
const GENERIC = new Set((
  "bag handbag purse backpack wallet shoe sneaker trainer boot sandal heel loafer dress coat jacket parka sweater jumper hoodie sweatshirt jean jeans " +
  "trouser pant skirt shirt blouse tshirt tee top pajama pyjama lingerie underwear bra swimsuit swimwear short suit tie belt scarf hat cap glove " +
  "sunglass glasses watch jewelry jewellery ring necklace bracelet earring perfume fragrance cologne makeup lipstick mascara nail polish skincare cream " +
  "beauty cosmetic suitcase luggage toy gift present christmas xmas decor decoration home furniture linen bedding kitchen tableware grocery gourmet " +
  "chocolate wine champagne coffee men women woman man kid kids child children baby boy girl fashion luxury sale sales promo promotion discount black " +
  "friday outlet clearance cheap price prices buy order delivery shipping return returns card store stores shop shopping mall center centre gallery " +
  "online official website site near me opening hour hours address contact map parking restaurant rooftop new collection london paris new york"
).split(" ").map(singular));
const isGeneric = (token: string) => STOP.has(token) || GENERIC.has(singular(token));
const ACCOUNT_WORDS = new Set(("fr france uk us usa de es it be ch eu int intl global search sea ads google adwords account mcc shopping pmax " +
  "ecom ecommerce online site web eshop brand client test new old official sem ppc paid display youtube").split(" "));

const BRAND_WORDS = new Set(["brand", "brands", "branded", "branding", "brd", "brnd", "trademark"]);
const NOT_BRAND = /(?:^| )(?:non ?brand(?:ed)?|nonbrand|no ?brand|generic|generics|competitors?|competition|conquest|nb)(?: |$)/;

function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      best = Math.min(best, d[i][j]);
    }
    if (best > limit) return limit + 1;
  }
  return d[a.length][b.length];
}
const allowedEdits = (letters: number) => (letters < 6 ? 0 : letters <= 9 ? 1 : 2);
function similarity(a: string, b: string) {
  const x = compact(a), y = compact(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))) return 0.9;
  const longest = Math.max(x.length, y.length);
  return Math.max(0, 1 - distance(x, y, longest) / longest);
}

export function siteLabel(siteUrl: string): string {
  let host = siteUrl.replace(/^sc-domain:/, "");
  try { if (/^https?:\/\//.test(host)) host = new URL(host).hostname; } catch { }
  const labels = host.toLowerCase().split(".").filter((l) => l && l !== "www" && l !== "m");
  const twoLevel = labels.length >= 3 && /^(co|com|net|org|ac|gov|gouv)$/.test(labels[labels.length - 2]);
  const kept = labels.slice(0, labels.length - (labels.length >= 2 ? (twoLevel ? 2 : 1) : 0));
  return kept[kept.length - 1] ?? host;
}
function accountNames(raw: string): string[] {
  return raw.split(/\s+[-–—|:/]\s+|[|_/()[\]]/).map((part) => brandTokens(part).filter((t) => !ACCOUNT_WORDS.has(t)).join(" ")).filter((n) => n.replace(/ /g, "").length >= 3);
}

type Source = "domain" | "workspace" | "ads_account" | "names";
type Name = { text: string; tokens: string[]; compact: string; source: Source };
type Query = { query: string; tokens: string[]; source: "organic" | "paid"; clicks: number; impressions: number; position: number | null; cost: number | null; campaigns: string[] };
const KIND_RANK = { name: 0, spacing: 1, plural: 2, order: 3, misspelling: 4 } as const;
type Kind = keyof typeof KIND_RANK;
type Hit = { text: string; kind: Kind };

function toName(text: string, source: Source): Name {
  const tokens = brandTokens(text);
  return { text: tokens.join(" "), tokens, compact: tokens.join(""), source };
}

function locate(tokens: string[], name: Name): Hit | null {
  const edits = allowedEdits(name.compact.length), plain = name.tokens.map(singular), slack = Math.max(edits, name.tokens.length);
  let best: (Hit & { len: number }) | null = null;
  for (let len = Math.min(name.tokens.length + 1, tokens.length); len >= 1; len--) {
    for (let i = 0; i + len <= tokens.length; i++) {
      const w = tokens.slice(i, i + len), wc = w.join("");
      if (Math.abs(wc.length - name.compact.length) > slack) continue;
      let kind: Kind | null = null;
      if (wc === name.compact) kind = w.join(" ") === name.text ? "name" : "spacing";
      else if (w.map(singular).join("") === plain.join("")) kind = "plural";
      else if (len >= 2 && len === name.tokens.length && [...w.map(singular)].sort().join(" ") === [...plain].sort().join(" ")) kind = "order";
      else if (edits && wc[0] === name.compact[0] && !w.every(isGeneric) && distance(wc, name.compact, edits) <= edits) kind = "misspelling";
      if (kind && (!best || KIND_RANK[kind] < KIND_RANK[best.kind] || (kind === best.kind && len > best.len))) best = { text: w.join(" "), kind, len };
    }
  }
  return best && { text: best.text, kind: best.kind };
}

function spellOut(label: string, queries: Query[]): string {
  const target = compact(label), weight = new Map<string, number>();
  for (const q of queries) {
    for (let len = 1; len <= Math.min(4, q.tokens.length); len++) {
      for (let i = 0; i + len <= q.tokens.length; i++) {
        const w = q.tokens.slice(i, i + len);
        if (w.join("") === target) weight.set(w.join(" "), (weight.get(w.join(" ")) ?? 0) + q.impressions + 1);
      }
    }
  }
  return [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? foldBrand(label);
}

type Stat = { clicks: number; impressions: number; posWeighted: number; posImpressions: number };
const stat = (): Stat => ({ clicks: 0, impressions: 0, posWeighted: 0, posImpressions: 0 });
function addTo(s: Stat, q: Query) {
  s.clicks += q.clicks; s.impressions += q.impressions;
  if (q.position !== null) { s.posWeighted += q.position * q.impressions; s.posImpressions += q.impressions; }
}
const position = (s: Stat) => (s.posImpressions > 0 ? round(s.posWeighted / s.posImpressions) : null);

type Candidate = {
  term: string; kind: Kind | "partial" | "campaign_keyword"; name: Name; foundIn: Set<string>;
  organic: Stat | null; alone: Stat | null; paid: (Stat & { cost: number }) | null; keyword: Set<string>;
  examples: { query: string; impressions: number }[]; display: { text: string; impressions: number } | null;
  confidence?: "high" | "medium" | "low"; use?: boolean; coveredBy?: string | null;
};

type Inventory = { search_console: { id: string; name: string }[]; google_ads: { id: string; name: string; currency?: string }[] };
async function inventory(call: Call): Promise<Inventory | null> {
  try {
    const out = await call("list_accounts", {});
    const connections = list(out, "connections");
    const accounts = (platform: string) => connections.filter((c) => c.platform === platform)
      .flatMap((c) => (Array.isArray(c.accounts) ? c.accounts as Payload[] : []))
      .map((a) => ({ id: String(a.id), name: String(a.name ?? a.id), ...(typeof a.currency === "string" ? { currency: a.currency } : {}) }));
    return { search_console: accounts("search_console"), google_ads: accounts("google_ads") };
  } catch {
    return null;
  }
}

function pick<T extends { id: string; name: string }>(accounts: T[], refs: string[], label: (a: T) => string[], bonus: (a: T) => number = () => 0) {
  if (!accounts.length) return null;
  if (accounts.length === 1) return { account: accounts[0], reason: "the only one in the workspace", ambiguous: false, alternatives: [] as string[] };
  const scored = accounts.map((a) => ({ a, score: Math.max(0, ...refs.flatMap((r) => label(a).map((l) => similarity(l, r)))) + bonus(a) }))
    .sort((x, y) => y.score - x.score);
  const [first, second] = scored;
  const ambiguous = first.score < 0.6 || second.score >= first.score - 0.01;
  return { account: first.a, reason: ambiguous ? "no name in the workspace singles one out: the first of equally likely ones" : "its name matches the brand",
    ambiguous, alternatives: scored.slice(1).map((s) => s.a.id) };
}

async function readOrganic(call: Call, siteUrl: string, since: string, until: string, regex?: string): Promise<Query[]> {
  const report = await call("gsc_query_search_analytics", { siteUrl, dimensions: ["query"], metrics: ["clicks", "impressions", "position"],
    ...(regex ? { filters: [{ field: "query", operator: "includingRegex", value: regex }] } : {}),
    dateRange: { startDate: since, endDate: until }, orderBy: "impressions", limit: 5000 });
  return list(report, "data").map((r) => {
    const query = String(r.query ?? "");
    return { query, tokens: brandTokens(query), source: "organic" as const, clicks: num(r.clicks) ?? 0, impressions: num(r.impressions) ?? 0, position: num(r.position), cost: null, campaigns: [] };
  }).filter((q) => q.tokens.length);
}

type Campaign = { id: string; name: string; channel: string; impressions: number };
type Keyword = { campaign: string; text: string; matchType: string; impressions: number; clicks: number };
async function readPaid(call: Call, customerId: string, since: string, until: string) {
  const during = `segments.date BETWEEN '${since}' AND '${until}'`;
  const campaigns: Campaign[] = list(await call("google_ads_run_gaql", { customerId, query:
    `SELECT campaign.id, campaign.name, campaign.advertising_channel_type, metrics.impressions FROM campaign WHERE ${during} AND metrics.impressions > 0 ` +
    "ORDER BY metrics.impressions DESC LIMIT 500" }), "data").map((r) => {
    const c = (r.campaign ?? {}) as Payload;
    return { id: String(c.id ?? ""), name: String(c.name ?? ""), channel: String(c.advertisingChannelType ?? ""), impressions: num(((r.metrics ?? {}) as Payload).impressions) ?? 0 };
  }).filter((c) => c.id);
  const terms = new Map<string, Query>();
  for (const r of list(await call("google_ads_run_gaql", { customerId, query:
    `SELECT campaign.id, search_term_view.search_term, metrics.impressions, metrics.clicks, metrics.cost_micros FROM search_term_view WHERE ${during} ` +
    "ORDER BY metrics.impressions DESC LIMIT 2000" }), "data")) {
    const term = String(((r.searchTermView ?? {}) as Payload).searchTerm ?? "").trim(), m = (r.metrics ?? {}) as Payload, campaign = String(((r.campaign ?? {}) as Payload).id ?? "");
    if (!term) continue;
    const key = foldBrand(term), seen = terms.get(key) ?? { query: term, tokens: brandTokens(term), source: "paid" as const, clicks: 0, impressions: 0, position: null, cost: 0, campaigns: [] };
    seen.clicks += num(m.clicks) ?? 0; seen.impressions += num(m.impressions) ?? 0; seen.cost = (seen.cost ?? 0) + (num(m.costMicros) ?? 0) / 1e6;
    if (campaign && !seen.campaigns.includes(campaign)) seen.campaigns.push(campaign);
    terms.set(key, seen);
  }
  return { campaigns, terms: [...terms.values()].filter((t) => t.tokens.length) };
}
async function readKeywords(call: Call, customerId: string, since: string, until: string, ids: string[]): Promise<Keyword[]> {
  const safe = ids.filter((id) => /^\d+$/.test(id)).slice(0, 50);
  if (!safe.length) return [];
  return list(await call("google_ads_run_gaql", { customerId, query:
    "SELECT campaign.id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, metrics.impressions, metrics.clicks FROM keyword_view " +
    `WHERE segments.date BETWEEN '${since}' AND '${until}' AND campaign.id IN (${safe.join(", ")}) AND ad_group_criterion.status = 'ENABLED' ` +
    "ORDER BY metrics.impressions DESC LIMIT 1000" }), "data").map((r) => {
    const k = (((r.adGroupCriterion ?? {}) as Payload).keyword ?? {}) as Payload, m = (r.metrics ?? {}) as Payload;
    return { campaign: String(((r.campaign ?? {}) as Payload).id ?? ""), text: String(k.text ?? "").trim(), matchType: String(k.matchType ?? ""), impressions: num(m.impressions) ?? 0, clicks: num(m.clicks) ?? 0 };
  }).filter((k) => k.text);
}

const isBrandCampaign = (name: string) => {
  const folded = foldBrand(name);
  return !NOT_BRAND.test(folded) && folded.split(" ").some((t) => BRAND_WORDS.has(t));
};

export type BrandTermsContext = { workspaceName?: string | null; now?: Date };

export async function detectBrandTerms(args: BrandTermsArgs, call: Call, context: BrandTermsContext = {}) {
  const now = context.now ?? new Date();
  const until = args.until ?? ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 3)));
  const since = args.since ?? ymd(new Date(Date.parse(`${until}T00:00:00Z`) - 89 * 86_400_000));
  if (since > until) throw new Error("since comes after until.");
  const notes: string[] = [];
  const workspaceName = context.workspaceName?.trim() || null;

  const owned = (!args.site_url || !args.google_ads_account_id) ? await inventory(call) : null;
  if ((!args.site_url || !args.google_ads_account_id) && !owned) notes.push("The workspace's accounts could not be listed: pass site_url and google_ads_account_id.");
  const refsBefore = [workspaceName, ...(args.names ?? [])].filter((r): r is string => !!r);
  const sitePick = args.site_url
    ? { account: { id: args.site_url, name: args.site_url.replace(/^sc-domain:/, "") }, reason: "given", ambiguous: false, alternatives: [] as string[] }
    : pick(owned?.search_console ?? [], refsBefore.length ? refsBefore : (owned?.google_ads ?? []).flatMap((a) => accountNames(a.name)), (a) => [siteLabel(a.id)],
      (a) => (a.id.startsWith("sc-domain:") ? 0.05 : /^https:\/\/www\.[^/]+\/$/.test(a.id) ? 0.02 : 0));
  if (sitePick && !args.site_url) {
    const same = (owned?.search_console ?? []).filter((s) => siteLabel(s.id) === siteLabel(sitePick.account.id));
    if (sitePick.ambiguous && same.length === (owned?.search_console ?? []).length) Object.assign(sitePick, { ambiguous: false, reason: "the domain property of the workspace's only site" });
  }
  const site = sitePick?.account.id ?? null;
  const label = site ? siteLabel(site) : null;
  const skipPaid = args.google_ads_account_id?.toLowerCase() === "none";
  type AdsAccount = { id: string; name: string; currency?: string };
  const adsPick: { account: AdsAccount; reason: string; ambiguous: boolean; alternatives: string[] } | null = skipPaid ? null : args.google_ads_account_id
    ? { account: owned?.google_ads.find((a) => a.id === args.google_ads_account_id) ?? { id: args.google_ads_account_id, name: args.google_ads_account_id }, reason: "given", ambiguous: false, alternatives: [] }
    : pick(owned?.google_ads ?? [], [label, ...refsBefore].filter((r): r is string => !!r), (a) => accountNames(a.name).length ? accountNames(a.name) : [a.name]);
  if (!site && !adsPick) throw new Error("No Search Console site nor Google Ads account to read: connect Search Console for this client, or pass site_url.");

  let queries: Query[] = [];
  let siteSample = 0;
  if (site) {
    const top = await readOrganic(call, site, since, until);
    siteSample = top.reduce((s, q) => s + q.impressions, 0);
    const spelled = label ? spellOut(label, top) : null;
    const words = [...new Set([...(spelled ? brandTokens(spelled) : []), ...refsBefore.flatMap(brandTokens)])].filter((t) => t.length >= 4 && !isGeneric(t));
    const loose = words.length ? `(?i).*(?:${words.map(tokenPattern).join("|")}).*` : null;
    const more = loose ? await readOrganic(call, site, since, until, loose) : [];
    const seen = new Map(top.map((q) => [q.query, q]));
    for (const q of more) if (!seen.has(q.query)) seen.set(q.query, q);
    queries = [...seen.values()];
  }
  let paid: Awaited<ReturnType<typeof readPaid>> | null = null;
  if (adsPick) {
    try { paid = await readPaid(call, adsPick.account.id, since, until); }
    catch (error) { notes.push(`Google Ads could not be read (${error instanceof Error ? error.message.slice(0, 160) : "error"}): paid evidence left out.`); }
  }
  const searches = [...queries, ...(paid?.terms ?? [])];

  const seeds: Name[] = [];
  const addSeed = (text: string, source: Source) => {
    const n = toName(text, source);
    if (n.compact.length >= 3 && !n.tokens.every(isGeneric) && !seeds.some((s) => s.compact === n.compact)) seeds.push(n);
  };
  if (label) addSeed(spellOut(label, searches), "domain");
  if (workspaceName) for (const n of accountNames(workspaceName)) addSeed(n, "workspace");
  if (adsPick && adsPick.account.name !== adsPick.account.id) for (const n of accountNames(String(adsPick.account.name))) addSeed(n, "ads_account");
  for (const n of args.names ?? []) addSeed(n, "names");
  const found = new Map<string, Candidate>();
  const cache = new Map<string, BrandMatcher>();
  const matcherOf = (t: string) => { if (!cache.has(t)) cache.set(t, brandMatcher([t])); return cache.get(t)!; };
  const evidence = (name: Name) => {
    let impressions = 0, alone = 0, aloneClicks = 0, best: number | null = null;
    for (const q of searches) {
      if (!locate(q.tokens, name)) continue;
      impressions += q.impressions;
      if (q.source === "organic" && matcherOf(name.text).segment(q.query) === "pure") { alone += q.impressions; aloneClicks += q.clicks; if (q.position !== null) best = Math.min(best ?? q.position, q.position); }
    }
    return { impressions, navigational: alone > 0 && aloneClicks / alone >= 0.2 && (best ?? 99) <= 3 };
  };
  const domainName = seeds.find((s) => s.source === "domain") ?? null;
  const names = seeds.filter((s) => {
    const e = evidence(s);
    if (s.source === "domain" || s.source === "names") return e.impressions > 0 || !queries.length;
    return e.impressions > 0 && ((domainName && similarity(s.text, domainName.text) >= 0.8) || e.navigational || !domainName);
  }).filter((s, _, all) => !all.some((o) => o !== s && o.compact.length > s.compact.length && o.compact.includes(s.compact)));
  if (!names.length) {
    notes.push(label ? `No search for the site's name (${label}) in the period: the property may not be the brand's, or the brand gets no searches.` : "No brand name to anchor the search.");
  }

  const take = (key: string, init: () => Candidate) => { if (!found.has(key)) found.set(key, init()); return found.get(key)!; };
  const blank = (term: string, kind: Candidate["kind"], name: Name): Candidate =>
    ({ term, kind, name, foundIn: new Set(), organic: null, alone: null, paid: null, keyword: new Set(), examples: [], display: null });
  const record = (c: Candidate, q: Query) => {
    if (q.source === "organic") {
      c.organic ??= stat(); addTo(c.organic, q); c.foundIn.add("search_console");
      if (matcherOf(c.term).segment(q.query) === "pure") {
        c.alone ??= stat(); addTo(c.alone, q);
        if (!c.display || q.impressions > c.display.impressions) c.display = { text: q.query.trim().toLowerCase().replace(/\s+/g, " "), impressions: q.impressions };
      }
      c.examples.push({ query: q.query, impressions: q.impressions });
    } else {
      c.paid ??= { ...stat(), cost: 0 }; addTo(c.paid, q); c.paid.cost += q.cost ?? 0; c.foundIn.add("google_ads_search_terms");
    }
  };
  const claimed = new Set<Query>();
  for (const name of names) {
    take(name.text, () => blank(name.text, "name", name)).foundIn.add(name.source);
    for (const q of searches) {
      const hit = locate(q.tokens, name);
      if (!hit) continue;
      claimed.add(q);
      record(take(hit.text, () => blank(hit.text, hit.kind, name)), q);
    }
  }
  const generic: Row[] = [];
  for (const name of names.filter((n) => n.tokens.length >= 2)) {
    for (const word of [...new Set(name.tokens)].filter((t) => t.length >= 4 && !STOP.has(t))) {
      const bucket = blank(word, "partial", name);
      for (const q of searches) if (!claimed.has(q) && q.tokens.some((t) => singular(t) === singular(word))) record(bucket, q);
      if (!bucket.organic && !bucket.paid) continue;
      if (isGeneric(word)) {
        generic.push({ term: word, reason: "generic_word", organic_impressions: bucket.organic?.impressions ?? null, organic_clicks: bucket.organic?.clicks ?? null,
          paid_impressions: bucket.paid?.impressions ?? null, paid_clicks: bucket.paid?.clicks ?? null, campaign: null });
      } else if (!found.has(word)) found.set(word, bucket);
    }
  }

  const nameMatcher = names.length ? brandMatcher(names.map((n) => n.text)) : null;
  const ownName = (text: string) => names.some((n) => locate(brandTokens(text), n) !== null) || !!nameMatcher?.matches(text);
  const searchCampaigns = (paid?.campaigns ?? []).filter((c) => !c.channel || c.channel === "SEARCH");
  const brandNamed = searchCampaigns.filter((c) => isBrandCampaign(c.name) || (nameMatcher?.matches(c.name) && !NOT_BRAND.test(foldBrand(c.name))));
  let keywords: Keyword[] = [];
  if (adsPick && paid && brandNamed.length) {
    try { keywords = await readKeywords(call, adsPick.account.id, since, until, brandNamed.map((c) => c.id)); }
    catch (error) { notes.push(`Google Ads keywords could not be read (${error instanceof Error ? error.message.slice(0, 160) : "error"}).`); }
  }
  const ownCampaigns = new Set<string>(), otherCampaigns = new Set<string>();
  for (const c of brandNamed) {
    const rows = keywords.filter((k) => k.campaign === c.id);
    const basis = rows.length ? rows.map((k) => ({ text: k.text, impressions: k.impressions })) : (paid?.terms ?? []).filter((t) => t.campaigns.includes(c.id)).map((t) => ({ text: t.query, impressions: t.impressions }));
    const total = basis.reduce((s, b) => s + b.impressions, 0), own = basis.filter((b) => ownName(b.text)).reduce((s, b) => s + b.impressions, 0);
    if (nameMatcher?.matches(c.name) || (total > 0 && own / total >= 0.5) || (!total && isBrandCampaign(c.name) && basis.some((b) => ownName(b.text)))) ownCampaigns.add(c.id);
    else otherCampaigns.add(c.id);
  }
  const campaignName = (id: string) => (paid?.campaigns ?? []).find((c) => c.id === id)?.name ?? id;
  const sold: Row[] = [];
  for (const k of keywords) {
    const hit = names.map((n) => locate(brandTokens(k.text), n)).find(Boolean);
    if (hit) {
      const c = take(hit.text, () => blank(hit.text, hit.kind, names.find((n) => locate(brandTokens(k.text), n))!));
      c.keyword.add(k.matchType || "KEYWORD"); c.foundIn.add("brand_campaign_keyword");
    } else if (otherCampaigns.has(k.campaign)) {
      sold.push({ term: foldBrand(k.text), reason: "sold_brand", organic_impressions: null, organic_clicks: null, paid_impressions: k.impressions, paid_clicks: k.clicks, campaign: campaignName(k.campaign) });
    } else if (ownCampaigns.has(k.campaign) && !found.has(foldBrand(k.text))) {
      const c = blank(foldBrand(k.text), "campaign_keyword", names[0] ?? toName(k.text, "names"));
      c.keyword.add(k.matchType || "KEYWORD"); c.foundIn.add("brand_campaign_keyword");
      c.paid = { ...stat(), impressions: k.impressions, clicks: k.clicks, cost: 0 };
      found.set(c.term, c);
    }
  }

  const organicTotal = [...found.values()].filter((c) => c.kind !== "partial" && c.kind !== "campaign_keyword").reduce((s, c) => s + (c.organic?.impressions ?? 0), 0);
  const paidOwn = (c: Candidate) => c.keyword.size > 0 || (paid?.terms ?? []).some((t) => ownCampaigns.size && t.campaigns.some((id) => ownCampaigns.has(id)) && locate(t.tokens, c.name)?.text === c.term);
  for (const c of found.values()) {
    const impressions = (c.organic?.impressions ?? 0) + (c.paid?.impressions ?? 0);
    if (c.kind === "name" || c.kind === "spacing" || c.kind === "plural" || c.kind === "order") { c.confidence = "high"; c.use = true; }
    else if (c.kind === "misspelling") {
      const pos = c.organic ? position(c.organic) : null;
      const strong = paidOwn(c) || (impressions >= Math.max(20, organicTotal * 0.001) && (pos === null || pos <= 5));
      c.confidence = strong ? "medium" : "low"; c.use = strong;
    } else if (c.kind === "partial") {
      const a = c.alone, pos = a ? position(a) : null;
      const navigational = !!a && a.impressions > 0 && a.clicks / a.impressions >= 0.3 && (pos ?? 99) <= 2 && a.impressions >= organicTotal * 0.01;
      const mostlyOurs = !!c.organic && c.organic.impressions > 0 && c.organic.clicks / c.organic.impressions >= 0.3;
      c.confidence = navigational ? "medium" : "low"; c.use = navigational && mostlyOurs;
    } else { c.confidence = "low"; c.use = false; }
  }
  const ranked = [...found.values()].sort((a, b) => (a.kind === "name" ? 0 : 1) - (b.kind === "name" ? 0 : 1) ||
    ((b.organic?.impressions ?? 0) + (b.paid?.impressions ?? 0)) - ((a.organic?.impressions ?? 0) + (a.paid?.impressions ?? 0)));
  const terms: string[] = [];
  for (const c of ranked.filter((x) => x.use)) {
    const display = c.display && foldBrand(c.display.text) === c.term ? c.display.text : c.term;
    const covering = terms.find((t) => matcherOf(t).segment(c.term) === "pure");
    c.coveredBy = covering ?? null;
    if (!covering && terms.length < 20) terms.push(display);
  }
  let matcher: BrandMatcher | null = null;
  while (terms.length && !matcher) { try { matcher = brandMatcher(terms); } catch { terms.pop(); } }

  const left: Row[] = [];
  const topOrganic = queries.filter((q) => !matcher?.matches(q.query)).sort((a, b) => b.impressions - a.impressions);
  for (const q of topOrganic) {
    if (left.length >= 12) break;
    if (found.has(foldBrand(q.query)) || generic.some((g) => g.term === foldBrand(q.query))) continue;
    const sells = sold.some((s) => ` ${foldBrand(q.query)} `.includes(` ${s.term} `));
    left.push({ term: q.query, reason: sells ? "sold_brand" : q.tokens.every(isGeneric) ? "generic_words" : "not_own_brand",
      organic_impressions: q.impressions, organic_clicks: q.clicks, paid_impressions: null, paid_clicks: null, campaign: null });
  }
  const excluded = [...left, ...generic, ...sold.sort((a, b) => Number(b.paid_impressions) - Number(a.paid_impressions)).slice(0, 10)];

  const rows: Row[] = ranked.map((c) => ({
    term: c.term, kind: c.kind, confidence: c.confidence ?? "low", use: !!c.use, covered_by: c.coveredBy ?? null, found_in: [...c.foundIn].join(","),
    organic_impressions: c.organic?.impressions ?? null, organic_clicks: c.organic?.clicks ?? null, organic_ctr: c.organic ? ratio(c.organic.clicks, c.organic.impressions) : null,
    organic_position: c.organic ? position(c.organic) : null, brand_share: c.organic && c.kind !== "partial" && c.kind !== "campaign_keyword" ? ratio(c.organic.impressions, organicTotal) : null,
    alone_impressions: c.alone?.impressions ?? null, alone_ctr: c.alone ? ratio(c.alone.clicks, c.alone.impressions) : null,
    paid_impressions: c.paid?.impressions ?? null, paid_clicks: c.paid?.clicks ?? null, paid_cost: c.paid ? round(c.paid.cost) : null,
    brand_keyword: c.keyword.size ? [...c.keyword].join(",") : null,
    examples: c.examples.sort((a, b) => b.impressions - a.impressions).slice(0, 3).map((e) => e.query).join(" | ") || null,
  }));

  const split = { pure: { impressions: 0, clicks: 0 }, modifier: { impressions: 0, clicks: 0 } };
  const top = { pure: [] as Query[], modifier: [] as Query[] };
  for (const q of queries) {
    const seg = matcher?.segment(q.query);
    if (!seg) continue;
    split[seg].impressions += q.impressions; split[seg].clicks += q.clicks; top[seg].push(q);
  }
  const brandImpressions = split.pure.impressions + split.modifier.impressions;
  const preview = site ? {
    brand_impressions: brandImpressions, brand_clicks: split.pure.clicks + split.modifier.clicks,
    brand_share_of_queries_read: ratio(brandImpressions, siteSample),
    alone: { impressions: split.pure.impressions, clicks: split.pure.clicks, ctr: ratio(split.pure.clicks, split.pure.impressions), share: ratio(split.pure.impressions, brandImpressions),
      top: top.pure.sort((a, b) => b.impressions - a.impressions).slice(0, 5).map((q) => q.query) },
    with_other_words: { impressions: split.modifier.impressions, clicks: split.modifier.clicks, ctr: ratio(split.modifier.clicks, split.modifier.impressions), share: ratio(split.modifier.impressions, brandImpressions),
      top: top.modifier.sort((a, b) => b.impressions - a.impressions).slice(0, 5).map((q) => q.query) },
    note: "On the queries Search Console lists (anonymised and rare queries are not listed).",
  } : null;

  const accounts = {
    search_console: sitePick ? { account_id: sitePick.account.id, name: sitePick.account.name, reason: sitePick.reason, ambiguous: sitePick.ambiguous, alternatives: sitePick.alternatives } : null,
    google_ads: adsPick ? { account_id: adsPick.account.id, name: adsPick.account.name, reason: adsPick.reason, ambiguous: adsPick.ambiguous, alternatives: adsPick.alternatives, read: !!paid } : null,
  };
  if (sitePick?.ambiguous) notes.push(`Several Search Console sites could be the client's; read ${sitePick.account.id}. Name it in the hand-over; pass site_url to read another.`);
  if (adsPick?.ambiguous) notes.push(`Several Google Ads accounts could be the client's; read ${adsPick.account.id}. Name it in the hand-over; pass google_ads_account_id to read another.`);
  if (!site) notes.push("No Search Console site: the brand's demand cannot be measured without one (its impressions are that demand).");

  const bids = paid ? ownCampaigns.size > 0 || (paid.terms.some((t) => t.clicks > 0 && !!matcher?.matches(t.query))) : null;
  const quoted = (list: string[]) => list.map((t) => `"${t}"`).join(", ");
  const host = site ? site.replace(/^sc-domain:/, "").replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "") : null;
  const why = [host && names.some((n) => n.source === "domain") ? `the site's own name (${host})` : null,
    names.some((n) => n.source === "workspace") ? "the workspace name" : null,
    ownCampaigns.size ? `the Google Ads brand campaign${ownCampaigns.size > 1 ? "s" : ""} ${quoted([...ownCampaigns].map(campaignName).slice(0, 2))}` : null].filter(Boolean);
  const suggested = ranked.filter((c) => c.kind === "partial" && c.confidence === "medium" && !c.use).map((c) => c.term);
  const leftOut = excluded.filter((e) => e.reason !== "generic_word").slice(0, 3).map((e) => String(e.term));
  const handover = terms.length
    ? `Brand terms: ${quoted(terms)}, from ${why.join(", ") || "the searches"} and the searches people make for it. ` +
      "Accents, hyphens, spaces, plurals and word order are matched automatically. " +
      (leftOut.length ? `Left out on purpose: ${quoted(leftOut)} (brands the client sells, product or generic words, not its own name). ` : "") +
      (suggested.length ? `Not used: ${quoted(suggested)} on its own, also searched for other things. ` : "") +
      "Ask to add or remove a term and the list is updated."
    : null;

  return {
    brand: names[0]?.text ?? null,
    brand_terms: terms,
    accounts,
    period: { since, until },
    paid: paid ? {
      bids_on_brand: bids,
      own_brand_campaigns: [...ownCampaigns].map((id) => ({ id, name: campaignName(id) })),
      other_brand_campaigns: [...otherCampaigns].map((id) => ({ id, name: campaignName(id) })),
    } : null,
    candidates: { columns: CANDIDATE_COLUMNS, rows },
    excluded: { columns: EXCLUDED_COLUMNS, rows: excluded },
    preview,
    matching: "A term matches with or without accents, with spaces, hyphens, apostrophes or nothing between its words, singular or plural, in any word order. " +
      "Brand alone: the search is only the brand (or the site address); brand + other words: anything added (harrington stores manchester).",
    handover,
    notes,
  };
}
