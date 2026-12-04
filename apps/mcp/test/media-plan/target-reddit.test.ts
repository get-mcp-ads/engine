import { describe, expect, it, vi } from "vitest";
import { collect } from "../../src/registry";
import { pointer, resolveArguments } from "../../src/launcher/policy";
import { planSchema } from "../../src/launcher/schema";
import { launchContract } from "../../src/launcher/contract";
import { nativePayload } from "../../src/launcher/engine";
import { validateNative } from "../../src/sources/reddit_ads/validation";
import type { PlanDocument } from "../../src/media-plan/document";
import { composeMultisources } from "./multisources";

const PROFILE = "t2_demouser01", PIXEL = "a2_demoacct01";
const compose = (edit?: (doc: PlanDocument) => void) => composeMultisources(["reddit_ads"], edit);
const codes = (c: ReturnType<typeof compose>["c"]) => c.blocked.flatMap(b => b.issues.map(i => i.code));
const LINE = "fr-rdt-tra-lnch";
const NATIVE: Record<string, string> = { reddit_create_campaign: "campaign_create", reddit_create_ad_group: "ad_group_create", reddit_create_post: "post_create", reddit_create_ad: "ad_create" };

describe("Reddit target of the media plan", () => {
  it("composes the Demo line into paused native steps the Launcher accepts", () => {
    const { t, c } = compose();
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    const issues = t.campaigns.find(x => x.lineIds.includes(LINE))!.issues;
    expect(issues).toEqual([expect.objectContaining({ code: "AGE_NOT_TARGETED", blocking: false, lineId: LINE })]);
    const p = c.proposals[0], target = p.plan.targets[0];
    expect(p.lineIds).toEqual([LINE]);
    expect(p.ads).toBe(2);
    expect(target).toMatchObject({ platform: "reddit_ads", accountId: "a2_demoacct01", currency: "EUR", formats: ["image"] });
    expect(target.steps.map(s => s.tool)).toEqual([
      "reddit_create_campaign", "reddit_create_ad_group",
      "reddit_create_post", "reddit_get_post_job", "reddit_create_ad",
      "reddit_create_post", "reddit_get_post_job", "reddit_create_ad",
    ]);
    const campaign = t.campaigns.find(x => x.lineIds.includes(LINE))!, adSet = campaign.adSets[0];
    const [cs, ss, post, postOk, ad] = target.steps;
    expect(cs.arguments.data).toEqual({ name: campaign.campaignName, objective: "CLICKS", configured_status: "PAUSED", is_campaign_budget_optimization: false });
    expect(campaign.campaignName).toMatch(/^FR_GMA_TRA_LNCH_RDT_202611$/);
    expect(ss.arguments.data).toMatchObject({
      campaign_id: { $ref: "c0#/data/id" }, name: adSet.name, configured_status: "PAUSED", bid_strategy: "BIDLESS", bid_type: "CPC",
      goal_type: "DAILY_SPEND", goal_value: 5_000_000, start_time: "2026-11-15T23:00:00+00:00", end_time: "2026-12-13T23:00:00+00:00",
      conversion_pixel_id: PIXEL, targeting: { geolocations: ["FR"], platforms: ["ALL"], expand_targeting: false },
    });
    expect((ss.arguments.data as any).optimization_goal).toBeUndefined();
    const creative = (post.arguments.data as any).creative;
    expect(post.arguments.parentId).toBe(PROFILE);
    expect(creative).toMatchObject({ type: "IMAGE", headline: "Run Meta, Google, TikTok and your other platforms from Claude or ChatGPT.", destination: { type: "URL", call_to_action: "Sign Up" } });
    expect(creative.image.media.url).toEqual({ $asset: expect.any(String), field: "url" });
    expect(postOk).toMatchObject({ phase: "check", arguments: { receipt: { $ref: `${post.id}#/receipt` } }, ready: { path: "/status", equals: "SUCCESS" } });
    const url = new URL((ad.arguments.data as any).click_url);
    expect(url.origin + url.pathname).toBe("https://www.example.com/");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ utm_source: "reddit", utm_medium: "paid_social", utm_campaign: campaign.campaignName.toLowerCase(), utm_content: adSet.ads[0].name.toLowerCase() });
    expect(creative.destination.url).toBe((ad.arguments.data as any).click_url);
    expect(ad.arguments.data).toMatchObject({ name: adSet.ads[0].name, ad_group_id: { $ref: "c0s0#/data/id" }, post_id: { $ref: `${postOk.id}#/post_id` }, configured_status: "PAUSED" });
    expect(p.plan.creativeGroups?.map(g => [g.format, g.uses[0].stepId])).toEqual([["image", ad.id], ["image", target.steps[7].id]]);
    expect(p.plan.requirements?.fields).toEqual(expect.arrayContaining([expect.objectContaining({ stepId: ss.id, path: "/data/goal_value", value: 5_000_000 }), expect.objectContaining({ stepId: ss.id, path: "/data/targeting/geolocations", value: ["FR"] })]));
    expect(p.plan.provenance?.[`${target.id}/${ss.id}/data/targeting/geolocations`]?.reference).toContain("ages 25-65 not applied");
    expect(p.plan.requirements?.dailyBudget).toEqual({ currency: "EUR", maximum: 5 });
    expect(launchContract(planSchema.parse(p.plan) as any).budgets).toEqual([{ targetId: target.id, stepId: ss.id, path: "/data/goal_value", currency: "EUR", amount: 5, period: "day" }]);
  });

  it("passes every write through the Reddit tool's own preview and pinned native schema, without a provider call", async () => {
    const network = vi.fn(); vi.stubGlobal("fetch", network);
    try {
      const { c } = compose();
      const plan = planSchema.parse(c.proposals[0].plan) as any, target = plan.targets[0];
      const tools = collect("reddit_ads", { accessToken: "fixture" });
      for (const step of target.steps) {
        const args = resolveArguments(step, target, plan);
        if (step.phase === "check") continue;
        expect(() => validateNative(NATIVE[step.tool], args.data)).not.toThrow();
        const preview = nativePayload(await tools.find(x => x.name === step.tool)!.handler({ ...args, confirm: false }) as any);
        expect(preview.preview).toBe(true);
        if (["reddit_create_campaign", "reddit_create_ad_group", "reddit_create_ad"].includes(step.tool)) expect((preview.data as any).configured_status).toBe("PAUSED");
      }
      expect(network).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("binds each ID at the path of the results the Launcher saved for Reddit on Demo", () => {
    const { c } = compose();
    const plan = planSchema.parse(c.proposals[0].plan) as any, target = plan.targets[0];
    const [cs, ss, post, postOk, ad] = target.steps;
    const results: Record<string, unknown> = {
      [cs.id]: { data: { id: "2596975526873106378", configured_status: "PAUSED" } },
      [ss.id]: { data: { id: "2596976931958710114", configured_status: "PAUSED" } },
      [post.id]: { data: { id: "87236f4c-ceb4-4aca-9d8f-4c44afead5a4", status: "QUEUED" }, receipt: "eyJhY2NvdW50Ijoi.c2ln" },
      [postOk.id]: { id: "87236f4c-ceb4-4aca-9d8f-4c44afead5a4", status: "SUCCESS", post_id: "t3_1wnp2ow" },
    };
    expect((resolveArguments(ss, target, plan, results).data as any).campaign_id).toBe("2596975526873106378");
    expect(resolveArguments(postOk, target, plan, results).receipt).toBe("eyJhY2NvdW50Ijoi.c2ln");
    expect(pointer(results[postOk.id], postOk.ready.path)).toBe(postOk.ready.equals);
    expect(resolveArguments(ad, target, plan, results).data).toMatchObject({ ad_group_id: "2596976931958710114", post_id: "t3_1wnp2ow" });
  });

  it("asks for the Reddit profile and pixel instead of guessing them", () => {
    const { c } = compose(doc => {
      const brand = doc.brands.find(b => b.id === "gma")!;
      brand.identities = brand.identities.filter(i => i.platform !== "reddit_ads");
      delete doc.accounts.find(a => a.id === "rdt-gma")!.tracking.redditPixelId;
    });
    expect(c.proposals).toEqual([]);
    expect(codes(c).sort()).toEqual(["IDENTITY_MISSING", "PIXEL_MISSING"]);
  });

  it("refuses by name what Reddit lines cannot carry yet", () => {
    const line = (doc: PlanDocument) => doc.lines.find(l => l.id === LINE)!;
    expect(codes(compose(doc => { line(doc).objectiveId = "obj-lea"; }).c)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(codes(compose(doc => { doc.objectives.push({ id: "obj-cat", objective: "catalog_sales", targets: [] } as never); line(doc).objectiveId = "obj-cat"; }).c)).toEqual(["OBJECTIVE_UNSUPPORTED"]);
    expect(codes(compose(doc => { line(doc).optimizationGoal = "landing_page_views"; }).c)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(codes(compose(doc => { line(doc).bid = { strategy: "cost_cap", amount: 1 }; }).c)).toEqual(["BID_NOT_PREPARED"]);
    expect(codes(compose(doc => { line(doc).budget.level = "campaign"; }).c)).toEqual(["CAMPAIGN_BUDGET_NOT_PREPARED"]);
    expect(codes(compose(doc => { doc.creatives.find(x => x.id === "cr-static-4x5")!.files = []; }).c)).toEqual(["MEDIA_MISSING"]);
    expect(codes(compose(doc => { doc.creatives.find(x => x.id === "cr-static-1x1")!.copy[0].cta = "WHATSAPP_MESSAGE"; }).c)).toEqual(["CTA_UNSUPPORTED"]);
  });

  it("turns a bid cap into a manual Reddit bid in microcurrency", () => {
    const { c } = compose(doc => { doc.lines.find(l => l.id === LINE)!.bid = { strategy: "bid_cap", amount: 0.8 }; });
    expect(c.blocked).toEqual([]);
    expect(c.proposals[0].plan.targets[0].steps[1].arguments.data).toMatchObject({ bid_strategy: "MANUAL_BIDDING", bid_value: 800_000, bid_type: "CPC" });
  });
});
