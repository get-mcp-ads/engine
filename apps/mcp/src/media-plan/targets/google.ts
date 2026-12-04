import type { PlanDocument } from "../document";
import type { AdPlan, AdSetPlan } from "../translate";
import { copyOf, identityOf, key, newBuilt, oneDaily, pacedMessage, pickFile, ref, type BuildContext, type Built, type FilePick, type Group, type PlatformTarget } from "./shared";

type Row = Record<string, unknown>;
type Copy = NonNullable<ReturnType<typeof copyOf>>;
const CHANNEL: Record<string, Record<string, string>> = { search: { traffic: "SEARCH", sales: "SEARCH", leads: "SEARCH" }, demand_gen: { traffic: "DEMAND_GEN", sales: "DEMAND_GEN", leads: "DEMAND_GEN" } };
const OTHER_TYPE = "UNPREPARED_CAMPAIGN_TYPE";
const CARD_FIELD: Record<string, string> = { "1.91:1": "marketingImageAsset", "1:1": "squareMarketingImageAsset" };
const GEO: Record<string, string> = { FR: "2250", ES: "2724", IT: "2380", BE: "2056", CH: "2756", DE: "2276", NL: "2528", GB: "2826", US: "2840", PT: "2620", AT: "2040", PL: "2616", LU: "2442", IE: "2372", SE: "2752", DK: "2208", NO: "2578", FI: "2246", CA: "2124", AU: "2036" };
const LANGUAGE: Record<string, string> = { en: "1000", de: "1001", fr: "1002", es: "1003", it: "1004", nl: "1010", pt: "1014" };
const AGES: [number, number, string][] = [[18, 24, "AGE_RANGE_18_24"], [25, 34, "AGE_RANGE_25_34"], [35, 44, "AGE_RANGE_35_44"], [45, 54, "AGE_RANGE_45_54"], [55, 64, "AGE_RANGE_55_64"], [65, 200, "AGE_RANGE_65_UP"]];
const IMAGE_FIELD: Record<string, string> = { "1.91:1": "marketingImages", "1:1": "squareMarketingImages", "4:5": "portraitMarketingImages", "9:16": "tallPortraitMarketingImages" };
const CTA: Record<string, string> = { LEARN_MORE: "Learn more", SIGN_UP: "Sign up", SHOP_NOW: "Shop now", BUY_NOW: "Buy now", ORDER_NOW: "Order now", BOOK_NOW: "Book now", APPLY_NOW: "Apply now", GET_QUOTE: "Get quote",
  CONTACT_US: "Contact us", SUBSCRIBE: "Subscribe", DOWNLOAD: "Download", SEE_MORE: "See more", START_NOW: "Start now", VISIT_SITE: "Visit site", WATCH_NOW: "Watch now", PLAY_NOW: "Play now", DONATE_NOW: "Donate now",
  WATCH_MORE: "Watch now", GET_STARTED: "Start now", INSTALL_MOBILE_APP: "Download" };
const RSA = { headline: 30, description: 90, headlines: [3, 15], descriptions: [2, 4] } as const;
const DG = { headline: 40, description: 90, business: 25, texts: 5, images: 20, videos: 5 } as const;
const DG_MIN_EUR = 5;
const MAX_OPS = 100;
const micros = (n: number) => String(Math.round(n * 100) * 10000);
const noUtm = (url: string) => { try { const u = new URL(url); for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k); return u.toString(); } catch { return url; } };

const placeOf = (s: AdSetPlan) => s.targeting.place as { geo: Row; language?: Row } | undefined;

function political(doc: PlanDocument, lineId: string) {
  const line = doc.lines.find(l => l.id === lineId);
  return doc.rules.some(r => r.kind === "special_ad_category" && (!r.scope.platforms || r.scope.platforms.includes("google_ads")) && (!r.scope.lineIds || r.scope.lineIds.includes(lineId)) && (!r.scope.marketIds || (line && r.scope.marketIds.includes(line.marketId)))
    && /politi|election/i.test(`${r.text} ${JSON.stringify(r.params)}`));
}

function build(ctx: BuildContext): Built {
  const { doc, campaigns, account, targetId, assets, refText } = ctx;
  const out = newBuilt();
  const root = `customers/${account.accountId.replace(/-/g, "")}/`;
  const refuse = (lineId: string, code: string, message: string, creativeId?: string) => out.issues.push({ code, blocking: true, lineId, message, ...(creativeId ? { creativeId } : {}) });
  const field = (stepId: string, path: string, value: string, reason: string) => out.fields.push({ targetId, stepId, path, value, reason });
  const videos = new Map<string, unknown>();
  let text = false;
  const youtube = (pick: FilePick, title: string, description: string) => {
    if (videos.has(pick.assetId)) return videos.get(pick.assetId);
    const up = key(`up_${pick.assetId}`), ok = key(`${up}_ok`);
    out.steps.push({ id: up, label: `Upload ${pick.asset.name} to YouTube (unlisted)`, tool: "google_ads_upload_video", arguments: { currency: account.currency, title: title.slice(0, 100), description: description.slice(0, 5000), mimeType: pick.asset.mimeType, visibility: "UNLISTED", bytesBase64: { $asset: pick.assetId, field: "bytesBase64" } } });
    out.steps.push({ id: ok, label: `Wait for ${pick.asset.name}`, tool: "google_ads_get_video_upload", phase: "check", arguments: { currency: account.currency, uploadId: ref(up, "/uploadId") }, ready: { path: "/state", equals: "PROCESSED" } });
    const value = ref(ok, "/videoId", "abcdefghijk");
    videos.set(pick.assetId, value);
    return value;
  };

  campaigns.forEach((c, ci) => {
    const cs = key(`c${ci}`);
    const lines = c.lineIds.map(id => doc.lines.find(l => l.id === id)!);
    const each = (code: string, message: string) => { for (const l of c.lineIds) refuse(l, code, message); };
    const search = c.objective === "SEARCH", demandGen = c.objective === "DEMAND_GEN";
    if (!search && !demandGen) { const sub = lines[0]?.platformSubtype; each("GOOGLE_CAMPAIGN_TYPE_NOT_PREPARED", sub ? `${sub} campaigns are not prepared on Google Ads from a media plan yet; search and demand_gen are. Change the line's platformSubtype or launch it in Google Ads.` : "No Google campaign type on this line: set its platformSubtype to search or demand_gen."); return; }
    const first = c.adSets[0];
    if (!first) return;
    let daily: number | undefined;
    if (c.budget.level === "campaign") { if (c.budget.mode === "daily") daily = c.budget.dailyBudget; else each("GOOGLE_LIFETIME_BUDGET_NOT_PREPARED", `${c.campaignName}: a lifetime budget is not prepared on Google Ads from a plan yet. Give the line a daily budget.`); }
    else if (c.adSets.length > 1) each("GOOGLE_ADGROUP_BUDGETS", `${c.campaignName}: ${c.adSets.length} ad groups with their own budgets, and Google budgets the campaign. Put each line in its own campaign, or budget the campaign in the plan.`);
    else if (first.budget?.mode === "daily") { const d = oneDaily(ctx.doc, first); if (d == null) each("BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(first.name)); else daily = d; }
    else if (first.budget?.mode === "lifetime") each("GOOGLE_LIFETIME_BUDGET_NOT_PREPARED", `${first.name}: a lifetime budget is not prepared on Google Ads from a plan yet. Give the line a daily budget.`);
    if (daily != null && demandGen && account.currency === "EUR" && daily < DG_MIN_EUR) each("BUDGET_BELOW_PLATFORM_MIN", `${c.campaignName}: ${daily} EUR per day, and Google refuses a Demand Gen budget under ${DG_MIN_EUR} EUR per day.`);
    if (!daily && !out.issues.some(i => c.lineIds.includes(i.lineId!) && /BUDGET/.test(i.code))) each("BUDGET_MISSING", `${c.campaignName}: no daily budget for this Google campaign.`);
    const bids = new Set(c.adSets.map(s => `${s.optimizationGoal}|${s.bid.strategy}|${s.bid.amount ?? ""}`));
    const goal = first.optimizationGoal, amount = first.bid.amount, type = search ? "Search" : "Demand Gen";
    let bidding: Row | undefined;
    if (bids.size > 1) each("GOOGLE_BIDS_DIFFER", `${c.campaignName}: its lines bid or optimise differently, and Google bids per campaign. Give them one goal and one bid strategy.`);
    else if (goal === "link_clicks") {
      if (first.bid.strategy === "lowest_cost") bidding = { targetSpend: {} };
      else if (first.bid.strategy === "bid_cap" && search && typeof amount === "number") bidding = { targetSpend: { cpcBidCeilingMicros: micros(amount) } };
      else each("BID_UNSUPPORTED", `${first.bid.strategy} bidding is not prepared on Google ${type} for clicks: use lowest cost${search ? ", or a bid cap with its amount" : ""}.`);
    } else if (goal === "conversions") {
      if (first.bid.strategy === "lowest_cost") bidding = { maximizeConversions: {} };
      else if (first.bid.strategy === "cost_cap" && typeof amount === "number") bidding = search ? { maximizeConversions: { targetCpaMicros: micros(amount) } } : { targetCpa: { targetCpaMicros: micros(amount) } };
      else each("BID_UNSUPPORTED", `${first.bid.strategy} bidding is not prepared on Google ${type} for conversions: use lowest cost (Maximize conversions), or a cost cap as the target CPA.`);
    } else if (goal === "value") {
      if (first.bid.strategy === "lowest_cost") bidding = { maximizeConversionValue: {} };
      else if (first.bid.strategy === "min_roas" && search && typeof amount === "number") bidding = { maximizeConversionValue: { targetRoas: amount } };
      else each("BID_UNSUPPORTED", `${first.bid.strategy} bidding is not prepared on Google ${type} for conversion value: use lowest cost (Maximize conversion value)${search ? ", or a minimum ROAS as the target ROAS" : ""}.`);
    }
    for (const s of c.adSets) {
      if (!["link_clicks", "conversions", "value"].includes(s.optimizationGoal)) refuse(s.lineId, "GOAL_NOT_PREPARED", `${s.optimizationGoal} is not prepared on Google ${type}: it bids for link clicks, conversions or conversion value.`);
      if (s.frequencyCap) refuse(s.lineId, "FREQUENCY_CAP_NOT_PREPARED", "A frequency cap is not prepared on Google Ads from a plan yet.");
      if (s.brandSafety) refuse(s.lineId, "BRAND_SAFETY_NOT_PREPARED", "Brand safety rules are not prepared on Google Ads from a plan yet: set content exclusions in Google Ads.");
      if (s.dayparting && demandGen) refuse(s.lineId, "SCHEDULE_NOT_PREPARED", "Ad scheduling by weekday is not prepared on Google Demand Gen from a plan yet.");
      if ((s.targeting.includeAudiences as unknown[] | undefined)?.length || (s.targeting.excludeAudiences as unknown[] | undefined)?.length) refuse(s.lineId, "GOOGLE_AUDIENCE_NOT_PREPARED", "Audience lists are not prepared on Google Ads from a plan yet: target them in Google Ads, or remove them from the line.");
      if ((s.targeting.os as unknown[] | undefined)?.length) refuse(s.lineId, "GOOGLE_OS_NOT_PREPARED", "Operating system targeting is not prepared on Google Ads from a plan yet.");
      if (political(doc, s.lineId)) refuse(s.lineId, "GOOGLE_POLITICAL_NOT_PREPARED", "This line is political advertising: Google needs the advertiser's election ads verification, which is not prepared from a plan.");
    }
    const flightStart = c.adSets.map(s => s.flight.startInAccount).sort()[0], flightEnd = c.adSets.map(s => s.flight.endInAccount).sort().at(-1)!;
    const campaignTemp = `${root}campaigns/-2`;
    const camp: Row = { resourceName: campaignTemp, name: c.campaignName, status: "PAUSED", advertisingChannelType: c.objective, campaignBudget: `${root}campaignBudgets/-1`, ...bidding,
      ...(search ? { networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true, targetContentNetwork: false, targetPartnerSearchNetwork: false } } : {}),
      startDateTime: flightStart, endDateTime: flightEnd, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" };
    const ops: Row[] = [
      { kind: "campaignBudgetOperation", create: { resourceName: `${root}campaignBudgets/-1`, name: `${c.campaignName} budget`, amountMicros: micros(daily ?? 0), period: "DAILY", deliveryMethod: "STANDARD", explicitlyShared: false } },
      { kind: "campaignOperation", create: camp },
    ];
    if (search) {
      const markets = new Set(c.adSets.map(s => JSON.stringify([s.targeting.countries, s.targeting.languages ?? null, s.dayparting?.excludedWeekdays ?? null, placeOf(s)?.geo ?? null])));
      if (markets.size > 1) each("GOOGLE_CAMPAIGN_MARKETS_DIFFER", `${c.campaignName}: its lines target different countries, languages or days, and Google Search targets them per campaign. Split the lines into campaigns.`);
      for (const op of places(first, first.lineId)) ops.push({ kind: "campaignCriterionOperation", create: { campaign: campaignTemp, ...op } });
      if (first.dayparting) for (const day of ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].filter(d => !first.dayparting!.excludedWeekdays.includes(d.slice(0, 3).toLowerCase())))
        ops.push({ kind: "campaignCriterionOperation", create: { campaign: campaignTemp, adSchedule: { dayOfWeek: day, startHour: 0, startMinute: "ZERO", endHour: 24, endMinute: "ZERO" } } });
    }
    out.steps.push({ id: cs, label: `${search ? "Search" : "Demand Gen"} campaign ${c.campaignName}`, tool: "google_ads_apply_plan", arguments: { currency: account.currency, operations: ops } });
    field(cs, "/operations/1/create/name", c.campaignName, `Name from the media plan (${refText}).`);
    field(cs, "/operations/1/create/startDateTime", flightStart, `Flight start of the media plan, in the account time zone (${c.accountTimezone}).`);
    field(cs, "/operations/1/create/endDateTime", flightEnd, `Flight end of the media plan, in the account time zone (${c.accountTimezone}).`);
    if (daily) { out.daily += daily; out.provenance[`${targetId}/${cs}/operations/0/create/amountMicros`] = { source: "user", reference: `${refText}, ${c.budget.level === "campaign" ? "campaign budget" : `line ${first.lineId}`}` }; }
    out.provenance[`${targetId}/${cs}/operations/1/create/containsEuPoliticalAdvertising`] = { source: "proposal", reference: "No political special ad category in the media plan" };
    if (search) out.provenance[`${targetId}/${cs}/operations/1/create/networkSettings`] = { source: "proposal", reference: "Search line: Google Search and search partners, no display expansion" };
    const labels = (placeOf(first)?.geo.labels as string[] | undefined) ?? [];
    let n = 0;
    ops.forEach((op, i) => { const g = (op.create as Row).location as Row | undefined; if (g) { const label = labels[n++]; field(cs, `/operations/${i}/create/location/geoTargetConstant`, String(g.geoTargetConstant), `Market of line ${first.lineId}${label ? `: ${label}` : ""}.`); } });
    const campaignRef = ref(cs, "/result/mutateOperationResponses/1/campaignResult/resourceName", `${root}campaigns/1`);
    c.adSets.forEach((s, si) => (search ? searchGroup : demandGenGroup)(s, key(`c${ci}s${si}`), campaignRef, c.campaignName, c.accountRef));
  });

  function places(s: AdSetPlan, lineId: string): Row[] {
    const place = placeOf(s);
    if (place) {
      const geo = (place.geo.criteria as Row[] | undefined) ?? [], constants = (place.language?.languageConstants ?? {}) as Record<string, string>;
      if (!geo.length) refuse(lineId, "LOCATION_UNRESOLVED", "Google found no location to target for this line's market.");
      return [...geo, ...((s.targeting.languages as string[] | undefined) ?? []).filter(l => constants[l]).map(l => ({ language: { languageConstant: constants[l] } }))];
    }
    const countries = (s.targeting.countries as string[] | undefined) ?? [];
    const missing = countries.filter(x => !GEO[x]);
    if (!countries.length || missing.length) refuse(lineId, "LOCATION_UNRESOLVED", `No Google country criterion known for ${missing.join(", ") || "this line's market"}.`);
    const languages = (s.targeting.languages as string[] | undefined) ?? [];
    const unknown = languages.filter(l => !LANGUAGE[l.toLowerCase().slice(0, 2)]);
    if (unknown.length) refuse(lineId, "LANGUAGE_UNRESOLVED", `No Google language criterion known for ${unknown.join(", ")}.`);
    return [...countries.filter(x => GEO[x]).map(x => ({ location: { geoTargetConstant: `geoTargetConstants/${GEO[x]}` } })),
      ...languages.filter(l => LANGUAGE[l.toLowerCase().slice(0, 2)]).map(l => ({ language: { languageConstant: `languageConstants/${LANGUAGE[l.toLowerCase().slice(0, 2)]}` } }))];
  }
  function ages(s: AdSetPlan): [number, number] | null {
    const lo = Math.max(18, Number(s.targeting.ageMin ?? 18)), hi = Number(s.targeting.ageMax ?? 65);
    if (!AGES.some(([a]) => a === lo) || !(hi >= 65 || AGES.some(([, b]) => b === hi))) { refuse(s.lineId, "GOOGLE_AGE_UNALIGNED", `Ages ${s.targeting.ageMin ?? 18}-${s.targeting.ageMax ?? 65}: Google targets the brackets 18-24, 25-34, 35-44, 45-54, 55-64 and 65+. Set the audience's ages on those bounds.`); return null; }
    return [lo, Math.min(hi, 65)];
  }
  function adGroupSteps(s: AdSetPlan, ss: string, ops: Row[], label: string, split = (_: Row) => false) {
    const head = ops.filter(o => !split(o)), rest = ops.filter(split);
    if (head.length > MAX_OPS) { refuse(s.lineId, "GOOGLE_ADGROUP_TOO_LARGE", `${s.name}: ${head.length} Google operations for one ad group, and one request takes ${MAX_OPS}. Split the line's creatives.`); return; }
    const all = [...head, ...rest];
    const groupRef = ref(ss, "/result/mutateOperationResponses/0/adGroupResult/resourceName", `${root}adGroups/1`);
    for (let k = 0; k * MAX_OPS < all.length; k++) {
      const chunk = all.slice(k * MAX_OPS, (k + 1) * MAX_OPS).map(o => (k ? { ...o, create: { ...(o.create as Row), adGroup: groupRef } } : o));
      out.steps.push({ id: k ? key(`${ss}k${k + 1}`) : ss, label: k ? `Keywords of ${s.name}, part ${k + 1}` : label, tool: "google_ads_apply_plan", arguments: { currency: account.currency, operations: chunk } });
    }
  }

  function searchGroup(s: AdSetPlan, ss: string, campaignRef: unknown) {
    const line = doc.lines.find(l => l.id === s.lineId);
    const temp = `${root}adGroups/-1`;
    const ops: Row[] = [{ kind: "adGroupOperation", create: { resourceName: temp, name: s.name, status: "PAUSED", type: "SEARCH_STANDARD", campaign: campaignRef } }];
    const range = ages(s);
    if (range) for (const [a, b, type] of AGES) if (b < range[0] || a > range[1]) ops.push({ kind: "adGroupCriterionOperation", create: { adGroup: temp, ageRange: { type }, negative: true } });
    const genders = (s.targeting.genders as string[] | undefined) ?? [];
    if (genders.length === 1) ops.push({ kind: "adGroupCriterionOperation", create: { adGroup: temp, gender: { type: genders[0] === "female" ? "MALE" : "FEMALE" }, negative: true } });
    s.ads.forEach(ad => {
      const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
      if (cr.format !== "text") { refuse(s.lineId, "GOOGLE_FORMAT_NOT_PREPARED", `${cr.name}: Search lines show responsive search ads. Give this line a text creative with headlines and descriptions.`, cr.id); return; }
      const copy = copyOf(doc, cr.id, ad.language), headlines = copy?.headlines ?? [], descriptions = copy?.descriptions ?? [];
      if (!ad.url) { refuse(s.lineId, "DESTINATION_MISSING", `${ad.name}: no destination URL.`, cr.id); return; }
      if (headlines.length < RSA.headlines[0] || descriptions.length < RSA.descriptions[0]) { refuse(s.lineId, "COPY_MISSING", `${cr.name}: a responsive search ad needs ${RSA.headlines[0]} headlines and ${RSA.descriptions[0]} descriptions in ${ad.language}; the plan has ${headlines.length} and ${descriptions.length}.`, cr.id); return; }
      if (headlines.length > RSA.headlines[1] || descriptions.length > RSA.descriptions[1]) { refuse(s.lineId, "COPY_TOO_MANY", `${cr.name}: a responsive search ad takes at most ${RSA.headlines[1]} headlines and ${RSA.descriptions[1]} descriptions.`, cr.id); return; }
      const long = [...headlines.filter(h => h.length > RSA.headline).map(h => `headline "${h}" (${h.length})`), ...descriptions.filter(d => d.length > RSA.description).map(d => `description "${d}" (${d.length})`)];
      if (long.length) { refuse(s.lineId, "COPY_TOO_LONG", `${cr.name}: ${long.join(", ")} past Google's ${RSA.headline} characters per headline and ${RSA.description} per description. Shorten them in the plan.`, cr.id); return; }
      const k = ops.length;
      ops.push({ kind: "adGroupAdOperation", create: { adGroup: temp, status: "PAUSED", ad: { finalUrls: [ad.url], responsiveSearchAd: { headlines: headlines.map(t => ({ text: t })), descriptions: descriptions.map(t => ({ text: t })) } } } });
      field(ss, `/operations/${k}/create/ad/finalUrls/0`, ad.url, `Destination with the plan's UTM (${refText}).`);
      out.provenance[`${targetId}/${ss}/operations/${k}/create/ad/responsiveSearchAd`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
      out.ads++; text = true;
    });
    const keywords = [...new Map((line?.keywords ?? []).map(w => [`${w.text.toLowerCase()}|${w.match}|${w.negative}`, w])).values()];
    if (!keywords.some(w => !w.negative)) refuse(s.lineId, "KEYWORDS_MISSING", "A Search line needs keywords: add them to the line in the plan.");
    const bad = keywords.filter(w => /[!@%^*()={};~`<>?\\|,]/.test(w.text) || w.text.trim().split(/\s+/).length > 10);
    if (bad.length) refuse(s.lineId, "KEYWORD_INVALID", `Google refuses these keywords (more than 10 words, or ! @ % , * and similar characters): ${bad.map(w => `"${w.text}"`).join(", ")}.`);
    const isKeyword = (o: Row) => !!(o.create as Row).keyword;
    for (const w of keywords) ops.push({ kind: "adGroupCriterionOperation", create: { adGroup: temp, keyword: { text: w.text, matchType: w.match.toUpperCase() }, ...(w.negative ? { negative: true } : {}) } });
    adGroupSteps(s, ss, ops, `Ad group ${s.name}`, isKeyword);
    field(ss, "/operations/0/create/name", s.name, `Name from the media plan (${refText}).`);
  }

  function demandGenGroup(s: AdSetPlan, ss: string, campaignRef: unknown, campaignName: string, accountRef: string) {
    const line = doc.lines.find(l => l.id === s.lineId);
    const temp = `${root}adGroups/-1`;
    let next = 2;
    const ops: Row[] = [{ kind: "adGroupOperation", create: { resourceName: temp, name: s.name, status: "PAUSED", campaign: campaignRef } }];
    if (line?.keywords?.length) refuse(s.lineId, "KEYWORDS_NOT_APPLICABLE", "Demand Gen does not use keywords: remove them from this line, or make it a Search line.");
    for (const op of places(s, s.lineId)) ops.push({ kind: "adGroupCriterionOperation", create: { adGroup: temp, ...op } });
    const range = ages(s);
    if ((s.targeting.genders as string[] | undefined)?.length) refuse(s.lineId, "GOOGLE_GENDER_NOT_PREPARED", "Gender targeting is not prepared on Google Demand Gen from a plan yet.");
    if (range && (range[0] > 18 || range[1] < 65)) {
      const as = key(`${ss}aud`);
      out.steps.push({ id: as, label: `Audience ${s.name}`, tool: "google_ads_apply_plan", arguments: { currency: account.currency, operations: [{ kind: "audienceOperation", create: { name: `${campaignName} ${s.name} ${range[0]}-${range[1] >= 65 ? "65+" : range[1]}`.slice(0, 255), dimensions: [{ age: { ageRanges: [{ minAge: range[0], ...(range[1] < 65 ? { maxAge: range[1] } : {}) }], includeUndetermined: true } }] } }] } });
      ops.push({ kind: "adGroupCriterionOperation", create: { adGroup: temp, audience: { audience: ref(as, "/result/mutateOperationResponses/0/audienceResult/resourceName", `${root}audiences/1`) } } });
    }
    const { identity, brand } = identityOf(doc, s.lineId, "google_ads", accountRef);
    const id = identity as { brandName?: string; logoCreativeId?: string } | undefined;
    if (!id?.brandName || !id.logoCreativeId) { refuse(s.lineId, "IDENTITY_MISSING", `No Google business name and logo for ${brand?.name ?? "this brand"} on ${account.accountId}: add brandName and logoCreativeId to its google_ads identity.`); return; }
    if (id.brandName.length > DG.business) { refuse(s.lineId, "COPY_TOO_LONG", `Business name "${id.brandName}" past Google's ${DG.business} characters.`); return; }
    const logoCr = doc.creatives.find(x => x.id === id.logoCreativeId);
    const logo = logoCr && pickFile(doc, logoCr.id, "main", "google_ads", account.accountId, assets);
    if (!logoCr || !logo || logo.kind !== "image") { refuse(s.lineId, "MEDIA_MISSING", `${logoCr?.name ?? id.logoCreativeId}: no logo image for Google account ${account.accountId}.`, id.logoCreativeId); return; }
    if ((logoCr.ratios[0] ?? logoCr.files?.[0]?.ratio) !== "1:1") { refuse(s.lineId, "GOOGLE_LOGO_RATIO", `${logoCr.name}: Demand Gen needs a 1:1 logo.`, logoCr.id); return; }
    const made = new Map<string, unknown>();
    const asset = (pick: FilePick, body: () => Row): unknown => {
      if (pick.native) return { $asset: pick.assetId, field: "nativeId" };
      if (!made.has(pick.assetId)) { const rn = `${root}assets/-${next++}`; ops.push({ kind: "assetOperation", create: { resourceName: rn, name: `${campaignName} ${pick.asset.name}`.slice(0, 128), ...body() } }); made.set(pick.assetId, rn); }
      return made.get(pick.assetId);
    };
    const image = (pick: FilePick) => asset(pick, () => ({ imageAsset: { data: { $asset: pick.assetId, field: "bytesBase64" } } }));
    const ctas = new Map<string, string>();
    const cta = (value: string) => { if (!ctas.has(value)) { const rn = `${root}assets/-${next++}`; ops.push({ kind: "assetOperation", create: { resourceName: rn, callToActionAsset: { callToAction: value } } }); ctas.set(value, rn); } return ctas.get(value)!; };
    type Unit = { ads: AdPlan[]; picks: FilePick[]; names: string[]; copy: Copy; kind: "image" | "video"; ratios: string[]; cta?: string };
    const units = new Map<string, Unit>();
    const carousels: AdPlan[] = [];
    for (const ad of s.ads) {
      const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
      if (cr.format === "carousel") { carousels.push(ad); continue; }
      if (cr.format !== "image" && cr.format !== "video") { refuse(s.lineId, "GOOGLE_FORMAT_NOT_PREPARED", `${cr.name}: ${cr.format} creatives are not prepared on Google Demand Gen from a plan yet; image and video are.`, cr.id); continue; }
      const main = pickFile(doc, cr.id, "main", "google_ads", account.accountId, assets);
      if (!main) { refuse(s.lineId, "MEDIA_MISSING", `${cr.name}: no file for Google account ${account.accountId}.`, cr.id); continue; }
      if (!ad.url) { refuse(s.lineId, "DESTINATION_MISSING", `${ad.name}: no destination URL.`, cr.id); continue; }
      const copy = copyOf(doc, cr.id, ad.language);
      if (!copy || !(copy.headlines?.length || copy.headline) || !copy.primaryText) { refuse(s.lineId, "COPY_MISSING", `${cr.name}: Demand Gen needs a headline and a primary text in ${ad.language}.`, cr.id); continue; }
      const ratio = cr.ratios.length === 1 ? cr.ratios[0] : cr.files?.find(f => (f.role ?? "main") === "main")?.ratio;
      if (main.kind === "image" && !IMAGE_FIELD[ratio ?? ""]) { refuse(s.lineId, "GOOGLE_IMAGE_RATIO_UNSUPPORTED", `${cr.name}: ${ratio ?? "no single"} ratio. Demand Gen images are 1.91:1, 1:1, 4:5 or 9:16.`, cr.id); continue; }
      const action = copy.cta?.toUpperCase();
      if (action && !CTA[action]) { refuse(s.lineId, "CTA_UNSUPPORTED", `${cr.name}: call to action ${copy.cta} has no Google equivalent.`, cr.id); continue; }
      const sig = JSON.stringify([main.kind, cr.code, cr.version, copy.headline, copy.headlines, copy.description, copy.descriptions, copy.primaryText, action ?? null, noUtm(ad.url)]);
      const u = units.get(sig) ?? { ads: [], picks: [], names: [], copy, kind: main.kind, ratios: [], ...(action ? { cta: action } : {}) };
      if (!u.picks.some(p => p.assetId === main.assetId)) { u.picks.push(main); u.ratios.push(ratio ?? ""); u.names.push(cr.name); }
      u.ads.push(ad);
      units.set(sig, u);
    }
    const logoRef = image(logo);
    for (const u of units.values()) {
      const ad = u.ads[0], cr = doc.creatives.find(x => x.id === ad.creativeId)!, copy = u.copy;
      const names = u.names.join(", ");
      const headlines = copy.headlines ?? [copy.headline!];
      const descriptions = copy.descriptions ?? (u.kind === "image" ? [...new Set([copy.primaryText!, copy.description].filter((x): x is string => !!x))] : [copy.description ?? copy.primaryText!]);
      const long = [...headlines.filter(h => h.length > DG.headline).map(h => `headline "${h}" (${h.length})`), ...descriptions.filter(d => d.length > DG.description).map(d => `description "${d}" (${d.length})`),
        ...(u.kind === "video" && copy.primaryText!.length > DG.description ? [`long headline "${copy.primaryText}" (${copy.primaryText!.length})`] : [])];
      if (long.length) { refuse(s.lineId, "COPY_TOO_LONG", `${names}: ${long.join(", ")} past Google's ${DG.headline} characters per headline and ${DG.description} per description. Shorten them in the plan.`, cr.id); continue; }
      if (headlines.length > DG.texts || descriptions.length > DG.texts) { refuse(s.lineId, "COPY_TOO_MANY", `${names}: Demand Gen takes at most ${DG.texts} headlines and ${DG.texts} descriptions.`, cr.id); continue; }
      let spec: Row, format: string, groupPath: string, media: Group["media"];
      if (u.kind === "image") {
        if (!u.ratios.some(r => r === "1.91:1" || r === "1:1")) { refuse(s.lineId, "GOOGLE_IMAGE_RATIO_MISSING", `${names}: a Demand Gen image ad needs a 1.91:1 or 1:1 image beside its 4:5 and 9:16 ones. Add one to the plan.`, cr.id); continue; }
        if (u.picks.length > DG.images) { refuse(s.lineId, "COPY_TOO_MANY", `${names}: a Demand Gen ad takes at most ${DG.images} images.`, cr.id); continue; }
        spec = { headlines: headlines.map(t => ({ text: t })), descriptions: descriptions.map(t => ({ text: t })), businessName: id.brandName, logoImages: [{ asset: logoRef }], ...(u.cta ? { callToActionText: CTA[u.cta] } : {}) };
        u.picks.forEach((p, i) => { const f = IMAGE_FIELD[u.ratios[i]]; spec[f] = [...((spec[f] as Row[] | undefined) ?? []), { asset: image(p) }]; });
        format = "demandGenMultiAssetAd"; groupPath = ""; media = [...u.picks, logo].filter((p, i, all) => all.findIndex(x => x.assetId === p.assetId) === i).map(p => ({ assetId: p.assetId, role: "variant" as const }));
      } else {
        if (u.picks.length > DG.videos) { refuse(s.lineId, "COPY_TOO_MANY", `${names}: a Demand Gen video ad takes at most ${DG.videos} videos.`, cr.id); continue; }
        const vids = u.picks.map((p, i) => (p.native ? { $asset: p.assetId, field: "nativeId" } : asset(p, () => ({ youtubeVideoAsset: { youtubeVideoId: youtube(p, `${id.brandName} ${u.names[i]}`, copy.primaryText!) } }))));
        spec = { videos: vids.map(v => ({ asset: v })), headlines: headlines.map(t => ({ text: t })), longHeadlines: [{ text: copy.primaryText }], descriptions: descriptions.map(t => ({ text: t })), businessName: { text: id.brandName }, logoImages: [{ asset: logoRef }], ...(u.cta ? { callToActions: [{ asset: cta(u.cta) }] } : {}) };
        format = "demandGenVideoResponsiveAd"; groupPath = "/videos"; media = u.picks.map(p => ({ assetId: p.assetId, role: "variant" as const }));
      }
      const at = ops.length;
      ops.push({ kind: "adGroupAdOperation", create: { adGroup: temp, status: "PAUSED", ad: { name: ad.name, finalUrls: [ad.url!], [format]: spec } } });
      field(ss, `/operations/${at}/create/ad/name`, ad.name, `Name from the media plan (${refText})${u.ads.length > 1 ? `, ad of ${cr.name} carrying ${u.ads.length - 1} other ratio${u.ads.length > 2 ? "s" : ""} of the same creative` : ""}.`);
      field(ss, `/operations/${at}/create/ad/finalUrls/0`, ad.url!, `Destination with the plan's UTM (${refText}).`);
      out.provenance[`${targetId}/${ss}/operations/${at}/create/ad/${format}`] = { source: "user", reference: `${refText}, creative ${u.ads.map(a => a.creativeId).join(" + ")}` };
      out.groups.push({ id: key(`g_${ss}_${at}`), label: names.slice(0, 200), format: u.kind, media, uses: [{ targetId, stepId: ss, path: `/operations/${at}/create/ad/${format}${groupPath}` }] });
      out.ads++;
    }
    let carouselAds = 0;
    carousels.forEach((ad, k) => {
      const cr = doc.creatives.find(x => x.id === ad.creativeId)!, copy = copyOf(doc, cr.id, ad.language);
      const cards = (cr.files ?? []).filter(f => (f.role ?? "main") === "main").map(f => ({ f, pick: pickFile(doc, cr.id, "main", "google_ads", account.accountId, assets, f) }));
      if (cards.length < 2 || cards.length > 10) { refuse(s.lineId, "CAROUSEL_CARDS", `${cr.name}: a Demand Gen carousel takes 2 to 10 cards, and this one has ${cards.length}.`, cr.id); return; }
      if (cards.some(c => !c.pick || c.pick.kind !== "image")) { refuse(s.lineId, "MEDIA_MISSING", `${cr.name}: every card of a Demand Gen carousel needs an image for Google account ${account.accountId}.`, cr.id); return; }
      const odd = cards.find(c => !CARD_FIELD[c.f.ratio ?? ""]);
      if (odd) { refuse(s.lineId, "GOOGLE_IMAGE_RATIO_UNSUPPORTED", `${cr.name}: card ${odd.f.name ?? ""} is ${odd.f.ratio ?? "of no stated ratio"}. Demand Gen carousel cards are 1.91:1 or 1:1 images.`, cr.id); return; }
      if (new Set(cards.map(c => c.f.ratio)).size > 1) { refuse(s.lineId, "GOOGLE_CAROUSEL_RATIOS_DIFFER", `${cr.name}: its cards are ${[...new Set(cards.map(c => c.f.ratio))].join(" and ")}, and Google wants every card of a Demand Gen carousel in one ratio. Give its cards one ratio in the plan.`, cr.id); return; }
      if (!ad.url) { refuse(s.lineId, "DESTINATION_MISSING", `${ad.name}: no destination URL.`, cr.id); return; }
      const headline = copy?.headline ?? copy?.headlines?.[0], description = copy?.description ?? copy?.primaryText;
      if (!headline || !description) { refuse(s.lineId, "COPY_MISSING", `${cr.name}: a Demand Gen carousel needs a headline and a description in ${ad.language}.`, cr.id); return; }
      if (headline.length > DG.headline || description.length > DG.description) { refuse(s.lineId, "COPY_TOO_LONG", `${cr.name}: Demand Gen takes ${DG.headline} characters per headline and ${DG.description} per description.`, cr.id); return; }
      const action = copy?.cta?.toUpperCase();
      if (action && !CTA[action]) { refuse(s.lineId, "CTA_UNSUPPORTED", `${cr.name}: call to action ${copy!.cta} has no Google equivalent.`, cr.id); return; }
      const cardSteps = cards.map((c, i) => {
        const imgStep = key(`${ss}car${k}i${i}`), cardStep = key(`${ss}car${k}c${i}`);
        out.steps.push({ id: imgStep, label: `Image ${i + 1} of ${cr.name}`.slice(0, 200), tool: "google_ads_apply_plan", arguments: { currency: account.currency, operations: [{ kind: "assetOperation", create: { name: `${campaignName} ${cr.name} ${i + 1}`.slice(0, 128), imageAsset: { data: { $asset: c.pick!.assetId, field: "bytesBase64" } } } }] } });
        out.steps.push({ id: cardStep, label: `Card ${i + 1} of ${cr.name}`.slice(0, 200), tool: "google_ads_apply_plan", arguments: { currency: account.currency, operations: [{ kind: "assetOperation", create: { finalUrls: [ad.url!], demandGenCarouselCardAsset: { headline, [CARD_FIELD[c.f.ratio!]]: ref(imgStep, "/result/mutateOperationResponses/0/assetResult/resourceName", `${root}assets/1`), ...(action ? { callToActionText: CTA[action] } : {}) } } }] } });
        return cardStep;
      });
      const at = ops.length;
      const spec = { businessName: id.brandName, headline: { text: headline }, description: { text: description }, logoImage: { asset: logoRef }, ...(action ? { callToActionText: CTA[action] } : {}),
        carouselCards: cardSteps.map(cs => ({ asset: ref(cs, "/result/mutateOperationResponses/0/assetResult/resourceName", `${root}assets/1`) })) };
      ops.push({ kind: "adGroupAdOperation", create: { adGroup: temp, status: "PAUSED", ad: { name: ad.name, finalUrls: [ad.url], demandGenCarouselAd: spec } } });
      field(ss, `/operations/${at}/create/ad/name`, ad.name, `Name from the media plan (${refText}).`);
      field(ss, `/operations/${at}/create/ad/finalUrls/0`, ad.url, `Destination with the plan's UTM (${refText}).`);
      out.provenance[`${targetId}/${ss}/operations/${at}/create/ad/demandGenCarouselAd`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
      out.groups.push({ id: key(`g_${ss}_${at}`), label: cr.name.slice(0, 200), format: "carousel", media: cards.map(c => ({ assetId: c.pick!.assetId, role: "card" as const })), uses: [{ targetId, stepId: ss, path: `/operations/${at}/create/ad/demandGenCarouselAd/carouselCards` }] });
      out.ads++; carouselAds++;
    });
    if (!units.size && !carouselAds) return;
    adGroupSteps(s, ss, ops, `Ad group ${s.name}`);
    field(ss, "/operations/0/create/name", s.name, `Name from the media plan (${refText}).`);
    ops.forEach((op, i) => { const g = (op.create as Row).location as Row | undefined; if (g) field(ss, `/operations/${i}/create/location/geoTargetConstant`, String(g.geoTargetConstant), `Market of line ${s.lineId}.`); });
  }

  if (text) out.formats = ["text", ...new Set(out.groups.map(g => g.format as "image" | "video"))];
  return out;
}

export const googleTarget: PlatformTarget = {
  platform: "google_ads", tag: "google", label: "Google Ads",
  objective: (objective, line) => (CHANNEL[line.platformSubtype ?? ""] ? CHANNEL[line.platformSubtype!][objective] ?? null : OTHER_TYPE),
  build,
};
