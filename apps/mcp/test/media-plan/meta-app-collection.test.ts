import { describe, expect, it } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { adaptMetaDestinations } from "../../src/launcher/meta-destination";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { demoDocument, DEMO_ACCOUNTS } from "./demo";

const FACTS = DEMO_ACCOUNTS.map(a => ({ accountRef: a.accountRef, accountId: a.accountId, currency: "EUR", timezone: "Europe/Paris" }));
const IOS = "https://apps.apple.com/app/id427785176", ANDROID = "https://play.google.com/store/apps/details?id=com.gl.lekiosque";
type Doc = ReturnType<typeof demoDocument>;
const DIMS: Record<string, { width: number; height: number }> = { h45: { width: 1080, height: 1350 }, h916: { width: 1080, height: 1920 } };
const img = (ratio: string, id: string) => ({ role: "main" as const, kind: "image" as const, mimeType: "image/jpeg" as const, name: `kv_${ratio}`, ratio, native: { platform: "meta_ads" as const, accountId: DEMO_ACCOUNTS[0].accountId, id } });
const metaLine = (doc: Doc) => doc.lines.find(l => l.platform === "meta_ads")!;
function build(edit: (doc: Doc) => void) {
  const doc = demoDocument();
  doc.lines = doc.lines.filter(l => l.platform === "meta_ads").slice(0, 1);
  const line = metaLine(doc), objective = doc.objectives.find(o => o.id === line.objectiveId)!;
  objective.objective = "sales"; objective.conversionEvent = { label: "Buying type", meta: "PURCHASE" };
  line.optimizationGoal = "conversions";
  doc.accounts.find(a => a.id === line.accountRef)!.tracking = { metaPixelId: "9900000000000202" };
  edit(doc);
  const t = translate(doc, FACTS);
  const c = compose(doc, t.campaigns, DEMO_ACCOUNTS, { planId: "00000000-0000-4000-8000-000000000003", version: 1, name: doc.frame.name });
  const plans = c.proposals.map(p => { const plan = planSchema.parse(p.plan) as any; for (const a of plan.assets) if (a.native) a.nativeVerified = DIMS[a.native.id] ?? { width: 1080, height: 1920 }; validatePlan(plan); return plan; });
  const steps = plans.flatMap(p => p.targets).filter((tg: any) => tg.platform === "meta_ads").flatMap((tg: any) => tg.steps);
  const issues = [...t.campaigns.flatMap(x => x.issues ?? []), ...c.blocked.flatMap(b => b.issues), ...c.warnings];
  return { doc, c, plans, steps, issues: issues.map((i: any) => i.code) };
}
const of = (steps: any[], tool: string) => steps.filter(s => s.tool === tool);

describe("Meta app lines from a media plan", () => {
  it("promotes the iOS app of the store page, without a website pixel, and says what Meta does with iOS outside an iOS 14+ campaign", () => {
    const { steps, issues } = build(doc => { metaLine(doc).destination = { type: "app", appId: "9900000000000301", storeUrl: IOS }; doc.accounts.find(a => a.id === metaLine(doc).accountRef)!.tracking = {}; });
    const set = of(steps, "meta_create_adset")[0].arguments.configuration;
    expect(set.destination_type).toBe("APP");
    expect(set.promoted_object).toEqual({ application_id: "9900000000000301", object_store_url: IOS, custom_event_type: "PURCHASE" });
    expect(set.targeting).toMatchObject({ user_os: ["iOS"], device_platforms: ["mobile"] });
    expect(issues).not.toContain("PIXEL_MISSING");
    expect(issues).toContain("META_IOS_APP_LIMITED");
    const story = of(steps, "meta_create_adcreative")[0].arguments.spec.object_story_spec;
    const cta = (story.link_data ?? story.video_data).call_to_action;
    expect(cta.value).toEqual({ link: IOS, application: "9900000000000301" });
  });
  it("optimises an Android app line for installs with the install button", () => {
    const { steps, issues } = build(doc => {
      const line = metaLine(doc);
      line.destination = { type: "app", appId: "9900000000000301", storeUrl: ANDROID }; line.optimizationGoal = "app_installs";
      doc.objectives.find(o => o.id === line.objectiveId)!.objective = "app_promotion";
      for (const cr of doc.creatives) for (const c of cr.copy) delete c.cta;
    });
    expect(of(steps, "meta_create_campaign")[0].arguments.objective).toBe("OUTCOME_APP_PROMOTION");
    const set = of(steps, "meta_create_adset")[0].arguments.configuration;
    expect(set.optimization_goal).toBe("APP_INSTALLS");
    expect(set.promoted_object).toEqual({ application_id: "9900000000000301", object_store_url: ANDROID });
    expect(set.targeting.user_os).toEqual(["Android"]);
    expect(issues).not.toContain("META_IOS_APP_LIMITED");
    const story = of(steps, "meta_create_adcreative")[0].arguments.spec.object_story_spec;
    expect((story.link_data ?? story.video_data).call_to_action.type).toBe("INSTALL_MOBILE_APP");
  });
  it("refuses an app line without its app ID or store page, and installs without an app", () => {
    expect(build(doc => { metaLine(doc).destination = { type: "app", storeUrl: IOS }; }).issues).toContain("APP_MISSING");
    expect(build(doc => { metaLine(doc).destination = { type: "app", appId: "1", storeUrl: "https://example.com/app" }; }).issues).toContain("APP_MISSING");
    expect(build(doc => { metaLine(doc).optimizationGoal = "app_installs"; }).issues).toContain("APP_DESTINATION_MISSING");
  });
  const webAndApp = (doc: Doc, files: ReturnType<typeof img>[]) => {
    const l = metaLine(doc), cr = doc.creatives.find(c => c.format === "image")!;
    cr.files = files; l.creativeIds = [cr.id];
    l.destination = { type: "web_and_app", url: l.destination.url ?? "https://www.harringtonstores.co.uk/", appId: "9900000000000301", storeUrl: "http://itunes.apple.com/app/id427785176", appName: "Harrington Stores App iOS" };
  };
  it("refuses a web and app ad of one file, which Meta refuses for want of a store link", () => {
    expect(build(doc => webAndApp(doc, [img("4:5", "h45")])).issues).toContain("WEB_AND_APP_FORMATS");
  });
  it("counts one event on the pixel and in the app for a web and app line, and the Launcher gives its ads their app link", async () => {
    const { plans } = build(doc => webAndApp(doc, [img("4:5", "h45"), img("9:16", "h916")]));
    const set = of(plans[0].targets[0].steps, "meta_create_adset")[0].arguments.configuration;
    expect(set.destination_type).toBeUndefined();
    expect(set.promoted_object).toEqual({ omnichannel_object: { pixel: [{ pixel_id: "9900000000000202", custom_event_type: "PURCHASE" }], app: [{ application_id: "9900000000000301", custom_event_type: "PURCHASE", object_store_urls: ["http://itunes.apple.com/app/id427785176"] }] } });
    const filled = await adaptMetaDestinations(plans[0], async () => { throw new Error("no read expected"); }, "fill");
    const target = filled.targets[0];
    expect(target.destination).toBe("web_and_app");
    expect(of(target.steps, "meta_create_adcreative").every((s: any) => s.arguments.spec.applink_treatment === "deeplink_with_web_fallback")).toBe(true);
    expect(of(target.steps, "meta_create_ad").every((s: any) => Array.isArray(s.arguments.trackingSpecs))).toBe(true);
    for (const c of of(target.steps, "meta_create_adcreative")) {
      const spec = c.arguments.spec, link = spec.asset_feed_spec.link_urls[0].website_url;
      expect(spec.omnichannel_link_spec).toEqual({ web: { url: link }, app: { application_id: "9900000000000301", platform_specs: { ios: { app_store_id: "427785176", app_name: "Harrington Stores App iOS" } } } });
    }
  });
});

describe("Meta collections from a media plan", () => {
  const collection = (doc: Doc, col: Record<string, string>, kind: "video" | "image" = "video") => {
    const line = metaLine(doc), cr = doc.creatives.find(c => c.format === kind && line.creativeIds.includes(c.id)) ?? doc.creatives.find(c => c.format === kind)!;
    cr.format = "collection"; (cr as any).collection = col;
    line.creativeIds = [cr.id];
    return cr;
  };
  it("builds the Instant Experience of a video collection, one per ad, its button opening the line's destination", () => {
    const { steps, plans } = build(doc => { collection(doc, { productSetId: "9900000000000501", buttonText: "See the selection" }); });
    const elements = of(steps, "meta_create_instant_experience_element").map(s => s.arguments.element);
    expect(elements.map(e => Object.keys(e)[0])).toEqual(["canvas_video", "canvas_product_set", "canvas_button", "canvas_footer"]);
    expect(elements[1].canvas_product_set).toMatchObject({ product_set_id: "9900000000000501", show_in_feed: true });
    expect(elements[2].canvas_button.rich_text.plain_text).toBe("See the selection");
    expect(elements[2].canvas_button.open_url_action.url).toMatch(/^https:\/\/www\.example\.com\//);
    const ie = of(steps, "meta_create_instant_experience")[0];
    expect(ie.arguments.publish).toBe(true);
    expect(ie.arguments.bodyElementIds).toHaveLength(3);
    const video = of(steps, "meta_create_adcreative")[0].arguments.spec.object_story_spec.video_data;
    expect(video.call_to_action.value).toEqual({ link: { $ref: `${ie.id}#/verification/canvas_link`, sample: "https://fb.com/canvas_doc/1" }, link_format: "VIDEO_LPP" });
    expect(video.retailer_item_ids).toHaveLength(4);
    expect(plans[0].targets[0].formats).toContain("collection");
  });
  it("opens the App Store page over https from the experience of an app line, whose store page Meta registers over http", () => {
    const { steps } = build(doc => { metaLine(doc).destination = { type: "app", appId: "9900000000000301", storeUrl: "http://itunes.apple.com/app/id427785176" }; collection(doc, { productSetId: "9900000000000501", buttonText: "Shop in the app" }); });
    const button = of(steps, "meta_create_instant_experience_element").map(s => s.arguments.element).find(e => e.canvas_button).canvas_button;
    expect(button.open_url_action.url).toBe("https://apps.apple.com/app/id427785176");
    expect(of(steps, "meta_create_adset")[0].arguments.configuration.promoted_object.object_store_url).toBe("http://itunes.apple.com/app/id427785176");
  });
  it("reuses a published Instant Experience, and refuses a collection without products or experience", () => {
    const reuse = build(doc => { collection(doc, { instantExperienceId: "1835116780842003" }, "image"); });
    expect(of(reuse.steps, "meta_create_instant_experience_element")).toHaveLength(0);
    expect(of(reuse.steps, "meta_create_adcreative")[0].arguments.spec.object_story_spec.link_data.link).toBe("https://fb.com/canvas_doc/1835116780842003");
    expect(build(doc => { collection(doc, { productSetId: "9900000000000501" }, "image"); }).issues).toContain("COLLECTION_COVER_FILE");
    expect(build(doc => { const cr = collection(doc, {}); delete (cr as any).collection; }).issues).toContain("COLLECTION_MISSING");
  });
});
