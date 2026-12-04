import { afterEach, expect, it, vi } from "vitest";
import { collect } from "../../src/registry";
import { launcherOptions, resolveArguments, validatePlan } from "../../src/launcher/policy";
import { planSchema } from "../../src/launcher/schema";
import { nativePayload } from "../../src/launcher/engine";
import { googlePlan, metaPlan, tiktokPlan, ref } from "./fixtures";
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("allows TikTok website purchase optimization without requiring a catalog collection", () => {
  const plan = tiktokPlan();
  Object.assign(plan.targets[0].steps[1].arguments.configuration as object, { objective_type: "WEB_CONVERSIONS" });
  Object.assign(plan.targets[0].steps[2].arguments.configuration as object, {
    optimization_goal: "CONVERT", optimization_event: "SHOPPING", pixel_id: "789", billing_event: "OCPM",
  });
  expect(() => validatePlan(plan)).not.toThrow();
  (plan.targets[0].steps[2].arguments.configuration as any).catalog_id = "999";
  expect(() => validatePlan(plan)).not.toThrow();
  delete (plan.targets[0].steps[2].arguments.configuration as any).catalog_id;
  (plan.targets[0].steps[3].arguments.configuration as any).creatives[0].product_set_id = "999";
  expect(() => validatePlan(plan)).toThrow(/catalog|collection/i);
  delete (plan.targets[0].steps[3].arguments.configuration as any).creatives[0].product_set_id;
  (plan.targets[0].steps[3].arguments.configuration as any).creatives[0].ad_format = "DPA";
  expect(() => validatePlan(plan)).toThrow("DPA ad formats");
});

const cases = [
  ["pinterest_ads", "123", "image", "pinterest_create_campaign", { name: "Fixture", objective: "CONSIDERATION", dailyBudget: 10 }, { environment: "sandbox" }, "PAUSED"],
  ["snapchat_ads", "e2388280-0000-4000-8000-000000000001", "video", "snapchat_create_campaign", { spec: { name: "Fixture", start_time: "2027-01-01T00:00:00Z" } }, {}, "PAUSED"],
  ["linkedin_ads", "1", "image", "linkedin_create_campaign_group", { name: "Fixture", runSchedule: { start: 1798761600000 } }, { allowedAccountIds: ["1"], jobSigningKey: "a".repeat(64) }, "DRAFT"],
  ["reddit_ads", "a2_test", "carousel", "reddit_create_campaign", { data: { name: "Fixture", objective: "CLICKS" } }, {}, "PAUSED"],
  ["bing_ads", "1", "responsive", "bing_create_campaign", { data: { Name: "Fixture", CampaignType: "Search", DailyBudget: 10 } }, { environment: "sandbox", identityProvider: "Google", allowedAccounts: { "1": "2" } }, "Paused"],
  ["amazon_ads", "EU:123", "collection", "amazon_ads_create_sb_campaign", { payload: { name: "Fixture", budget: 10, budgetType: "DAILY", state: "PAUSED" } }, { clientId: "fixture", allowedAccountIds: ["EU:123"], orgId: "fixture", jobSigningKey: "a".repeat(64) }, "PAUSED"],
  ["apple_ads", "1", "app_store", "apple_ads_create_campaign", { name: "Fixture", adamId: "123", dailyBudget: { amount: "10", currency: "EUR" }, countries: ["FR"] }, {}, "PAUSED"],
  ["x_ads", "test123", "existing_post", "x_ads_create_campaign", { name: "Fixture", funding_instrument_id: "testfund" }, { allowedAccountIds: ["test123"], scope: "ads.read ads.write" }, "paused"],
] as const;
it.each(cases)("validates %s Launcher arguments against native preview and preserves inactive creation", async (platform, accountId, format, toolName, args, config, status) => {
  const network = vi.fn(async (_input, init: RequestInit = {}) => {
    expect(init.method ?? "GET").toBe("GET");
    return Response.json(platform === "linkedin_ads" ? { id: 1, currency: "EUR", test: true } : { result: { id: 1, currency: "EUR" } });
  }); vi.stubGlobal("fetch", network);
  const plan = planSchema.parse({ title: "Fixture", brief: "Test only", targets: [{ id: "target", platform, accountId, currency: "EUR", formats: [format], steps: [{ id: "create", label: "Create campaign", tool: toolName, arguments: args }] }] });
  validatePlan(plan);
  const target = plan.targets[0], step = target.steps[0], resolved = resolveArguments(step, target, plan);
  const native = collect(platform, { accessToken: "fixture", ...config }).find(t => t.name === toolName)!;
  const preview = nativePayload(await native.handler({ ...resolved, confirm: false }) as any);
  if (platform === "linkedin_ads") expect(preview).toMatchObject({ applied: false, action: toolName });
  else expect(JSON.stringify(preview).toLowerCase()).toContain(status.toLowerCase());
  if (!["apple_ads", "linkedin_ads"].includes(platform)) expect(network).not.toHaveBeenCalled();
});
it("exposes every platform in priority order and refuses unavailable creation/formats before approval", () => {
  const options = launcherOptions({});
  expect(options.platforms.map(p => p.platform).slice(0, 3)).toEqual(["meta_ads", "tiktok_ads", "google_ads"]);
  expect(options.platforms).toHaveLength(13);
  expect(options.platforms.find(p => p.platform === "rtb_house")?.creationSupported).toBe(false);
  const plan = metaPlan(); plan.targets[0].platform = "linkedin_ads"; plan.targets[0].formats = ["carousel"];
  expect(() => validatePlan(plan)).toThrow("does not create");
  plan.targets[0].platform = "rtb_house"; expect(() => validatePlan(plan)).toThrow("does not create");
});
it("rejects malformed Demand Gen configuration before any approval or provider mutation", () => {
  const budget = googlePlan(); (budget.targets[0].steps[0].arguments.operations as any[])[0].create.explicitlyShared = true;
  expect(() => validatePlan(budget)).toThrow("explicitlyShared");
  const group = googlePlan(); (group.targets[0].steps[0].arguments.operations as any[])[2].create.type = "SEARCH_STANDARD";
  expect(() => validatePlan(group)).toThrow("without an explicit type");
  const cta = googlePlan("video"); (cta.targets[0].steps[0].arguments.operations as any[]).at(-1).create.ad.demandGenVideoResponsiveAd.callToActions = [{ text: "Learn more" }];
  expect(() => validatePlan(cta)).toThrow("callToActions asset");
  const cards = googlePlan("carousel"); (cards.targets[0].steps[0].arguments.operations as any[]).at(-2).create.demandGenCarouselCardAsset.finalUrl = "https://example.com";
  expect(() => validatePlan(cards)).toThrow("Per-card finalUrls");
  const product = googlePlan(); product.targets[0].formats = ["collection"];
  (product.targets[0].steps[0].arguments.operations as any[]).at(-1).create.ad.demandGenProductAd = {};
  expect(() => validatePlan(product)).toThrow();
});
it("applies Google's live Demand Gen refusals of 30 October 2026 before approval", () => {
  const ops = (plan: ReturnType<typeof googlePlan>) => plan.targets[0].steps[0].arguments.operations as any[];
  const cpa = googlePlan(); ops(cpa)[1].create.maximizeConversions = { targetCpaMicros: "20000000" };
  expect(() => validatePlan(cpa)).toThrow("targetCpa.targetCpaMicros");
  delete ops(cpa)[1].create.maximizeConversions; ops(cpa)[1].create.targetCpa = { targetCpaMicros: "20000000" };
  expect(() => validatePlan(cpa)).not.toThrow();
  for (const criterion of [{ userInterest: { userInterestCategory: "customers/1234567890/userInterests/80517" } }, { negative: true, ageRange: { type: "AGE_RANGE_18_24" } }]) {
    const segment = googlePlan(); ops(segment).splice(5, 0, { kind: "adGroupCriterionOperation", create: { adGroup: "customers/1234567890/adGroups/-3", ...criterion } });
    expect(() => validatePlan(segment)).toThrow("through an Audience");
    ops(segment)[1].create.audienceSetting = { useAudienceGrouped: false };
    expect(() => validatePlan(segment)).not.toThrow();
  }
  const audience = googlePlan(); ops(audience).splice(5, 0, { kind: "audienceOperation", create: { resourceName: "customers/1234567890/audiences/-9", name: "Business professionals", dimensions: [{ audienceSegments: { segments: [{ userInterest: { userInterestCategory: "customers/1234567890/userInterests/92913" } }] } }] } },
    { kind: "adGroupCriterionOperation", create: { adGroup: "customers/1234567890/adGroups/-3", audience: { audience: "customers/1234567890/audiences/-9" } } });
  expect(() => validatePlan(audience)).not.toThrow();
  expect(() => validatePlan(googlePlan("carousel"))).not.toThrow();
  const temporary = googlePlan("carousel"); ops(temporary).find(o => o.create.demandGenCarouselCardAsset).create.demandGenCarouselCardAsset.squareMarketingImageAsset = "customers/1234567890/assets/-4";
  expect(() => validatePlan(temporary)).toThrow("must already exist");
  const bound = googlePlan("carousel"), image = { $ref: "images#/result/mutateOperationResponses/0/assetResult/resourceName", sample: "customers/1234567890/assets/1" };
  for (const op of ops(bound).filter(o => o.create.demandGenCarouselCardAsset)) Object.assign(op.create.demandGenCarouselCardAsset, { marketingImageAsset: image, squareMarketingImageAsset: image });
  bound.targets[0].steps.unshift({ id: "images", label: "Card images", tool: "google_ads_apply_plan", phase: "build", arguments: { currency: "EUR", operations: [{ kind: "assetOperation", create: { resourceName: "customers/1234567890/assets/-20", name: "Card", imageAsset: { data: { $asset: "hero", field: "bytesBase64" } } } }] } });
  expect(() => validatePlan(bound)).not.toThrow();
});
it("links a shared negative list and a portfolio strategy created in an earlier step by reference", () => {
  const root = "customers/1234567890/", plan = googlePlan(), ops = plan.targets[0].steps[0].arguments.operations as any[];
  const lists = { id: "lists", label: "Negative list and portfolio strategy", tool: "google_ads_apply_plan", phase: "build" as const, arguments: { currency: "EUR", operations: [
    { kind: "sharedSetOperation", create: { resourceName: root + "sharedSets/-1", name: "Negatives", type: "NEGATIVE_KEYWORDS" } },
    { kind: "sharedCriterionOperation", create: { sharedSet: root + "sharedSets/-1", keyword: { text: "jobs", matchType: "PHRASE" } } },
    { kind: "biddingStrategyOperation", create: { resourceName: root + "biddingStrategies/-2", name: "Portfolio clicks", targetSpend: {} } },
  ] } };
  plan.targets[0].steps.unshift(lists);
  ops[1].create = { ...ops[1].create, advertisingChannelType: "SEARCH", biddingStrategy: { $ref: "lists#/result/mutateOperationResponses/2/biddingStrategyResult/resourceName", sample: root + "biddingStrategies/1" } };
  delete ops[1].create.maximizeConversions;
  ops.splice(2, 0, { kind: "campaignSharedSetOperation", create: { campaign: root + "campaigns/-2", sharedSet: { $ref: "lists#/result/mutateOperationResponses/0/sharedSetResult/resourceName", sample: root + "sharedSets/1" } } });
  expect(() => validatePlan(plan)).not.toThrow();
  const resolved = resolveArguments(plan.targets[0].steps[1], plan.targets[0], plan, { lists: { result: { mutateOperationResponses: [{ sharedSetResult: { resourceName: root + "sharedSets/77" } }, {}, { biddingStrategyResult: { resourceName: root + "biddingStrategies/88" } }] } } });
  expect((resolved.operations as any[])[1].create.biddingStrategy).toBe(root + "biddingStrategies/88");
  expect((resolved.operations as any[])[2].create.sharedSet).toBe(root + "sharedSets/77");
});
it("sets device bid adjustments only in an edit proposal, after Google created the device criteria", () => {
  const device = { kind: "campaignCriterionOperation", update: { resourceName: "customers/1234567890/campaignCriteria/24419346469~30001", bidModifier: 1.2 }, updateMask: "bidModifier" };
  const create = googlePlan(); (create.targets[0].steps[0].arguments.operations as any[]).push(device);
  expect(() => validatePlan(create)).toThrow("cannot update existing Google entities");
  const edit = planSchema.parse({ title: "Device bids", brief: "Mobile +20 %", intent: "edit", targets: [{ id: "google", platform: "google_ads", accountId: "1234567890", currency: "EUR", formats: ["text"], steps: [{ id: "device_bids", label: "Device bids", tool: "google_ads_apply_plan", arguments: { currency: "EUR", operations: [device] } }] }] });
  expect(() => validatePlan(edit)).not.toThrow();
  const fresh = googlePlan(), ops = fresh.targets[0].steps[0].arguments.operations as any[];
  ops[1].create.advertisingChannelType = "SEARCH";
  ops.splice(2, 0, { kind: "campaignCriterionOperation", update: { resourceName: "customers/1234567890/campaignCriteria/-2~30001", bidModifier: 1.2 }, updateMask: "bidModifier" });
  expect(() => validatePlan(fresh)).not.toThrow();
  for (const change of [{ updateMask: "bidModifier,status" }, { update: { resourceName: "customers/1234567890/campaignCriteria/-9~30001", bidModifier: 1.2 } }, { update: { resourceName: "customers/1234567890/campaignCriteria/-2~2250", bidModifier: 1.2 } }]) {
    const wrong = structuredClone(fresh); Object.assign((wrong.targets[0].steps[0].arguments.operations as any[])[2], change);
    expect(() => validatePlan(wrong)).toThrow();
  }
});
it("accepts Demand Gen square-only and landscape-only images and optional video copy", () => {
  for (const omitted of ["marketingImages", "squareMarketingImages"]) {
    const plan = googlePlan();
    delete (plan.targets[0].steps[0].arguments.operations as any[]).at(-1).create.ad.demandGenMultiAssetAd[omitted];
    expect(() => validatePlan(plan)).not.toThrow();
  }
  const noImage = googlePlan(), ad = (noImage.targets[0].steps[0].arguments.operations as any[]).at(-1).create.ad.demandGenMultiAssetAd;
  delete ad.marketingImages; delete ad.squareMarketingImages;
  expect(() => validatePlan(noImage)).toThrow("marketingImages or squareMarketingImages");
  const video = googlePlan("video"), spec = (video.targets[0].steps[0].arguments.operations as any[]).at(-1).create.ad.demandGenVideoResponsiveAd;
  delete spec.headlines; delete spec.longHeadlines; delete spec.descriptions;
  expect(() => validatePlan(video)).not.toThrow();
});
it("does not let one collection cover authorize a separate catalog-only creative", () => {
  const plan = metaPlan(); plan.targets[0].formats = ["collection"];
  const step = structuredClone(plan.targets[0].steps[3]); step.id = "catalog_only";
  step.arguments.spec = { product_set_id: "555", object_story_spec: { page_id: "99", template_data: { message: "Catalog only", link: "https://example.com" } } };
  plan.targets[0].steps.splice(4, 0, step);
  expect(() => validatePlan(plan)).toThrow("own explicit cover");
});
it("rejects budget/copy changes disguised as activation and requires the exact upload readiness binding", () => {
  const plan = metaPlan(); plan.activate = true;
  plan.targets[0].steps.at(-1)!.tool = "meta_update_campaign_budget";
  plan.targets[0].steps.at(-1)!.arguments = { campaignId: ref("campaign"), dailyBudget: 500 };
  expect(() => validatePlan(plan)).toThrow("delivery status only");
  const video = metaPlan(); video.targets[0].steps[0].tool = "meta_upload_ad_video";
  expect(() => validatePlan(video)).toThrow("readiness check");
});
it("checks native media readiness using only the owning Meta account and TikTok advertiser", async () => {
  let ready = false;
  const f = vi.fn(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "graph.facebook.com") { expect(url.pathname).toContain("act_123/advideos"); return Response.json({ data: [{ id: "77", status: { video_status: ready ? "ready" : "processing" } }] }); }
    expect(url.hostname).toBe("sandbox-ads.tiktok.com"); expect(url.searchParams.get("advertiser_id")).toBe("123");
    return Response.json({ code: 0, data: { list: ready ? [{ video_id: "v", duration: 8, width: 640, height: 360 }] : [] } });
  }); vi.stubGlobal("fetch", f);
  const meta = collect("meta_ads", { accessToken: "fixture" }).find(t => t.name === "meta_get_uploaded_video")!;
  const tiktok = collect("tiktok_ads", { accessToken: "fixture", tiktokEnvironment: "sandbox", sandboxAdvertiserId: "123" }).find(t => t.name === "tiktok_get_uploaded_video")!;
  for (const expected of [false, true]) {
    ready = expected;
    expect(nativePayload(await meta.handler({ adAccountId: "123", videoId: "77" }) as any).ready).toBe(expected);
    expect(nativePayload(await tiktok.handler({ advertiserId: "123", videoId: "v" }) as any).ready).toBe(expected);
  }
});
