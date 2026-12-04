import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { allowedTools } from "../src/launcher/policy";
import { recipes } from "../src/launcher/recipes";
import { serialiseTargetingCriteria } from "../src/sources/linkedin_ads/platforms/linkedin/targeting-criteria";

const config = {
  accessToken: "private-token",
  allowedAccountIds: ["1"],
  jobSigningKey: "private-signing-key-".repeat(4),
};
const tools = collect("linkedin_ads", config);
const call = async (n: string, a: any) => {
  const r: any = await tools.find((t) => t.name === n)!.handler(a);
  return { r, data: JSON.parse(r.content[0].text) };
};
const json = (v: any, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const account = { id: 1, currency: "EUR", reference: "urn:li:organization:5", status: "ACTIVE" };
afterEach(() => vi.unstubAllGlobals());

describe("LinkedIn targeting lookup", () => {
  const jobFunctions = {
    elements: [
      { urn: "urn:li:function:4", facetUrn: "urn:li:adTargetingFacet:jobFunctions", name: "Business Development" },
      { urn: "urn:li:function:15", facetUrn: "urn:li:adTargetingFacet:jobFunctions", name: "Marketing" },
    ],
  };

  it("lists job functions with the adTargetingFacet finder and filters by query", async () => {
    const f = vi.fn(async (_url: string) => json(jobFunctions));
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_find_targeting", { adAccountId: "1", facet: "jobFunctions", query: "market" });
    expect(x.r.isError).toBeUndefined();
    const url = new URL(String(f.mock.calls[0][0]));
    expect(url.pathname).toBe("/rest/adTargetingEntities");
    expect(url.searchParams.get("q")).toBe("adTargetingFacet");
    expect(url.searchParams.get("facet")).toBe("urn:li:adTargetingFacet:jobFunctions");
    expect(url.searchParams.has("query")).toBe(false);
    expect(x.data).toMatchObject({ finder: "adTargetingFacet", count: 1, listedTotal: 2 });
    expect(x.data.elements[0].urn).toBe("urn:li:function:15");
  });

  it("lists company sizes and interface languages in full without a query", async () => {
    const f = vi.fn(async (url: string) =>
      json({
        elements: url.includes("staffCountRanges")
          ? [{ urn: "urn:li:staffCountRange:(11,50)", name: "11-50 employees" }]
          : [{ urn: "urn:li:locale:fr_FR", name: "French" }],
      }),
    );
    vi.stubGlobal("fetch", f);
    for (const facet of ["urn:li:adTargetingFacet:staffCountRanges", "interfaceLocales"]) {
      const x = await call("linkedin_find_targeting", { adAccountId: "1", facet });
      expect(x.r.isError).toBeUndefined();
      expect(x.data.finder).toBe("adTargetingFacet");
      expect(x.data.count).toBe(1);
    }
    expect(f.mock.calls.every(([u]) => new URL(String(u)).searchParams.get("q") === "adTargetingFacet")).toBe(true);
  });

  it("keeps typeahead for searched facets and asks for a query before any request", async () => {
    const f = vi.fn(async () => json({ elements: [{ urn: "urn:li:title:1", name: "Marketing Manager" }] }));
    vi.stubGlobal("fetch", f);
    const missing = await call("linkedin_find_targeting", { adAccountId: "1", facet: "titles" });
    expect(missing.r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
    const x = await call("linkedin_find_targeting", { adAccountId: "1", facet: "titles", query: "marketing" });
    expect(x.r.isError).toBeUndefined();
    const url = new URL(String(f.mock.calls[0][0]));
    expect(url.searchParams.get("q")).toBe("typeahead");
    expect(url.searchParams.get("query")).toBe("marketing");
  });

  it("encodes range URNs so Rest.li reads them as values", () => {
    const criteria = serialiseTargetingCriteria({
      include: [{ locations: ["urn:li:geo:105015875"] }, { staffCountRanges: ["urn:li:staffCountRange:(11,50)"] }],
    });
    expect(criteria).toContain("urn%3Ali%3AstaffCountRange%3A%2811%2C50%29");
    expect(decodeURIComponent(criteria)).toContain("urn:li:staffCountRange:(11,50)");
  });
});

describe("LinkedIn campaign targeting", () => {
  const base = {
    adAccountId: "1",
    name: "Lumora FR",
    campaignGroupId: "2",
    type: "SPONSORED_UPDATES",
    objectiveType: "VIDEO_VIEW",
    dailyBudget: { amount: "20.00", currencyCode: "EUR" },
    unitCost: { amount: "5.00", currencyCode: "EUR" },
    costType: "CPM",
    locale: { country: "FR", language: "fr" },
    runSchedule: { start: 2000000000000 },
    politicalIntent: "NOT_POLITICAL",
    confirm: true,
  };

  it("accepts job functions, company sizes and interface languages and stores facet URNs", async () => {
    let body: any;
    const f = vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        body = JSON.parse(String(init.body));
        return new Response(null, { status: 201, headers: { "x-restli-id": "7" } });
      }
      return url.endsWith("/adAccounts/1") ? json(account) : json({ account: "urn:li:sponsoredAccount:1" });
    });
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_create_campaign", {
      ...base,
      targetingCriteria: {
        include: {
          and: [
            { or: { "urn:li:adTargetingFacet:locations": ["urn:li:geo:105015875"] } },
            { or: { jobFunctions: ["urn:li:function:15"] } },
            { or: { staffCountRanges: ["urn:li:staffCountRange:(11,50)", "urn:li:staffCountRange:(51,200)"] } },
            { or: { interfaceLocales: ["urn:li:locale:fr_FR"] } },
          ],
        },
      },
    });
    expect(x.r.isError).toBeUndefined();
    expect(body.status).toBe("DRAFT");
    expect(body.targetingCriteria.include.and).toEqual([
      { or: { "urn:li:adTargetingFacet:locations": ["urn:li:geo:105015875"] } },
      { or: { "urn:li:adTargetingFacet:jobFunctions": ["urn:li:function:15"] } },
      { or: { "urn:li:adTargetingFacet:staffCountRanges": ["urn:li:staffCountRange:(11,50)", "urn:li:staffCountRange:(51,200)"] } },
      { or: { "urn:li:adTargetingFacet:interfaceLocales": ["urn:li:locale:fr_FR"] } },
    ]);
  });

  it("rejects an unknown facet key or a malformed URN before any request", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    for (const or of [{ "job functions": ["urn:li:function:15"] }, { staffCountRanges: ["urn:li:staffCountRange:(11;50)"] }]) {
      const x = await call("linkedin_create_campaign", { ...base, targetingCriteria: { include: { and: [{ or }] } } });
      expect(x.r.isError).toBe(true);
      expect(x.data.outcome).toBe("not_applied");
    }
    expect(f).not.toHaveBeenCalled();
  });
});

describe("LinkedIn video ad fields", () => {
  const library = {
    elements: [
      {
        id: "urn:li:video:vid",
        owner: "urn:li:organization:5",
        status: "AVAILABLE",
        mediaLibraryMetadata: { associatedAccount: "urn:li:sponsoredAccount:1", assetName: "lumora.mp4" },
      },
    ],
  };
  function provider() {
    const posts: any[] = [];
    const f = vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:sponsoredCreative:9" } });
      }
      if (url.includes("/videos?")) return json(library);
      if (url.endsWith("/adAccounts/1")) return json(account);
      return json({ account: "urn:li:sponsoredAccount:1" });
    });
    vi.stubGlobal("fetch", f);
    return posts;
  }

  it("sends the headline, call to action and landing page on the inline dark post", async () => {
    const posts = provider();
    const x = await call("linkedin_create_media_ad", {
      adAccountId: "1",
      name: "LUMORA_FR_VID_01",
      campaignId: "3",
      mediaId: "urn:li:video:vid",
      commentary: "Discover the cruise.",
      headline: "Book your cabin",
      callToAction: "SIGN_UP",
      landingPage: "https://example.com/cruise",
      confirm: true,
    });
    expect(x.r.isError).toBeUndefined();
    expect(posts).toHaveLength(1);
    const post = posts[0].creative.inlineContent.post;
    expect(posts[0].creative.intendedStatus).toBe("DRAFT");
    expect(post.content.media).toEqual({ title: "Book your cabin", id: "urn:li:video:vid" });
    expect(post.contentCallToActionLabel).toBe("SIGN_UP");
    expect(post.contentLandingPage).toBe("https://example.com/cruise");
    expect(post.distribution.feedDistribution).toBe("NONE");
  });

  it("keeps the previous defaults when no headline or call to action is given", async () => {
    const posts = provider();
    await call("linkedin_create_media_ad", {
      adAccountId: "1",
      name: "LUMORA_FR_VID_01",
      campaignId: "3",
      mediaId: "urn:li:video:vid",
      commentary: "Copy",
      landingPage: "https://example.com",
      confirm: true,
    });
    const post = posts[0].creative.inlineContent.post;
    expect(post.contentCallToActionLabel).toBe("LEARN_MORE");
    expect(post.content.media.title).toBe("LUMORA_FR_VID_01");
  });

  it("rejects a call to action LinkedIn does not offer before any request", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_create_media_ad", {
      adAccountId: "1", name: "n", campaignId: "3", mediaId: "urn:li:video:vid", commentary: "c",
      callToAction: "BOOK_NOW", landingPage: "https://example.com", confirm: true,
    });
    expect(x.r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("LinkedIn video thumbnail", () => {
  const thumbnailUrl = "https://www.linkedin.com/dms-uploads/C5510/ads-video-userUploadedThumbnail/0?ut=1";
  const partUrl = "https://www.linkedin.com/dms-uploads/C5505/uploadedVideo?sau=1";
  const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4));

  function provider() {
    const writes: { url: string; init: RequestInit }[] = [];
    const f = vi.fn(async (target: string | URL, init: RequestInit) => {
      const url = String(target);
      if (init.method === "PUT") {
        writes.push({ url, init });
        return new Response(null, { status: 201, headers: { etag: "part-etag" } });
      }
      if (url.includes("action=initializeUpload")) {
        writes.push({ url, init });
        return json({
          value: {
            video: "urn:li:video:vid",
            uploadToken: "",
            uploadUrlsExpireAt: Date.now() + 600000,
            uploadInstructions: [{ uploadUrl: partUrl, firstByte: 0, lastByte: 3 }],
            ...(JSON.parse(String(init.body)).initializeUploadRequest.uploadThumbnail ? { thumbnailUploadUrl: thumbnailUrl } : {}),
          },
        });
      }
      if (url.includes("action=finalizeUpload")) {
        writes.push({ url, init });
        return new Response(null, { status: 200 });
      }
      if (url.endsWith("/adAccounts/1")) return json(account);
      return json({ id: "urn:li:video:vid", owner: "urn:li:organization:5" });
    });
    vi.stubGlobal("fetch", f);
    return writes;
  }
  const init = (uploadThumbnail: boolean) =>
    call("linkedin_initialize_upload", { adAccountId: "1", kind: "video", name: "lumora.mp4", fileSizeBytes: 4, uploadThumbnail, confirm: true });

  it("reserves, uploads and proves the thumbnail before finalization", async () => {
    const writes = provider();
    const started = await init(true);
    expect(started.r.isError).toBeUndefined();
    expect(started.data.thumbnail).toBe("linkedin_upload_thumbnail");
    expect(JSON.parse(String(writes[0].init.body)).initializeUploadRequest.uploadThumbnail).toBe(true);

    const part = await call("linkedin_upload_part", { adAccountId: "1", receipt: started.data.receipt, partIndex: 0, bytesBase64: "dGVzdA==", confirm: true });
    expect(part.r.isError).toBeUndefined();

    const early = await call("linkedin_finalize_upload", { adAccountId: "1", receipt: started.data.receipt, partReceipts: [part.data.partReceipt], confirm: true });
    expect(early.r.isError).toBe(true);
    expect(early.data.error).toContain("thumbnail");

    const thumb = await call("linkedin_upload_thumbnail", { adAccountId: "1", receipt: started.data.receipt, bytesBase64: jpeg, confirm: true });
    expect(thumb.r.isError).toBeUndefined();
    const put = writes.find((w) => w.url === thumbnailUrl)!;
    expect(new Headers(put.init.headers).get("media-type-family")).toBe("STILLIMAGE");

    const done = await call("linkedin_finalize_upload", {
      adAccountId: "1", receipt: started.data.receipt, partReceipts: [part.data.partReceipt],
      thumbnailReceipt: thumb.data.thumbnailReceipt, confirm: true,
    });
    expect(done.r.isError).toBeUndefined();
    expect(writes.filter((w) => w.url.includes("finalizeUpload"))).toHaveLength(1);
  });

  it("refuses a thumbnail that was not reserved or is not an image", async () => {
    const writes = provider();
    const plain = await init(false);
    const unreserved = await call("linkedin_upload_thumbnail", { adAccountId: "1", receipt: plain.data.receipt, bytesBase64: jpeg, confirm: true });
    expect(unreserved.r.isError).toBe(true);
    const reserved = await init(true);
    const notImage = await call("linkedin_upload_thumbnail", { adAccountId: "1", receipt: reserved.data.receipt, bytesBase64: "dGVzdA==", confirm: true });
    expect(notImage.r.isError).toBe(true);
    expect(writes.some((w) => w.url === thumbnailUrl)).toBe(false);
  });

  it("previews the thumbnail upload without sending bytes", async () => {
    const writes = provider();
    const x = await call("linkedin_upload_thumbnail", { adAccountId: "1", receipt: "preview", bytesBase64: jpeg });
    expect(x.data.applied).toBe(false);
    expect(JSON.stringify(x)).not.toContain(jpeg);
    expect(writes).toHaveLength(0);
  });
});

describe("Launcher recipe for LinkedIn video", () => {
  it("allows the thumbnail step and documents headline, call to action and listed facets", () => {
    expect(allowedTools("linkedin_ads").map((t) => t.name)).toContain("linkedin_upload_thumbnail");
    const { sequence } = recipes.linkedin_ads;
    for (const word of ["headline", "callToAction", "upload_thumbnail", "thumbnailReceipt", "staffCountRanges", "interfaceLocales", "jobFunctions"])
      expect(sequence).toContain(word);
  });
});
