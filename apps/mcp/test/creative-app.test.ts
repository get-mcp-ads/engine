import { Script } from "node:vm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import {
  CREATIVE_IMAGE_HOSTS,
  CREATIVE_TOOLS,
  creativesFrom,
  isCreativeTool,
  platformImageUrl,
} from "../src/creatives";
import { clientSupport, UI_EXTENSION, UI_MIME_TYPE } from "../src/client";
import { creativeAppContents, creativeAppUri, creativeUiMeta, isCreativeAppUri } from "../src/creative-app";
import { CREATIVE_APP_HTML } from "../src/creative-app-markup";

describe("creative normalization", () => {
  it("uses Meta ad names while retaining creative names as technical metadata", () => {
    const creatives = creativesFrom("meta_get_creative_assets", { assets: [
      { ad_id: "a1", ad_name: "FR_Retargeting_V1", creative_id: "c1", creative_name: "uploaded_image.png", image_url: "https://scontent.xx.fbcdn.net/1.jpg" },
      { ad_id: "a2", ad_name: "FR_Prospection_V2", creative_id: "c1", creative_name: "uploaded_video.mp4", video_id: "v1", thumbnail_url: "https://scontent.xx.fbcdn.net/video.jpg" },
      { creative_id: "unlinked", creative_name: "Unused upload", image_url: "https://scontent.xx.fbcdn.net/2.jpg" },
    ] });
    expect(creatives[0]).toMatchObject({ id: "a1", name: "FR_Retargeting_V1", assetName: "uploaded_image.png", nameSource: "ad", relatedAds: [{ id: "a1", name: "FR_Retargeting_V1" }] });
    expect(creatives[1]).toMatchObject({ id: "a2", name: "FR_Prospection_V2", kind: "video" });
    expect(creatives[2]).toMatchObject({ name: "Unused upload", nameSource: "asset" });
    expect(creatives[2].relatedAds).toBeUndefined();
  });

  it("labels resolved Google Demand Gen images and videos with their ad names", () => {
    const asset = { id: "asset1", name: "upload.png", imageAsset: { fullSize: { url: "https://tpc.googlesyndication.com/simgad/1" } } };
    const creatives = creativesFrom("google_ads_get_demand_gen_assets", { ads: [
      { adGroupAd: { ad: { id: "ad1", name: "FR_DG_Prospecting" } }, resolvedAssets: [asset, { id: "v1", name: "upload.mp4", derivedUrls: { thumbnail_url: "https://i.ytimg.com/vi/v1/hqdefault.jpg", embed_url: "https://www.youtube.com/embed/v1" } }] },
      { adGroupAd: { ad: { id: "ad2", name: "FR_DG_Retargeting" } }, resolvedAssets: [asset] },
    ] });
    expect(creatives).toHaveLength(3);
    expect(new Set(creatives.map(c => c.id)).size).toBe(3);
    expect(creatives.find(c => c.kind === "video")).toMatchObject({ name: "FR_DG_Prospecting", assetName: "upload.mp4", nameSource: "ad", relatedAds: [{ id: "ad1", name: "FR_DG_Prospecting" }] });
    expect(creatives.find(c => c.id === "ad2/asset1")?.name).toBe("FR_DG_Retargeting");
  });
  it("reads a Meta image from its CDN file, not from the HTML page", () => {
    const [creative] = creativesFrom("meta_list_ad_images", {
      images: [
        {
          hash: "abc",
          name: "visual.jpg",
          permalink_url: "https://www.facebook.com/ads/image/?d=AQIV",
          url: "https://scontent.xx.fbcdn.net/signed.jpg",
          url_128: "https://scontent.xx.fbcdn.net/signed_128.jpg",
          original_width: 1200,
          original_height: 628,
        },
      ],
    });
    expect(creative.thumbnail).toBe("https://scontent.xx.fbcdn.net/signed.jpg");
    expect(creative).toMatchObject({ id: "abc", kind: "image", platform: "meta_ads", width: 1200, height: 628 });
  });

  it("does not present the Facebook permalink as the Meta video file", () => {
    const [creative] = creativesFrom("meta_list_ad_videos", {
      videos: [
        {
          id: "1826737761656139",
          title: "Spot 15s",
          permalink_url: "/23842525931110371/videos/1826737761656139/",
          thumbnail_largest: { uri: "https://scontent.xx/t.jpg", width: 1080 },
        },
      ],
    });
    expect(creative.thumbnail).toBe("https://scontent.xx/t.jpg");
    expect(creative.link).toBeNull();
    expect(creative.videoId).toBe("1826737761656139");
    expect(creative.kind).toBe("video");
  });

  it("upgrades a TikTok cover served over plain http to https", () => {
    const [creative] = creativesFrom("tiktok_list_ad_videos", {
      videos: [
        {
          video_id: "v9",
          file_name: "ugc.mp4",
          video_cover_url: "http://p16-common-sign.tiktokcdn.com/cover~noop.image?x-expires=1",
        },
      ],
    });
    expect(creative.thumbnail).toBe("https://p16-common-sign.tiktokcdn.com/cover~noop.image?x-expires=1");
  });

  it("recognizes cover hosts over both http and https", () => {
    for (const host of ["p16-common-sign.tiktokcdn.com", "p19-common-sign.tiktokcdn.com"]) {
      expect(platformImageUrl(`http://${host}/c.image`)).toBe(`https://${host}/c.image`);
      expect(platformImageUrl(`https://${host}/c.image`)).toBe(`https://${host}/c.image`);
    }
  });

  it("rejects a host that is not a platform, whatever the scheme", () => {
    expect(platformImageUrl("https://evil.example/a.png")).toBeNull();
    expect(platformImageUrl("http://p16-common-sign.tiktokcdn.com.evil.example/a.png")).toBeNull();
    expect(platformImageUrl("file:///etc/passwd")).toBeNull();
    expect(platformImageUrl("not a url")).toBeNull();
  });

  it("shows the cover of a TikTok video under the name the tool produces", () => {
    const [creative] = creativesFrom("tiktok_list_ad_videos", {
      videos: [
        {
          video_id: "v10033g50000dabfaa7og65t6krp56a0",
          material_id: "7680595394690744340",
          file_name: "video_ugc_interne-acquisition_vicky.mov",
          duration_seconds: 38.867,
          width: 2160,
          height: 3840,
          displayable: true,
          preview_url: "https://v19-tt4b.tiktokcdn.com/abc/video/tos/alisg/x/",
          cover_url: "http://p16-common-sign.tiktokcdn.com/tos-alisg-p/ocq~tplv-noop.image?x-expires=1",
          cover_url_expires_at: "2026-09-04T19:09:47.000Z",
        },
      ],
    });
    expect(creative.thumbnail).toBe(
      "https://p16-common-sign.tiktokcdn.com/tos-alisg-p/ocq~tplv-noop.image?x-expires=1",
    );
    expect(creative.link).toContain("/video/");
    expect(creative.name).toContain("vicky");
    expect(creative.kind).toBe("video");
  });

  it("reads a Google asset under `asset`, as a GAQL row returns it", () => {
    const [image] = creativesFrom("google_ads_list_image_assets", {
      imageAssets: [
        {
          asset: {
            resourceName: "customers/1234567890/assets/37112700970",
            id: "37112700970",
            name: "unnamed.jpg",
            type: "IMAGE",
            imageAsset: {
              mimeType: "IMAGE_JPEG",
              fullSize: {
                url: "https://tpc.googlesyndication.com/simgad/7689001046652274469",
                widthPixels: "1200",
                heightPixels: "1200",
              },
            },
          },
        },
      ],
    });
    expect(image.thumbnail).toContain("simgad");
    expect(image).toMatchObject({ id: "37112700970", name: "unnamed.jpg", width: 1200, height: 1200 });

    const [video] = creativesFrom("google_ads_list_video_assets", {
      videoAssets: [
        {
          asset: { id: "191383723771", name: "Black Friday", type: "YOUTUBE_VIDEO" },
          derivedUrls: {
            thumbnail_url: "https://i.ytimg.com/vi/Ghi7WNcwKLo/maxresdefault.jpg",
            watch_url: "https://www.youtube.com/watch?v=Ghi7WNcwKLo",
          },
        },
      ],
    });
    expect(video).toMatchObject({ id: "191383723771", name: "Black Friday", kind: "video" });
  });

  it("returns the playable file when the platform serves one", () => {
    const [creative] = creativesFrom("tiktok_list_ad_videos", {
      videos: [
        {
          video_id: "v1",
          file_name: "hook.mp4",
          cover_url: "http://p16-common-sign.tiktokcdn.com/c~tplv-noop.image",
          preview_url: "https://v16-tt4b.tiktokcdn.com/abc/video/tos/x/?mime_type=video_mp4",
        },
      ],
    });
    expect(creative.video).toBe("https://v16-tt4b.tiktokcdn.com/abc/video/tos/x/?mime_type=video_mp4");
    expect(creative.embed).toBeUndefined();
  });

  it("offers only a player for YouTube, never a file", () => {
    const [creative] = creativesFrom("google_ads_list_video_assets", {
      videoAssets: [
        {
          asset: { id: "191383723771", name: "Black Friday" },
          derivedUrls: {
            thumbnail_url: "https://i.ytimg.com/vi/Ghi7WNcwKLo/maxresdefault.jpg",
            watch_url: "https://www.youtube.com/watch?v=Ghi7WNcwKLo",
            embed_url: "https://www.youtube.com/embed/Ghi7WNcwKLo",
          },
        },
      ],
    });
    expect(creative.video).toBeUndefined();
    expect(creative.embed).toBe("https://www.youtube.com/embed/Ghi7WNcwKLo");
  });

  it("tells a video pin from an image pin in the same array", () => {
    const creatives = creativesFrom("pinterest_list_ad_creatives", {
      creatives: [
        {
          adId: "687",
          adName: "Sale carousel",
          pinId: "1099",
          pinTitle: "Summer bags",
          destinationUrl: "https://www.example.com/bags",
          mediaType: "image",
          imageUrls: ["https://i.pinimg.com/1200x/aa/bb/cc.jpg"],
        },
        {
          adId: "688",
          pinId: "1100",
          mediaType: "video",
          thumbnailUrl: "https://i.pinimg.com/1200x/dd/ee/ff.jpg",
        },
      ],
    });
    expect(creatives[0]).toMatchObject({
      id: "687",
      name: "Sale carousel",
      assetName: "Summer bags",
      relatedAds: [{ id: "687", name: "Sale carousel" }],
      kind: "image",
      link: "https://i.pinimg.com/1200x/aa/bb/cc.jpg",
      landingPageUrl: "https://www.example.com/bags",
    });
    expect(creatives[1].kind).toBe("video");
    expect(creatives[1].name).toBe("Ad 688");
  });

  it("falls back to the always-present YouTube thumbnail", () => {
    const [creative] = creativesFrom("google_ads_list_video_assets", {
      videoAssets: [
        {
          id: "Ghi7WNcwKLo",
          derivedUrls: {
            thumbnail_fallback_url: "https://i.ytimg.com/vi/Ghi7WNcwKLo/hqdefault.jpg",
            watch_url: "https://www.youtube.com/watch?v=Ghi7WNcwKLo",
          },
        },
      ],
    });
    expect(creative.thumbnail).toContain("hqdefault");
    expect(creative.link).toContain("youtube.com/watch");
  });

  it("drops a row without a visual rather than showing an empty frame", () => {
    const creatives = creativesFrom("meta_list_ad_images", {
      images: [{ hash: "sans-image", name: "rien" }],
    });
    expect(creatives).toEqual([]);
  });

  it("recognizes only declared tools, never by name similarity", () => {
    expect(isCreativeTool("meta_list_ad_images")).toBe(true);
    expect(isCreativeTool("meta_get_campaigns")).toBe(false);
    expect(isCreativeTool("meta_get_creative_assets")).toBe(true);
    expect(isCreativeTool("google_ads_get_demand_gen_assets")).toBe(true);
    expect(isCreativeTool("bing_list_ad_creatives")).toBe(true);
    expect(Object.keys(CREATIVE_TOOLS)).toHaveLength(17);
  });
});

describe("extension negotiation", () => {
  it("trusts the client's declaration, never its name", () => {
    expect(clientSupport({}).ui).toBe(false);
    expect(clientSupport({ _meta: { "io.modelcontextprotocol/clientInfo": { name: "Claude" } } }).ui).toBe(false);
    expect(
      clientSupport({
        _meta: {
          "io.modelcontextprotocol/clientCapabilities": {
            extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME_TYPE] } },
          },
        },
      }).ui,
    ).toBe(true);
  });
});

describe("the UI resource", () => {
  it("carries the content type the extension requires", () => {
    const { contents } = creativeAppContents();
    expect(contents[0].mimeType).toBe("text/html;profile=mcp-app");
    expect(contents[0].uri).toBe(creativeAppUri());
  });

  it("allows the domains the visuals are actually served from", () => {
    const domains = creativeAppContents().contents[0]._meta.ui.csp.resourceDomains;
    for (const host of ["https://*.fbcdn.net", "https://tpc.googlesyndication.com", "https://i.ytimg.com", "https://i.pinimg.com"]) {
      expect(domains).toContain(host);
    }
    expect(domains).toEqual(CREATIVE_IMAGE_HOSTS);
  });

  it("frames only one origin, not the image origins", () => {
    const csp = creativeAppContents().contents[0]._meta.ui.csp;
    expect(csp.frameDomains).toEqual(["https://www.youtube.com"]);
    expect(csp.frameDomains).not.toEqual(csp.resourceDomains);
  });

  it("points to the gallery and lets the model see the data", () => {
    expect(creativeUiMeta().ui.resourceUri).toBe(creativeAppUri());
    expect(creativeUiMeta().ui.visibility).toEqual(["model", "app"]);
  });
});

describe("the bridge to the host", () => {
  const html = CREATIVE_APP_HTML;

  it("follows the order the host requires", () => {
    const init = html.indexOf('"ui/initialize"');
    const ready = html.indexOf('"ui/notifications/initialized"');
    expect(init).toBeGreaterThan(-1);
    expect(ready).toBeGreaterThan(init);
    expect(html).toContain('"ui/notifications/tool-result"');
    expect(html).toContain('"ui/notifications/size-changed"');
    expect(html).toContain('"ui/resource-teardown"');
  });

  it("opens only http links, whatever data it receives", () => {
    expect(html).toContain("/^https?:\\/\\//i.test(value)");
  });

  it("loads no external script", () => {
    expect(html).not.toMatch(/<script[^>]+src=/i);
  });
});

describe("what the sandbox forbids", () => {
  const html = CREATIVE_APP_HTML;

  it("leaves through ui/open-link, because a new window is blocked", () => {
    expect(html).toContain("ui/open-link");
  });

  it("requests fullscreen through the intended method", () => {
    expect(html).toContain("ui/request-display-mode");
  });

  it("accepts neither data: nor javascript: as a link", () => {
    const guard = html.match(/\/\^https\?:[^\n]*test\(/);
    expect(guard, "the URL filter is gone").not.toBeNull();
    expect(html).not.toMatch(/href\s*=\s*["']?javascript:/i);
  });

  it("stays a valid literal, with no backtick or interpolation", () => {
    expect(html).not.toContain("\u0060");
    expect(html).not.toContain("${");
  });
});

describe("what makes the gallery reachable", () => {
  const source = readFileSync(join(__dirname, "..", "src", "gateway.ts"), "utf8");

  it("lists the visual tools instead of leaving them to run_tool", () => {
    const core = source.slice(source.indexOf("CORE_TOOLS"), source.indexOf("const ALWAYS"));
    for (const tool of Object.keys(CREATIVE_TOOLS).filter(name => !name.startsWith("amazon_ads_"))) {
      expect(core, tool).toContain(`"${tool}"`);
    }
  });

  it("attaches the gallery link to these tools in tools/list", () => {
    expect(source).toContain("PLANS[account.plan].creatives ? toolUiMeta(t.name) : {}");
    expect(source).toContain("hasGallery(name)?{_meta:creativeUiMeta()}");
  });

  it("passes the client capabilities through run_tool", () => {
    expect(source).toMatch(/callTool\(target, inner, account, sql, env, only, client, context\)/);
  });
});

describe("the gallery address", () => {
  it("carries its version so a cache cannot hold on to it", () => {
    expect(creativeAppUri()).toMatch(/^ui:\/\/getmcpads\/creatives\/[0-9a-z]+$/);
  });

  it("still answers an old address a client may have kept", () => {
    expect(isCreativeAppUri("ui://getmcpads/creatives")).toBe(true);
    expect(isCreativeAppUri(creativeAppUri())).toBe(true);
    expect(isCreativeAppUri("ui://elsewhere/creatives")).toBe(false);
  });

  it("is part of the catalog fingerprint, otherwise nothing announces it", () => {
    const source = readFileSync(join(__dirname, "..", "src", "tools-version.ts"), "utf8");
    expect(source).toContain("creativeAppUri()");
  });
});

describe("the performance tool declares the gallery", () => {
  const source = readFileSync(join(__dirname, "..", "src", "gateway.ts"), "utf8");

  it("counts it among the tools that carry a UI", () => {
    expect(source).toMatch(/name === "get_creative_performance"/);
  });

  it("attaches the declaration to the always-present list, not only to the platforms", () => {
    expect(source).toMatch(/const always = ALWAYS\.filter\(\(tool\) => toolAllowed\(tool\.name, account\.plan\)[^)]*\)\)/);
    expect(source).toMatch(/\.map\(\(tool\) => \(\{[\s\S]{0,120}toolUiMeta\(tool\.name\)/);
  });
});

describe("creative app JavaScript",()=>{it("parses the complete embedded application, including asynchronous report handling",()=>{const script=CREATIVE_APP_HTML.match(/<script>([\s\S]*?)<\/script>/)?.[1];expect(script).toBeTruthy();expect(()=>new Script(script!)).not.toThrow();});});

describe("creative app states", () => {
  const windows: JSDOM[] = [];
  afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));
  const defs = ["spend", "impressions", "ctr", "cpa", "roas", "clicks", "cpm", "reach"].map(key => ({ key, label: key.toUpperCase(), format: key === "ctr" ? "percent" : ["spend", "cpa", "cpm"].includes(key) ? "currency" : "number" }));
  const review = (share: unknown) => ({ displayMode: "review", share, review: {
    id: "r1", title: "Creative review · 2026-07-01 – 2026-07-31", createdAt: "2026-09-06T00:00:00Z", platform: "meta_ads", account_id: "123",
    period: { since: "2026-07-01", until: "2026-07-31" }, comparisonPeriod: { since: "2026-05-31", until: "2026-06-30" }, primaryMetric: "ctr", direction: "higher",
    metrics: ["spend", "impressions", "ctr"], metricDefinitions: defs, currency: "EUR", brief: null, coverage: { partial: false }, warnings: [], methodology: ["Frozen report."],
    items: [1, 2].map(i => ({ creative: { id: "c" + i, name: "Ad " + i, nameSource: "ad", platform: "meta_ads", kind: "image", relatedAds: [{ id: String(i), name: "FR_Ad_" + i }], ads: 1 },
      subject: { type: "ad", ids: [String(i)] }, metrics: { spend: 100, impressions: 1000, ctr: 2 }, previousMetrics: { spend: 90, impressions: 900, ctr: 1.5 },
      deltas: { ctr: { absolute: 0.5, relativePercent: 33.3, percentagePoints: 0.5 } }, status: "improving", targetStatus: "not_set",
      reasons: ["CTR: 1.5% → 2% (higher is the chosen direction). This is an observed change, not statistical significance.", "Whole-ad results overlap with other visuals. Do not add these cards or attribute the outcome to one visual."],
      nextTest: { hypothesis: "Same hypothesis.", action: "Inspect this creative. Then test one element.", successMetric: "ctr" }, evidenceComplete: true })),
    summary: { improving: 2, declining: 0, stable: 0, insufficient_data: 0 } } });
  async function mount(first: Record<string, unknown>, reply: (name: string, args: any) => unknown = () => ({})) {
    const dom = new JSDOM(CREATIVE_APP_HTML, { runScripts: "outside-only", url: "https://sandbox.test", pretendToBeVisual: true });
    windows.push(dom);
    const w = dom.window as any, calls: any[] = [];
    const deliver = (message: any) => w.dispatchEvent(new w.MessageEvent("message", { source: host, data: { jsonrpc: "2.0", ...message } }));
    const host = { postMessage(m: any) {
      calls.push(m);
      if (m.method === "ui/initialize") queueMicrotask(() => deliver({ id: m.id, result: { protocolVersion: "2026-01-26", hostCapabilities: { serverTools: {}, message: { text: {} }, updateModelContext: { structuredContent: {} } }, hostContext: { toolInfo: { tool: { name: "get_creative_performance" } } } } }));
      else if (m.method === "tools/call") queueMicrotask(() => { const data = reply(m.params.name, m.params.arguments); deliver({ id: m.id, result: { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] } }); });
      else if (m.id !== undefined) queueMicrotask(() => deliver({ id: m.id, result: {} }));
    } };
    Object.defineProperty(w, "parent", { value: host }); w.ResizeObserver = class { observe() {} };
    w.eval(CREATIVE_APP_HTML.match(/<script>([\s\S]*)<\/script>/)![1]);
    const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
    await settle();
    deliver({ method: "ui/notifications/tool-input", params: { arguments: { platform: "meta_ads", account_id: "123", since: "2026-07-01", until: "2026-07-31", metrics: ["spend"] } } });
    deliver({ method: "ui/notifications/tool-result", params: first });
    await settle();
    const $ = (id: string) => w.document.getElementById(id) as HTMLElement;
    return { w, $, calls, settle, tools: () => calls.filter(c => c.method === "tools/call") };
  }
  const perf = (n: number) => ({ title: "Meta", platform: "meta_ads", account_id: "123", currency: "EUR", metricDefinitions: defs, metrics: defs.slice(0, n).map(d => d.key),
    query: { platform: "meta_ads", account_id: "123", since: "2026-07-01", until: "2026-07-31", metrics: defs.slice(0, n).map(d => d.key) }, period: { since: "2026-07-01", until: "2026-07-31" },
    creatives: [{ id: "x", name: "upload_final.png", platform: "meta_ads", kind: "image", metrics: Object.fromEntries(defs.map(d => [d.key, 1])), ads: 1 }] });

  it("names the period of an empty result and offers another one", async () => {
    const h = await mount({ structuredContent: { platform: "meta_ads", account_id: "123", displayMode: "gallery", creatives: [], period: { since: "2026-07-01", until: "2026-07-31" }, galleryQuery: { platform: "meta_ads", account_id: "123", since: "2026-07-01", until: "2026-07-31" } } });
    expect(h.$("void").textContent).toMatch(/^No ad delivered from .*Jul.*Change period$/);
    expect(h.$("tally").textContent).not.toMatch(/0 creatives/);
  });

  it("shows a failed first load as one sentence and Retry, which runs the same tool again", async () => {
    const h = await mount({ isError: true, content: [{ type: "text", text: '{"error":{"code":"RATE_LIMITED","message":"rate limit"}}' }] }, () => perf(3));
    expect(h.$("app").dataset.state).toBe("error");
    expect(h.$("void").textContent).toContain("Creatives could not load");
    (h.$("void-retry") as HTMLButtonElement).click();
    await h.settle();
    expect(h.tools().at(-1).params.name).toBe("get_creative_performance");
    expect(h.$("app").dataset.state).toBe("");
    expect(h.$("void").hidden).toBe(true);
  });

  it("keeps six scorecards and names the KPIs beyond them, shown in the table", async () => {
    const h = await mount({ structuredContent: perf(8) });
    expect(h.w.document.querySelectorAll("#scores .score").length).toBe(6);
    expect(h.$("kpi-more").hidden).toBe(false);
    expect(h.$("kpi-more").textContent).toBe("+2 KPIs in the table");
    (h.$("kpi-more") as HTMLButtonElement).click();
    expect(h.w.document.querySelectorAll(".rtable thead th[data-key]").length).toBe(8);
    expect(h.$("kpi-more").hidden).toBe(true);
  });

  it("greys a media name standing in for a missing ad name, without the 1:1 guess on a missing image", async () => {
    const h = await mount({ structuredContent: perf(3) });
    const name = h.w.document.querySelector(".foot .nm") as HTMLElement;
    expect(name.textContent).toBe("upload_final.png");
    expect(name.classList.contains("unnamed")).toBe(true);
    expect((h.w.document.querySelector(".card .ar") as HTMLElement).hidden).toBe(true);
  });

  it("says each card's shared reserve once, under Methodology and limits", async () => {
    const h = await mount({ structuredContent: review({ active: false, expiresAt: null }) });
    expect(h.$("title").textContent).toBe("Creative review");
    expect(h.$("review-items").textContent).not.toMatch(/Whole-ad results overlap|Same hypothesis|statistical significance/);
    expect(h.$("review-methodology").textContent!.match(/Whole-ad results overlap/g)).toHaveLength(1);
    expect(h.$("review-methodology").textContent!.match(/Same hypothesis/g)).toHaveLength(1);
    expect(h.w.document.querySelectorAll(".review-next").length).toBe(2);
    expect(h.w.document.querySelector(".review-next")!.textContent).toBe("Next Inspect this creative.");
  });

  it("offers Disable only for an active link, warns before Replace, and reads revoked:false as no change", async () => {
    const h = await mount({ structuredContent: review({ active: false, expiresAt: null }) }, name => name === "revoke_creative_review_share" ? { revoked: false } : {});
    (h.$("review-share") as HTMLButtonElement).click();
    expect(h.$("review-share-revoke").hidden).toBe(true);
    const active = await mount({ structuredContent: review({ active: true, expiresAt: "2999-09-13T00:00:00Z" }) }, name => name === "revoke_creative_review_share" ? { revoked: false } : {});
    expect(active.$("review-link-state").textContent).toMatch(/^Link active until /);
    (active.$("review-share") as HTMLButtonElement).click();
    expect(active.$("review-share-revoke").hidden).toBe(false);
    (active.$("review-share-create") as HTMLButtonElement).click();
    expect(active.$("review-share-expiry").textContent).toMatch(/stops working/);
    expect(active.tools().filter(c => c.params.name === "share_creative_review")).toHaveLength(0);
    (active.$("review-share-cancel") as HTMLButtonElement).click();
    (active.$("review-share-revoke") as HTMLButtonElement).click();
    await active.settle();
    expect(active.$("review-status").textContent).toBe("No link was active, so nothing changed.");
    expect(active.$("review-share-revoke").hidden).toBe(true);
    const context = active.calls.filter(c => c.method === "ui/update-model-context").at(-1).params.structuredContent;
    expect(context.lastAction).toMatchObject({ kind: "review_link_disabled", changed: false });
  });

  it("hands Discuss to the chat as a sentence once the context is attached", async () => {
    const h = await mount({ structuredContent: review({ active: false, expiresAt: null }) });
    (h.$("review-discuss") as HTMLButtonElement).click();
    await h.settle();
    const message = h.calls.filter(c => c.method === "ui/message").at(-1);
    expect(message.params.content).toEqual([{ type: "text", text: "Walk me through this creative review: what changed, and what should I test next?" }]);
  });
});
