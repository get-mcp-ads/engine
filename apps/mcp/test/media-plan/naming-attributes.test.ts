import { describe, expect, it } from "vitest";
import { renderName } from "../../src/media-plan/naming";

const AGENCY = { campaign: "{planCode}", adSet: "{lineId}", separator: "_" as const, case: "lower" as const, asciiOnly: true, custom: {}, placeholder: "x",
  ad: "{attr.audience}_{formatCode}_{mediaCode}_{attr.production}_{attr.source}_{attr.creator}_{attr.context}_{attr.operation}_{attr.description}_{start:DDMMYYYY}" };
const ad = (values: Record<string, string>, start = "2026-10-26") => renderName("ad", AGENCY, { formatCode: "link-ad", mediaCode: "video", ...values }, { start }).name;

describe("naming from line and creative attributes", () => {
  it("writes the agency's example exactly, cleaning a stray space and capitals", () => {
    expect(ad({ "attr.audience": "prosp", "attr.production": "ugc", "attr.source": "in-house-studio", "attr.creator": "Ros\u00e9", "attr.context": "promo", "attr.operation": "3D", "attr.description": "autumn-looks " }))
      .toBe("prosp_link-ad_video_ugc_in-house-studio_rose_promo_3d_autumn-looks_26102026");
  });
  it("keeps all ten fields with the placeholder, never a double separator", () => {
    const name = ad({ "attr.audience": "rtg", "attr.production": "kv", "attr.source": "in-house", "attr.context": "always-on" }, "2026-11-23");
    expect(name).toBe("rtg_link-ad_video_kv_in-house_x_always-on_x_x_23112026");
    expect(name.split("_")).toHaveLength(10);
    expect(name).not.toMatch(/__|\s/);
  });
  it("drops an empty field when the convention has no placeholder", () => {
    expect(renderName("ad", { ...AGENCY, placeholder: undefined, ad: "{attr.audience}_{attr.creator}_{start:DDMMYY}" }, { "attr.audience": "prosp" }, { start: "2026-11-23" }).name).toBe("prosp_231126");
  });
});

describe("an agency's ten-field convention through a whole plan", async () => {
  const { translate } = await import("../../src/media-plan/translate");
  const { demoDocument, DEMO_ACCOUNTS } = await import("./demo");
  it("names each Black Friday ad from its line's audience and operation and its creative's production, source and creator", () => {
    const doc = demoDocument();
    doc.naming = { ...doc.naming!, ...AGENCY, codes: { format: { image: "link-ad", video: "link-ad", carousel: "carousel", collection: "collection" }, media: { image: "static", video: "video" } }, enforcement: "warn" } as never;
    const meta = doc.lines.filter(l => l.platform === "meta_ads");
    for (const l of meta) { l.start = "2026-11-23"; l.attributes = { audience: "prosp", context: "promo", operation: "black-friday" }; }
    const [video, image] = [doc.creatives.find(c => c.format === "video")!, doc.creatives.find(c => c.format === "image")!];
    video.attributes = { production: "ugc", source: "creator-network", creator: "Rose", description: "box-opening" };
    image.attributes = { production: "kv", source: "in-house", description: "fashion-offer-50" };
    const t = translate(doc, DEMO_ACCOUNTS.map(a => ({ accountRef: a.accountRef, accountId: a.accountId, currency: "EUR", timezone: "Europe/Paris" })));
    const names = t.campaigns.filter(c => c.platform === "meta_ads").flatMap(c => c.adSets.flatMap(s => s.ads.map(a => a.name)));
    expect(names).toContain("prosp_link-ad_video_ugc_creator-network_rose_promo_black-friday_box-opening_23112026");
    expect(names).toContain("prosp_link-ad_static_kv_in-house_x_promo_black-friday_fashion-offer-50_23112026");
    expect(names.every(n => n.split("_").length === 10 && !/__|\s|[A-Z]/.test(n))).toBe(true);
  });
});
