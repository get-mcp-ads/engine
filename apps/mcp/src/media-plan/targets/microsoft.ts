import type { PlanLine } from "../document";
import { copyOf, key, newBuilt, oneDaily, pacedMessage, ref, type BuildContext, type Built, type PlatformTarget } from "./shared";

const LOCATION_IDS: Record<string, string> = { FR: "66" };
const TIME_ZONES: Record<string, string> = Object.fromEntries(([
  ["BrusselsCopenhagenMadridParis", "Europe/Paris Europe/Brussels Europe/Copenhagen Europe/Madrid"],
  ["AmsterdamBerlinBernRomeStockholmVienna", "Europe/Amsterdam Europe/Berlin Europe/Zurich Europe/Rome Europe/Stockholm Europe/Vienna"],
  ["GreenwichMeanTimeDublinEdinburghLisbonLondon", "Europe/Dublin Europe/Lisbon Europe/London"],
] as const).flatMap(([zone, ianas]) => ianas.split(" ").map(iana => [iana, zone])));
const LANGUAGES: Record<string, string> = { da: "Danish", nl: "Dutch", en: "English", fi: "Finnish", fr: "French", de: "German", it: "Italian", no: "Norwegian", nb: "Norwegian", pt: "Portuguese", es: "Spanish", sv: "Swedish" };
const MATCH = { broad: "Broad", phrase: "Phrase", exact: "Exact" } as const;
const HEADLINE = 30, DESCRIPTION = 90, MAX_DESCRIPTIONS = 4, CRITERIA_PER_CALL = 10, NEGATIVES_PER_CALL = 100;
const width = (t: string) => [...t].reduce((n, ch) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1), 0);
const day = (stamp: string) => { const [Year, Month, Day] = stamp.slice(0, 10).split("-").map(Number); return { Year, Month, Day }; };
const text = (Text: string) => ({ Asset: { Type: "TextAsset", Text } });
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

function objective(objective: string, line: PlanLine) {
  return objective === "traffic" && (line.platformSubtype ?? "search").toLowerCase() === "search" ? "Search" : null;
}

function build(ctx: BuildContext): Built {
  const { doc, campaigns, account, targetId, refText } = ctx;
  const out = newBuilt();
  out.formats = ["text"];
  const block = (lineIds: string[], code: string, message: string, creativeId?: string) => { for (const lineId of lineIds) out.issues.push({ code, blocking: true, lineId, message, ...(creativeId ? { creativeId } : {}) }); };
  campaigns.forEach((c, ci) => {
    const before = out.issues.length, first = c.adSets[0];
    if (!first) return;
    let daily: number | undefined;
    if (c.budget.level === "campaign" ? c.budget.mode === "lifetime" : first.budget?.mode === "lifetime") block(c.lineIds, "BUDGET_MODE_UNSUPPORTED", `${c.campaignName}: Microsoft Search campaigns take a daily budget only. Give the line a daily budget.`);
    else if (c.budget.level === "campaign") daily = c.budget.mode === "daily" ? c.budget.dailyBudget : undefined;
    else if (c.adSets.length > 1) block(c.lineIds, "MSA_ADGROUP_BUDGETS", `${c.campaignName}: ${c.adSets.length} ad groups with a budget each, and a Microsoft budget belongs to the campaign. Give these lines one campaign budget, or a campaign each.`);
    else if (first.budget?.mode === "daily") {
      const one = oneDaily(ctx.doc, first);
      if (one == null) block(c.lineIds, "BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(first.name));
      else daily = one;
    }
    if (out.issues.length === before && !(daily && daily > 0)) block(c.lineIds, "BUDGET_MISSING", `${c.campaignName}: no daily budget to set on the campaign.`);
    const bids = new Set(c.adSets.map(s => `${s.bid.strategy}|${s.bid.amount ?? ""}`));
    const bid = first.bid;
    const scheme = bid.strategy === "lowest_cost" ? { Type: "MaxClicks" } : bid.strategy === "bid_cap" && typeof bid.amount === "number" ? { Type: "MaxClicks", MaxCpc: { Amount: bid.amount } } : null;
    if (bids.size > 1) block(c.lineIds, "MSA_BID_CONFLICT", `${c.campaignName}: its lines bid differently, and a Microsoft campaign has one bid strategy. Give them the same bid or a campaign each.`);
    else if (!scheme) block(c.lineIds, "BID_UNSUPPORTED", `${bid.strategy} bidding is not prepared on Microsoft Search clicks: use lowest cost (Maximize clicks) or a bid cap (its maximum CPC).`);
    const timeZone = TIME_ZONES[first.flight.timezone];
    if (!timeZone) block(c.lineIds, "TIMEZONE_UNRESOLVED", `No Microsoft time zone known for ${first.flight.timezone}: the ad group dates would be read in another zone.`);
    if (c.campaignName.length > 128) block(c.lineIds, "NAME_TOO_LONG", `${c.campaignName}: Microsoft campaign names hold 128 characters at most.`);
    const countries = (s: typeof first) => (s.targeting.countries as string[] | undefined) ?? [];
    const place = (s: typeof first) => s.targeting.place as { geo: { criteria?: { LocationId: string }[]; labels?: string[] }; language?: { Languages?: Record<string, string> } } | undefined;
    const ids = (s: typeof first) => place(s) ? (place(s)!.geo.criteria ?? []).map(x => x.LocationId) : countries(s).map(cc => LOCATION_IDS[cc]);
    const shared = new Set(c.adSets.map(s => [...ids(s)].sort().join())).size === 1;
    const groups = c.adSets.map((s, si) => {
      const line = doc.lines.find(l => l.id === s.lineId);
      const t = s.targeting;
      if (s.optimizationGoal !== "link_clicks") block([s.lineId], "GOAL_NOT_PREPARED", `${s.optimizationGoal} is not prepared on Microsoft Search: a Search campaign is prepared for link clicks (Maximize clicks).`);
      if (s.flight.timezone !== first.flight.timezone) block([s.lineId], "TIMEZONE_CONFLICT", `${s.name}: its market is in ${s.flight.timezone} and its campaign in ${first.flight.timezone}; a Microsoft campaign reads every ad group date in one time zone. Give it its own campaign.`);
      if (s.name.length > 256) block([s.lineId], "NAME_TOO_LONG", `${s.name}: Microsoft ad group names hold 256 characters at most.`);
      const language = place(s)?.language?.Languages?.[s.language] ?? LANGUAGES[s.language.split("-")[0].toLowerCase()];
      if (!language) block([s.lineId], "LANGUAGE_UNSUPPORTED", `No Microsoft Search ad language for ${s.language}.`);
      const locations = ids(s);
      if (place(s)) { if (!locations.length) block([s.lineId], "LOCATION_UNRESOLVED", `Microsoft found no location to target for this line's market.`); }
      else if (!locations.length || locations.some(id => !id)) block([s.lineId], "LOCATION_UNRESOLVED", `No Microsoft location ID known for ${countries(s).filter(cc => !LOCATION_IDS[cc]).join(", ") || "this market"}: read it in bing_get_geo_file before this line is prepared.`);
      if ((t.os as string[] | undefined)?.length) block([s.lineId], "OS_TARGETING_NOT_PREPARED", `${s.name}: operating system targeting is not prepared on Microsoft Search.`);
      if (s.dayparting) block([s.lineId], "DAYPARTING_NOT_PREPARED", `No delivery on ${s.dayparting.excludedWeekdays.join(", ")}: a Microsoft ad schedule is not prepared from a plan yet. Lift the rule for this line.`);
      const genders = (t.genders as string[] | undefined) ?? [];
      if (genders.length === 1) block([s.lineId], "GENDER_NOT_PREPARED", `${s.name}: a Microsoft Search ad group cannot be restricted by gender. Remove the gender from this line's audience on Microsoft.`);
      const include = (t.includeAudiences as { nativeId: string | null }[] | undefined) ?? [], exclude = (t.excludeAudiences as { nativeId: string | null }[] | undefined) ?? [];
      const seen = new Set<string>();
      const keywords = (line?.keywords ?? []).filter(k => { const id = `${k.negative}|${k.match}|${k.text.trim().toLowerCase()}`; if (seen.has(id)) return false; seen.add(id); return true; });
      const positives = keywords.filter(k => !k.negative), negatives = keywords.filter(k => k.negative);
      if (!positives.length) block([s.lineId], "KEYWORDS_MISSING", `${s.name}: a Microsoft Search ad group needs keywords. Add the line's keywords to the plan.`);
      const broad = negatives.filter(k => k.match === "broad" && /\s/.test(k.text.trim()));
      if (broad.length) block([s.lineId], "NEGATIVE_MATCH_UNSUPPORTED", `Microsoft takes negative keywords in phrase or exact match only: make ${broad.map(k => `"${k.text}"`).join(", ")} phrase or exact in the plan.`);
      const ads = s.ads.map((ad, ai) => {
        const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
        if (cr.format !== "text") { block([s.lineId], "FORMAT_NOT_PREPARED", `${cr.name}: Microsoft Search lines take text creatives (responsive search ads); ${cr.format} ads are not prepared from a plan yet.`, cr.id); return null; }
        const copy = copyOf(doc, cr.id, ad.language);
        const heads = (copy?.headlines ?? []).map(h => h.trim()).filter(Boolean), descs = (copy?.descriptions ?? []).map(d => d.trim()).filter(Boolean);
        if (heads.length < 3 || descs.length < 2) { block([s.lineId], "COPY_MISSING", `${cr.name}: a responsive search ad needs 3 to 15 headlines and 2 to ${MAX_DESCRIPTIONS} descriptions in ${ad.language}.`, cr.id); return null; }
        if (descs.length > MAX_DESCRIPTIONS) { block([s.lineId], "COPY_TOO_MANY", `${cr.name}: ${descs.length} descriptions, and a Microsoft responsive search ad takes ${MAX_DESCRIPTIONS} at most.`, cr.id); return null; }
        const long = [...heads.filter(h => width(h) > HEADLINE), ...descs.filter(d => width(d) > DESCRIPTION)];
        if (long.length) { block([s.lineId], "COPY_TOO_LONG", `${cr.name}: Microsoft shows headlines of ${HEADLINE} characters and descriptions of ${DESCRIPTION} at most. Shorten ${long.map(x => `"${x}" (${width(x)})`).join(", ")} in the plan.`, cr.id); return null; }
        if (!ad.url) { block([s.lineId], "DESTINATION_MISSING", `${ad.name}: no destination URL.`, cr.id); return null; }
        return { ad, ai, cr, data: { Type: "ResponsiveSearch", Status: "Paused", FinalUrls: [ad.url], Headlines: heads.map(text), Descriptions: descs.map(text) } };
      });
      return { s, si, language, locations, include, exclude, positives, negatives, ads };
    });
    if (out.issues.length > before) return;

    const cs = key(`c${ci}`), parent = { campaignId: ref(cs, "/CampaignIds/0"), campaignType: "Search" };
    const languages = [...new Set(groups.map(g => g.language))];
    out.steps.push({ id: cs, label: `Campaign ${c.campaignName}`.slice(0, 200), tool: "bing_create_campaign", arguments: { data: { Name: c.campaignName, CampaignType: "Search", Status: "Paused", BudgetType: "DailyBudgetStandard", DailyBudget: daily, TimeZone: timeZone, Languages: languages, BiddingScheme: scheme } } });
    out.fields.push({ targetId, stepId: cs, path: "/data/Name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });
    out.provenance[`${targetId}/${cs}/data/DailyBudget`] = { source: "user", reference: c.budget.level === "campaign" ? refText : `${refText}, line ${first.lineId}` };
    out.daily += daily!;
    const criteria = (id: string, label: string, tool: string, scope: Record<string, unknown>, criterionType: string, list: Record<string, unknown>[], field?: (i: number) => { path: string; value: string; reason: string }) =>
      chunks(list, CRITERIA_PER_CALL).forEach((part, k) => {
        const stepId = key(`${id}${k ? k + 1 : ""}`);
        out.steps.push({ id: stepId, label: label.slice(0, 200), tool, arguments: { ...scope, criterionType, data: part.length === 1 ? part[0] : part } });
        if (field) part.forEach((_, i) => { const f = field(k * CRITERIA_PER_CALL + i); out.fields.push({ targetId, stepId, ...f, path: part.length === 1 ? `/data${f.path}` : `/data/${i}${f.path}` }); });
      });
    const location = (prefix: "Campaign" | "AdGroup", ids: string[]) => ids.map(LocationId => ({ Type: `Biddable${prefix}Criterion`, Criterion: { Type: "LocationCriterion", LocationId }, CriterionBid: { Type: "BidMultiplier", Multiplier: 0 } }));
    const market = (g: typeof groups[number]) => (i: number) => ({ path: "/Criterion/LocationId", value: g.locations[i], reason: `Market of line ${g.s.lineId} (${place(g.s)?.geo.labels?.[i] ?? countries(g.s)[i]}).` });
    if (shared) criteria(`c${ci}geo`, `Locations of ${c.campaignName}`, "bing_add_campaign_targeting", parent, "Targets", location("Campaign", groups[0].locations), market(groups[0]));
    criteria(`c${ci}intent`, `People in the locations of ${c.campaignName}`, "bing_add_campaign_targeting", parent, "Targets", [{ Type: "BiddableCampaignCriterion", Criterion: { Type: "LocationIntentCriterion", IntentOption: "PeopleIn" } }]);
    for (const g of groups) {
      const { s, si } = g, ss = key(`c${ci}s${si}`), scope = { ...parent, adGroupId: ref(ss, "/AdGroupIds/0") };
      const details = [...(g.include.length ? ["Audience"] : [])].map(CriterionTypeGroup => ({ CriterionTypeGroup, TargetAndBid: true }));
      const data: Record<string, unknown> = { Name: s.name, AdGroupType: "SearchStandard", Status: "Paused", StartDate: day(s.flight.start), EndDate: day(s.flight.end), ...(languages.length > 1 ? { Language: g.language } : {}), ...(details.length ? { Settings: [{ Type: "TargetSetting", Details: details }] } : {}) };
      out.steps.push({ id: ss, label: `Ad group ${s.name}`.slice(0, 200), tool: "bing_create_ad_group", arguments: { ...parent, data } });
      out.fields.push({ targetId, stepId: ss, path: "/data/Name", value: s.name, reason: `Name from the media plan (${refText}).` });
      out.provenance[`${targetId}/${ss}/data/StartDate`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      for (const x of g.ads) {
        if (!x) continue;
        const as = key(`${ss}a${x.ai}`);
        out.steps.push({ id: as, label: `Ad ${x.ad.name}`.slice(0, 200), tool: "bing_create_ad", arguments: { ...scope, data: x.data } });
        out.fields.push({ targetId, stepId: as, path: "/data/FinalUrls", value: [x.ad.url!], reason: `Destination of line ${s.lineId} with the plan's UTM (${refText}).` });
        for (const f of ["Headlines", "Descriptions"]) out.provenance[`${targetId}/${as}/data/${f}`] = { source: "user", reference: `${refText}, creative ${x.cr.id}` };
        out.ads++;
      }
      g.positives.forEach((k, n) => {
        const ks = key(`${ss}k${n}`);
        out.steps.push({ id: ks, label: `Keyword ${k.text} (${k.match})`.slice(0, 200), tool: "bing_create_keyword", arguments: { ...scope, data: { Text: k.text.trim(), MatchType: MATCH[k.match], Status: "Paused" } } });
        out.provenance[`${targetId}/${ks}/data/Text`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      });
      chunks(g.negatives, NEGATIVES_PER_CALL).forEach((part, n) => {
        const ns = key(`${ss}neg${n || ""}`);
        out.steps.push({ id: ns, label: `Negative keywords of ${s.name}`.slice(0, 200), tool: "bing_add_negative_keywords", arguments: { ...scope, keywords: part.map(k => ({ text: k.text.trim(), matchType: k.match === "exact" ? "Exact" : "Phrase" })) } });
        out.provenance[`${targetId}/${ns}/keywords`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      });
      if (!shared) criteria(`${ss}geo`, `Locations of ${s.name}`, "bing_add_ad_group_targeting", scope, "Targets", location("AdGroup", g.locations), market(g));
      const biddable = (Criterion: Record<string, unknown>) => ({ Type: "BiddableAdGroupCriterion", Criterion, CriterionBid: { Type: "BidMultiplier", Multiplier: 0 } });
      if (g.include.length) criteria(`${ss}aud`, `Audiences of ${s.name}`, "bing_add_ad_group_targeting", scope, "Audience", g.include.map(a => biddable({ Type: "AudienceCriterion", AudienceId: a.nativeId })));
      if (g.exclude.length) criteria(`${ss}exc`, `Excluded audiences of ${s.name}`, "bing_add_ad_group_targeting", scope, "Audience", g.exclude.map(a => ({ Type: "NegativeAdGroupCriterion", Criterion: { Type: "AudienceCriterion", AudienceId: a.nativeId } })));
    }
  });
  return out;
}

export const microsoftTarget: PlatformTarget = { platform: "bing_ads", tag: "microsoft", label: "Microsoft Advertising", noAgeTargeting: true, objective, build };
