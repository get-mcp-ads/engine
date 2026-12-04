import { describe, expect, it } from "vitest";
import { launchAdCount } from "../../src/launcher/ad-count";
import { launchContract } from "../../src/launcher/contract";
import { planSchema } from "../../src/launcher/schema";
import type { PlanDocument } from "../../src/media-plan/document";
import { xAgeBucket, xTextLength } from "../../src/media-plan/targets/x";
import { composeMultisources } from "./multisources";

const LINE = "fr-x-tra-lnch", USER = "2990000000000000001", FUNDING = "1dkp6b";
type Identity = PlanDocument["brands"][number]["identities"][number];
const xIdentity = (doc: PlanDocument) => doc.brands.find(b => b.id === "gma")!.identities.find((i): i is Extract<Identity, { fundingInstrumentId?: string }> => i.platform === "x_ads")!;
const line = (doc: PlanDocument) => doc.lines.find(l => l.id === LINE)!;
const compose = (...edits: ((doc: PlanDocument) => void)[]) => composeMultisources(["x_ads"], doc => { for (const e of edits) e(doc); });
const codes = (c: ReturnType<typeof compose>["c"]) => c.blocked.flatMap(b => b.issues.map(i => i.code));

describe("X Ads target of the media plan", () => {
  it("composes the Demo X line into paused native steps the Launcher accepts", () => {
    const { c } = compose();
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    const p = c.proposals[0];
    expect(p.lineIds).toEqual([LINE]);
    expect(p.ads).toBe(2);
    const [target] = p.plan.targets;
    expect(target).toMatchObject({ platform: "x_ads", accountId: "9xdemo1abcd", currency: "EUR", formats: ["image", "video"] });
    const step = (id: string) => target.steps.find(s => s.id === id)!;
    expect(target.steps.map(s => s.tool)).toEqual([
      "x_ads_create_campaign", "x_ads_create_line_item", "x_ads_add_targeting_criterion", "x_ads_add_targeting_criterion",
      "x_ads_upload_media", "x_ads_create_media_library_item", "x_ads_create_card", "x_ads_create_ad_post", "x_ads_promote_post",
      "x_ads_upload_media", "x_ads_get_media_upload_status", "x_ads_create_media_library_item", "x_ads_create_card", "x_ads_create_ad_post", "x_ads_promote_post",
    ]);
    expect(step("c0").arguments).toEqual({ name: "FR_GMA_TRA_LNCH_X_202611", funding_instrument_id: FUNDING });
    expect(step("c0s0").arguments).toEqual({
      campaign_id: { $ref: "c0#/data/id", sample: "1" }, name: "FR_BRD2565_CLIC_AUTO_FR", objective: "WEBSITE_CLICKS", product_type: "PROMOTED_TWEETS",
      placements: "ALL_ON_TWITTER", goal: "LINK_CLICKS", pay_by: "LINK_CLICK", bid_strategy: "AUTO", daily_budget_amount_local_micro: 5_000_000, standard_delivery: true,
      start_time: "2026-11-15T23:00:00Z", end_time: "2026-12-13T23:00:00Z",
    });
    expect(step("c0s0t0").arguments).toEqual({ line_item_id: { $ref: "c0s0#/data/id", sample: "1" }, targeting_type: "LOCATION", targeting_value: "f3bfc7dcc928977f", operator_type: "EQ" });
    expect(step("c0s0t1").arguments).toMatchObject({ targeting_type: "AGE", targeting_value: "AGE_OVER_25", operator_type: "EQ" });
    const image = p.plan.assets.find(a => a.name === "GMA_Static_1x1.jpg")!, video = p.plan.assets.find(a => a.name === "GMA_Hero_16x9.mp4")!;
    expect(p.plan.assets).toHaveLength(2);
    expect(step(`up_${image.id}`).arguments).toEqual({ media_base64: { $asset: image.id, field: "bytesBase64" }, media_type: "image/jpeg" });
    expect(step(`up_${video.id}_ok`)).toMatchObject({ phase: "check", tool: "x_ads_get_media_upload_status", arguments: { media_id: { $ref: `up_${video.id}#/data/id` } }, ready: { path: "/ready", equals: true } });
    expect(step(`lib_${video.id}`).arguments).toEqual({ media_key: { $ref: `up_${video.id}#/data/media_key`, sample: "13_1" }, name: "GMA_Hero_16x9.mp4", title: "Your campaigns in the conversation" });
    const card = step("c0s0a0card").arguments as { name: string; components: [{ media_key: unknown }, { title: string; destination: { type: string; url: string } }] };
    expect(card.name).toBe("STATIC_IMG_11_FR_V1");
    expect(card.components[0].media_key).toEqual({ $ref: `up_${image.id}#/data/media_key`, sample: "3_1" });
    expect(card.components[1]).toEqual({ type: "DETAILS", title: "Your campaigns in the conversation", destination: { type: "WEBSITE", url: "https://www.example.com/?utm_source=x&utm_medium=paid_social&utm_campaign=fr_gma_tra_lnch_x_202611&utm_content=static_img_11_fr_v1" } });
    expect(step("c0s0a1post").arguments).toEqual({ as_user_id: USER, text: "Run Meta, Google, TikTok and your other platforms from Claude or ChatGPT.", card_uri: { $ref: "c0s0a1card#/data/card_uri", sample: "card://1" } });
    expect(step("c0s0a1").arguments).toEqual({ line_item_id: { $ref: "c0s0#/data/id", sample: "1" }, tweet_ids: { $ref: "c0s0a1post#/data/id_str", sample: "1" } });
    expect(p.plan.creativeGroups!.map(g => [g.format, g.media.map(m => m.assetId), g.uses.map(u => u.stepId)])).toEqual([["image", [image.id], ["c0s0a0post"]], ["video", [video.id], ["c0s0a1post"]]]);
    expect(JSON.stringify(target.steps.map(s => s.arguments))).not.toMatch(/"\w*status":|"ACTIVE"/);
    expect(target.steps.some(s => /_activate_/.test(s.tool))).toBe(false);
    expect(target.steps.every(s => s.phase !== "activate")).toBe(true);
    expect(p.plan.activate).toBe(false);
    const parsed = planSchema.parse(p.plan);
    expect(launchContract(parsed as never).budgets).toEqual([{ targetId: target.id, stepId: "c0s0", path: "/daily_budget_amount_local_micro", currency: "EUR", amount: 5, period: "day" }]);
    expect(p.plan.requirements?.dailyBudget).toEqual({ currency: "EUR", maximum: 5 });
    expect(launchAdCount({ plan: parsed, steps: {} } as never)).toBe(2);
    expect(p.plan.requirements!.fields.map(f => `${f.stepId}${f.path}=${f.value}`)).toContain("c0s0a1card/components/1/destination/url=https://www.example.com/?utm_source=x&utm_medium=paid_social&utm_campaign=fr_gma_tra_lnch_x_202611&utm_content=hero_vid_169_fr_v1");
    expect(p.stepLines[`${target.id}/c0s0a1`]).toEqual([LINE]);
  });

  it("prepares an awareness line on reach, with the plan's frequency cap", () => {
    const { c } = compose(doc => Object.assign(line(doc), { objectiveId: "obj-awa", optimizationGoal: "reach" }));
    expect(c.blocked).toEqual([]);
    const li = c.proposals[0].plan.targets[0].steps.find(s => s.id === "c0s0")!.arguments;
    expect(li).toMatchObject({ objective: "REACH", goal: "MAX_REACH", bid_strategy: "AUTO", frequency_cap: 3, duration_in_days: 7 });
    expect(li).not.toHaveProperty("pay_by");
  });

  it("includes a custom audience bound on the X account, and bids with a cap", () => {
    const { c } = compose(doc => {
      doc.audiences.find(a => a.id === "aud-site30")!.bindings.push({ accountRef: "x-gma", nativeId: "6l5ep", status: "resolved" });
      Object.assign(line(doc), { audienceIds: ["aud-brd2565", "aud-site30"], bid: { strategy: "bid_cap", amount: 0.5 } });
    });
    expect(c.blocked).toEqual([]);
    const steps = c.proposals[0].plan.targets[0].steps;
    expect(steps.find(s => s.id === "c0s0")!.arguments).toMatchObject({ bid_strategy: "MAX", bid_amount_local_micro: 500_000 });
    expect(steps.find(s => s.id === "c0s0t2")!.arguments).toMatchObject({ targeting_type: "CUSTOM_AUDIENCE", targeting_value: "6l5ep", operator_type: "EQ" });
  });

  it("refuses by name what X cannot be given from the plan", () => {
    expect(codes(compose(doc => { delete xIdentity(doc).fundingInstrumentId; }).c)).toEqual(["FUNDING_INSTRUMENT_MISSING"]);
    expect(codes(compose(doc => { delete xIdentity(doc).profileId; }).c)).toEqual(["IDENTITY_MISSING"]);
    expect(codes(compose(doc => { const b = doc.brands.find(x => x.id === "gma")!; b.identities = b.identities.filter(i => i.platform !== "x_ads"); }).c)).toEqual(["FUNDING_INSTRUMENT_MISSING"]);
    expect(codes(compose(doc => { line(doc).optimizationGoal = "landing_page_views"; }).c)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(codes(compose(doc => { line(doc).objectiveId = "obj-vv"; }).c)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(codes(compose(doc => { doc.objectives.push({ id: "obj-cat", objective: "catalog_sales", targets: [] } as never); line(doc).objectiveId = "obj-cat"; }).c)).toContain("OBJECTIVE_UNSUPPORTED");
    expect(codes(compose(doc => { line(doc).audienceIds = ["aud-brd2544"]; }).c)).toEqual(["AGE_RANGE_UNSUPPORTED"]);
    expect(codes(compose(doc => { doc.creatives.find(x => x.id === "cr-static-1x1")!.files![0].mimeType = "image/webp"; }).c)).toEqual(["MEDIA_TYPE_UNSUPPORTED"]);
    expect(codes(compose(doc => { doc.creatives.find(x => x.id === "cr-hero-16x9")!.copy[0].headline = "x".repeat(71); }).c)).toEqual(["COPY_TOO_LONG"]);
    expect(codes(compose(doc => { doc.creatives.find(x => x.id === "cr-hero-16x9")!.files = []; }).c)).toEqual(["MEDIA_MISSING"]);
    expect(codes(compose(doc => { line(doc).budget.level = "campaign"; }).c)).toEqual(["X_CAMPAIGN_BUDGET_NOT_PREPARED"]);
    expect(codes(compose(doc => { Object.assign(line(doc).budget, { mode: "lifetime", period: "flight", amount: 100 }); }).c)).toEqual(["X_LIFETIME_BUDGET_NOT_PREPARED"]);
    expect(codes(compose(doc => { line(doc).bid = { strategy: "min_roas", roasFloor: 2 }; }).c)).toEqual(["BID_UNSUPPORTED"]);
  });

  it("maps ages to X buckets and counts post text as X does", () => {
    expect(xAgeBucket(25, 65)).toBe("AGE_OVER_25");
    expect(xAgeBucket(18, 34)).toBe("AGE_18_TO_34");
    expect(xAgeBucket(undefined, 54)).toBe("AGE_13_TO_54");
    expect(xAgeBucket(undefined, undefined)).toBeNull();
    expect(xAgeBucket(18, 24)).toBeUndefined();
    expect(xAgeBucket(30, 65)).toBeUndefined();
    expect(xTextLength("Run your ad platforms")).toBe(21);
    expect(xTextLength("広告")).toBe(4);
    expect(xTextLength(`See https://www.example.com/${"a".repeat(80)}`)).toBe(4 + 23);
  });
});
