import { describe, expect, it } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { demoDocument, DEMO_ACCOUNTS, META } from "./demo";

const FACTS = DEMO_ACCOUNTS.map(a => ({ accountRef: a.accountRef, accountId: a.accountId, currency: "EUR", timezone: "Europe/Paris" }));
const img = (ratio: string, id: string) => ({ role: "main" as const, kind: "image" as const, mimeType: "image/jpeg" as const, name: `kv_${ratio}`, ratio, native: { platform: "meta_ads" as const, accountId: META, id } });
const DIMS: Record<string, { width: number; height: number }> = { h11: { width: 1080, height: 1080 }, h45: { width: 1080, height: 1350 }, h916: { width: 1080, height: 1920 }, h191: { width: 1200, height: 628 }, h23: { width: 1000, height: 1500 } };
function build(edit: (doc: ReturnType<typeof demoDocument>) => void) {
  const doc = demoDocument();
  edit(doc);
  const t = translate(doc, FACTS);
  const c = compose(doc, t.campaigns, DEMO_ACCOUNTS, { planId: "00000000-0000-4000-8000-000000000002", version: 1, name: doc.frame.name });
  for (const p of c.proposals) {
    const plan = planSchema.parse(p.plan) as any;
    for (const a of plan.assets) if (a.native) a.nativeVerified = DIMS[a.native.id] ?? { width: 1080, height: 1350 };
    validatePlan(plan);
  }
  const meta = c.proposals.flatMap(p => p.plan.targets).filter(tg => tg.platform === "meta_ads");
  return { doc, c, steps: meta.flatMap(tg => tg.steps), groups: c.proposals.flatMap(p => p.plan.creativeGroups ?? []) };
}

describe("one Meta ad with every format of its creative", () => {
  it("binds the 4:5 file to feeds, 9:16 to stories and reels, 1.91:1 to the right column, and leaves 1:1 and 2:3 out", () => {
    const { doc, steps, groups } = build(doc => {
      const cr = doc.creatives.find(c => c.format === "image")!;
      cr.files = [img("1:1", "h11"), img("4x5", "h45"), img("9:16", "h916"), img("1.91:1", "h191"), img("2:3", "h23")];
    });
    const cr = doc.creatives.find(c => c.format === "image")!;
    const step = steps.find(s => s.tool === "meta_create_adcreative" && (s.arguments as any).spec.asset_feed_spec)!;
    const feed = (step.arguments as any).spec.asset_feed_spec;
    expect((step.arguments as any).spec.object_story_spec).toEqual({ page_id: "9900000000000101" });
    const ig = steps.filter(s => s.tool === "meta_create_page_backed_instagram_account");
    expect(ig).toHaveLength(1);
    expect(ig[0].arguments).toEqual({ pageId: "9900000000000101" });
    expect((step.arguments as any).spec.instagram_user_id).toEqual({ $ref: `${ig[0].id}#/result/id`, sample: "1" });
    expect(feed.ad_formats).toEqual(["SINGLE_IMAGE"]);
    expect(feed.optimization_type).toBe("PLACEMENT");
    expect(feed.images.map((i: any) => i.adlabels[0].name.split("_").pop())).toEqual(["feed", "vertical", "wide"]);
    expect(feed.asset_customization_rules.map((r: any) => [r.image_label.name.split("_").pop(), r.customization_spec.publisher_platforms, r.priority])).toEqual([
      ["feed", ["facebook", "instagram"], 1], ["vertical", ["facebook", "instagram"], 2], ["wide", ["facebook"], 3],
    ]);
    expect(feed.asset_customization_rules[1].customization_spec).toMatchObject({ facebook_positions: ["story", "facebook_reels"], instagram_positions: ["story", "reels"] });
    expect(feed.asset_customization_rules[0].customization_spec).toMatchObject({ facebook_positions: ["feed", "marketplace", "search", "profile_feed"], instagram_positions: ["stream", "explore_home", "profile_feed"] });
    expect(feed.bodies[0].text).toBe(cr.copy[0].primaryText);
    const group = groups.find(g => g.uses.some(u => steps.some(s => s.id === u.stepId && s.tool === "meta_create_ad")) && g.media.length === 3)!;
    expect(group.media.map(m => m.ratio)).toEqual(["4:5", "9:16", "1.91:1"]);
  });
  it("names only the positions a manual ad set runs on, and refuses formats its placements leave no room for", () => {
    const manual = build(doc => {
      doc.creatives.find(c => c.format === "image")!.files = [img("1:1", "h11"), img("9:16", "h916")];
      for (const l of doc.lines.filter(l => l.platform === "meta_ads")) l.placements = { mode: "manual", list: ["instagram_feed", "instagram_stories"] };
    });
    const feed = (manual.steps.find(s => (s.arguments as any).spec?.asset_feed_spec)!.arguments as any).spec.asset_feed_spec;
    expect(feed.asset_customization_rules.map((r: any) => r.customization_spec)).toEqual([
      { publisher_platforms: ["instagram"], instagram_positions: ["stream"] }, { publisher_platforms: ["instagram"], instagram_positions: ["story"] },
    ]);
    const narrow = build(doc => {
      doc.creatives.find(c => c.format === "image")!.files = [img("1:1", "h11"), img("9:16", "h916")];
      for (const l of doc.lines.filter(l => l.platform === "meta_ads")) l.placements = { mode: "manual", list: ["instagram_feed"] };
    });
    expect(narrow.c.blocked.flatMap(b => b.issues).map(i => i.code)).toContain("FORMATS_NOT_PLACED");
  });
  it("makes one ad of the plan's rows of one visual in several ratios, as an agency writes them", () => {
    const { steps, c } = build(doc => {
      const base = doc.creatives.find(c => c.format === "image")!;
      const row = (id: string, ratio: string, hash: string) => ({ ...structuredClone(base), id, name: `${base.name} ${ratio}`, ratios: [ratio], files: [{ ...img(ratio, hash), ratio: undefined }] });
      const rows = [row("kv-45", "4:5", "h45"), row("kv-916", "9:16", "h916"), row("kv-191", "1.91:1", "h191")];
      doc.creatives.push(...rows);
      for (const l of doc.lines.filter(l => l.platform === "meta_ads")) { l.creativeIds = rows.map(r => r.id); l.placements = { mode: "automatic" }; }
    });
    const feeds = steps.filter(s => (s.arguments as any).spec?.asset_feed_spec);
    expect(feeds.length).toBeGreaterThan(0);
    for (const f of feeds) expect((f.arguments as any).spec.asset_feed_spec.images.map((i: any) => i.hash.$asset ?? i.hash)).toHaveLength(3);
    const sets = steps.filter(s => s.tool === "meta_create_adset").length;
    expect(steps.filter(s => s.tool === "meta_create_ad").length).toBe(sets);
    expect(c.proposals.reduce((n, p) => n + (p.adsByPlatform.meta_ads ?? 0), 0)).toBe(sets);
  });
  it("keeps the single-file ad when a creative has one format", () => {
    const { steps } = build(doc => { doc.creatives.find(c => c.format === "image")!.files = [img("4:5", "h45")]; });
    expect(steps.filter(s => s.tool === "meta_create_adcreative").every(s => !(s.arguments as any).spec.asset_feed_spec)).toBe(true);
    const spec = (steps.find(s => s.tool === "meta_create_adcreative" && (s.arguments as any).spec.object_story_spec.link_data)!.arguments as any).spec;
    expect(spec.object_story_spec.link_data.image_hash).toBeDefined();
  });
});

describe("the ratio a file of a folder names", async () => {
  const { nameRatio } = await import("../../src/media-plan/media");
  it("reads it only when it is one of the creative's ratios", () => {
    expect(nameRatio("gma_launch_image_9x16.jpg", ["1:1", "9:16"])).toBe("9:16");
    expect(nameRatio("kv-1.91x1.jpg", ["1.91:1"])).toBe("1.91:1");
    expect(nameRatio("kv_1,91x1.jpg", ["1.91:1"])).toBe("1.91:1");
    expect(nameRatio("kv_4x5.jpg", ["1:1"])).toBeNull();
    expect(nameRatio("video_1080x1920.mp4", ["9:16"])).toBeNull();
  });
});
