import { copyOf, identityOf, key, newBuilt, oneDaily, pacedMessage, pickFile, ref, type BuildContext, type Built, type FilePick, type Group, type PlatformTarget } from "./shared";

const OBJECTIVE: Record<string, string> = { awareness: "IMPRESSIONS", traffic: "CLICKS", video_views: "VIDEO_VIEWABLE_IMPRESSIONS", sales: "CONVERSIONS", leads: "CONVERSIONS" };
const GOAL: Record<string, Record<string, { bidType: string; optimization?: string } | undefined>> = {
  IMPRESSIONS: { reach: { bidType: "CPM" }, impressions: { bidType: "CPM" } },
  CLICKS: { link_clicks: { bidType: "CPC" } },
  VIDEO_VIEWABLE_IMPRESSIONS: { video_views: { bidType: "CPV6", optimization: "VIDEO_VIEW_6S" } },
  CONVERSIONS: { conversions: { bidType: "CPM" } },
};
const CTAS = ["Apply Now", "Contact Us", "Download", "Get a Quote", "Get Showtimes", "Install", "Learn More", "Order Now", "Play Now", "Pre-order Now", "See Menu", "Shop Now", "Sign Up", "View More", "Watch Now", "Book Now", "Buy Tickets", "Get Directions", "Listen Now", "Read More", "Subscribe", "Visit Store", "Donate Now", "Remind Me"];
const CTA_ALIASES: Record<string, string> = { GET_QUOTE: "Get a Quote", INSTALL_MOBILE_APP: "Install", INSTALL_APP: "Install", PLAY_GAME: "Play Now", WATCH_MORE: "Watch Now", BOOK_TRAVEL: "Book Now", PRE_ORDER: "Pre-order Now" };
const LANGUAGES = new Set("AR CS DA DE EL EN ES FI FR HU IT JA KO NL NO PL PT RO SV VI ZH".split(" "));
const norm = (s: string) => s.trim().toUpperCase().replace(/[\s-]+/g, "_");
const ctaOf = (cta: string) => CTA_ALIASES[norm(cta)] ?? CTAS.find(c => norm(c) === norm(cta)) ?? null;
const micro = (amount: number) => Math.round(amount * 1e6);
const stamp = (utc: string, plusMs = 0) => new Date(Date.parse(utc) + plusMs).toISOString().replace(/\.\d{3}Z$/, "+00:00");
const TITLE_MAX = 300;

function build(ctx: BuildContext): Built {
  const { doc, campaigns, account, targetId, assets, refText } = ctx;
  const out = newBuilt();
  campaigns.forEach((c, ci) => {
    if (c.budget.level === "campaign") { for (const lineId of c.lineIds) out.issues.push({ code: "CAMPAIGN_BUDGET_NOT_PREPARED", blocking: true, lineId, message: `${c.campaignName}: Reddit campaign budgets (CBO) are not prepared from a plan yet. Put this line's budget on its ad group (budget level adset).` }); return; }
    const goals = GOAL[c.objective];
    if (!goals) { for (const lineId of c.lineIds) out.issues.push({ code: "OBJECTIVE_UNSUPPORTED", blocking: true, lineId, message: `${c.objective} campaigns are not prepared on Reddit.` }); return; }
    const cs = key(`c${ci}`);
    out.steps.push({ id: cs, label: `Campaign ${c.campaignName}`, tool: "reddit_create_campaign", arguments: { data: { name: c.campaignName, objective: c.objective, configured_status: "PAUSED", is_campaign_budget_optimization: false } } });
    out.fields.push({ targetId, stepId: cs, path: "/data/name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });
    c.adSets.forEach((s, si) => {
      const ss = key(`c${ci}s${si}`);
      const line = doc.lines.find(l => l.id === s.lineId);
      const fail = (code: string, message: string) => out.issues.push({ code, blocking: true, lineId: s.lineId, message });
      if (line?.platformSubtype) return fail("SUBTYPE_NOT_PREPARED", `Reddit ${line.platformSubtype} campaigns are not prepared from a plan: remove the subtype to create a standard campaign.`);
      const found = goals[s.optimizationGoal];
      if (!found) return fail("GOAL_NOT_PREPARED", `${s.optimizationGoal} ad groups are not prepared under a Reddit ${c.objective} campaign.`);
      const objective = doc.objectives.find(o => o.id === line?.objectiveId);
      const goal = c.objective === "CONVERSIONS" ? { ...found, optimization: objective?.conversionEvent?.reddit ?? (objective?.objective === "leads" ? "LEAD" : "PURCHASE") } : found;
      if (line && line.destination.type !== "web") return fail("DESTINATION_NOT_PREPARED", `${line.destination.type} destinations are not prepared on Reddit: Reddit ads here send to a website.`);
      const bid = s.bid.strategy === "lowest_cost" ? { bid_strategy: "BIDLESS" } : s.bid.strategy === "bid_cap" && typeof s.bid.amount === "number" ? { bid_strategy: "MANUAL_BIDDING", bid_value: micro(s.bid.amount) } : null;
      if (!bid) return fail("BID_NOT_PREPARED", `${s.bid.strategy} bidding is not prepared on Reddit: use lowest cost, or a bid cap with its amount.`);
      if (!s.budget) return fail("BUDGET_MISSING", `${s.name}: no ad group budget in the plan.`);
      if (s.frequencyCap) return fail("FREQUENCY_CAP_NOT_PREPARED", `Reddit ad groups take no frequency cap here: lift the ${s.frequencyCap.impressions} per ${s.frequencyCap.days} days cap for this line.`);
      if (s.brandSafety) return fail("BRAND_SAFETY_NOT_PREPARED", `Reddit inventory filters are not prepared from a plan: lift ${s.brandSafety.ruleIds.join(", ")} for this line.`);
      if (s.dayparting) return fail("DAYPARTING_NOT_PREPARED", `Reddit weekly schedules are not prepared from a plan: lift ${s.dayparting.ruleIds.join(", ")} for this line.`);
      if (s.targeting.os) return fail("OS_TARGETING_NOT_PREPARED", "Reddit device targeting is not prepared from a plan: remove the operating systems from this line's audience.");
      const place = s.targeting.place as { geo: { geolocations?: string[] }; language?: { languages?: string[] } } | undefined;
      const asked = ((s.targeting.languages as string[] | undefined) ?? []).map(l => l.slice(0, 2).toUpperCase());
      const languages = place ? (place.language?.languages ?? []).filter(l => asked.includes(l)) : asked;
      if (!place && languages.some(l => !LANGUAGES.has(l))) return fail("LANGUAGE_UNSUPPORTED", `Reddit does not target ${languages.filter(l => !LANGUAGES.has(l)).join(", ")}.`);
      if (place && !place.geo.geolocations?.length) return fail("LOCATION_UNRESOLVED", `${s.name}: no Reddit geolocation was found for this market.`);
      const { brand, identity } = identityOf(doc, s.lineId, "reddit_ads", c.accountRef);
      const profileId = identity && "profileId" in identity ? identity.profileId : undefined;
      const pixel = doc.accounts.find(a => a.id === c.accountRef)?.tracking.redditPixelId;
      const missing = [
        ...(!profileId || !/^t2_[\w-]{1,120}$/.test(profileId) ? [{ code: "IDENTITY_MISSING", message: `No Reddit profile (t2_...) for ${brand?.name ?? "this brand"} on ${account.accountId}: set the brand's reddit_ads identity profileId to a profile reddit_get_profiles lists for this account.` }] : []),
        ...(!pixel || !/^[a-z]\d_[\w-]{1,120}$/.test(pixel) ? [{ code: "PIXEL_MISSING", message: `No Reddit pixel on plan account ${c.accountRef}: Reddit requires one on every ad group. Set it from reddit_get_pixels for ${account.accountId}.` }] : []),
      ];
      if (missing.length) { for (const m of missing) fail(m.code, m.message); return; }
      const countries = place?.geo.geolocations ?? (s.targeting.countries as string[] | undefined) ?? [];
      const include = (s.targeting.includeAudiences as { nativeId: string | null }[] | undefined) ?? [], exclude = (s.targeting.excludeAudiences as { nativeId: string | null }[] | undefined) ?? [];
      const genders = (s.targeting.genders as string[] | undefined) ?? [];
      const targeting: Record<string, unknown> = { geolocations: countries, platforms: ["ALL"], expand_targeting: s.targeting.automaticAudience === true };
      if (languages.length) targeting.languages = languages;
      if (genders.length === 1) targeting.gender = genders[0] === "male" ? "MALE" : "FEMALE";
      if (include.length) targeting.custom_audience_ids = include.map(a => a.nativeId);
      if (exclude.length) targeting.excluded_custom_audience_ids = exclude.map(a => a.nativeId);
      const daily = s.budget.mode === "daily" ? oneDaily(ctx.doc, s) : null;
      if (s.budget.mode === "daily" && daily == null) return fail("BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(s.name));
      const budget = s.budget.mode === "daily" ? { goal_type: "DAILY_SPEND", goal_value: micro(daily ?? 0) } : { goal_type: "LIFETIME_SPEND", goal_value: micro(s.budget.lifetimeBudget) };
      if (s.budget.mode === "lifetime") out.lifetime = true; else out.daily += daily ?? 0;
      const data: Record<string, unknown> = {
        campaign_id: ref(cs, "/data/id"), name: s.name, configured_status: "PAUSED", ...bid, bid_type: goal.bidType, ...(goal.optimization ? { optimization_goal: goal.optimization } : {}),
        ...(c.objective === "CONVERSIONS" ? { view_through_conversion_type: objective?.attribution?.viewDays === 0 ? "SEVEN_DAY_CLICKS" : "SEVEN_DAY_CLICKS_ONE_DAY_VIEW" } : {}),
        ...budget, start_time: stamp(s.flight.startUtc), end_time: stamp(s.flight.endUtc, 1000), conversion_pixel_id: pixel, targeting,
      };
      out.steps.push({ id: ss, label: `Ad group ${s.name}`, tool: "reddit_create_ad_group", arguments: { data } });
      const lineRef = `${refText}, line ${s.lineId}`;
      out.fields.push({ targetId, stepId: ss, path: "/data/name", value: s.name, reason: `Name from the media plan (${refText}).` });
      out.fields.push({ targetId, stepId: ss, path: "/data/goal_value", value: budget.goal_value, reason: `${s.budget.mode === "daily" ? "Daily" : "Lifetime"} budget of line ${s.lineId}: ${s.budget.mode === "daily" ? s.budget.schedule[0]?.dailyBudget : s.budget.lifetimeBudget} ${s.budget.currency}, in Reddit microcurrency.` });
      out.fields.push({ targetId, stepId: ss, path: "/data/start_time", value: String(data.start_time), reason: `Flight start of line ${s.lineId} (${s.flight.timezone}).` });
      out.fields.push({ targetId, stepId: ss, path: "/data/end_time", value: String(data.end_time), reason: `Flight end of line ${s.lineId} (${s.flight.timezone}).` });
      if (countries.length && countries.length <= 200) out.fields.push({ targetId, stepId: ss, path: "/data/targeting/geolocations", value: countries, reason: place ? `Market of line ${s.lineId}, as Reddit's geolocation list names it.` : `Market of line ${s.lineId}.` });
      out.provenance[`${targetId}/${ss}/data/goal_value`] = { source: "user", reference: lineRef };
      const ages = s.targeting.ageMin != null || s.targeting.ageMax != null ? `; ages ${s.targeting.ageMin ?? 18}-${s.targeting.ageMax ?? 65} not applied: Reddit ad groups take no age range here` : "";
      out.provenance[`${targetId}/${ss}/data/targeting/geolocations`] = { source: "user", reference: `${lineRef}${place ? ", places found with reddit_get_targeting_options" : ""}${ages}`.slice(0, 300) };
      s.ads.forEach((ad, ai) => {
        const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
        const bad = (code: string, message: string) => out.issues.push({ code, blocking: true, lineId: s.lineId, creativeId: cr.id, message });
        if (!["image", "video", "carousel"].includes(cr.format)) return bad("FORMAT_NOT_PREPARED", `${cr.name}: ${cr.format} creatives are not prepared on Reddit from a plan yet; image, video and carousel are.`);
        const cards = cr.format === "carousel" ? (cr.files ?? []).filter(f => (f.role ?? "main") === "main").map(f => pickFile(doc, cr.id, "main", "reddit_ads", account.accountId, assets, f)) : [];
        if (cr.format === "carousel" && (cards.length < 2 || cards.some(p => !p || p.native || p.kind !== "image"))) return bad("CAROUSEL_CARDS", `${cr.name}: a Reddit carousel takes at least 2 cards, each an image file of this creative.`);
        const main = pickFile(doc, cr.id, "main", "reddit_ads", account.accountId, assets);
        if (!main) return bad("MEDIA_MISSING", `${cr.name}: no file for Reddit account ${account.accountId}.`);
        if (main.native) return bad("MEDIA_MISSING", `${cr.name}: Reddit needs the original file, not a media of another platform.`);
        if (c.objective === "VIDEO_VIEWABLE_IMPRESSIONS" && main.kind !== "video") return bad("VIDEO_REQUIRED", `${cr.name}: a Reddit video view ad group shows videos only.`);
        const cover = main.kind === "video" ? pickFile(doc, cr.id, "cover", "reddit_ads", account.accountId, assets) : undefined;
        if (main.kind === "video" && (!cover || cover.native)) return bad("VIDEO_COVER_MISSING", `${cr.name}: Reddit needs a thumbnail image for this video.`);
        if (!ad.url) return bad("DESTINATION_MISSING", `${ad.name}: no destination URL.`);
        const copy = copyOf(doc, cr.id, ad.language);
        const title = copy?.primaryText ?? copy?.headline;
        if (!title) return bad("COPY_MISSING", `${cr.name}: no ad text in ${ad.language}.`);
        if (title.length > TITLE_MAX) return bad("COPY_TOO_LONG", `${cr.name}: Reddit post titles hold ${TITLE_MAX} characters, the ${ad.language} text has ${title.length}. Shorten it in the plan.`);
        const cta = copy?.cta ? ctaOf(copy.cta) : null;
        if (copy?.cta && !cta) return bad("CTA_UNSUPPORTED", `${cr.name}: Reddit has no ${copy.cta} button. Use one of ${CTAS.slice(0, 6).join(", ")}...`);
        const media = (p: FilePick) => ({ media: { type: "URL", url: { $asset: p.assetId, field: "url" } } });
        const destination = { type: "URL", url: ad.url, ...(cta ? { call_to_action: cta } : {}) };
        const creative = cr.format === "carousel" ? { type: "CAROUSEL", headline: title, carousel: cards.map(p => ({ image: media(p!), destination, ...(copy?.headline ? { caption: copy.headline.slice(0, 180) } : {}) })) }
          : main.kind === "video" ? { type: "VIDEO", headline: title, video: media(main), thumbnail: media(cover!), destination } : { type: "IMAGE", headline: title, destination, image: media(main), thumbnail: media(main) };
        const ps = key(`${ss}a${ai}p`), as = key(`${ss}a${ai}`);
        out.steps.push({ id: ps, label: `Post ${ad.name}`, tool: "reddit_create_post", arguments: { parentId: profileId!, data: { allow_comments: false, creative } } });
        out.steps.push({ id: key(`${ps}_ok`), label: `Wait for post ${ad.name}`, tool: "reddit_get_post_job", phase: "check", arguments: { receipt: ref(ps, "/receipt", "receipt") }, ready: { path: "/status", equals: "SUCCESS" } });
        out.steps.push({ id: as, label: `Ad ${ad.name}`, tool: "reddit_create_ad", arguments: { data: { name: ad.name, ad_group_id: ref(ss, "/data/id"), post_id: ref(key(`${ps}_ok`), "/post_id", "t3_1"), click_url: ad.url, configured_status: "PAUSED" } } });
        out.fields.push({ targetId, stepId: as, path: "/data/name", value: ad.name, reason: `Name from the media plan (${refText}).` });
        out.fields.push({ targetId, stepId: as, path: "/data/click_url", value: ad.url, reason: `Destination of line ${s.lineId} with the plan's UTM parameters.` });
        out.provenance[`${targetId}/${ps}/data/creative/headline`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
        const shown: Group["media"] = cr.format === "carousel" ? cards.map(p => ({ assetId: p!.assetId, role: "card" as const })) : [{ assetId: main.assetId, role: "variant" }, ...(cover ? [{ assetId: cover.assetId, role: "cover" as const }] : [])];
        out.groups.push({ id: key(`g_${as}`), label: cr.name.slice(0, 200), format: cr.format === "carousel" ? "carousel" : main.kind, media: shown, uses: [{ targetId, stepId: as }] });
        out.ads++;
      });
    });
  });
  return out;
}

export const redditTarget: PlatformTarget = {
  platform: "reddit_ads", tag: "reddit", label: "Reddit", noAgeTargeting: true,
  objective: objective => OBJECTIVE[objective] ?? null,
  build,
};
