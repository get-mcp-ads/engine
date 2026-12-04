import { describe, expect, it, vi } from "vitest";
import { Buffer } from "node:buffer";
import { allowedTools, validatePlan } from "../../src/launcher/policy";
import { launchContract } from "../../src/launcher/contract";
import { launchAdCount } from "../../src/launcher/ad-count";
import { decodeAsset } from "../../src/launcher/media";
import { checkMediaHead, checkMediaSize } from "../../src/launcher/storage";
import { reconcileStep } from "../../src/launcher/reconcile";
import { mp3Info } from "../../src/mp3";
import { LAUNCHER_TOOLS, planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { MEDIA_TOOLS } from "../../src/launcher/media-tools";
import { withoutUnannouncedFields } from "../../src/client-memory-tools";
import type { ExecuteTool } from "../../src/launcher/engine";
import { memoryStore, ref, bytes } from "./fixtures";

const mp3Bytes = (seconds: number) => { const frames = Math.ceil(seconds / 0.036), b = new Uint8Array(frames * 36); for (let i = 0; i < frames; i++) b.set([0xff, 0xf3, 0x18, 0xc0], i * 36); return b; };
const mp3 = (seconds = 3) => Buffer.from(mp3Bytes(seconds)).toString("base64");
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0bUAAAAASUVORK5CYII=";
const identity = { identity_type: "TT_USER", identity_id: "identity" };
const out = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });

type Step = LaunchPlan["targets"][number]["steps"][number];
function plan(ads: Step[], extra: Record<string, unknown> = {}, music: Record<string, unknown> = { bytesBase64: { $asset: "jingle", field: "bytesBase64" }, fileName: "Get MCP Ads jingle" }): LaunchPlan {
  return planSchema.parse({ title: "TikTok music", brief: "Carousel with the advertiser's own music.", assets: [
    { id: "hero", name: "Autumn.png", mimeType: "image/png", bytesBase64: png },
    { id: "jingle", name: "Get MCP Ads jingle.mp3", mimeType: "audio/mpeg", bytesBase64: mp3() },
  ], targets: [{ id: "tiktok", platform: "tiktok_ads", accountId: "456", currency: "EUR", formats: ["image", "carousel"], steps: [
    { id: "image", label: "Upload image", tool: "tiktok_upload_ad_image", arguments: { bytesBase64: bytes, fileName: "Autumn.png" } },
    { id: "music", label: "Upload the advertiser's music", tool: "tiktok_upload_music", arguments: music },
    { id: "campaign", label: "Create campaign", tool: "tiktok_create_campaign_advanced", arguments: { currency: "EUR", configuration: { campaign_name: "ISO", objective_type: "TRAFFIC", budget: 50, budget_mode: "BUDGET_MODE_DAY" } } },
    { id: "group", label: "Create ad group", tool: "tiktok_create_adgroup", arguments: { currency: "EUR", configuration: { campaign_id: ref("campaign", "/result/campaign_id"), adgroup_name: "France", promotion_type: "WEBSITE", optimization_goal: "CLICK", billing_event: "CPC", budget: 20, budget_mode: "BUDGET_MODE_DAY", pacing: "PACING_MODE_SMOOTH", location_ids: ["3017382"], schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2027-01-01T10:00:00Z" } } },
    ...ads,
  ] }], ...extra });
}
const carousel = (music: unknown, extra: Record<string, unknown> = {}): Step => ({ id: "ad", label: "Create carousel", tool: "tiktok_create_ads", phase: "build", arguments: { configuration: { adgroup_id: ref("group", "/result/adgroup_id"), creatives: [{ ad_name: "Cards", ad_format: "CAROUSEL_ADS", image_ids: [ref("image", "/media/id", "image-id")], music_id: music, ad_text: "Hello", landing_page_url: "https://www.example.com", call_to_action: "LEARN_MORE", ...identity, ...extra }] } } });
const smartCreative = (configuration: Record<string, unknown> = {}): Step => ({ id: "smart", label: "Create Smart Creative ads", tool: "tiktok_create_smart_creative_ads", phase: "build", arguments: { configuration: {
  adgroup_id: ref("group", "/result/adgroup_id"), media_info_list: [{ media_info: { image_info: [{ web_uri: ref("image", "/media/id", "image-id") }] } }, { media_info: { image_info: [{ web_uri: "ad-site-i18n-sg/owned" }] } }],
  title_list: [{ title: "Discover our new tools" }, { title: "Run every campaign here" }], landing_page_urls: [{ landing_page_url: "https://www.example.com" }],
  common_material: { ad_name: "ISO Smart Creative", identity_id: "7990000000000000202", identity_type: "CUSTOMIZED_USER" }, ...configuration } } });

describe("MP3 read from its bytes", () => {
  it("measures constant and variable bitrate MP3s and refuses other bytes", () => {
    expect(mp3Info(mp3Bytes(2.5))).toMatchObject({ sampleRate: 16000, bitrateKbps: 8, vbr: false });
    expect(mp3Info(mp3Bytes(2.5))!.durationSeconds).toBeCloseTo(2.52, 2);
    const vbr = new Uint8Array(36 * 10); for (let i = 0; i < 10; i++) vbr.set([0xff, 0xf3, 0x18, 0xc0], i * 36);
    vbr.set([..."Xing"].map(c => c.charCodeAt(0)), 4 + 9); vbr.set([0, 0, 0, 1, 0, 0, 0x01, 0xf4], 4 + 9 + 4);
    expect(mp3Info(vbr)).toMatchObject({ vbr: true, durationSeconds: 500 * 576 / 16000 });
    const tagged = new Uint8Array(10 + 20 + 360); tagged.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20]); tagged.set(mp3Bytes(0.36), 30);
    expect(mp3Info(tagged)?.durationSeconds).toBeCloseTo(0.36, 2);
    expect(mp3Info(Buffer.from(png, "base64"))).toBeNull();
    expect(mp3Info(new Uint8Array([0xff, 0xf3, 0x18, 0xc0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 0, 0, 0, 0]))).toBeNull();
  });

  it("is accepted from every client but left out of the pinned Codex schema", () => {
    for (const tool of [...LAUNCHER_TOOLS.filter(t => ["prepare_campaign_launch", "revise_campaign_launch"].includes(t.name)), ...MEDIA_TOOLS.filter(t => t.name === "prepare_launcher_upload")]) {
      expect(JSON.stringify(tool.inputSchema), tool.name).toContain('"audio/mpeg"');
      const pinned = JSON.stringify(withoutUnannouncedFields(tool).inputSchema);
      expect(pinned, tool.name).not.toContain("audio/mpeg");
      expect(pinned, tool.name).toContain('"video/quicktime"]');
    }
  });

  it("enters the Launcher as audio/mpeg: chat bytes, direct uploads, 10 MB at most", () => {
    expect(decodeAsset({ id: "jingle", name: "jingle.mp3", mimeType: "audio/mpeg", bytesBase64: mp3() }).length).toBe(mp3Bytes(3).length);
    expect(() => decodeAsset({ id: "fake", name: "fake.mp3", mimeType: "audio/mpeg", bytesBase64: png })).toThrow("do not match audio/mpeg");
    expect(() => checkMediaHead(mp3Bytes(3), "audio/mpeg")).not.toThrow();
    expect(() => checkMediaHead(Buffer.from(png, "base64"), "audio/mpeg")).toThrow();
    expect(() => checkMediaSize("audio/mpeg", 9_000_000)).not.toThrow();
    expect(() => checkMediaSize("audio/mpeg", 10_000_001)).toThrow("10000000 bytes");
    expect(() => checkMediaSize("audio/wav", 1000)).toThrow("MP3");
  });
});

describe("The advertiser's own music", () => {
  it("uploads the MP3 and plays it as the music of a classic or Smart+ image ad", () => {
    expect(() => validatePlan(plan([carousel(ref("music", "/media/id", "7123"))]))).not.toThrow();
    const smartPlus: Step = { id: "ad", label: "Smart+ carousel", tool: "tiktok_create_smart_plus_ad", phase: "build", arguments: { configuration: { adgroup_id: "300", ad_name: "Smart", creative_list: [{ creative_info: { ad_format: "CAROUSEL_ADS", image_info: [{ web_uri: ref("image", "/media/id", "image-id") }], music_info: { music_id: ref("music", "/media/id", "7123") }, ...identity } }], ad_text_list: [{ ad_text: "Hello" }], landing_page_url_list: [{ landing_page_url: "https://www.example.com" }], ad_configuration: { creative_auto_enhancement_strategy_list: [] } } } };
    expect(() => validatePlan(plan([smartPlus]))).not.toThrow();
    expect(allowedTools("tiktok_ads").map(t => t.name)).toEqual(expect.arrayContaining(["tiktok_upload_music", "tiktok_create_smart_creative_ads"]));
  });

  it("shows the file as chosen by the advertiser in the review contract, and a recommendation as TikTok's", () => {
    const path = "/configuration/creatives/0/music_id";
    expect(launchContract(plan([carousel(ref("music", "/media/id", "7123"))])).facts).toContainEqual({ targetId: "tiktok", stepId: "ad", path, category: "music", value: { $ref: "music#/media/id" }, origin: "advertiser", source: "user", reference: "Get MCP Ads jingle.mp3, chosen by the advertiser" });
    const recommended = plan([{ id: "pick", label: "Recommend music", tool: "tiktok_get_carousel_music", phase: "check", ready: { path: "/musics/0/music_id", equals: "x" }, arguments: { imageIds: [ref("image", "/media/id", "image-id")] } }, carousel(ref("pick", "/musics/0/music_id", "7001"))]);
    expect(launchContract(recommended).facts).toContainEqual(expect.objectContaining({ path, value: { $ref: "pick#/musics/0/music_id" }, origin: "recommended", source: "provider", reference: "recommended by TikTok for these images" }));
    const named = plan([carousel(ref("music", "/media/id", "7123"))], { provenance: { [`tiktok/ad${path}`]: { source: "user", reference: "Brand jingle 2026, chosen by the advertiser" } } });
    expect(launchContract(named).facts).toContainEqual(expect.objectContaining({ path, origin: "advertiser", reference: "Brand jingle 2026, chosen by the advertiser" }));
  });

  it("keeps the MP3 out of the visuals: an image creative group stays exactly its images", () => {
    const grouped = plan([carousel(ref("music", "/media/id", "7123"))], { creativeGroups: [{ id: "cards", label: "Cards", format: "carousel", media: [{ assetId: "hero", role: "card" }], uses: [{ targetId: "tiktok", stepId: "ad" }] }] });
    expect(() => validatePlan(grouped)).not.toThrow();
    expect(launchContract(grouped).unusedAssetIds).toEqual([]);
  });

  it("never sends the MP3 as a visual, nor another file as the music", () => {
    const asImage = plan([carousel("7001")]);
    asImage.targets[0].steps[0].arguments.bytesBase64 = { $asset: "jingle", field: "bytesBase64" };
    expect(() => validatePlan(asImage)).toThrow("tiktok_upload_music");
    expect(() => validatePlan(plan([carousel(ref("music", "/media/id", "7123"))], {}, { bytesBase64: bytes, fileName: "Autumn" }))).toThrow("one MP3 asset");
    expect(() => validatePlan(plan([carousel(ref("music", "/media/id", "7123"))], {}, { bytesBase64: { $asset: "jingle", field: "url" }, fileName: "jingle" }))).toThrow();
  });

  it("reconciles an acknowledged upload by its exact music_id among the advertiser's own, without uploading again", async () => {
    const p = plan([carousel(ref("music", "/media/id", "7123"))]);
    const setup = await memoryStore(p), approved = await setup.store.approve(setup.launch);
    await setup.store.claim(approved, "tiktok/music", "attempt");
    await setup.store.finish(approved, "tiktok/music", "attempt", { status: "unknown", result: { applied: true, result: { music_id: "7123", signature: "abc", sources: ["USER"] }, media: { kind: "music", id: "7123" }, verification: { confirmed: false } }, error: "Readback unavailable" });
    let listed = false;
    const call = vi.fn<ExecuteTool>(async (_name, args) => out({ endpoint: "file/music/get", data: { code: 0, data: { musics: listed && (args.parameters as any).search_type === "SEARCH_BY_SOURCE" ? [{ music_id: "7123", sources: ["USER"], signature: "abc" }] : [], page_info: { page: 1, total_page: 1 } } } }));
    const first = await reconcileStep(await setup.store.read(approved.id), "tiktok", "music", setup.store, call);
    expect(first.steps["tiktok/music"]).toMatchObject({ status: "unknown", result: { reconciliation: { verifiedIds: [] } } });
    listed = true;
    const final = await reconcileStep(first, "tiktok", "music", setup.store, call);
    expect(final.steps["tiktok/music"]).toMatchObject({ status: "succeeded", result: { media: { kind: "music", id: "7123" }, verification: { confirmed: true, musicId: "7123" } } });
    expect(call.mock.calls.every(([name, args]) => name === "tiktok_get_read_endpoint" && args.endpoint === "file/music/get" && (args.parameters as any).music_scene === "CAROUSEL_ADS")).toBe(true);
  });
});

describe("Smart Creative, offered in a classic ad group", () => {
  it("combines several visuals and texts in a new classic ad group", () => {
    expect(() => validatePlan(plan([smartCreative()]))).not.toThrow();
    expect(launchAdCount({ plan: plan([smartCreative()]) } as never)).toBe(4);
    expect(launchAdCount({ plan: plan([smartCreative({ title_list: [{ title: "Discover our new tools" }] })]) } as never)).toBe(2);
    expect(launchContract(plan([smartCreative()])).facts.filter(f => f.stepId === "smart" && /title_list/.test(f.path))).toEqual([
      { targetId: "tiktok", stepId: "smart", path: "/configuration/title_list/0/title", category: "content", value: "Discover our new tools", source: "proposal" },
      { targetId: "tiktok", stepId: "smart", path: "/configuration/title_list/1/title", category: "content", value: "Run every campaign here", source: "proposal" },
    ]);
  });

  it("refuses a Smart+ group, a group shared with classic ads, and ACO", () => {
    const smartGroup = plan([smartCreative()]);
    const { location_ids, pacing: _pacing, ...settings } = smartGroup.targets[0].steps[3].arguments.configuration as Record<string, unknown>;
    smartGroup.targets[0].steps[3] = { ...smartGroup.targets[0].steps[3], tool: "tiktok_create_smart_plus_adgroup", arguments: { currency: "EUR", configuration: { ...settings, targeting_spec: { location_ids }, request_id: "1770000000000002" } } };
    expect(() => validatePlan(smartGroup)).toThrow("not a Smart+ group");
    expect(() => validatePlan(plan([smartCreative(), carousel("7001")]))).toThrow("no other ads");
    const aco = plan([smartCreative()]);
    (aco.targets[0].steps[3].arguments.configuration as Record<string, unknown>).creative_material_mode = "DYNAMIC";
    expect(() => validatePlan(aco)).toThrow("no longer supported");
  });

  it("reconciles acknowledged Smart Creative ads only when TikTok holds every visual and text and every ad is paused", async () => {
    const p = plan([smartCreative()]);
    const setup = await memoryStore(p), approved = await setup.store.approve(setup.launch);
    for (const key of ["tiktok/image", "tiktok/music", "tiktok/campaign", "tiktok/group"]) {
      await setup.store.claim(approved, key, "a-" + key);
      await setup.store.finish(approved, key, "a-" + key, { status: "succeeded", result: key === "tiktok/image" ? { applied: true, media: { kind: "image", id: "img-9" } } : key === "tiktok/group" ? { applied: true, result: { adgroup_id: "300" } } : { applied: true, result: { campaign_id: "200" } } });
    }
    await setup.store.claim(approved, "tiktok/smart", "attempt");
    await setup.store.finish(approved, "tiktok/smart", "attempt", { status: "unknown", result: { applied: true, result: { adgroup_id: "300" }, verification: { confirmed: false } }, error: "Readback unavailable" });
    const record = { adgroup_id: "300", media_info_list: ["img-9", "ad-site-i18n-sg/owned"].map((web_uri, i) => ({ material_id: String(600 + i), media_info: { image_info: [{ web_uri }] } })), title_list: [{ title: "Discover our new tools" }, { title: "Run every campaign here" }] };
    let status = "ENABLE";
    const call = vi.fn<ExecuteTool>(async () => out({ groups: [{ adgroupId: "300", smartCreative: record, ads: [{ ad_id: "501", operation_status: status }, { ad_id: "502", operation_status: "DISABLE" }] }] }));
    const first = await reconcileStep(await setup.store.read(approved.id), "tiktok", "smart", setup.store, call);
    expect(first.steps["tiktok/smart"]).toMatchObject({ status: "unknown", error: expect.stringContaining("501") });
    status = "DISABLE";
    const final = await reconcileStep(first, "tiktok", "smart", setup.store, call);
    expect(final.steps["tiktok/smart"]).toMatchObject({ status: "succeeded", result: { verification: { confirmed: true, adgroupId: "300" }, reconciliation: { verifiedIds: ["501", "502"] } } });
    expect(call.mock.calls.every(([name, args]) => name === "tiktok_get_smart_creative_materials" && JSON.stringify(args) === JSON.stringify({ advertiserId: "456", adgroupIds: ["300"] }))).toBe(true);
  });
});

describe("Smart+ targeting stated in the proposal", () => {
  function smartGroup(extra: Record<string, unknown>): LaunchPlan {
    return planSchema.parse({ title: "Smart+ ages", brief: "France, 25 and over.", assets: [], targets: [{ id: "tiktok", platform: "tiktok_ads", accountId: "456", currency: "EUR", formats: ["carousel"], steps: [
      { id: "campaign", label: "Smart+ campaign", tool: "tiktok_create_smart_plus_campaign", arguments: { currency: "EUR", configuration: { campaign_name: "ISO", objective_type: "WEB_CONVERSIONS", sales_destination: "WEBSITE", budget: 20, request_id: "1880512000000000101" } } },
      { id: "group", label: "Smart+ group", tool: "tiktok_create_smart_plus_adgroup", arguments: { currency: "EUR", configuration: { campaign_id: ref("campaign", "/result/campaign_id"), adgroup_name: "France 25+", promotion_type: "WEBSITE", optimization_goal: "CLICK", billing_event: "CPC", bid_type: "BID_TYPE_NO_BID", schedule_type: "SCHEDULE_START_END", schedule_start_time: "2027-01-01T10:00:00Z", schedule_end_time: "2027-01-08T10:00:00Z", request_id: "1880512000000000102", ...extra } } },
    ] }] });
  }
  const ages = { location_ids: ["3017382"], age_groups: ["AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"] };

  it("refuses ages without a targeting mode: AUTOMATIC, TikTok's default, would drop them without an error", () => {
    expect(() => validatePlan(smartGroup({ targeting_spec: ages }))).toThrow(/age_groups.*targeting_optimization_mode MANUAL/);
    expect(() => validatePlan(smartGroup({ targeting_spec: { location_ids: ["3017382"] } }))).not.toThrow();
    expect(() => validatePlan(smartGroup({ targeting_spec: { location_ids: ["3017382"], spc_audience_age: "OVER_TWENTY_FIVE" } }))).not.toThrow();
  });

  it("shows the chosen mode in the review contract", () => {
    const manual = smartGroup({ targeting_spec: ages, targeting_optimization_mode: "MANUAL" });
    expect(() => validatePlan(manual)).not.toThrow();
    expect(launchContract(manual).facts).toContainEqual({ targetId: "tiktok", stepId: "group", path: "/configuration/targeting_optimization_mode", category: "targeting", value: "MANUAL", source: "proposal" });
  });
});
