import { describe, expect, it } from "vitest";
import type { PlanDocument } from "../../src/media-plan/document";
import { composeMultisources, mediaId } from "./multisources";

const LINE = "fr-oai-tra-ao", ACCOUNT = "adacct_000000000000000000000000000000a1";
const line = (doc: PlanDocument) => doc.lines.find(l => l.id === LINE)!;
const compose = (edit?: (doc: PlanDocument) => void) => composeMultisources(["openai_ads"], edit);
const codes = (c: ReturnType<typeof compose>["c"]) => c.blocked.flatMap(b => b.issues.map(i => i.code));
const steps = (c: ReturnType<typeof compose>["c"]) => c.proposals[0].plan.targets[0].steps;
const args = (c: ReturnType<typeof compose>["c"], tool: string) => steps(c).find(s => s.tool === tool)!.arguments as Record<string, any>;

describe("ChatGPT Ads target", () => {
  it("composes the Demo line into a paused campaign, ad group, uploaded image and chat card the Launcher accepts", () => {
    const { t, c } = compose();
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    const p = c.proposals[0], target = p.plan.targets[0];
    expect(p.lineIds).toEqual([LINE]);
    expect(target).toMatchObject({ platform: "openai_ads", accountId: ACCOUNT, currency: "EUR", formats: ["image"] });
    expect(target.id.startsWith("chatgpt_")).toBe(true);
    expect(target.steps.map(s => [s.id, s.tool])).toEqual([["c0", "openai_ads_create_campaign"], ["c0s0", "openai_ads_create_ad_group"], [`up_m_${mediaId("GMA_Static_1.91x1.jpg").slice(0, 18)}`, "openai_ads_upload_image"], ["c0s0a0", "openai_ads_create_ad"]]);
    const campaign = t.campaigns.find(x => x.campaignKey === LINE)!, set = campaign.adSets[0];
    expect(campaign.issues).toEqual([expect.objectContaining({ code: "AGE_NOT_TARGETED", blocking: false, lineId: LINE })]);
    expect(campaign.issues[0].message).toContain("25 to 65");
    expect(JSON.stringify(args(c, "openai_ads_create_campaign").body.targeting)).not.toMatch(/age/);

    const cbody = args(c, "openai_ads_create_campaign").body;
    expect(cbody).toEqual({
      name: campaign.campaignName, status: "paused", bidding_type: "clicks", budget: { daily_spend_limit_micros: 15_000_000 },
      start_time: Date.parse("2026-11-15T23:00:00Z") / 1000, end_time: Date.parse("2026-12-31T22:59:59Z") / 1000,
      targeting: { locations: { countries: ["FR"] } },
    });
    expect(campaign.campaignName).toBe("FR_GMA_TRA_AO_OAI_202611");
    expect(p.plan.requirements?.dailyBudget).toEqual({ currency: "EUR", maximum: 15 });

    expect(args(c, "openai_ads_create_ad_group").body).toEqual({ name: set.name, status: "paused", campaign_id: { $ref: "c0#/result/id", sample: "cmpn_1" }, bidding_config: { strategy: "maximize_clicks", billing_event_type: "click" } });

    const up = args(c, "openai_ads_upload_image");
    expect(up).toMatchObject({ filename: "GMA_Static_1.91x1.jpg", mimeType: "image/jpeg", bytesBase64: { $asset: `m_${mediaId("GMA_Static_1.91x1.jpg").slice(0, 18)}`, field: "bytesBase64" } });
    expect(p.plan.assets).toEqual([expect.objectContaining({ name: "GMA_Static_1.91x1.jpg", mediaId: mediaId("GMA_Static_1.91x1.jpg") })]);

    const ad = args(c, "openai_ads_create_ad").body;
    expect(ad).toMatchObject({ name: set.ads[0].name, status: "paused", ad_group_id: { $ref: "c0s0#/result/id" }, creative: { type: "chat_card", title: "Your campaigns in the conversation", body: "Run Meta, Google, TikTok and your other platforms from Claude or ChatGPT.", file_id: { $ref: `${steps(c)[2].id}#/result/file_id` } } });
    const url = new URL(ad.creative.target_url);
    expect(url.origin + url.pathname).toBe("https://www.example.com/");
    expect(Object.fromEntries(url.searchParams)).toEqual({ utm_source: "chatgpt", utm_medium: "paid_social", utm_campaign: "fr_gma_tra_ao_oai_202611", utm_content: "static_img_191_fr_v1" });
    expect(ad.creative).not.toHaveProperty("image_crop");

    expect(steps(c).filter(s => s.tool !== "openai_ads_upload_image").every(s => (s.arguments as any).body.status === "paused")).toBe(true);
    const ids = steps(c).map(s => (s.arguments as any).requestId);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(steps(compose().c).map(s => (s.arguments as any).requestId)).toEqual(ids);

    const fields = p.plan.requirements!.fields!.map(f => `${f.stepId}${f.path}`);
    expect(fields).toEqual(["c0/body/name", "c0/body/targeting/locations/countries", "c0/body/start_time", "c0/body/end_time", "c0s0/body/name", "c0s0a0/body/name", "c0s0a0/body/creative/target_url"]);
    expect(Object.keys(p.plan.provenance!).map(k => k.replace(/^[^/]+\//, ""))).toEqual(["c0/body/budget/daily_spend_limit_micros", "c0s0/body/bidding_config/strategy", "c0s0a0/body/creative/title", "c0s0a0/body/creative/body"]);
    expect(p.plan.creativeGroups).toEqual([{ id: "g_1", label: "Static 1.91:1", format: "image", media: [{ assetId: up.bytesBase64.$asset, role: "variant" }], uses: [{ targetId: target.id, stepId: "c0s0a0" }] }]);
    expect(p.ads).toBe(1);
  });

  it("writes a target cost as the native bid amount in micros, and keywords as context hints", () => {
    const { c } = compose(doc => Object.assign(line(doc), { bid: { strategy: "cost_cap", amount: 0.4 }, keywords: [{ text: "campaign management", match: "broad", negative: false }, { text: "advertising assistant", match: "exact", negative: false }] }));
    expect(c.blocked).toEqual([]);
    expect(args(c, "openai_ads_create_ad_group").body).toMatchObject({ bidding_config: { strategy: "fixed_bid", max_bid_micros: 400_000, billing_event_type: "click" }, context_hints: ["campaign management", "advertising assistant"] });
  });

  it("sends a bid cap as the native amount and says ChatGPT Ads applies it as an average target", () => {
    const { c } = compose(doc => { line(doc).bid = { strategy: "bid_cap", amount: 0.4 }; });
    expect(c.blocked).toEqual([]);
    expect(args(c, "openai_ads_create_ad_group").body.bidding_config).toEqual({ strategy: "fixed_bid", max_bid_micros: 400_000, billing_event_type: "click" });
    expect(JSON.stringify(c)).toContain("target average cost per click");
    expect(codes(compose(doc => { line(doc).bid = { strategy: "cost_cap" }; }).c)).toEqual(["BID_AMOUNT_MISSING"]);
  });

  it("refuses a daily budget below the 15 EUR campaign minimum, on the line or on the campaign", () => {
    const low = compose(doc => { line(doc).budget.amount = 10; }).c;
    expect(low.proposals).toEqual([]);
    expect(codes(low)).toEqual(["BUDGET_BELOW_PLATFORM_MIN"]);
    const campaign = compose(doc => { line(doc).budget = { ...line(doc).budget, level: "campaign", period: "flight", amount: 460 }; }).c;
    expect(codes(campaign)).toEqual(["BUDGET_BELOW_PLATFORM_MIN"]);
    expect(campaign.blocked[0].issues[0].message).toContain("10 EUR per day");
  });

  it("refuses by name what ChatGPT Ads cannot run: awareness, another optimisation, a video, a long title", () => {
    expect(codes(compose(doc => { line(doc).objectiveId = "obj-awa"; }).c)).toEqual(expect.arrayContaining(["IMPRESSION_BID_NOT_PREPARED", "FREQUENCY_CAP_NOT_PREPARED"]));
    expect(codes(compose(doc => { line(doc).optimizationGoal = "landing_page_views"; }).c)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(codes(compose(doc => { line(doc).creativeIds = ["cr-hero-16x9"]; doc.creatives.find(x => x.id === "cr-hero-16x9")!.languages = ["fr"]; }).c)).toEqual(["FORMAT_NOT_PREPARED"]);
    expect(codes(compose(doc => { doc.creatives.find(x => x.id === "cr-static-1.91x1")!.copy[0].headline = "Your Meta, Google and TikTok campaigns in the conversation"; }).c)).toEqual(["COPY_TOO_LONG"]);
    expect(codes(compose(doc => { line(doc).budget = { ...line(doc).budget, period: "flight", mode: "lifetime", amount: 600 }; }).c)).toEqual(["BID_NEEDS_DAILY_BUDGET"]);
  });
});
