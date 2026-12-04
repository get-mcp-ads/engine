import { describe, expect, it } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import type { PlanDocument } from "../../src/media-plan/document";
import { composeMultisources } from "./multisources";

type Op = { kind: string; create: Record<string, any> };
const SEARCH = "fr-gads-search-ao", DG = "fr-gads-dg-lnch";
const google = (edit?: (doc: PlanDocument) => void) => {
  const { doc, c } = composeMultisources(["google_ads"], edit);
  const p = c.proposals.find(x => x.platforms.includes("google_ads"));
  const target = p?.plan.targets.find(t => t.platform === "google_ads");
  const step = (id: string) => target!.steps.find(s => s.id === id)!;
  const ops = (id: string) => step(id).arguments.operations as Op[];
  const campaign = (channel: string) => target!.steps.find(s => /^c\d+$/.test(s.id) && (s.arguments.operations as Op[])[1]?.create.advertisingChannelType === channel)!;
  const blocked = (lineId: string) => c.blocked.filter(b => b.lineIds.includes(lineId)).flatMap(b => b.issues.map(i => i.code));
  return { doc, c, p, target, step, ops, campaign, blocked };
};

describe("Google Ads target on the Demo plan", () => {
  it("composes the Search and Demand Gen lines into one proposal the Launcher accepts", () => {
    const { c, p, target } = google();
    expect(c.blocked).toEqual([]);
    expect(p!.lineIds.sort()).toEqual([DG, SEARCH]);
    expect(() => validatePlan(planSchema.parse(p!.plan) as never)).not.toThrow();
    expect(target!.accountId).toBe("9900000001");
    expect(target!.currency).toBe("EUR");
    expect(target!.formats).toEqual(["text", "image", "video"]);
    expect(p!.ads).toBe(4);
    expect(p!.plan.requirements!.dailyBudget).toEqual({ currency: "EUR", maximum: 20 });
    expect(target!.steps.every(s => ["google_ads_apply_plan", "google_ads_upload_video", "google_ads_get_video_upload"].includes(s.tool))).toBe(true);
  });

  it("writes the Search campaign, its ad group, keywords and responsive search ad, all paused", () => {
    const { campaign, ops, step, p, doc } = google();
    const cs = campaign("SEARCH"), [budget, camp, geo] = cs.arguments.operations as Op[];
    expect(budget.create).toMatchObject({ amountMicros: "10000000", period: "DAILY", explicitlyShared: false, resourceName: "customers/9900000001/campaignBudgets/-1" });
    expect(camp.create).toMatchObject({ status: "PAUSED", advertisingChannelType: "SEARCH", targetSpend: {}, campaignBudget: "customers/9900000001/campaignBudgets/-1", containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
      startDateTime: "2026-11-16 00:00:00", endDateTime: "2026-12-31 23:59:59", networkSettings: { targetGoogleSearch: true, targetContentNetwork: false } });
    expect(camp.create.name).toMatch(/^FR_GMA_TRA_AO_GADS_202611$/);
    expect(cs.arguments.currency).toBe("EUR");
    expect(geo).toEqual({ kind: "campaignCriterionOperation", create: { campaign: "customers/9900000001/campaigns/-2", location: { geoTargetConstant: "geoTargetConstants/2250" } } });
    expect((cs.arguments.operations as Op[]).some(o => o.create.language)).toBe(false);
    const group = ops(`${cs.id}s0`);
    expect(group[0].create).toMatchObject({ status: "PAUSED", type: "SEARCH_STANDARD", campaign: { $ref: `${cs.id}#/result/mutateOperationResponses/1/campaignResult/resourceName` } });
    expect(group.filter(o => o.create.ageRange)).toEqual([{ kind: "adGroupCriterionOperation", create: { adGroup: "customers/9900000001/adGroups/-1", ageRange: { type: "AGE_RANGE_18_24" }, negative: true } }]);
    const keywords = group.filter(o => o.create.keyword).map(o => [o.create.keyword.text, o.create.keyword.matchType, o.create.negative ?? false]);
    expect(keywords).toEqual([["get mcp ads", "EXACT", false], ["mcp ads", "PHRASE", false], ["manage meta ads with claude", "BROAD", false], ["manage google ads with chatgpt", "BROAD", false], ["ai advertising agent", "BROAD", false], ["free", "BROAD", true]]);
    const ad = group.find(o => o.kind === "adGroupAdOperation")!.create;
    expect(ad.status).toBe("PAUSED");
    expect(ad.ad.responsiveSearchAd.headlines.map((h: { text: string }) => h.text)).toEqual(doc.creatives.find(x => x.id === "cr-rsa-fr")!.copy[0].headlines);
    expect(ad.ad.responsiveSearchAd.descriptions).toHaveLength(2);
    const url = new URL(ad.ad.finalUrls[0]);
    expect(url.origin + url.pathname).toBe("https://www.example.com/");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ utm_source: "google", utm_medium: "paid_social", utm_campaign: "fr_gma_tra_ao_gads_202611", utm_content: "rsa_txt_fr_v1" });
    const fields = p!.plan.requirements!.fields!.filter(f => f.stepId === cs.id || f.stepId === `${cs.id}s0`).map(f => f.path);
    expect(fields).toEqual(expect.arrayContaining(["/operations/1/create/name", "/operations/1/create/startDateTime", "/operations/2/create/location/geoTargetConstant", "/operations/0/create/name"]));
    expect(step(`${cs.id}s0`).tool).toBe("google_ads_apply_plan");
  });

  it("writes the Demand Gen campaign, its age audience, the YouTube upload and its image and video ads", () => {
    const { campaign, ops, step, p, target } = google();
    const cs = campaign("DEMAND_GEN"), [budget, camp] = cs.arguments.operations as Op[];
    expect(budget.create).toMatchObject({ amountMicros: "10000000", explicitlyShared: false });
    expect(camp.create).toMatchObject({ status: "PAUSED", advertisingChannelType: "DEMAND_GEN", targetSpend: {}, startDateTime: "2026-11-16 00:00:00", endDateTime: "2026-12-13 23:59:59", containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" });
    expect(camp.create.networkSettings).toBeUndefined();
    expect(camp.create.advertisingChannelSubType).toBeUndefined();
    expect(ops(`${cs.id}s0aud`)[0].create.dimensions).toEqual([{ age: { ageRanges: [{ minAge: 25 }], includeUndetermined: true } }]);
    const up = target!.steps.find(s => s.tool === "google_ads_upload_video")!, ok = target!.steps[target!.steps.indexOf(up) + 1];
    expect(up.arguments).toMatchObject({ visibility: "UNLISTED", mimeType: "video/mp4", title: "Get MCP Ads Hero 16:9", bytesBase64: { field: "bytesBase64" } });
    expect(ok).toMatchObject({ tool: "google_ads_get_video_upload", phase: "check", ready: { path: "/state", equals: "PROCESSED" }, arguments: { uploadId: { $ref: `${up.id}#/uploadId` } } });
    const group = ops(`${cs.id}s0`);
    expect(group[0].create).toMatchObject({ status: "PAUSED", campaign: { $ref: `${cs.id}#/result/mutateOperationResponses/1/campaignResult/resourceName` } });
    expect(group[0].create.type).toBeUndefined();
    expect(group.find(o => o.create.location)!.create.location).toEqual({ geoTargetConstant: "geoTargetConstants/2250" });
    expect(group.find(o => o.create.audience)!.create.audience.audience.$ref).toBe(`${cs.id}s0aud#/result/mutateOperationResponses/0/audienceResult/resourceName`);
    const ads = group.filter(o => o.kind === "adGroupAdOperation").map(o => o.create);
    expect(ads.every(a => a.status === "PAUSED")).toBe(true);
    const [landscape, square] = ads.filter(a => a.ad.demandGenMultiAssetAd).map(a => a.ad), video = ads.find(a => a.ad.demandGenVideoResponsiveAd)!.ad;
    const assetOf = (rn: string) => group.find(o => o.kind === "assetOperation" && o.create.resourceName === rn)!.create;
    const file = (x: { asset: string }) => p!.plan.assets!.find(a => a.id === assetOf(x.asset).imageAsset?.data?.$asset)!.name;
    const images = (ad: any) => Object.fromEntries(["marketingImages", "squareMarketingImages", "portraitMarketingImages", "logoImages"].filter(k => ad.demandGenMultiAssetAd[k]).map(k => [k, ad.demandGenMultiAssetAd[k].map(file)]));
    expect(images(landscape)).toEqual({ marketingImages: ["GMA_Static_1.91x1.jpg"], logoImages: ["GMA_Logo_1x1.png"] });
    expect(images(square)).toEqual({ squareMarketingImages: ["GMA_Static_1x1.jpg"], portraitMarketingImages: ["GMA_Static_4x5.jpg"], logoImages: ["GMA_Logo_1x1.png"] });
    expect([landscape.name, landscape.demandGenMultiAssetAd.callToActionText, square.name, square.demandGenMultiAssetAd.callToActionText]).toEqual(["STATIC_IMG_191_FR_V1", "Learn more", "STATIC_IMG_11_FR_V1", "Sign up"]);
    expect(landscape.demandGenMultiAssetAd).toMatchObject({ businessName: "Get MCP Ads", headlines: [{ text: "Your campaigns in the conversation" }] });
    expect(landscape.demandGenMultiAssetAd.descriptions.map((d: { text: string }) => d.text)).toEqual(["Run Meta, Google, TikTok and your other platforms from Claude or ChatGPT.", "Every new campaign is created paused."]);
    expect(new URL(landscape.finalUrls[0]).searchParams.get("utm_content")).toBe("static_img_191_fr_v1");
    expect(assetOf(video.demandGenVideoResponsiveAd.videos[0].asset).youtubeVideoAsset.youtubeVideoId).toEqual({ $ref: `${ok.id}#/videoId`, sample: "abcdefghijk" });
    expect(assetOf(video.demandGenVideoResponsiveAd.callToActions[0].asset).callToActionAsset).toEqual({ callToAction: "LEARN_MORE" });
    expect(video.demandGenVideoResponsiveAd).toMatchObject({ businessName: { text: "Get MCP Ads" }, longHeadlines: [{ text: "Run Meta, Google, TikTok and your other platforms from Claude or ChatGPT." }] });
    expect(video.name).toBe("HERO_VID_169_FR_V1");
    const groups = p!.plan.creativeGroups!.map(g => [g.format, g.media.map(m => p!.plan.assets!.find(a => a.id === m.assetId)!.name)]);
    expect(groups).toEqual([["image", ["GMA_Static_1.91x1.jpg", "GMA_Logo_1x1.png"]], ["image", ["GMA_Static_1x1.jpg", "GMA_Static_4x5.jpg", "GMA_Logo_1x1.png"]], ["video", ["GMA_Hero_16x9.mp4"]]]);
    expect(step(`${cs.id}s0`).arguments.currency).toBe("EUR");
  });

  it("refuses a responsive search ad by name when a headline is over Google's 30 characters, and still prepares Demand Gen", () => {
    const { c } = composeMultisources(["google_ads"], d => { d.creatives.find(x => x.id === "cr-rsa-fr")!.copy[0].headlines![3] = "Manage every ad platform in a chat"; });
    const search = c.blocked.find(b => b.lineIds.includes(SEARCH))!;
    expect(search.issues.map(i => i.code)).toEqual(["COPY_TOO_LONG"]);
    expect(search.issues[0].message).toContain("\"Manage every ad platform in a chat\" (34)");
    expect(c.proposals.flatMap(p => p.lineIds)).toEqual([DG]);
  });

  it("refuses by name what it cannot prepare, and never sacrifices the Search line for Demand Gen", () => {
    const noLogo = google(d => { const i = d.brands[0].identities.find(x => x.platform === "google_ads") as { logoCreativeId?: string }; delete i.logoCreativeId; });
    expect(noLogo.blocked(DG)).toEqual(["IDENTITY_MISSING"]);
    expect(noLogo.p!.lineIds).toEqual([SEARCH]);
    const noVideo = google(d => { d.creatives.find(c => c.id === "cr-hero-16x9")!.files = []; });
    expect(noVideo.blocked(DG)).toEqual(["MEDIA_MISSING"]);
    const goal = google(d => { d.lines.find(l => l.id === SEARCH)!.optimizationGoal = "reach"; });
    expect(goal.blocked(SEARCH)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(goal.p!.lineIds).toEqual([DG]);
    const pmax = google(d => { d.lines.find(l => l.id === DG)!.platformSubtype = "pmax"; });
    expect(pmax.blocked(DG)).toEqual(["GOOGLE_CAMPAIGN_TYPE_NOT_PREPARED"]);
    const low = google(d => { d.lines.find(l => l.id === DG)!.budget.amount = 3; });
    expect(low.blocked(DG)).toEqual(["BUDGET_BELOW_PLATFORM_MIN"]);
    const ages = google(d => { const a = d.audiences.find(x => x.id === "aud-brd2565")!; a.ageMin = 30; });
    expect(ages.blocked(SEARCH)).toEqual(["GOOGLE_AGE_UNALIGNED"]);
    expect(ages.blocked(DG)).toEqual(["GOOGLE_AGE_UNALIGNED"]);
    const caps = google(d => { for (const l of d.lines.filter(x => x.platform === "google_ads")) l.bid = { strategy: "bid_cap", amount: 0.8 }; });
    expect(caps.blocked(DG)).toEqual(["BID_UNSUPPORTED"]);
    expect(caps.ops(caps.campaign("SEARCH").id)[1].create.targetSpend).toEqual({ cpcBidCeilingMicros: "800000" });
    const bare = google(d => { d.lines.find(l => l.id === SEARCH)!.keywords = []; });
    expect(bare.blocked(SEARCH)).toEqual(["KEYWORDS_MISSING"]);
    const portrait = google(d => { const l = d.lines.find(x => x.id === DG)!; l.creativeIds = ["cr-static-4x5", "cr-hero-16x9"]; });
    expect(portrait.blocked(DG)).toEqual(["GOOGLE_IMAGE_RATIO_MISSING"]);
  });

  it("bids for conversions on a sales line: Maximize conversions on Search, a target CPA as targetCpa on Demand Gen", () => {
    const sales = (strategy: "lowest_cost" | "cost_cap") => google(d => {
      d.objectives.push({ id: "obj-sales-g", objective: "sales", targets: [] } as never);
      for (const id of [SEARCH, DG]) Object.assign(d.lines.find(l => l.id === id)!, { objectiveId: "obj-sales-g", optimizationGoal: "conversions", bid: strategy === "cost_cap" ? { strategy, amount: 12 } : { strategy } });
    });
    const plain = sales("lowest_cost");
    expect(plain.c.blocked).toEqual([]);
    expect((plain.campaign("SEARCH").arguments.operations as Op[])[1].create.maximizeConversions).toEqual({});
    expect((plain.campaign("DEMAND_GEN").arguments.operations as Op[])[1].create.maximizeConversions).toEqual({});
    const capped = sales("cost_cap");
    expect((capped.campaign("SEARCH").arguments.operations as Op[])[1].create.maximizeConversions).toEqual({ targetCpaMicros: "12000000" });
    expect((capped.campaign("DEMAND_GEN").arguments.operations as Op[])[1].create.targetCpa).toEqual({ targetCpaMicros: "12000000" });
    expect(() => validatePlan(planSchema.parse(capped.p!.plan) as never)).not.toThrow();
  });

  it("makes a Demand Gen carousel from a carousel creative: images, then cards bound to them, then the ad bound to the cards", () => {
    const { c, p, target } = google(d => {
      const car = d.creatives.find(x => x.format === "image" && (x.ratios[0] === "1:1"))!;
      d.creatives.push({ ...structuredClone(car), id: "cr-car-g", name: "Carousel Google", format: "carousel", ratios: ["1:1"],
        files: ["1:1", "1:1"].map((ratio, i) => ({ role: "main", kind: "image", mimeType: "image/jpeg", name: `card-${i}.jpg`, mediaId: `${i + 1}0000000-0000-4000-8000-000000000000`, ratio })) } as never);
      d.lines.find(l => l.id === DG)!.creativeIds = ["cr-car-g"];
    });
    expect(c.blocked).toEqual([]);
    const steps = target!.steps.map(s => s.id);
    const cards = target!.steps.filter(s => /car0c\d$/.test(s.id));
    expect(steps.indexOf(target!.steps.find(s => /car0i0$/.test(s.id))!.id)).toBeLessThan(steps.indexOf(cards[0].id));
    expect(cards.map(s => Object.keys((s.arguments.operations as Op[])[0].create.demandGenCarouselCardAsset).filter(k => k.endsWith("ImageAsset")))).toEqual([["squareMarketingImageAsset"], ["squareMarketingImageAsset"]]);
    expect(p!.plan.creativeGroups!.find(g => g.format === "carousel")!.media.map(m => m.role)).toEqual(["card", "card"]);
    expect(() => validatePlan(planSchema.parse(p!.plan) as never)).not.toThrow();
    const mixed = google(d => {
      const car = d.creatives.find(x => x.format === "image" && (x.ratios[0] === "1:1"))!;
      d.creatives.push({ ...structuredClone(car), id: "cr-car-g", name: "Carousel Google", format: "carousel", ratios: ["1:1"],
        files: ["1:1", "1.91:1"].map((ratio, i) => ({ role: "main", kind: "image", mimeType: "image/jpeg", name: `card-${i}.jpg`, mediaId: `${i + 1}0000000-0000-4000-8000-000000000000`, ratio })) } as never);
      d.lines.find(l => l.id === DG)!.creativeIds = ["cr-car-g"];
    });
    expect(mixed.blocked(DG)).toEqual(["GOOGLE_CAROUSEL_RATIOS_DIFFER"]);
  });
});
