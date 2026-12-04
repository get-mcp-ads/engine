import { describe, expect, it } from "vitest";
import { validatePlan } from "../../src/launcher/policy";
import { launchContract } from "../../src/launcher/contract";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { ref, tiktokPlan } from "./fixtures";

const identity = { identity_type: "TT_USER", identity_id: "identity" };
const owned = (id: string) => ({ id, name: `${id}.jpg`, mimeType: "image/jpeg", native: { platform: "tiktok_ads", accountId: "456", kind: "image", id: `ad-site-i18n-sg/${id}` } });

function withAd(tool: string, configuration: Record<string, unknown>, extra: Partial<LaunchPlan> = {}): LaunchPlan {
  const plan = JSON.parse(JSON.stringify(tiktokPlan()));
  plan.assets.push(owned("tall"), owned("square"));
  plan.targets[0].formats = ["image", "carousel", "video"];
  plan.targets[0].steps[3] = { id: "ad", label: "Create ad", tool, phase: "build", arguments: { configuration: { adgroup_id: ref("group", "/result/adgroup_id"), ...configuration } } };
  return planSchema.parse({ ...plan, ...extra });
}
const carousel = (extra: Record<string, unknown> = {}) => ({ creatives: [{ ad_name: "Cards", ad_format: "CAROUSEL_ADS", image_ids: [{ $asset: "tall", field: "nativeId" }], ad_text: "Hello", landing_page_url: "https://example.com", call_to_action: "LEARN_MORE", ...identity, ...extra }] });
const smart = (info: Record<string, unknown>[], adConfiguration: Record<string, unknown> = { creative_auto_enhancement_strategy_list: [] }) => ({ ad_name: "Smart", creative_list: info.map(creative_info => ({ creative_info: { ...identity, ...creative_info } })), ad_text_list: [{ ad_text: "Hello" }], landing_page_url_list: [{ landing_page_url: "https://example.com" }], ad_configuration: adConfiguration });

describe("TikTok music in the proposal", () => {
  it("refuses an image ad without a music before approval, classic and Smart+, and names where to choose one", () => {
    expect(() => validatePlan(withAd("tiktok_create_ads", carousel()))).toThrow(/needs a music.*tiktok_get_carousel_music.*file\/music\/get/);
    expect(() => validatePlan(withAd("tiktok_create_ads", carousel({ music_id: "" })))).toThrow("needs a music");
    expect(() => validatePlan(withAd("tiktok_create_smart_plus_ad", smart([{ ad_format: "CAROUSEL_ADS", image_info: [{ web_uri: { $asset: "tall", field: "nativeId" } }] }])))).toThrow("music_info.music_id");
  });

  it("accepts a chosen track, a video's own sound, a Pangle single image and an update that keeps the music", () => {
    expect(() => validatePlan(withAd("tiktok_create_ads", carousel({ music_id: "6886847617481836545" })))).not.toThrow();
    expect(() => validatePlan(withAd("tiktok_create_smart_plus_ad", smart([{ ad_format: "CAROUSEL_ADS", image_info: [{ web_uri: { $asset: "tall", field: "nativeId" } }], music_info: { music_id: "6817215624599570433" } }], { creative_auto_enhancement_strategy_list: ["MUSIC_REFRESH"] })))).not.toThrow();
    expect(() => validatePlan(withAd("tiktok_create_ads", { creatives: [{ ad_name: "Video", ad_format: "SINGLE_VIDEO", video_id: "v1", ad_text: "Hello", ...identity }] }))).not.toThrow();
    expect(() => validatePlan(tiktokPlan())).not.toThrow();
    const update = withAd("tiktok_update_ads", { creatives: [{ ad_id: "1", ad_format: "CAROUSEL_ADS", ad_text: "New text" }] });
    delete (update.targets[0].steps[3].arguments.configuration as Record<string, unknown>).adgroup_id;
    (update.targets[0].steps[3].arguments.configuration as Record<string, unknown>).adgroup_id = "300";
    expect(() => validatePlan(update)).not.toThrow();
  });

  it("lists the music in the review contract with who chose it", () => {
    const path = "/configuration/creatives/0/music_id";
    const picked = withAd("tiktok_create_ads", carousel({ music_id: "7001" }), { provenance: { [`tiktok/ad${path}`]: { source: "user", reference: "Corporate VP13 by Kei" } } });
    expect(launchContract(picked).facts).toContainEqual({ targetId: "tiktok", stepId: "ad", path, category: "music", value: "7001", source: "user", reference: "Corporate VP13 by Kei" });
    expect(launchContract(withAd("tiktok_create_ads", carousel({ music_id: "7001" }))).facts).toContainEqual(expect.objectContaining({ path, category: "music", value: "7001", source: "proposal" }));
    const sp = withAd("tiktok_create_smart_plus_ad", smart([{ ad_format: "CAROUSEL_ADS", image_info: [{ web_uri: "img" }], music_info: { music_id: "7002" } }]));
    expect(launchContract(sp).facts).toContainEqual(expect.objectContaining({ path: "/configuration/creative_list/0/creative_info/music_info/music_id", category: "music", value: "7002" }));
  });
});

describe("TikTok creative in several ratios", () => {
  const variants = [{ assetId: "tall", role: "variant" }, { assetId: "square", role: "variant" }];
  it("keeps several ratios in one Smart+ ad and refuses to show several classic ads as one creative", () => {
    const sp = withAd("tiktok_create_smart_plus_ad", smart(["tall", "square"].map(id => ({ ad_format: "CAROUSEL_ADS", image_info: [{ web_uri: { $asset: id, field: "nativeId" } }], music_info: { music_id: "7001" } }))),
      { creativeGroups: [{ id: "one", label: "One image, two ratios", format: "image", media: variants, uses: [{ targetId: "tiktok", stepId: "ad" }] }] } as Partial<LaunchPlan>);
    expect(() => validatePlan(sp)).not.toThrow();
    const classic = withAd("tiktok_create_ads", { creatives: ["tall", "square"].map(id => ({ ...carousel({ music_id: "7001" }).creatives[0], ad_name: id, image_ids: [{ $asset: id, field: "nativeId" }] })) },
      { creativeGroups: [{ id: "one", label: "One image, two ratios", format: "image", media: variants, uses: [{ targetId: "tiktok", stepId: "ad" }] }] } as Partial<LaunchPlan>);
    expect(() => validatePlan(classic)).toThrow("one Smart+ ad");
    const separate = withAd("tiktok_create_ads", (classic.targets[0].steps[3].arguments.configuration as Record<string, unknown>), {
      creativeGroups: ["tall", "square"].map((id, i) => ({ id, label: id, format: "image", media: [{ assetId: id, role: "variant" }], uses: [{ targetId: "tiktok", stepId: "ad", path: `/configuration/creatives/${i}` }] })),
    } as Partial<LaunchPlan>);
    expect(() => validatePlan(separate)).not.toThrow();
  });

  const video = (id: string) => ({ id, name: `${id}.mp4`, mimeType: "video/mp4", native: { platform: "tiktok_ads", accountId: "456", kind: "video", id: `v-${id}` } });
  const smartVideos = (covers: boolean) => smart(["v916", "v11", "v169"].map((id, i) => ({ ad_format: "SINGLE_VIDEO", video_info: { video_id: { $asset: id, field: "nativeId" } },
    ...(covers ? { image_info: [{ web_uri: { $asset: ["c916", "c11", "c169"][i], field: "nativeId" } }] } : {}) })));
  const withVideos = (configuration: Record<string, unknown>, media: { assetId: string; role: string }[]) => {
    const plan = withAd("tiktok_create_smart_plus_ad", configuration, { creativeGroups: [{ id: "hero", label: "One video, three ratios", format: "video", media, uses: [{ targetId: "tiktok", stepId: "ad" }] }] } as Partial<LaunchPlan>);
    plan.assets.push(...["v916", "v11", "v169"].map(video) as LaunchPlan["assets"], ...["c916", "c11", "c169"].map(owned) as LaunchPlan["assets"]);
    return planSchema.parse(plan);
  };
  const ratios = ["v916", "v11", "v169"].map(assetId => ({ assetId, role: "variant" }));
  const covers = ["c916", "c11", "c169"].map(assetId => ({ assetId, role: "cover" }));

  it("refuses a Smart+ video without its cover before approval, as TikTok does (40002)", () => {
    expect(() => validatePlan(withVideos(smartVideos(false), ratios))).toThrow(/cover image in creative_info.image_info/);
    expect(() => validatePlan(withAd("tiktok_create_smart_plus_ad", smart([{ ad_format: "SINGLE_VIDEO", tiktok_item_id: "7686715848157039895" }])))).not.toThrow();
  });

  it("shows one video in three ratios as one creative, each ratio with its own cover", () => {
    expect(() => validatePlan(withVideos(smartVideos(true), [...ratios, ...covers]))).not.toThrow();
    const twoCovers = smart([{ ad_format: "SINGLE_VIDEO", video_info: { video_id: { $asset: "v916", field: "nativeId" } }, image_info: ["c916", "c11"].map(id => ({ web_uri: { $asset: id, field: "nativeId" } })) }]);
    expect(() => validatePlan(withVideos(twoCovers, [ratios[0], ...covers.slice(0, 2)]))).toThrow("matching media variants");
    expect(() => validatePlan(withVideos(smartVideos(true), [...ratios, ...covers.map(c => ({ ...c, role: "variant" }))]))).toThrow("matching media variants");
  });
});
