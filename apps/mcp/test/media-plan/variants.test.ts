import { describe, expect, it } from "vitest";
import { summarize } from "../../src/media-plan/checks";
import { composeMultisources, multisources } from "./multisources";
import { documentSchema } from "../../src/media-plan/document";
import { withPlanMedia } from "../../src/media-plan/media";
import { translate } from "../../src/media-plan/translate";
import { compose } from "../../src/media-plan/compose";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";

describe("Demo plans of other shapes", () => {
  it("Black Friday: three markets, two languages, gross amounts, a campaign lifetime budget; only the text interests wait for a question", () => {
    const { t, c } = composeMultisources(undefined, undefined, "blackFriday");
    expect(c.blocked.map(b => [b.campaignKey, b.issues.map(i => i.code)])).toEqual([["xmas-meta-tra-fr-int", ["INTERESTS_UNRESOLVED"]]]);
    expect(c.proposals.reduce((n, p) => n + p.campaigns, 0)).toBe(10);
    const meta = t.campaigns.find(x => x.campaignKey === "bf-meta-awa")!;
    expect(meta.budget).toMatchObject({ level: "campaign", mode: "lifetime", lifetimeBudget: 300 });
    expect(meta.campaignName).toBe("GMA-FR-META-AWA-BF");
    const es = t.campaigns.find(x => x.campaignKey === "xmas-tt-tra-es")!;
    expect(es.adSets[0].ads.map(a => a.creativeId)).toEqual(["cr-hero-9x16-es"]);
  });

  it("Black Friday: the total is checked in the plan's gross basis, and matches the file", () => {
    const { t } = composeMultisources(undefined, undefined, "blackFriday");
    const { doc, facts } = multisources("blackFriday");
    const s = summarize(doc, t, facts);
    expect(s.totals.planned).toBe(2225);
    expect(s.checks.find(x => x.code === "TOTAL_MISMATCH")).toBeUndefined();
  });

  it("Acquisition: monthly budgets from November to January compose on every platform, at their average daily amount", () => {
    const { t, c } = composeMultisources(undefined, undefined, "acquisition");
    expect(c.blocked).toEqual([]);
    expect(c.proposals.reduce((n, p) => n + p.campaigns, 0)).toBe(10);
    const x = c.proposals.flatMap(p => p.plan.targets).find(tg => tg.platform === "x_ads")!;
    const item = x.steps.find(s => s.tool === "x_ads_create_line_item")!;
    expect((item.arguments as any).daily_budget_amount_local_micro).toBe(6_030_000);
    const { doc, facts } = multisources("acquisition");
    const summary = summarize(doc, t, facts, new Map(), c.warnings);
    expect(summary.totals.planned).toBe(7890);
    expect(summary.checks.find(k => k.code === "TOTAL_MISMATCH")).toBeUndefined();
    const warnings = summary.checks.filter(k => !k.blocking).map(k => k.code);
    expect(warnings).toEqual(expect.arrayContaining(["SCHEDULE_RULE", "AGE_NOT_TARGETED", "BRAND_SAFETY_ALLOWLIST"]));
  });

  it("Acquisition: a Meta line without Sundays carries its whole flight as a lifetime budget, not one month", () => {
    const { c } = composeMultisources(undefined, undefined, "acquisition");
    const meta = c.proposals.flatMap(p => p.plan.targets).find(tg => tg.platform === "meta_ads")!;
    const sets = meta.steps.filter(s => s.tool === "meta_create_adset").map(s => (s.arguments as any).lifetimeBudget);
    expect(sets).toEqual([900, 450]);
  });

  it("Hiver: sales, awareness, video views, engagement and traffic in EUR and CHF; open-ended, past-start and line-dated flights", () => {
    const { t, c } = composeMultisources(undefined, undefined, "winter");
    expect(c.blocked.map(b => [b.campaignKey, b.issues.map(i => i.code)])).toEqual([["h-tt-eng", ["GOAL_NOT_PREPARED"]]]);
    expect(c.proposals).toHaveLength(1);
    expect(c.proposals[0].platforms).toHaveLength(9);
    expect(c.proposals.reduce((n, p) => [n[0] + p.campaigns, n[1] + p.adSets, n[2] + p.ads], [0, 0, 0])).toEqual([15, 16, 17]);
    expect(t.campaigns.find(x => x.campaignKey === "h-meta-sal")!.budget).toMatchObject({ level: "campaign" });
    expect(t.campaigns.find(x => x.campaignKey === "h-tt-sal")!.budget).toMatchObject({ level: "campaign", mode: "lifetime", lifetimeBudget: 600 });
    const { doc, facts } = multisources("winter");
    const s = summarize(doc, t, facts, new Map(), c.warnings);
    expect(s.totals).toMatchObject({ planned: 16345.11, stated: 17000, reserve: 654.89 });
    expect(s.checks.filter(k => k.blocking)).toEqual([]);
  });

  it("Hiver: a line already started begins 30 minutes after it is prepared, its end kept; a line already over is refused", () => {
    const now = Date.parse("2026-10-31T16:00:00Z");
    const { t, c } = composeMultisources(undefined, doc => { const l = doc.lines.find(x => x.id === "h-meta-eng")!; l.start = "2026-10-01"; l.end = "2026-10-20"; }, "winter", now);
    const msa = c.proposals.flatMap(p => p.plan.targets).find(tg => tg.platform === "bing_ads")!;
    const group = msa.steps.find(s => s.tool === "bing_create_ad_group")!;
    expect((group.arguments as any).data ?? (group.arguments as any)).toMatchObject({ StartDate: { Year: 2026, Month: 10, Day: 31 }, EndDate: { Year: 2026, Month: 11, Day: 30 } });
    const tt = t.campaigns.find(x => x.campaignKey === "h-tt-awa-lnch")!.adSets[0].flight;
    expect(tt.startUtc).toBe("2026-10-31T16:30:00Z");
    expect(tt.endUtc).toBe("2026-11-30T22:59:59Z");
    expect(t.issues.concat(t.campaigns.flatMap(x => x.issues)).filter(i => i.code === "START_MOVED").map(i => i.lineId).sort()).toEqual(["h-meta-awa-lnch", "h-msa-search", "h-tt-awa-lnch"]);
    expect(c.blocked.find(b => b.campaignKey === "h-meta-eng")!.issues.map(i => i.code)).toContain("FLIGHT_ENDED");
    expect(composeMultisources(undefined, undefined, "winter").t.campaigns.find(x => x.campaignKey === "h-tt-awa-lnch")!.adSets[0].flight.startUtc).toBe("2026-10-25T23:00:00Z");
  });

  it("Printemps: leads and sales on the other sources, a Meta instant form, real carousels and X video views", () => {
    const { c } = composeMultisources(undefined, undefined, "spring");
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    expect(c.proposals[0].platforms.sort()).toEqual(["google_ads", "meta_ads", "openai_ads", "pinterest_ads", "reddit_ads", "x_ads"]);
    const target = (platform: string) => c.proposals[0].plan.targets.find(t => t.platform === platform)!;
    const args = (platform: string, tool: string) => target(platform).steps.filter(s => s.tool === tool).map(s => s.arguments as any);
    const sets = args("meta_ads", "meta_create_adset").map(a => a.configuration);
    expect(sets.find(x => x.optimization_goal === "LEAD_GENERATION")).toMatchObject({ destination_type: "ON_AD", promoted_object: { page_id: "9900000000000101" } });
    expect(sets.find(x => x.promoted_object?.custom_event_type === "LEAD")).toMatchObject({ optimization_goal: "OFFSITE_CONVERSIONS" });
    const stories = args("meta_ads", "meta_create_adcreative").map(a => a.spec.object_story_spec);
    expect(stories.find(x => x.link_data?.call_to_action?.value?.lead_gen_form_id)?.link_data.call_to_action.value.lead_gen_form_id).toBe("9900000000000401");
    expect(stories.find(x => x.link_data?.child_attachments)?.link_data.child_attachments).toHaveLength(3);
    const camps = args("google_ads", "google_ads_apply_plan").flatMap(a => a.operations).filter((o: any) => o.kind === "campaignOperation").map((o: any) => o.create);
    expect(camps.find((x: any) => x.advertisingChannelType === "SEARCH").maximizeConversions).toEqual({ targetCpaMicros: "15000000" });
    expect(camps.find((x: any) => x.advertisingChannelType === "DEMAND_GEN").maximizeConversions).toEqual({});
    expect(target("google_ads").steps.filter(s => /car0c\d$/.test(s.id))).toHaveLength(2);
    const items = args("x_ads", "x_ads_create_line_item");
    expect(items.map(i => [i.objective, i.goal, i.primary_web_event_tag ?? null]).sort()).toEqual([["VIDEO_VIEWS", "VIDEO_VIEW", null], ["WEBSITE_CLICKS", "WEBSITE_CONVERSIONS", "14bv3i"]]);
    expect(args("reddit_ads", "reddit_create_ad_group").map(a => [a.data.bid_type, a.data.optimization_goal ?? null, a.data.view_through_conversion_type ?? null])).toContainEqual(["CPM", "PURCHASE", "SEVEN_DAY_CLICKS_ONE_DAY_VIEW"]);
    expect(args("reddit_ads", "reddit_create_post").map(a => a.data.creative.type).sort()).toEqual(["CAROUSEL", "IMAGE"]);
    expect(args("openai_ads", "openai_ads_create_campaign")[0].body).toMatchObject({ bidding_type: "conversions", conversion_event_setting_ids: ["6acf5cc75024819ab568591b6fa188cc"] });
    expect(args("openai_ads", "openai_ads_create_ad_group")[0].body.bidding_config).toEqual({ strategy: "maximize_conversions", billing_event_type: "click" });
    expect(args("pinterest_ads", "pinterest_create_campaign")[0]).toMatchObject({ objective: "WEB_CONVERSION" });
  });
  it("composes the T1 2027 trial plan on the nine sources, with media from Drive, Frame.io and Dropbox links", () => {
    const { c } = composeMultisources(undefined, undefined, "t1");
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    expect(c.proposals[0].platforms.sort()).toEqual(["bing_ads", "google_ads", "meta_ads", "openai_ads", "pinterest_ads", "reddit_ads", "snapchat_ads", "tiktok_ads", "x_ads"]);
    expect(c.proposals[0].plan.targets.map(t => t.steps.length).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });
  it("composes the T2 2027 trial plan from its links alone: covers named by the plan, buttons as the file writes them", async () => {
    const { doc, facts, accounts } = multisources("t2");
    for (const c of doc.creatives) c.files = c.files?.filter(f => f.role !== "cover");
    const written = documentSchema.parse(JSON.parse(JSON.stringify(doc).replaceAll('"cta":"LEARN_MORE"', '"cta":"Learn more"')));
    expect(written.creatives.flatMap(c => c.copy.map(x => x.cta)).filter(Boolean)).toEqual(expect.arrayContaining(["LEARN_MORE"]));
    await withPlanMedia(async () => { throw new Error("no copy to read"); }, written);
    expect(written.creatives.find(c => c.id === "cr-hero-916-dbx")!.files!.map(f => [f.role, f.name])).toEqual([["main", "GMA_Hero_9x16.mp4"], ["cover", "GMA_Static_9x16.jpg"]]);
    const c = compose(written, translate(written, facts).campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000002", version: 1, name: written.frame.name });
    expect(c.blocked).toEqual([]);
    expect(c.proposals[0].platforms).toHaveLength(9);
    for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  });
  it("refuses two Google campaigns of one plan on one account under the same name, and leaves Meta's alone", () => {
    const { c } = composeMultisources(undefined, doc => {
      const dg = doc.lines.find(l => l.id === "t-gads-dg")!;
      dg.objectiveId = "obj-tra";
      dg.optimizationGoal = "link_clicks";
    }, "t1");
    expect(c.blocked.map(b => [b.campaignKey, b.issues.map(i => i.code)]).sort()).toEqual([["t-gads-dg", ["CAMPAIGN_NAME_TWICE"]], ["t-gads-search", ["CAMPAIGN_NAME_TWICE"]]]);
    expect(c.blocked[0].issues[0].message).toContain("FR_GMA_TRA_T1_GADS_202701");
  });
});
