import { describe, expect, it } from "vitest";
import type { PlanDocument } from "../../src/media-plan/document";
import { composeMultisources } from "./multisources";

const LINE = "fr-pin-awa-lnch", KEY = "fr-pin-awa-lnch", TAG = "2610000000001";
const line = (doc: PlanDocument) => doc.lines.find(l => l.id === LINE)!;
const pinterest = (edit?: (doc: PlanDocument) => void) => composeMultisources(["pinterest_ads"], edit);
const steps = (c: ReturnType<typeof pinterest>["c"]) => c.proposals.flatMap(p => p.plan.targets.filter(t => t.platform === "pinterest_ads").flatMap(t => t.steps));
const args = (c: ReturnType<typeof pinterest>["c"], tool: string) => steps(c).filter(s => s.tool === tool).map(s => s.arguments as Record<string, any>);
const utc = (iso: string) => Date.parse(iso) / 1000;
const withTag = (doc: PlanDocument, event = "SIGNUP") => {
  (doc.accounts.find(a => a.id === "pin-gma")!.tracking as Record<string, unknown>).pinterestTagId = TAG;
  doc.objectives.push({ id: "obj-sal-pin", objective: "sales", targets: [], conversionEvent: { label: "Inscription", pinterest: event } as never });
  Object.assign(line(doc), { objectiveId: "obj-sal-pin", optimizationGoal: "conversions" });
};

describe("Pinterest target of the media plan", () => {
  it("composes the Demo line into the campaign, ad group, Pins and ads Pinterest accepted on Demo", () => {
    const { c } = pinterest();
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    const p = c.proposals[0], target = p.plan.targets[0];
    expect(p.lineIds).toEqual([LINE]);
    expect(target).toMatchObject({ platform: "pinterest_ads", accountId: "549000000001", currency: "EUR", formats: ["image", "video"] });
    expect(target.steps.map(s => s.tool)).toEqual(["pinterest_create_campaign", "pinterest_create_adgroup", "pinterest_create_pin", "pinterest_create_ad",
      "pinterest_prepare_video_upload", "pinterest_upload_video", "pinterest_get_video_upload", "pinterest_create_pin", "pinterest_create_ad"]);
    expect(JSON.stringify(target.steps)).not.toMatch(/"status"|ACTIVE/);
    const [campaign] = args(c, "pinterest_create_campaign");
    expect(campaign).toEqual({ name: "FR_GMA_AWA_LNCH_PIN_202611", objective: "AWARENESS", dailyBudget: 5, configuration: { start_time: utc("2026-11-16T00:00:00+01:00"), end_time: utc("2026-12-13T23:59:59+01:00") } });
    expect(p.plan.requirements?.dailyBudget).toEqual({ currency: "EUR", maximum: 5 });
    const [group] = args(c, "pinterest_create_adgroup");
    expect(group.campaignId).toEqual({ $ref: "c0#/result/items/0/data/id", sample: "1" });
    expect(group.configuration).toEqual({
      name: "FR_BRD2565_REACH_AUTO_FR", billable_event: "IMPRESSION", placement_group: "ALL", bid_strategy_type: "AUTOMATIC_BID", auto_targeting_enabled: false,
      targeting_spec: { LOCATION: ["FR"], MINIMUM_AGE: "25", MAXIMUM_AGE: "65+" },
      optimization_goal_metadata: { frequency_goal_metadata: { frequency: 3, timerange: "SEVEN_DAY" } },
    });
    const [image, video] = args(c, "pinterest_create_pin").map(a => a.configuration);
    const utm = "utm_source=pinterest&utm_medium=paid_social&utm_campaign=fr_gma_awa_lnch_pin_202611";
    expect(image).toMatchObject({ is_removable: true, link: `https://www.example.com/?${utm}&utm_content=static_img_23_fr_v1`, title: "Your campaigns in the conversation", description: "Run Meta, Google, TikTok and your other platforms from Claude or ChatGPT.", media_source: { source_type: "image_url", url: { field: "url" } } });
    expect(image.board_id).toBeUndefined();
    const assets = new Map(p.plan.assets!.map(a => [a.id, a.name]));
    expect(assets.get(image.media_source.url.$asset)).toBe("GMA_Static_2x3.jpg");
    const [prep] = steps(c).filter(s => s.tool === "pinterest_prepare_video_upload");
    expect(video).toMatchObject({ is_removable: true, media_source: { source_type: "video_id", media_id: { $ref: `${prep.id}#/result/mediaId` }, cover_image_url: { field: "url" } } });
    expect(assets.get((prep.arguments.sourceUrl as { $asset: string }).$asset)).toBe("GMA_Hero_2x3.mp4");
    expect(assets.get(video.media_source.cover_image_url.$asset)).toBe("GMA_Static_2x3.jpg");
    expect(args(c, "pinterest_create_ad").map(a => a.configuration)).toEqual([
      { name: "STATIC_IMG_23_FR_V1", creative_type: "REGULAR", destination_url: `https://www.example.com/?${utm}&utm_content=static_img_23_fr_v1` },
      { name: "HERO_VID_23_FR_V1", creative_type: "VIDEO", destination_url: `https://www.example.com/?${utm}&utm_content=hero_vid_23_fr_v1` },
    ]);
    expect(p.plan.creativeGroups!.map(g => [g.format, g.media.map(m => m.role)])).toEqual([["image", ["variant"]], ["video", ["variant", "cover"]]]);
    expect(p.ads).toBe(2);
    expect(p.stepLines[`${target.id}/c0s0a1`]).toEqual([LINE]);
  });

  it("gives several ad groups their own budgets and dates on a campaign without CBO", () => {
    const { c } = pinterest(doc => { doc.lines.push({ ...structuredClone(line(doc)), id: `${LINE}-bis`, sourceKey: `${LINE}-bis`, nameOverrides: { adSet: "FR_BRD2565_REACH_AUTO_FR_2" } }); });
    expect(c.blocked).toEqual([]);
    const [campaign] = args(c, "pinterest_create_campaign");
    expect(campaign.dailyBudget).toBeUndefined();
    expect(campaign.configuration.is_campaign_budget_optimization).toBe(false);
    for (const g of args(c, "pinterest_create_adgroup")) expect(g.configuration).toMatchObject({ budget_in_micro_currency: 5_000_000, budget_type: "DAILY", start_time: campaign.configuration.start_time, end_time: campaign.configuration.end_time });
    expect(c.proposals[0].plan.requirements?.dailyBudget).toEqual({ currency: "EUR", maximum: 10 });
    expect(args(c, "pinterest_prepare_video_upload")).toHaveLength(1);
    expect(args(c, "pinterest_create_pin")).toHaveLength(2);
    expect(c.proposals[0].ads).toBe(4);
  });

  it("optimises a sales line for the event of the Pinterest tag, without conversion windows", () => {
    const { c } = pinterest(doc => withTag(doc));
    expect(c.blocked).toEqual([]);
    expect(args(c, "pinterest_create_campaign")[0].objective).toBe("WEB_CONVERSION");
    expect(args(c, "pinterest_create_adgroup")[0].configuration).toMatchObject({ billable_event: "IMPRESSION", bid_strategy_type: "AUTOMATIC_BID", optimization_goal_metadata: { conversion_tag_v3_goal_metadata: { conversion_event: "SIGNUP", conversion_tag_id: TAG } } });
  });

  it("adds a traffic line's keywords to its ad group with their match types", () => {
    const { c } = pinterest(doc => {
      doc.objectives.push({ id: "obj-tra-pin", objective: "traffic", targets: [] });
      Object.assign(line(doc), { objectiveId: "obj-tra-pin", optimizationGoal: "link_clicks", keywords: [{ text: "ai ad assistant", match: "broad", negative: false }, { text: "get mcp ads", match: "exact", negative: false }, { text: "job offer", match: "phrase", negative: true }] });
    });
    expect(c.blocked).toEqual([]);
    expect(args(c, "pinterest_create_campaign")[0].objective).toBe("CONSIDERATION");
    expect(args(c, "pinterest_create_adgroup")[0].configuration.billable_event).toBe("CLICKTHROUGH");
    expect(args(c, "pinterest_create_keywords")).toEqual([{ level: "ad_group", adGroupId: { $ref: "c0s0#/result/items/0/data/id", sample: "1" }, keywords: [{ value: "ai ad assistant", matchType: "BROAD" }, { value: "get mcp ads", matchType: "EXACT" }, { value: "job offer", matchType: "PHRASE_NEGATIVE" }] }]);
  });

  it.each([
    ["an objective Pinterest does not prepare", "OBJECTIVE_UNSUPPORTED", (doc: PlanDocument) => { doc.objectives.push({ id: "obj-app-pin", objective: "app_promotion", targets: [] }); line(doc).objectiveId = "obj-app-pin"; }],
    ["an optimisation the objective does not take", "GOAL_NOT_PREPARED", (doc: PlanDocument) => { line(doc).optimizationGoal = "link_clicks"; }],
    ["a bid other than automatic", "BID_NOT_PREPARED", (doc: PlanDocument) => { line(doc).bid = { strategy: "bid_cap", amount: 2 }; }],
    ["a video without its file", "MEDIA_MISSING", (doc: PlanDocument) => { doc.creatives.find(x => x.id === "cr-hero-2x3")!.files = []; }],
    ["a video without its cover", "VIDEO_COVER_MISSING", (doc: PlanDocument) => { const cr = doc.creatives.find(x => x.id === "cr-hero-2x3")!; cr.files = cr.files!.filter(f => f.role === "main"); }],
    ["a frequency cap Pinterest cannot set", "FREQUENCY_CAP_UNSUPPORTED", (doc: PlanDocument) => { doc.rules.find(r => r.id === "r-freq")!.params.days = 3; }],
    ["a sales line without a Pinterest tag", "PINTEREST_TAG_MISSING", (doc: PlanDocument) => { withTag(doc); delete (doc.accounts.find(a => a.id === "pin-gma")!.tracking as Record<string, unknown>).pinterestTagId; }],
    ["a broad negative keyword", "KEYWORD_MATCH_UNSUPPORTED", (doc: PlanDocument) => { line(doc).keywords = [{ text: "free", match: "broad", negative: true }]; }],
    ["a lead form destination", "DESTINATION_NOT_PREPARED", (doc: PlanDocument) => { line(doc).destination = { type: "lead_form" }; }],
    ["a weekly schedule rule", "DAYPARTING_NOT_PREPARED", (doc: PlanDocument) => { doc.rules.push({ id: "r-no-sun", text: "No delivery on Sundays.", kind: "schedule", scope: { platforms: ["pinterest_ads"] }, params: { excludeWeekdays: ["sun"] }, enforcement: "block" }); }],
  ])("refuses %s by name", (_, code, edit) => {
    const { c } = pinterest(edit);
    expect(c.proposals).toEqual([]);
    expect(c.blocked.find(b => b.campaignKey === KEY)?.issues.map(i => i.code)).toContain(code);
  });
});
