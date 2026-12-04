import { toMicroCurrency } from "../../money";
import { copyOf, key, newBuilt, oneDaily, pacedMessage, pickFile, ref, type Built, type FilePick, type PlatformTarget } from "./shared";

const OBJECTIVE: Record<string, string | undefined> = { awareness: "AWARENESS", traffic: "CONSIDERATION", video_views: "VIDEO_COMPLETION", sales: "WEB_CONVERSION", leads: "LEADS" };
const GOALS: Record<string, string[]> = { AWARENESS: ["reach", "impressions"], CONSIDERATION: ["link_clicks"], VIDEO_COMPLETION: ["video_views", "thruplay"], WEB_CONVERSION: ["conversions"], LEADS: ["leads", "conversions"] };
const EVENTS = new Set(["PAGE_VISIT", "SIGNUP", "CHECKOUT", "CUSTOM", "VIEW_CATEGORY", "SEARCH", "ADD_TO_CART", "WATCH_VIDEO", "LEAD"]);
const TIMERANGE: Record<number, string> = { 7: "SEVEN_DAY", 30: "THIRTY_DAY" };
const APPTYPE: Record<string, string[]> = { ios: ["iphone", "ipad"], android: ["android_mobile", "android_tablet"] };
const MATCH: Record<string, string> = { broad: "BROAD", phrase: "PHRASE", exact: "EXACT" };
const CBO_MAX_GROUPS = 70, KEYWORDS_PER_CALL = 200;
const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

export const pinterestTarget: PlatformTarget = {
  platform: "pinterest_ads", tag: "pinterest", label: "Pinterest",
  objective: objective => OBJECTIVE[objective] ?? null,
  build({ doc, campaigns, account, targetId, assets, refText }): Built {
    const out = newBuilt();
    const videos = new Map<string, ReturnType<typeof ref>>(), pins = new Map<string, string>();
    const upload = (pick: FilePick) => {
      const done = videos.get(pick.assetId);
      if (done) return done;
      const prep = key(`up_${pick.assetId}`), receipt = ref(prep, "/result/uploadReceipt", "receipt");
      out.steps.push({ id: prep, label: `Prepare the upload of ${pick.asset.name}`, tool: "pinterest_prepare_video_upload", arguments: { sourceUrl: { $asset: pick.assetId, field: "url" } } });
      out.steps.push({ id: key(`${prep}_put`), label: `Upload ${pick.asset.name}`, tool: "pinterest_upload_video", arguments: { sourceUrl: { $asset: pick.assetId, field: "url" }, uploadReceipt: receipt } });
      out.steps.push({ id: key(`${prep}_ok`), label: `Wait for ${pick.asset.name}`, tool: "pinterest_get_video_upload", phase: "check", arguments: { uploadReceipt: receipt }, ready: { path: "/ready", equals: true } });
      const media = ref(prep, "/result/mediaId");
      videos.set(pick.assetId, media);
      return media;
    };
    campaigns.forEach((c, ci) => {
      const refuse = (code: string, message: string) => { for (const lineId of c.lineIds) out.issues.push({ code, blocking: true, lineId, message }); };
      const first = doc.lines.find(l => l.id === c.lineIds[0]);
      if (!c.adSets.length) return;
      if (first && first.automation !== "manual") { refuse("PINTEREST_PERFORMANCE_PLUS_NOT_PREPARED", `${c.campaignName}: automated (Performance+) campaigns are not prepared from a plan; Pinterest only takes their ad groups ACTIVE (4073). Set the line to manual.`); return; }
      const cs = key(`c${ci}`), objective = c.objective;
      const single = c.budget.level === "adset" && c.adSets.length === 1 ? c.adSets[0] : undefined;
      const cbo = c.budget.level === "campaign" || !!single;
      const start = Math.min(...c.adSets.map(s => unix(s.flight.startUtc))), end = Math.max(...c.adSets.map(s => unix(s.flight.endUtc)));
      const conf: Record<string, unknown> = { start_time: start, end_time: end };
      const cargs: Record<string, unknown> = { name: c.campaignName, objective };
      if (cbo) {
        if (c.adSets.length > CBO_MAX_GROUPS) { refuse("PINTEREST_CAMPAIGN_TOO_MANY_ADGROUPS", `${c.campaignName}: ${c.adSets.length} ad groups, and a Pinterest campaign budget holds at most ${CBO_MAX_GROUPS}. Split the campaign in the plan.`); return; }
        const odd = c.adSets.find(s => unix(s.flight.startUtc) !== start || unix(s.flight.endUtc) !== end);
        if (odd) { refuse("PINTEREST_CBO_SCHEDULE", `${c.campaignName}: with a campaign budget every ad group runs on the campaign's dates, and line ${odd.lineId} has others. Give its lines the same dates, or ad set budgets.`); return; }
        const b = c.budget.level === "campaign" ? c.budget : single!.budget;
        const amount = !b ? 0 : b.mode === "lifetime" ? b.lifetimeBudget : "dailyBudget" in b ? b.dailyBudget : oneDaily(doc, single!);
        if (amount == null) { refuse("BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(single!.name)); return; }
        if (!b || !(amount > 0)) { refuse("BUDGET_MISSING", `${c.campaignName}: no positive budget for this Pinterest campaign.`); return; }
        if (b.mode === "daily") { cargs.dailyBudget = amount; out.daily += amount; } else { cargs.lifetimeBudget = amount; out.lifetime = true; }
        out.provenance[`${targetId}/${cs}/${b.mode === "daily" ? "dailyBudget" : "lifetimeBudget"}`] = { source: "user", reference: single ? `${refText}, line ${single.lineId} (its only ad group's budget, held by the campaign)` : refText };
      } else conf.is_campaign_budget_optimization = false;
      cargs.configuration = conf;
      out.steps.push({ id: cs, label: `Campaign ${c.campaignName}`, tool: "pinterest_create_campaign", arguments: cargs });
      out.fields.push({ targetId, stepId: cs, path: "/name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });
      out.fields.push({ targetId, stepId: cs, path: "/configuration/start_time", value: start, reason: `Flight start of the media plan (${refText}).` });
      out.fields.push({ targetId, stepId: cs, path: "/configuration/end_time", value: end, reason: `Flight end of the media plan (${refText}).` });
      c.adSets.forEach((s, si) => {
        const ss = key(`c${ci}s${si}`), line = doc.lines.find(l => l.id === s.lineId)!, t = s.targeting;
        const fail = (code: string, message: string, creativeId?: string) => out.issues.push({ code, blocking: true, lineId: s.lineId, ...(creativeId ? { creativeId } : {}), message });
        if (!GOALS[objective]?.includes(s.optimizationGoal)) return fail("GOAL_NOT_PREPARED", `${s.optimizationGoal} ad groups are not prepared on a Pinterest ${objective} campaign. It takes ${GOALS[objective]?.join(" or ") ?? "none"}.`);
        if (s.bid.strategy !== "lowest_cost") return fail("BID_NOT_PREPARED", `${s.bid.strategy} bidding is not prepared on Pinterest from a plan yet: use lowest cost (automatic bidding) on this line.`);
        if (line.destination.type !== "web") return fail("DESTINATION_NOT_PREPARED", `${line.destination.type} destinations are not prepared on Pinterest from a plan: Pin ads go to a website.`);
        if (s.dayparting) return fail("DAYPARTING_NOT_PREPARED", `No delivery on ${s.dayparting.excludedWeekdays.join(", ")} (${s.dayparting.ruleIds.join(", ")}): Pinterest ad groups take no weekly schedule. Lift the rule for this line.`);
        if (s.brandSafety) return fail("BRAND_SAFETY_NOT_PREPARED", `${s.brandSafety.ruleIds.join(", ")}: no Pinterest inventory filter is prepared from a plan. Lift the rule for this line.`);
        const place = t.place as { geo: Record<string, string[]>; language?: { LOCALE?: string[] } } | undefined;
        const countries = (t.countries as string[] | undefined) ?? [], spec: Record<string, unknown> = place ? { ...place.geo } : { LOCATION: countries };
        if (t.languages) {
          const locales = (t.languages as string[]).map(l => l.slice(0, 2).toLowerCase());
          if (locales.some(l => !/^[a-z]{2}$/.test(l))) return fail("LOCALE_UNRESOLVED", `${(t.languages as string[]).join(", ")}: Pinterest targets two-letter languages such as fr.`);
          spec.LOCALE = place ? (place.language?.LOCALE ?? []).filter(l => locales.includes(l.slice(0, 2).toLowerCase())) : locales;
        }
        if (t.ageMin != null || t.ageMax != null) {
          const lo = (t.ageMin as number | undefined) ?? 18, hi = (t.ageMax as number | undefined) ?? 65;
          if (lo < 18 || hi < 18) return fail("AGE_UNSUPPORTED", `Ages ${t.ageMin ?? ""}-${t.ageMax ?? ""}: Pinterest targets people of 18 and over.`);
          Object.assign(spec, { MINIMUM_AGE: String(lo), MAXIMUM_AGE: hi >= 65 ? "65+" : String(hi) });
        }
        const genders = (t.genders as string[] | undefined) ?? [];
        if (genders.length === 1) spec.GENDER = genders;
        const os = (t.os as string[] | undefined) ?? [];
        if (os.length) spec.APPTYPE = os.flatMap(o => APPTYPE[o] ?? []);
        const include = (t.includeAudiences as { nativeId: string | null }[] | undefined) ?? [], exclude = (t.excludeAudiences as typeof include | undefined) ?? [];
        if ([...include, ...exclude].some(a => !/^\d+$/.test(a.nativeId ?? ""))) return fail("AUDIENCE_UNRESOLVED", "An audience of this line has no Pinterest audience ID on this account.");
        if (include.length) spec.AUDIENCE_INCLUDE = include.map(a => a.nativeId);
        if (exclude.length) spec.AUDIENCE_EXCLUDE = exclude.map(a => a.nativeId);
        const g: Record<string, unknown> = { name: s.name, billable_event: objective === "CONSIDERATION" ? "CLICKTHROUGH" : "IMPRESSION", targeting_spec: spec, placement_group: "ALL", bid_strategy_type: "AUTOMATIC_BID", auto_targeting_enabled: t.automaticAudience === true };
        if (s.frequencyCap && s.optimizationGoal === "reach") {
          const { impressions, days } = s.frequencyCap;
          if (!TIMERANGE[days] || impressions < 2 || impressions > 20) return fail("FREQUENCY_CAP_UNSUPPORTED", `${impressions} impressions per ${days} days: Pinterest sets a frequency of 2 to 20 over 7 or 30 days. Change the cap${s.frequencyCap.source === "rule" ? ` of ${s.frequencyCap.ruleIds.join(", ")}` : ""} for this line.`);
          g.optimization_goal_metadata = { frequency_goal_metadata: { frequency: impressions, timerange: TIMERANGE[days] } };
        }
        if (objective === "WEB_CONVERSION" || objective === "LEADS") {
          const tag = doc.accounts.find(a => a.id === c.accountRef)?.tracking.pinterestTagId;
          const event = doc.objectives.find(o => o.id === line.objectiveId)?.conversionEvent?.pinterest;
          if (!tag || !/^\d+$/.test(tag)) return fail("PINTEREST_TAG_MISSING", `No Pinterest conversion tag on plan account ${c.accountRef}: ${objective} ad groups optimise for an event of that tag.`);
          if (!event || !EVENTS.has(event)) return fail("CONVERSION_EVENT_MISSING", `No Pinterest conversion event (${[...EVENTS].join(", ")}) on objective ${line.objectiveId}.`);
          g.optimization_goal_metadata = { conversion_tag_v3_goal_metadata: { conversion_event: event, conversion_tag_id: tag } };
        }
        if (!cbo) {
          const amount = s.budget?.mode === "lifetime" ? s.budget.lifetimeBudget : oneDaily(doc, s);
          if (amount == null) return fail("BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(s.name));
          if (!s.budget || !(amount > 0)) return fail("BUDGET_MISSING", `${s.name}: no positive budget for this Pinterest ad group.`);
          Object.assign(g, { budget_in_micro_currency: toMicroCurrency(amount), budget_type: s.budget.mode === "daily" ? "DAILY" : "LIFETIME", start_time: unix(s.flight.startUtc), end_time: unix(s.flight.endUtc) });
          if (s.budget.mode === "daily") out.daily += amount; else out.lifetime = true;
          out.provenance[`${targetId}/${ss}/configuration/budget_in_micro_currency`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
        }
        const keywords = (line.keywords ?? []).map(k => ({ value: k.text.trim(), matchType: k.negative ? (k.match === "broad" ? "" : `${MATCH[k.match]}_NEGATIVE`) : MATCH[k.match] }));
        const broadNegative = keywords.findIndex(k => !k.matchType);
        if (broadNegative >= 0) return fail("KEYWORD_MATCH_UNSUPPORTED", `"${keywords[broadNegative].value}": Pinterest excludes keywords as exact or phrase, not broad.`);
        if (new Set(keywords.map(k => `${k.matchType}\u0000${k.value.toLowerCase()}`)).size !== keywords.length) return fail("KEYWORD_DUPLICATE", "A keyword appears twice with the same match type on this line.");
        out.steps.push({ id: ss, label: `Ad group ${s.name}`, tool: "pinterest_create_adgroup", arguments: { campaignId: ref(cs, "/result/items/0/data/id"), configuration: g } });
        out.fields.push({ targetId, stepId: ss, path: "/configuration/name", value: s.name, reason: `Name from the media plan (${refText}).` });
        if (place) for (const k of ["LOCATION", "GEO"] as const) { if (place.geo[k]?.length) out.fields.push({ targetId, stepId: ss, path: `/configuration/targeting_spec/${k}`, value: place.geo[k], reason: `Market of line ${s.lineId}, found in Pinterest's ${k} targeting list.` }); }
        else if (countries.length) out.fields.push({ targetId, stepId: ss, path: "/configuration/targeting_spec/LOCATION", value: countries, reason: `Market of line ${s.lineId}.` });
        if (g.optimization_goal_metadata && s.frequencyCap && s.optimizationGoal === "reach") out.fields.push({ targetId, stepId: ss, path: "/configuration/optimization_goal_metadata/frequency_goal_metadata/frequency", value: s.frequencyCap.impressions, reason: `Frequency of ${s.frequencyCap.source === "rule" ? s.frequencyCap.ruleIds.join(", ") : `line ${s.lineId}`}: Pinterest's frequency target over ${s.frequencyCap.days} days.` });
        for (let k = 0; k * KEYWORDS_PER_CALL < keywords.length; k++) {
          const ks = key(`${ss}kw${k ? k + 1 : ""}`);
          out.steps.push({ id: ks, label: `Keywords of ${s.name}`, tool: "pinterest_create_keywords", arguments: { level: "ad_group", adGroupId: ref(ss, "/result/items/0/data/id"), keywords: keywords.slice(k * KEYWORDS_PER_CALL, (k + 1) * KEYWORDS_PER_CALL) } });
          out.provenance[`${targetId}/${ks}/keywords`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
        }
        s.ads.forEach((ad, ai) => {
          const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
          if (cr.format !== "image" && cr.format !== "video") return fail("FORMAT_NOT_PREPARED", `${cr.name}: ${cr.format} creatives are not prepared on Pinterest from a plan yet; single images and videos are.`, cr.id);
          if (objective === "VIDEO_COMPLETION" && cr.format !== "video") return fail("PINTEREST_VIDEO_ONLY", `${cr.name}: a Pinterest video views campaign shows videos only.`, cr.id);
          const main = pickFile(doc, cr.id, "main", "pinterest_ads", account.accountId, assets);
          if (!main || main.native || main.kind !== cr.format) return fail("MEDIA_MISSING", `${cr.name}: no imported ${cr.format} file for Pinterest account ${account.accountId}.`, cr.id);
          const cover = main.kind === "video" ? pickFile(doc, cr.id, "cover", "pinterest_ads", account.accountId, assets) : null;
          if (main.kind === "video" && (!cover || cover.native || cover.kind !== "image")) return fail("VIDEO_COVER_MISSING", `${cr.name}: Pinterest needs a cover image for this video.`, cr.id);
          if (!ad.url) return fail("DESTINATION_MISSING", `${ad.name}: no destination URL.`, cr.id);
          let link: string;
          try { link = new URL(ad.url).href; } catch { return fail("DESTINATION_INVALID", `${ad.name}: ${ad.url} is not a valid URL.`, cr.id); }
          if (link.length > 2048) return fail("DESTINATION_TOO_LONG", `${ad.name}: the destination URL is over 2048 characters.`, cr.id);
          const copy = copyOf(doc, cr.id, ad.language);
          if (!copy || (!copy.headline && !copy.primaryText)) return fail("COPY_MISSING", `${cr.name}: no headline or text in ${ad.language} for its Pin.`, cr.id);
          if ((copy.headline?.length ?? 0) > 100 || (copy.primaryText?.length ?? 0) > 800) return fail("COPY_TOO_LONG", `${cr.name}: a Pin title holds 100 characters and its description 800.`, cr.id);
          const sig = `${cr.id}|${ad.language}`;
          let pin = pins.get(sig);
          if (!pin) {
            pin = key(`pin_${cr.id}_${ad.language}`);
            const media_source = main.kind === "image" ? { source_type: "image_url", url: { $asset: main.assetId, field: "url" } } : { source_type: "video_id", media_id: upload(main), cover_image_url: { $asset: cover!.assetId, field: "url" } };
            out.steps.push({ id: pin, label: `Pin ${cr.name}${main.kind === "video" ? " (video)" : ""}`, tool: "pinterest_create_pin", arguments: { configuration: { is_removable: true, link, ...(copy.headline ? { title: copy.headline } : {}), ...(copy.primaryText ? { description: copy.primaryText } : {}), media_source } } });
            if (copy.headline) out.provenance[`${targetId}/${pin}/configuration/title`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
            if (copy.primaryText) out.provenance[`${targetId}/${pin}/configuration/description`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
            pins.set(sig, pin);
          }
          const as = key(`${ss}a${ai}`);
          out.steps.push({ id: as, label: `Ad ${ad.name}`, tool: "pinterest_create_ad", arguments: { adGroupId: ref(ss, "/result/items/0/data/id"), pinId: ref(pin, "/result/id"), configuration: { name: ad.name, creative_type: main.kind === "video" ? "VIDEO" : "REGULAR", destination_url: ad.url } } });
          out.fields.push({ targetId, stepId: as, path: "/configuration/name", value: ad.name, reason: `Name from the media plan (${refText}).` });
          out.fields.push({ targetId, stepId: as, path: "/configuration/destination_url", value: ad.url, reason: `Destination of line ${s.lineId} with the plan's UTM.` });
          out.groups.push({ id: key(`g_${as}`), label: cr.name.slice(0, 200), format: main.kind, media: [{ assetId: main.assetId, role: "variant" }, ...(cover ? [{ assetId: cover.assetId, role: "cover" as const }] : [])], uses: [{ targetId, stepId: as }] });
          out.ads++;
        });
      });
    });
    return out;
  },
};
