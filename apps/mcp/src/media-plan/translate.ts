import type { PlanDocument, PlanLine } from "./document";
import { placeOf, type PlaceKind } from "./places";
import { builtInToken, renderName } from "./naming";
import { OTHER_TARGETS } from "./targets";
import { cellSplit } from "./cells";
const PLACE_WORD: Record<PlaceKind, string> = { country: "country", region: "region", city: "city", postal_code: "postal code", language: "language", radius: "radius", exclusion: "excluded places" };

export type AccountFacts = { accountRef: string; accountId: string; accountName?: string; currency: string; timezone: string; pixelsAccessible?: string[] };
export type Issue = { code: string; blocking: boolean; message: string; lineId?: string; lineIds?: string[]; creativeId?: string; ruleId?: string; ruleIds?: string[] };
export type Segment = { start: string; end: string; activeDays: number; dailyBudget: number };
export type AdPlan = { creativeId: string; name: string; url?: string; language: string; pending?: true };
export type AdSetPlan = {
  lineId: string; language: string; share: number; name: string;
  flight: { timezone: string; start: string; end: string; accountTimezone: string; startInAccount: string; endInAccount: string; startUtc: string; endUtc: string };
  targeting: Record<string, unknown> & { native: Record<string, unknown> };
  placements: Record<string, unknown> & { native: Record<string, unknown> };
  frequencyCap: null | { impressions: number; days: number; source: "line" | "rule"; ruleIds: string[]; native: Record<string, unknown> };
  optimizationGoal: string;
  bid: Record<string, unknown> & { native: Record<string, unknown> };
  brandSafety?: { inventoryFilter: string; ruleIds: string[]; blockLists: { label: string; nativeId: null }[]; native: Record<string, unknown> };
  conversion?: { pixel: string; event?: string };
  dayparting?: { excludedWeekdays: string[]; ruleIds: string[]; native: Record<string, unknown> };
  budget: null | { mode: "daily"; currency: string; schedule: Segment[]; remainder: number } | { mode: "lifetime"; currency: string; lifetimeBudget: number };
  ads: AdPlan[];
};
export type CampaignPlan = {
  campaignKey: string; lineIds: string[]; platform: string; accountRef: string; accountCurrency: string; accountTimezone: string;
  campaignName: string; objective: string;
  budget: { level: "adset"; nativeMode?: string } | { level: "campaign"; mode: "daily"; currency: string; dailyBudget: number; nativeMode?: string } | { level: "campaign"; mode: "lifetime"; currency: string; lifetimeBudget: number; nativeMode?: string };
  bidStrategy?: string; adSets: AdSetPlan[]; issues: Issue[];
};
export type Translation = { campaigns: CampaignPlan[]; skipped: { lineId: string; reason: string }[]; issues: Issue[] };

export const TIKTOK_LOCATION_IDS: Record<string, string> = { FR: "3017382", ES: "2510769", IT: "3175395", BE: "2802361", CH: "2658434", DE: "2921044", NL: "2750405", GB: "2635167", US: "6252001", PT: "2264397", AT: "2782113", PL: "798544", IE: "2963597", SE: "2661886", DK: "2623032", NO: "3144096", FI: "660013", CA: "6251999", AU: "2077456" };
const META_OBJECTIVE: Record<string, string | null> = { awareness: "OUTCOME_AWARENESS", video_views: "OUTCOME_ENGAGEMENT", traffic: "OUTCOME_TRAFFIC", engagement: "OUTCOME_ENGAGEMENT", leads: "OUTCOME_LEADS", app_promotion: "OUTCOME_APP_PROMOTION", sales: "OUTCOME_SALES", catalog_sales: null, store_traffic: null };
const TIKTOK_OBJECTIVE: Record<string, string | null> = { awareness: "REACH", video_views: "VIDEO_VIEWS", traffic: "TRAFFIC", engagement: "ENGAGEMENT", leads: "LEAD_GENERATION", app_promotion: "APP_PROMOTION", sales: "WEB_CONVERSIONS", catalog_sales: null, store_traffic: null };
export const NAME_LIMITS: Record<string, Partial<Record<"campaign" | "adSet" | "ad", number>>> = { google_ads: { campaign: 255, adSet: 255, ad: 255 }, bing_ads: { campaign: 128, adSet: 256 } };
const NAME_UNIQUE = new Set(["google_ads", "bing_ads", "reddit_ads"]);
const META_POSITIONS: Record<string, [string, string] | [string]> = { facebook_feed: ["facebook", "feed"], facebook_reels: ["facebook", "facebook_reels"], facebook_stories: ["facebook", "story"], instagram_feed: ["instagram", "stream"], instagram_stories: ["instagram", "story"], instagram_reels: ["instagram", "reels"], messenger: ["messenger"], audience_network: ["audience_network"] };
const TIKTOK_PLACEMENTS: Record<string, string> = { tiktok: "PLACEMENT_TIKTOK", pangle: "PLACEMENT_PANGLE", global_app_bundle: "PLACEMENT_GLOBAL_APP_BUNDLE" };
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const PIXEL_GOALS = new Set(["landing_page_views", "conversions", "value"]);
const floor2 = (n: number) => Math.floor(n * 100 + 1e-7) / 100;
const round2 = (n: number) => Math.round(n * 100) / 100;
const dayMs = 86_400_000;
const toDate = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(toDate(d).getTime() + n * dayMs);
const minDay = (a: string, b: string) => (a < b ? a : b), maxDay = (a: string, b: string) => (a > b ? a : b);

function wallParts(utcMs: number, tz: string) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
}
export function zonedToUtc(day: string, time: string, tz: string) {
  const [y, m, d] = day.split("-").map(Number), [h, mi, s] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi, s);
  let utc = wall - (wallParts(wall, tz) - wall);
  utc = wall - (wallParts(utc, tz) - utc);
  return utc;
}
const offsetLabel = (mins: number) => `${mins >= 0 ? "+" : "-"}${String(Math.floor(Math.abs(mins) / 60)).padStart(2, "0")}:${String(Math.abs(mins) % 60).padStart(2, "0")}`;
function localStamp(day: string, time: string, tz: string, accountTz: string) {
  const utc = zonedToUtc(day, time, tz);
  const off = Math.round((wallParts(utc, tz) - utc) / 60000);
  const inAccount = new Date(wallParts(utc, accountTz)).toISOString().replace("T", " ").slice(0, 19);
  return { local: `${day}T${time}${offsetLabel(off)}`, inAccount, utc: new Date(utc).toISOString().replace(".000Z", "Z") };
}
function stampAt(utc: number, tz: string, accountTz: string) {
  const wall = wallParts(utc, tz), off = Math.round((wall - utc) / 60000);
  const [day, time] = new Date(wall).toISOString().slice(0, 19).split("T");
  const inAccount = new Date(wallParts(utc, accountTz)).toISOString().replace("T", " ").slice(0, 19);
  return { local: `${day}T${time}${offsetLabel(off)}`, inAccount, utc: new Date(utc).toISOString().replace(".000Z", "Z") };
}
const START_MARGIN = 30 * 60_000;
export function activeDays(start: string, end: string, excluded: string[] = [], blackouts: { start: string; end: string }[] = []) {
  let n = 0;
  for (let t = toDate(start).getTime(); t <= toDate(end).getTime(); t += dayMs) {
    const d = iso(t);
    if (excluded.includes(WEEKDAYS[new Date(t).getUTCDay()])) continue;
    if (blackouts.some(b => d >= b.start && d <= b.end)) continue;
    n++;
  }
  return n;
}
const inScope = (rule: PlanDocument["rules"][number], line: PlanLine) => {
  const s = rule.scope ?? {};
  return (!s.marketIds || s.marketIds.includes(line.marketId)) && (!s.platforms || (line.platform != null && s.platforms.includes(line.platform))) &&
    (!s.flightIds || s.flightIds.includes(line.flightId)) && (!s.lineIds || s.lineIds.includes(line.id)) && (!s.objectiveIds || s.objectiveIds.includes(line.objectiveId));
};
const fmtMoney = (n: number, c: string) => `${n.toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${c}`;

export function lineDates(doc: PlanDocument, line: PlanLine) {
  const flight = doc.flights.find(f => f.id === line.flightId);
  const start = line.start ?? flight?.start ?? doc.frame.period.start;
  const end = (line.end ?? flight?.end) || doc.frame.period.end;
  return { start, end, flight };
}
export function convert(doc: PlanDocument, amount: number, from: string, to: string) {
  if (from === to) return { amount, rate: 1 };
  const base = doc.fx?.base ?? doc.frame.currency;
  const rateOf = (c: string) => (c === base ? 1 : doc.fx?.rates.find(r => r.currency === c)?.rate);
  const a = rateOf(from), b = rateOf(to);
  if (a == null || b == null) return null;
  return { amount: (amount / a) * b, rate: b / a };
}
export function netAmount(doc: PlanDocument, line: PlanLine) {
  const basis = line.budget.basis ?? doc.frame.budgetBasis;
  if (basis !== "gross") return line.budget.amount;
  const fee = doc.frame.agencyFee;
  if (!fee) return null;
  return fee.method === "on_top" ? line.budget.amount / (1 + fee.percent / 100) : line.budget.amount * (1 - fee.percent / 100);
}
export function inPlanBasis(doc: PlanDocument, net: number) {
  const fee = doc.frame.agencyFee;
  if (doc.frame.budgetBasis !== "gross" || !fee) return net;
  return fee.method === "on_top" ? net * (1 + fee.percent / 100) : net / (1 - fee.percent / 100);
}

function schedule(doc: PlanDocument, line: PlanLine, amount: number, start: string, end: string, excluded: string[]): { schedule: Segment[]; remainder: number } {
  const flight = doc.flights.find(f => f.id === line.flightId);
  const blackouts = flight?.blackouts ?? [];
  const segs: { start: string; end: string; amount: number }[] = [];
  if (line.budget.splits?.length) segs.push(...line.budget.splits.map(s => ({ start: maxDay(s.start, start), end: minDay(s.end, end), amount: s.amount })));
  else if (line.budget.period === "monthly") {
    const out: Segment[] = [];
    let remainder = 0;
    for (let m = start.slice(0, 7); m <= end.slice(0, 7);) {
      const first = `${m}-01`, next = toDate(first); next.setUTCMonth(next.getUTCMonth() + 1);
      const last = addDays(iso(next.getTime()), -1);
      const s = maxDay(first, start), e = minDay(last, end), days = activeDays(s, e, excluded, blackouts);
      if (days) {
        const daily = floor2(amount / days);
        out.push({ start: s, end: e, activeDays: days, dailyBudget: daily });
        remainder += amount - daily * days;
      }
      m = iso(next.getTime()).slice(0, 7);
    }
    return { schedule: out, remainder: round2(remainder) };
  } else if (line.budget.period === "daily") segs.push({ start, end, amount: amount * activeDays(start, end, excluded, blackouts) });
  else if (line.budget.pacing === "weighted" && flight?.weights?.length) segs.push(...flight.weights.map(w => ({ start: maxDay(w.start, start), end: minDay(w.end, end), amount: amount * w.share })));
  else segs.push({ start, end, amount });
  let remainder = 0;
  const out = segs.filter(s => s.start <= s.end).map(s => {
    const days = activeDays(s.start, s.end, excluded, blackouts);
    const daily = days ? floor2(s.amount / days) : 0;
    remainder += s.amount - daily * days;
    return { start: s.start, end: s.end, activeDays: days, dailyBudget: daily };
  });
  return { schedule: out, remainder: round2(remainder) };
}

const LIFETIME = new Set(["meta_ads", "tiktok_ads", "pinterest_ads", "snapchat_ads", "reddit_ads", "openai_ads"]);
const inexact = (platform: string, s: { schedule: Segment[]; remainder: number }) => LIFETIME.has(platform) && s.schedule.length === 1 && s.remainder > 0;
const attrs = (a?: Record<string, string>) => Object.fromEntries(Object.entries(a ?? {}).map(([k, v]) => [`attr.${k}`, v]));
const mediaKind = (cr: PlanDocument["creatives"][number]) => (cr.files ?? []).find(f => (f.role ?? "main") === "main")?.kind ?? (cr.format === "video" ? "video" : "image");
export function flightTotal(doc: PlanDocument, line: PlanLine, amount: number) {
  if (line.budget.period === "flight") return amount;
  const { start, end } = lineDates(doc, line);
  const sched = doc.rules.find(r => inScope(r, line) && r.kind === "schedule" && Array.isArray(r.params.excludeWeekdays));
  const s = schedule(doc, line, amount, start, end, (sched?.params.excludeWeekdays as string[] | undefined) ?? []);
  return round2(s.schedule.reduce((t, x) => t + x.dailyBudget * x.activeDays, 0) + s.remainder);
}

const FROM_SOURCE = new Set(["PLACE_NOT_READ", "PLACE_UNRESOLVED", "AUDIENCE_UNRESOLVED", "INTERESTS_UNRESOLVED", "REGION_UNRESOLVED", "LOCATION_UNRESOLVED", "META_LOCALE_UNRESOLVED", "POSTAL_CODES_AND_REGIONS", "POSTAL_CODES_COUNTRY", "POSTAL_CODES_NOT_PREPARED",
  "AGE_NOT_TARGETED", "PLACEMENT_UNSUPPORTED", "PLACEMENT_RULE", "PIXEL_MISSING", "PIXEL_NOT_ACCESSIBLE", "TIKTOK_CONVERT_UNVALIDATED", "NO_CREATIVE", "CREATIVE_MISSING", "CREATIVE_UNKNOWN", "DESTINATION_MISSING", "LANGUAGE_SPLIT_MISSING"]);
function copiedAway(doc: PlanDocument, i: Issue) {
  const copy = i.lineId ? doc.lines.find(l => l.id === i.lineId)?.copyOf : undefined;
  return !!copy && (copy.level === "ad" ? i.code === "NO_CREATIVE" : FROM_SOURCE.has(i.code));
}
export function translate(doc: PlanDocument, facts: AccountFacts[], opts: { now?: number } = {}): Translation {
  const planNaming = doc.naming ?? { campaign: "{market}_{brandCode}_{objectiveCode}_{flightCode}_{platformCode}", adSet: "{market}_{audienceCode}_{optimizationCode}_{placementCode}_{language}", ad: "{creativeCode}_{formatCode}_{ratio}_{language}_v{creativeVersion}", separator: "_" as const, listSeparator: "+", case: "upper" as const, asciiOnly: true, codes: {}, custom: {}, enforcement: "warn" as const };
  let naming: typeof planNaming & Partial<Pick<PlanDocument["naming"] & {}, "fields" | "maxLength">> = planNaming;
  const forPlatform = (platform: string) => ({ ...planNaming, ...Object.fromEntries(Object.entries(doc.naming?.byPlatform?.[platform as never] ?? {}).filter(([, v]) => v)) });
  const fields = doc.naming?.fields ?? {};
  const codes = planNaming.codes ?? {};
  const code = (dict: string, key: string) => codes[dict]?.[key] ?? key.toUpperCase();
  const list = (xs: string[]) => xs.join(planNaming.listSeparator ?? "+");
  const skipped: Translation["skipped"] = [], issues: Issue[] = [];
  const groups = new Map<string, PlanLine[]>();
  for (const line of doc.lines) {
    if (line.kind !== "executable" || line.scope !== "launch") { skipped.push({ lineId: line.id, reason: line.scope === "track" ? "tracked only" : "not executable" }); continue; }
    if (line.status !== "planned") { skipped.push({ lineId: line.id, reason: line.status }); continue; }
    if (line.platform !== "meta_ads" && line.platform !== "tiktok_ads" && !OTHER_TARGETS[line.platform ?? ""]) { skipped.push({ lineId: line.id, reason: `${line.platform ?? "offline"} lines are not prepared yet` }); continue; }
    groups.set(line.campaignKey, [...(groups.get(line.campaignKey) ?? []), line]);
  }
  const campaigns: CampaignPlan[] = [];
  for (const [campaignKey, lines] of groups) {
    const first = lines[0], platform = first.platform as string;
    naming = forPlatform(platform);
    const other = OTHER_TARGETS[platform], label = platform === "meta_ads" ? "Meta" : platform === "tiktok_ads" ? "TikTok" : other.label;
    const cIssues: Issue[] = [];
    const accountRef = first.accountRef ?? "";
    const fact = facts.find(f => f.accountRef === accountRef);
    const account = doc.accounts.find(a => a.id === accountRef);
    const accountCurrency = fact?.currency ?? account?.currency ?? doc.frame.currency;
    const accountTimezone = fact?.timezone ?? account?.timezone ?? doc.frame.defaultTimezone ?? "UTC";
    if (!fact) cIssues.push({ code: "ACCOUNT_UNRESOLVED", blocking: true, lineIds: lines.map(l => l.id), message: `${account?.accountName ? `The plan account ${account.accountName}` : "This line's plan account"} is not matched to an account selected in this workspace yet.` });
    const conflict = lines.find(l => l.accountRef !== first.accountRef || l.objectiveId !== first.objectiveId || l.flightId !== first.flightId || l.budget.level !== first.budget.level || l.automation !== first.automation || l.platform !== first.platform);
    if (conflict) cIssues.push({ code: "CAMPAIGN_KEY_CONFLICT", blocking: true, lineIds: lines.map(l => l.id), message: `Lines grouped under ${campaignKey} disagree on account, objective, flight, budget level or automation.` });
    const objective = doc.objectives.find(o => o.id === first.objectiveId);
    const nativeObjective = objective ? (platform === "meta_ads" ? META_OBJECTIVE[objective.objective] : platform === "tiktok_ads" ? TIKTOK_OBJECTIVE[objective.objective] : other.objective(objective.objective, first)) : null;
    if (!nativeObjective) cIssues.push({ code: "OBJECTIVE_UNSUPPORTED", blocking: true, lineIds: lines.map(l => l.id), message: `${objective?.objective ?? first.objectiveId} is not prepared on ${label} by the Launcher.` });
    const brand = doc.brands.find(b => b.id === first.brandId);
    const market = doc.markets.find(m => m.id === first.marketId);
    const flight = doc.flights.find(f => f.id === first.flightId);
    const { start: cStart, end: cEnd } = lineDates(doc, first);
    const fieldNotes = new Map<string, { code: string; message: string; blocking: boolean }>();
    const fixed = (attributes: Record<string, string> | undefined, context: Record<string, string> = {}) => {
      if (!attributes) return attributes;
      const out: Record<string, string> = {};
      for (const [k, raw] of Object.entries(attributes)) {
        const spec = fields[k];
        let v = raw;
        if (spec?.aliases?.[raw]) { v = spec.aliases[raw]; fieldNotes.set(`alias:${k}:${raw}`, { code: "NAMING_ALIAS", blocking: false, message: `${k} "${raw}" is an old writing: "${v}" is written.` }); }
        out[k] = v;
      }
      for (const [k, v] of Object.entries(out)) {
        const spec = fields[k];
        if (!spec) continue;
        const parent = spec.dependsOn ? out[spec.dependsOn] ?? context[spec.dependsOn] : undefined;
        const allowed = parent !== undefined && spec.valuesBy?.[parent] ? spec.valuesBy[parent] : spec.values;
        if (allowed && !allowed.includes(v)) fieldNotes.set(`value:${k}:${v}`, { code: "NAMING_VALUE_INVALID", blocking: naming.enforcement === "block", message: `${k} "${v}" is not a value of the convention${parent !== undefined && spec.valuesBy?.[parent] ? ` for ${spec.dependsOn} ${parent}` : ""}: ${allowed.slice(0, 20).join(", ")}${allowed.length > 20 ? "..." : ""}.` });
        if (spec.maxLength && v.length > spec.maxLength) fieldNotes.set(`length:${k}:${v}`, { code: "NAMING_VALUE_INVALID", blocking: naming.enforcement === "block", message: `${k} "${v}" is longer than its ${spec.maxLength} characters.` });
      }
      return out;
    };
    const matchTypes = (line: PlanLine) => { const m = [...new Set((line.keywords ?? []).filter(k => !k.negative).map(k => k.match))]; return m.length > 1 ? "mix" : m[0]; };
    const tokens = (line: PlanLine) => ({
      planCode: doc.frame.code, brand: brand?.name, brandCode: brand?.code, market: market?.id, country: market?.countries[0],
      platform, platformCode: code("platform", platform), objective: objective?.objective, objectiveCode: objective ? code("objective", objective.objective) : undefined,
      funnel: objective?.funnelStage, flight: flight?.name, flightCode: flight?.code,
      budgetLevelCode: code("budgetLevel", line.budget.level), buyingTypeCode: code("buyingType", line.buyingType),
      campaignType: line.platformSubtype, campaignTypeCode: line.platformSubtype ? code("campaignType", line.platformSubtype) : undefined,
      matchType: matchTypes(line), matchTypeCode: matchTypes(line) ? code("matchType", matchTypes(line)!) : undefined,
      ...attrs(fixed(line.attributes)), cell: line.attributes?.cell,
    });
    const celled = (line: PlanLine, level: "campaign" | "adSet") => cellSplit(line) === (level === "campaign" ? "campaign" : "adset");
    const joint = (template: string) => (template.includes(` ${naming.separator} `) ? ` ${naming.separator} ` : naming.separator);
    const withCell = (line: PlanLine, level: "campaign" | "adSet") => celled(line, level) && !/\{(?:attr\.)?cell\}/.test(naming[level]) ? { ...naming, [level]: `${naming[level]}${joint(naming[level])}{cell}` } : naming;
    const overridden = (name: string, line: PlanLine, level: "campaign" | "adSet") => celled(line, level) ? `${name}${joint(name)}${line.attributes?.cell}` : name;
    const gaps = { unresolved: new Set<string>(), misplaced: new Set<string>(), empty: new Set<string>(), required: new Set<string>(), long: new Set<string>() };
    const named = (level: "campaign" | "adSet" | "ad", r: ReturnType<typeof renderName>) => {
      for (const t of r.unresolved.filter(t => !builtInToken(t))) { const spec = fields[t.replace(/^attr\./, "")]; const required = spec?.required || spec?.requiredOn?.includes(platform as never); if (required) gaps.required.add(`${level} {${t}}`); else if (!spec?.optional && !spec?.requiredOn) gaps.unresolved.add(`${level} {${t}}`); }
      r.misplaced.forEach(t => gaps.misplaced.add(`${level} {${t}}`));
      if (!r.name.replace(/[\s_|+.\/-]/g, "")) gaps.empty.add(level);
      const limit = Math.min(naming.maxLength ?? Infinity, NAME_LIMITS[platform]?.[level] ?? Infinity);
      if (r.name.length > limit) gaps.long.add(`${r.name} (${r.name.length} characters, at most ${limit})`);
      return r.name;
    };
    const campaignName = first.nameOverrides?.campaign ? overridden(first.nameOverrides.campaign, first, "campaign") : named("campaign", renderName("campaign", withCell(first, "campaign"), tokens(first), { start: cStart, end: cEnd }));
    const adSets: AdSetPlan[] = [];
    const lineAmounts: { line: PlanLine; amount: number }[] = [];
    for (const line of lines) {
      const lmarket = doc.markets.find(m => m.id === line.marketId) ?? market;
      const { start, end } = lineDates(doc, line);
      const net = netAmount(doc, line);
      if (net == null) { cIssues.push({ code: "FEE_MISSING", blocking: true, lineId: line.id, message: "Gross budget without an agency fee in the plan frame." }); continue; }
      const conv = convert(doc, net, line.budget.currency, accountCurrency);
      if (!conv) { cIssues.push({ code: "FX_MISSING", blocking: true, lineId: line.id, message: `No plan rate from ${line.budget.currency} to ${accountCurrency}.` }); continue; }
      const rules = doc.rules.filter(r => inScope(r, line));
      const sched = rules.find(r => r.kind === "schedule" && Array.isArray(r.params.excludeWeekdays));
      const excluded = (sched?.params.excludeWeekdays as string[] | undefined) ?? [];
      lineAmounts.push({ line, amount: flightTotal(doc, line, conv.amount) });
      if (sched) cIssues.push({ code: "SCHEDULE_RULE", blocking: false, lineId: line.id, ruleId: sched.id, message: `No delivery on ${excluded.join(", ")}: those days are removed from the active days.` });
      const languages = lmarket?.languageTargeting && (lmarket.languages.length ?? 0) > 1 ? lmarket.languages : [lmarket?.languages[0] ?? "en"];
      const audiences = line.audienceIds.map(id => doc.audiences.find(a => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
      const placementRules = rules.filter(r => r.kind === "placement_exclusion");
      const excludedPlacements = [...new Set(placementRules.flatMap(r => (r.params.placements as string[] | undefined) ?? []))].filter(p => platform === "meta_ads" ? ["facebook_feed", "facebook_reels", "facebook_stories", "instagram_feed", "instagram_stories", "instagram_reels", "messenger", "audience_network"].includes(p) : platform === "tiktok_ads" && ["tiktok", "pangle", "global_app_bundle"].includes(p));
      const placementCode = line.placements.mode === "automatic" ? code("placement", "automatic") : list(line.placements.list.map(p => code("placement", p)));
      for (const language of languages) {
        const share = languages.length > 1 ? (lmarket?.languageSplit?.[language] ?? NaN) : 1;
        if (Number.isNaN(share)) cIssues.push({ code: "LANGUAGE_SPLIT_MISSING", blocking: true, lineId: line.id, message: `${lmarket?.label} targets ${languages.join(" and ")} without a budget share per language.` });
        const name = line.nameOverrides?.adSet ? overridden(line.nameOverrides.adSet, line, "adSet") : named("adSet", renderName("adSet", withCell(line, "adSet"), { ...tokens(line), lineId: line.id, sourceKey: line.sourceKey, audience: audiences.map(a => a.name).join(naming.listSeparator), audienceCode: list(audiences.map(a => a.code)), optimizationCode: code("optimization", line.optimizationGoal), placementCode, language }, { start, end }));
        const tz = lmarket?.timezone ?? accountTimezone;
        let s = localStamp(start, "00:00:00", tz, accountTimezone);
        const e = localStamp(end, "23:59:59", tz, accountTimezone);
        if (opts.now != null && Date.parse(s.utc) < opts.now + START_MARGIN) {
          const at = Math.ceil((opts.now + START_MARGIN) / 60_000) * 60_000;
          if (Date.parse(e.utc) <= at) cIssues.push({ code: "FLIGHT_ENDED", blocking: true, lineId: line.id, message: `Its flight ended on ${end}: nothing is left to create.` });
          else {
            s = stampAt(at, tz, accountTimezone);
            if (language === languages[0]) cIssues.push({ code: "START_MOVED", blocking: false, lineId: line.id, message: `Started on ${start}: created to start on ${s.local.slice(0, 16).replace("T", " at ")} (${tz}), its end kept.` });
          }
        }
        const targeting: AdSetPlan["targeting"] = { countries: lmarket?.countries ?? [], native: {} };
        const ageAud = audiences.find(a => a.ageMin != null || a.ageMax != null);
        if (ageAud?.ageMin != null) targeting.ageMin = ageAud.ageMin;
        if (ageAud?.ageMax != null) targeting.ageMax = ageAud.ageMax;
        if (audiences.some(a => a.kind === "automatic")) targeting.automaticAudience = true;
        if (other?.noAgeTargeting && (targeting.ageMin != null || targeting.ageMax != null) && language === languages[0]) cIssues.push({ code: "AGE_NOT_TARGETED", blocking: false, lineId: line.id, message: `${label} takes no age range from a plan: ages ${targeting.ageMin ?? 18} to ${targeting.ageMax ?? 65} are not applied, the line reaches every adult.` });
        if (lmarket?.regions?.length) targeting.regions = lmarket.regions;
        const postal = lmarket?.postalCodes?.length ? lmarket.postalCodes.map(c => c.replace(/\s+/g, " ").toUpperCase()) : null;
        if (postal) targeting.postalCodes = postal;
        if (lmarket?.languageTargeting) targeting.languages = [language];
        if (lmarket?.cities?.length) targeting.cities = lmarket.cities;
        const placed = lmarket ? placeOf(lmarket, platform, fact?.accountId) : null;
        const place = placed && "place" in placed ? placed.place : null;
        if (placed && "missing" in placed && language === languages[0]) cIssues.push({ code: "PLACE_NOT_READ", blocking: false, lineId: line.id, message: placed.missing });
        if (placed && "place" in placed) {
          targeting.place = { geo: placed.place.geo, ...(placed.place.language ? { language: placed.place.language } : {}) };
          const lost = placed.place.unresolved;
          if (language === languages[0] && lost.length) cIssues.push({ code: "PLACE_UNRESOLVED", blocking: true, lineId: line.id, message: `${label}: ${lost.slice(0, 20).map(u => `${PLACE_WORD[u.kind]} ${u.value}: ${u.reason}`).join("; ")}${lost.length > 20 ? `; and ${lost.length - 20} more` : ""}.` });
        }
        const resolved = !!placed;
        if (!resolved && lmarket?.cities?.length && language === languages[0]) cIssues.push({ code: "PLACE_NOT_PREPARED", blocking: true, lineId: line.id, message: `${label}: cities (${lmarket.cities.join(", ")}) are not targeted from a plan on this platform yet.` });
        const interests = audiences.flatMap(a => a.interests ?? []);
        if (interests.length) targeting.interests = interests.map(i => i.label);
        const os = audiences.flatMap(a => a.os ?? []);
        if (os.length) targeting.os = os;
        const genders = audiences.flatMap(a => a.genders ?? []);
        if (genders.length) targeting.genders = genders;
        const include: { audienceId: string; nativeId: string | null }[] = [], exclude: typeof include = [];
        for (const a of audiences.filter(a => ["custom", "lookalike", "retargeting"].includes(a.kind))) include.push({ audienceId: a.id, nativeId: a.bindings.find(b => b.accountRef === accountRef)?.nativeId ?? null });
        for (const id of audiences.flatMap(a => a.excludeAudienceIds ?? [])) exclude.push({ audienceId: id, nativeId: doc.audiences.find(a => a.id === id)?.bindings.find(b => b.accountRef === accountRef)?.nativeId ?? null });
        if (include.length) targeting.includeAudiences = include;
        if (exclude.length) targeting.excludeAudiences = exclude;
        for (const a of [...include, ...exclude].filter(a => !a.nativeId)) cIssues.push({ code: "AUDIENCE_UNRESOLVED", blocking: true, lineId: line.id, message: `Audience ${a.audienceId} has no ${label} ID on account ${accountRef}.` });
        if (platform === "meta_ads") {
          const { geo_locations: geo, excluded_geo_locations: excludedGeo } = (place?.geo ?? {}) as { geo_locations?: Record<string, unknown>; excluded_geo_locations?: Record<string, unknown> };
          targeting.native = { ...(targeting.ageMin != null ? { age_min: targeting.ageMin } : {}), ...(targeting.ageMax != null ? { age_max: targeting.ageMax } : {}), geo_locations: geo ?? (postal ? { zips: postal.map(c => ({ key: `${lmarket!.countries[0]}:${c}` })) } : lmarket?.regions?.length ? { regions: lmarket.regions.map(n => ({ key: null, name: n })) } : { countries: lmarket?.countries ?? [] }) };
          if (excludedGeo) targeting.native.excluded_geo_locations = excludedGeo;
          if (genders.length === 1) targeting.native.genders = [genders[0] === "male" ? 1 : 2];
          if (include.length) targeting.native.custom_audiences = include.map(a => ({ id: a.nativeId }));
          if (exclude.length) targeting.native.excluded_custom_audiences = exclude.map(a => ({ id: a.nativeId }));
          if (interests.length) { targeting.native.flexible_spec = null; cIssues.push({ code: "INTERESTS_UNRESOLVED", blocking: true, lineId: line.id, message: "Interests are text only: no Meta interest ID is invented, and no interest search tool exists yet." }); }
          if (lmarket?.languageTargeting) targeting.native.locales = ((place?.language as Record<string, { locales?: number[] }> | undefined)?.[language]?.locales) ?? null;
          if (lmarket?.languageTargeting && !resolved && language === languages[0]) cIssues.push({ code: "META_LOCALE_UNRESOLVED", blocking: true, lineId: line.id, message: "Language targeting on Meta: its locales are found by the Meta place resolver, which this preparation did not run." });
        } else if (platform === "tiktok_ads") {
          const pg = place?.geo as { location_ids?: string[]; zipcode_ids?: string[] } | undefined;
          const ids = lmarket?.regions?.length ? null : (lmarket?.countries ?? []).map(c => TIKTOK_LOCATION_IDS[c] ?? null);
          targeting.native = pg ? { ...(pg.location_ids?.length ? { location_ids: pg.location_ids } : {}), ...(pg.zipcode_ids?.length ? { zipcode_ids: pg.zipcode_ids } : {}) } : { location_ids: ids && ids.every(Boolean) ? ids : null };
          if (targeting.ageMin != null || targeting.ageMax != null) {
            const lo = targeting.ageMin as number ?? 18, hi = targeting.ageMax as number ?? 100;
            targeting.native.age_groups = [[13, 17], [18, 24], [25, 34], [35, 44], [45, 54], [55, 100]].filter(([a, b]) => a >= lo && (b <= hi || (b === 100 && hi >= 55))).map(([a, b]) => `AGE_${a}_${b}`);
          }
          if (lmarket?.languageTargeting) targeting.native.languages = place ? ((place.language as Record<string, { languages?: string[] }> | undefined)?.[language]?.languages ?? null) : [language];
          if (os.length) targeting.native.operating_systems = os.map(o => o.toUpperCase());
          if (genders.length === 1) targeting.native.gender = genders[0] === "male" ? "GENDER_MALE" : "GENDER_FEMALE";
          if (include.length) targeting.native.audience_ids = include.map(a => a.nativeId);
          if (exclude.length) targeting.native.excluded_audience_ids = exclude.map(a => a.nativeId);
          if (interests.length) cIssues.push({ code: "INTERESTS_UNRESOLVED", blocking: true, lineId: line.id, message: "Interests are text only: no TikTok interest ID is invented." });
        } else if (interests.length) cIssues.push({ code: "INTERESTS_UNRESOLVED", blocking: true, lineId: line.id, message: `Interests are text only: no ${label} interest ID is invented.` });
        if (resolved) { /* the platform's resolver says what it cannot find, by name (PLACE_UNRESOLVED) */ }
        else if (postal && language === languages[0] && lmarket!.countries.length !== 1) cIssues.push({ code: "POSTAL_CODES_COUNTRY", blocking: true, lineId: line.id, message: `Market ${lmarket!.id} lists postal codes for ${lmarket!.countries.join(", ")}: postal codes belong to one country, so give each country its own market.` });
        else if (postal && language === languages[0] && platform !== "meta_ads") cIssues.push({ code: "POSTAL_CODES_NOT_PREPARED", blocking: true, lineId: line.id, message: `Postal-code targeting is prepared on Meta from a plan, not on ${label} yet: target ${lmarket!.countries[0]} or launch this line in ${label}.` });
        if (resolved) { /* idem */ }
        else if (postal && lmarket?.regions?.length && language === languages[0]) cIssues.push({ code: "POSTAL_CODES_AND_REGIONS", blocking: true, lineId: line.id, message: `Market ${lmarket.id} lists both regions and postal codes: keep one of them.` });
        else if (lmarket?.regions?.length && language === languages[0]) cIssues.push({ code: "REGION_UNRESOLVED", blocking: true, lineId: line.id, message: `Regions are text only (${lmarket.regions.join(", ")}): no region ID is invented.` });
        else if (platform === "tiktok_ads" && !resolved && !lmarket?.regions?.length && targeting.native.location_ids == null && language === languages[0]) cIssues.push({ code: "LOCATION_UNRESOLVED", blocking: true, lineId: line.id, message: `No TikTok location ID known for ${(lmarket?.countries ?? []).join(", ")}.` });
        const placements: AdSetPlan["placements"] = { mode: line.placements.mode, native: {} };
        if (line.placements.mode === "manual") placements.list = line.placements.list;
        if (excludedPlacements.length) { placements.excluded = excludedPlacements; placements.ruleIds = placementRules.map(r => r.id); }
        if (platform === "meta_ads") {
          const chosen = line.placements.mode === "manual" ? line.placements.list.filter(p => !excludedPlacements.includes(p)) : [];
          if (line.placements.mode === "manual") {
            const pubs = [...new Set(chosen.map(p => META_POSITIONS[p]?.[0]).filter(Boolean))] as string[];
            placements.native = { publisher_platforms: pubs };
            const fb = chosen.filter(p => p.startsWith("facebook_")).map(p => META_POSITIONS[p][1]), ig = chosen.filter(p => p.startsWith("instagram_")).map(p => META_POSITIONS[p][1]);
            if (fb.length) placements.native.facebook_positions = fb;
            if (ig.length) placements.native.instagram_positions = ig;
          } else if (excludedPlacements.length) placements.native = { publisher_platforms: ["facebook", "instagram", "messenger", "audience_network"].filter(p => !excludedPlacements.includes(p)) };
        } else if (platform !== "tiktok_ads") {
          if (line.placements.mode === "manual" && language === languages[0]) cIssues.push({ code: "PLACEMENT_UNSUPPORTED", blocking: true, lineId: line.id, message: `${line.placements.list.join(", ")}: these placements belong to Meta or TikTok, not to ${label}. Leave this line on automatic placements.` });
        } else if (line.placements.mode === "manual") placements.native = { placement_type: "PLACEMENT_TYPE_NORMAL", placements: line.placements.list.filter(p => !excludedPlacements.includes(p)).map(p => TIKTOK_PLACEMENTS[p]) };
        else {
          placements.native = { placement_type: "PLACEMENT_TYPE_AUTOMATIC" };
          if (excludedPlacements.length && language === languages[0]) cIssues.push({ code: "PLACEMENT_RULE", blocking: true, lineId: line.id, ruleIds: placementRules.map(r => r.id), message: `Automatic placements keep ${excludedPlacements.join(" and ")} possible, which ${placementRules.map(r => r.id).join(", ")} excludes. Choose TikTok only for this line, or lift the rule for it.` });
        }
        const freqRules = rules.filter(r => r.kind === "frequency_cap");
        const cap = line.frequencyCap ?? (freqRules[0] ? { impressions: Number(freqRules[0].params.impressions), days: Number(freqRules[0].params.days) } : null);
        const frequencyCap: AdSetPlan["frequencyCap"] = cap ? { impressions: cap.impressions, days: cap.days, source: line.frequencyCap ? "line" : "rule", ruleIds: freqRules.map(r => r.id), native: platform === "meta_ads" ? { frequency_control_specs: [{ event: "IMPRESSIONS", interval_days: cap.days, max_frequency: cap.impressions }] } : platform === "tiktok_ads" ? { frequency: cap.impressions, frequency_schedule: cap.days } : {} } : null;
        const bid: AdSetPlan["bid"] = { strategy: line.bid.strategy, native: {} };
        if (line.bid.amount != null) { bid.amount = line.bid.amount; bid.currency = accountCurrency; }
        if (line.bid.roasFloor != null) bid.roasFloor = line.bid.roasFloor;
        if (platform === "meta_ads") {
          const cbo = line.budget.level === "campaign";
          if (line.bid.strategy === "lowest_cost") bid.native = { bid_strategy: "LOWEST_COST_WITHOUT_CAP" };
          else if (line.bid.strategy === "cost_cap") bid.native = { ...(cbo ? {} : { bid_strategy: "COST_CAP" }), bid_amount: Math.round((line.bid.amount ?? 0) * 100) };
          else if (line.bid.strategy === "bid_cap") bid.native = { ...(cbo ? {} : { bid_strategy: "LOWEST_COST_WITH_BID_CAP" }), bid_amount: Math.round((line.bid.amount ?? 0) * 100) };
          else bid.native = { bid_strategy: "LOWEST_COST_WITH_MIN_ROAS", bid_constraints: { roas_average_floor: Math.round((line.bid.roasFloor ?? 0) * 10000) } };
        } else if (platform !== "tiktok_ads") bid.native = {};
        else if (line.bid.strategy === "lowest_cost") bid.native = { bid_type: "BID_TYPE_NO_BID" };
        else if (line.bid.strategy === "bid_cap") bid.native = { bid_type: "BID_TYPE_CUSTOM", bid_price: line.bid.amount };
        else if (line.bid.strategy === "cost_cap") bid.native = { bid_type: "BID_TYPE_CUSTOM", conversion_bid_price: line.bid.amount };
        else { bid.native = {}; cIssues.push({ code: "BID_UNSUPPORTED", blocking: true, lineId: line.id, message: "Minimum ROAS bidding is not prepared on TikTok." }); }
        const safety = rules.find(r => r.kind === "brand_safety");
        const brandSafety = safety ? { inventoryFilter: String(safety.params.inventoryFilter ?? "standard"), ruleIds: [safety.id], blockLists: ((safety.params.blockListLabels as string[] | undefined) ?? []).map(label => ({ label, nativeId: null })), native: platform === "meta_ads" ? { brand_safety_content_filter_levels: [safety.params.inventoryFilter === "limited" ? "FACEBOOK_STRICT" : safety.params.inventoryFilter === "expanded" ? "FACEBOOK_RELAXED" : "FACEBOOK_STANDARD"] } : platform !== "tiktok_ads" ? {} : { brand_safety_type: safety.params.inventoryFilter === "limited" ? "LIMITED_INVENTORY" : safety.params.inventoryFilter === "expanded" ? "EXPANDED_INVENTORY" : "STANDARD_INVENTORY" } } : undefined;
        let conversion: AdSetPlan["conversion"];
        if (PIXEL_GOALS.has(line.optimizationGoal) && (platform === "meta_ads" || platform === "tiktok_ads") && !(platform === "meta_ads" && line.destination.type === "app")) {
          const pixel = platform === "meta_ads" ? account?.tracking?.metaPixelId : account?.tracking?.tiktokPixelCode;
          const event = line.optimizationGoal === "landing_page_views" ? undefined : platform === "meta_ads" ? objective?.conversionEvent?.meta : objective?.conversionEvent?.tiktok;
          if (!pixel) { if (language === languages[0]) cIssues.push({ code: "PIXEL_MISSING", blocking: true, lineId: line.id, message: `No ${platform === "meta_ads" ? "Meta dataset" : "TikTok pixel"} on plan account ${accountRef}.` }); }
          else {
            conversion = { pixel, ...(event ? { event } : {}) };
            if (fact?.pixelsAccessible && !fact.pixelsAccessible.includes(pixel) && language === languages[0]) cIssues.push({ code: "PIXEL_NOT_ACCESSIBLE", blocking: true, lineId: line.id, message: `${platform === "meta_ads" ? "Dataset" : "Pixel"} ${pixel} is not accessible to account ${accountRef}.` });
          }
        }
        if (platform === "tiktok_ads" && ["conversions", "value"].includes(line.optimizationGoal) && language === languages[0]) cIssues.push({ code: "TIKTOK_CONVERT_UNVALIDATED", blocking: false, lineId: line.id, message: "CONVERT or VALUE optimisation has not been validated live on TikTok yet." });
        const dayparting = sched ? { excludedWeekdays: excluded, ruleIds: [sched.id], native: platform === "meta_ads" ? { pacing_type: ["day_parting"], adset_schedule: [{ start_minute: 0, end_minute: 1440, days: [0, 1, 2, 3, 4, 5, 6].filter(d => !excluded.includes(WEEKDAYS[d])) }] } : platform !== "tiktok_ads" ? {} : { dayparting: [1, 2, 3, 4, 5, 6, 0].map(d => (excluded.includes(WEEKDAYS[d]) ? "0" : "1").repeat(48)).join("") } } : undefined;
        let budget: AdSetPlan["budget"] = null;
        const amount = conv.amount * (Number.isNaN(share) ? 0 : share);
        if (line.budget.level === "adset") {
          const sch = line.budget.mode === "lifetime" ? null : schedule(doc, line, amount, start, end, excluded);
          if (!sch || (platform === "meta_ads" && dayparting) || inexact(platform, sch)) budget = { mode: "lifetime", currency: accountCurrency, lifetimeBudget: round2(flightTotal(doc, line, amount)) };
          const low = sch?.schedule.find(x => x.dailyBudget < (platform === "tiktok_ads" ? 20 : platform === "meta_ads" ? 1 : other.minDaily ?? 0));
          if (low && accountCurrency === "EUR") cIssues.push({ code: "BUDGET_BELOW_PLATFORM_MIN", blocking: true, lineId: line.id, message: `${platform === "tiktok_ads" ? "TikTok ad group" : platform === "meta_ads" ? "Meta ad set" : `${label} ad group`} at ${fmtMoney(low.dailyBudget, accountCurrency)} per day: below the platform minimum.` });
          if (sch && budget?.mode !== "lifetime") {
            budget = { mode: "daily", currency: accountCurrency, ...sch };
            const target = (line.kpiTargets ?? objective?.targets ?? []).find(t => t.metric === "cpa");
            if (platform === "meta_ads" && target && line.optimizationGoal === "conversions" && sch.schedule[0]) {
              const weekly = (sch.schedule[0].dailyBudget * 7) / target.value;
              if (weekly < 50) cIssues.push({ code: "LEARNING_RISK", blocking: false, lineId: line.id, message: `About ${weekly.toFixed(1)} conversions a week at the ${fmtMoney(target.value, target.currency ?? accountCurrency)} target CPA: under the 50 a week Meta needs to leave learning.` });
            }
          }
        }
        const kpiCur = (line.kpiTargets ?? objective?.targets ?? []).find(t => t.currency && t.currency !== accountCurrency);
        if (kpiCur && language === languages[0]) { const c = convert(doc, kpiCur.value, kpiCur.currency as string, accountCurrency); cIssues.push({ code: "TARGET_CURRENCY", blocking: false, lineId: line.id, message: `${kpiCur.metric.toUpperCase()} target of ${fmtMoney(kpiCur.value, kpiCur.currency as string)} on an account in ${accountCurrency}${c ? `: ${fmtMoney(round2(c.amount), accountCurrency)} at the plan rate` : ""}.` }); }
        const ads: AdPlan[] = [];
        for (const cid of line.creativeIds) {
          const cr = doc.creatives.find(c => c.id === cid);
          if (!cr) { cIssues.push({ code: "CREATIVE_UNKNOWN", blocking: true, lineId: line.id, creativeId: cid, message: `Creative ${cid} is not in the plan.` }); continue; }
          if (cr.languages.length && !cr.languages.includes(language)) continue;
          const pending = cr.source.kind === "pending" || cr.status === "missing";
          if (pending) cIssues.push({ code: "CREATIVE_MISSING", blocking: true, lineId: line.id, creativeId: cid, message: `${cr.name}: file missing${cr.deliveryDate ? `, delivery planned on ${cr.deliveryDate}` : ""}.` });
          const adName = named("ad", renderName("ad", naming, { ...tokens(line), lineId: line.id, sourceKey: line.sourceKey, audience: audiences.map(a => a.name).join("+"), audienceCode: list(audiences.map(a => a.code)), optimizationCode: code("optimization", line.optimizationGoal), placementCode, language, creative: cr.name, creativeCode: cr.code, creativeVersion: cr.version, formatCode: code("format", cr.format), ratio: list(cr.ratios.map(r => code("ratio", r))), mediaCode: code("media", mediaKind(cr)), ...attrs(fixed(cr.attributes, fixed(line.attributes))) }, { start, end }));
          const store = platform === "meta_ads" && line.destination.type === "app" ? line.destination.storeUrl : undefined;
          const base = line.destination.urlByLanguage?.[language] ?? line.destination.url ?? cr.landingUrl ?? null;
          ads.push({ creativeId: cid, name: adName, ...(store ? { url: store } : base ? { url: withUtm(doc, base, { platformSource: code("platformSource", platform), campaignName, adSetName: name, adName }) } : {}), language, ...(pending ? { pending: true as const } : {}) });
        }
        if (!ads.length && language === languages[0] && !cIssues.some(i => i.code === "CREATIVE_MISSING" && i.lineId === line.id)) cIssues.push({ code: "NO_CREATIVE", blocking: true, lineId: line.id, message: `No creative in ${language} for this line.` });
        if (["web", "web_and_app"].includes(line.destination.type) && !ads.every(a => a.url) && language === languages[0]) cIssues.push({ code: "DESTINATION_MISSING", blocking: true, lineId: line.id, message: "No destination URL on the line or its creatives." });
        adSets.push({ lineId: line.id, language, share, name, flight: { timezone: lmarket?.timezone ?? accountTimezone, start: s.local, end: e.local, accountTimezone, startInAccount: s.inAccount, endInAccount: e.inAccount, startUtc: s.utc, endUtc: e.utc }, targeting, placements, frequencyCap, optimizationGoal: line.optimizationGoal, bid, ...(brandSafety ? { brandSafety } : {}), ...(conversion ? { conversion } : {}), ...(dayparting ? { dayparting } : {}), budget, ads });
      }
    }
    let budget: CampaignPlan["budget"] = { level: "adset", ...(platform === "tiktok_ads" ? { nativeMode: "BUDGET_MODE_INFINITE" } : {}) };
    let bidStrategy: string | undefined;
    if (first.budget.level === "campaign") {
      const total = round2(lineAmounts.reduce((s, x) => s + x.amount, 0));
      if (first.budget.mode === "lifetime") budget = { level: "campaign", mode: "lifetime", currency: accountCurrency, lifetimeBudget: total, ...(platform === "tiktok_ads" ? { nativeMode: "BUDGET_MODE_TOTAL" } : {}) };
      else {
        const days = Math.max(activeDays(cStart, cEnd), 1), daily = floor2(total / days);
        budget = LIFETIME.has(platform) && round2(daily * days) !== total
          ? { level: "campaign", mode: "lifetime", currency: accountCurrency, lifetimeBudget: total, ...(platform === "tiktok_ads" ? { nativeMode: "BUDGET_MODE_TOTAL" } : {}) }
          : { level: "campaign", mode: "daily", currency: accountCurrency, dailyBudget: daily, ...(platform === "tiktok_ads" ? { nativeMode: "BUDGET_MODE_DAY" } : {}) };
      }
      if (platform === "meta_ads") bidStrategy = { lowest_cost: "LOWEST_COST_WITHOUT_CAP", cost_cap: "COST_CAP", bid_cap: "LOWEST_COST_WITH_BID_CAP", min_roas: "LOWEST_COST_WITH_MIN_ROAS" }[first.bid.strategy];
      const weighted = lines.filter(l => l.budget.pacing === "weighted");
      if (first.budget.mode === "lifetime" && weighted.length) cIssues.push({ code: "PACING_NOT_APPLIED", blocking: false, lineIds: weighted.map(l => l.id), message: `Weighted pacing asked by ${weighted.map(l => l.id).join(", ")}: a campaign lifetime budget cannot carry it. The platform spreads it alone.` });
    }
    const strict = naming.enforcement === "block", lineIds = lines.map(l => l.id);
    if (gaps.empty.size) cIssues.push({ code: "NAMING_EMPTY", blocking: true, lineIds, message: `The naming convention leaves the ${[...gaps.empty].join(", ")} name empty for ${campaignName || campaignKey}: give its fields values (attributes of the line or creative) or fix the template.` });
    if (gaps.unresolved.size) cIssues.push({ code: "NAMING_UNRESOLVED", blocking: strict, lineIds, message: `No value for ${[...gaps.unresolved].join(", ")} in ${campaignName || campaignKey}: set these attributes on the line or creative${naming.placeholder ? `; "${naming.placeholder}" is written meanwhile` : ", or the field is left out"}.` });
    if (gaps.required.size) cIssues.push({ code: "NAMING_REQUIRED", blocking: true, lineIds, message: `${[...gaps.required].join(", ")} must have a value in ${campaignName || campaignKey}: set these attributes on the line or creative.` });
    if (gaps.long.size) cIssues.push({ code: "NAMING_TOO_LONG", blocking: true, lineIds, message: `Names too long for the platform or the convention: ${[...gaps.long].slice(0, 5).join("; ")}.` });
    for (const n of fieldNotes.values()) cIssues.push({ ...n, lineIds });
    if (gaps.misplaced.size) cIssues.push({ code: "NAMING_MISPLACED", blocking: strict, lineIds, message: `${[...gaps.misplaced].join(", ")} belong to a lower level (ad set or ad) and are left out of ${campaignName || campaignKey}.` });
    campaigns.push({ campaignKey, lineIds: lines.map(l => l.id), platform, accountRef, accountCurrency, accountTimezone, campaignName, objective: nativeObjective ?? "", budget, ...(bidStrategy ? { bidStrategy } : {}), adSets, issues: dedupe(cIssues).filter(i => !copiedAway(doc, i)) });
  }
  const byName = new Map<string, CampaignPlan[]>();
  for (const c of campaigns) byName.set(`${c.platform}|${c.accountRef}|${c.campaignName}`, [...(byName.get(`${c.platform}|${c.accountRef}|${c.campaignName}`) ?? []), c]);
  for (const same of byName.values()) if (same.length > 1 && !NAME_UNIQUE.has(same[0].platform)) for (const c of same) c.issues.push({ code: "CAMPAIGN_NAME_TWICE", blocking: false, lineIds: c.lineIds, message: `${same.length} campaigns of this plan are named ${c.campaignName} on the same account: the platform accepts it, but they look alike in its manager. A naming token for what sets them apart, or a campaign name on the line, tells them apart.` });
  for (const same of byName.values()) if (same.length > 1 && NAME_UNIQUE.has(same[0].platform)) for (const c of same) c.issues.push({ code: "CAMPAIGN_NAME_TWICE", blocking: true, lineIds: c.lineIds, message: `${same.length} campaigns of this plan are named ${c.campaignName} on the same account: give each its own name (a naming token for the campaign type, or a campaign name on the line).` });
  return { campaigns, skipped, issues };
}
function dedupe(xs: Issue[]) {
  const seen = new Set<string>();
  return xs.filter(i => { const k = `${i.code}|${i.lineId ?? (i.lineIds ?? []).join(",")}|${i.creativeId ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
export function withUtm(doc: PlanDocument, url: string, names: Record<string, string>) {
  const utm = doc.utm;
  if (!utm || !Object.keys(utm.params).length) return url;
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  for (const [k, tpl] of Object.entries(utm.params)) {
    if (!utm.overwriteExisting && u.searchParams.has(k)) continue;
    let v = tpl.replace(/\{([a-zA-Z]+)\}/g, (_, t: string) => names[t] ?? "");
    if (utm.case === "lower") v = v.toLowerCase();
    u.searchParams.set(k, v);
  }
  return u.toString();
}
