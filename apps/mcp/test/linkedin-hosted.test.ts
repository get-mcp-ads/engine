import { afterEach, describe, it, expect, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";
import { getCreativeGallery } from "../src/creative-gallery";
import { creativeEvidence } from "../src/creative-evidence";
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
  new Response(JSON.stringify(v), {
    status,
    headers: { "content-type": "application/json" },
  });
afterEach(() => vi.unstubAllGlobals());
describe("hosted LinkedIn boundary", () => {
  it("reads numeric ad IDs using LinkedIn's native creative URN key", async () => {
    const f = vi.fn(async (url: string) => {
      expect(url).toBe("https://api.linkedin.com/rest/adAccounts/1/creatives/urn%3Ali%3AsponsoredCreative%3A9");
      return json({id:"urn:li:sponsoredCreative:9",account:"urn:li:sponsoredAccount:1"});
    });
    vi.stubGlobal("fetch", f);
    const r = await call("linkedin_get_entity",{adAccountId:"1",kind:"creatives",entityId:"9"});
    expect(r.r.isError).toBeUndefined();
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("edits text content while preserving other fields, within the owned test creative", async () => {
    let patched: any;
    const f = vi.fn(async (url: string, init: any) => {
      if (init.method === "POST") {
        patched = JSON.parse(init.body).patch.$set;
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/adAccounts/1"))
        return json({ id: 1, test: true, currency: "EUR" });
      return json({
        account: "urn:li:sponsoredAccount:1",
        content: {
          textAd: {
            headline: "Old",
            description: "Keep",
            landingPage: "https://example.com",
          },
        },
      });
    });
    vi.stubGlobal("fetch", f);
    const r = await call("linkedin_update_entity", {
      adAccountId: "1",
      kind: "creatives",
      entityId: "9",
      fields: { textAd: { headline: "New" } },
      confirm: true,
    });
    expect(r.r.isError).toBeUndefined();
    expect(patched.content.textAd).toEqual({
      headline: "New",
      description: "Keep",
      landingPage: "https://example.com",
    });
    expect(patched.textAd).toBeUndefined();
  });
  it("matches numeric LinkedIn ad IDs to native URNs in visual evidence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(new Uint8Array([255, 216, 255]), {
            headers: { "content-type": "image/jpeg" },
          }),
      ),
    );
    const result = await creativeEvidence(
      async () => ({
        assets: [
          {
            id: "urn:li:sponsoredCreative:9:asset",
            platform: "linkedin_ads",
            kind: "image",
            name: "Exact ad",
            thumbnail: "https://media.licdn.com/a.jpg",
            relatedAds: [
              { id: "urn:li:sponsoredCreative:9", name: "Exact ad" },
            ],
          },
        ],
      }),
      { platform: "linkedin_ads", account_id: "1", adIds: ["9"] },
    );
    expect(result.structuredContent.media_coverage.unresolved_ids).toEqual([]);
    expect(result.content.some((c) => c.type === "image")).toBe(true);
  });

  it("does not expose unscoped legacy account finders or arbitrary REST tools", () => {
    expect(tools.some((t) => t.name === "linkedin_list_ad_accounts")).toBe(
      false,
    );
    expect(
      tools.every(
        (t) => t.shape.adAccountId && !t.shape.adAccountId.isOptional(),
      ),
    ).toBe(true);
    expect(writeToolNames("linkedin_ads")).toContain("linkedin_upload_part");
    expect(writeToolNames("linkedin_ads")).toContain("linkedin_duplicate_ad");
  });
  it("rejects deselected accounts before any request", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_get_account_details", { adAccountId: "2" });
    expect(x.r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
  it("creates only a draft in a selected production account after confirmation", async () => {
    const f = vi.fn(async (_url: string, init: RequestInit) => init.method === "POST"
      ? new Response(null, { status: 201, headers: { "x-restli-id": "7" } })
      : json({ id: 1, test: false, currency: "EUR" }));
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_create_campaign_group", {
      adAccountId: "1",
      name: "test",
      runSchedule: { start: 2000000000000 },
      confirm: true,
    });
    expect(x.r.isError).toBeUndefined();
    expect(x.data).toMatchObject({ applied: true, result: { id: "7" } });
    const mutations = f.mock.calls.filter(([, init]) => init.method === "POST");
    expect(mutations).toHaveLength(1);
    expect(JSON.parse(String(mutations[0][1].body))).toMatchObject({ account: "urn:li:sponsoredAccount:1", status: "DRAFT" });
  });
  it("previews without POST and omits uploaded bytes", async () => {
    const f = vi.fn(async () => json({ id: 1, test: true }));
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_upload_part", {
      adAccountId: "1",
      receipt: "preview",
      partIndex: 0,
      bytesBase64: "dGVzdA==",
    });
    expect(x.data.applied).toBe(false);
    expect(JSON.stringify(x)).not.toContain("dGVzdA==");
    expect(f.mock.calls).toHaveLength(1);
  });
  it("rejects unknown statuses and unexpected fields before provider calls", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    for (const fields of [{ status: "REMOVED" }, { objectiveType: "ENGAGEMENT" }]) {
      const x = await call("linkedin_update_entity", { adAccountId: "1", kind: "adCampaigns", entityId: "2", fields, confirm: true });
      expect(x.r.isError).toBe(true);
    }
    const x = await call("linkedin_update_entity", {
      adAccountId: "1",
      kind: "adCampaigns",
      entityId: "2",
      fields: { status: "DRAFT" },
      confirm: true,
    });
    expect(x.r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
  it("checks child filters before an analytics request", async () => {
    const f = vi.fn(async () => json({ account: "urn:li:sponsoredAccount:2" }));
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_get_insights", {
      adAccountId: "1",
      campaignIds: ["9"],
      startDate: "2026-09-01",
    });
    expect(x.r.isError).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0]?.[0])).not.toContain("adAnalytics");
  });
  it("rejects forged upload receipts before binary transfer", async () => {
    const f = vi.fn(async () => json({ id: 1, test: true }));
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_upload_part", {
      adAccountId: "1",
      receipt: "forged.signature",
      partIndex: 0,
      bytesBase64: "dGVzdA==",
      confirm: true,
    });
    expect(x.r.isError).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("does not read arbitrary media outside the account library", async () => {
    const f = vi.fn(async () => json({ elements: [], paging: {} }));
    vi.stubGlobal("fetch", f);
    const x = await call("linkedin_get_media", {
      adAccountId: "1",
      mediaId: "urn:li:video:other",
    });
    expect(x.r.isError).toBe(true);
    expect(String(f.mock.calls[0]?.[0])).toContain(
      "associatedAccount=urn%3Ali%3AsponsoredAccount%3A1",
    );
  });
  it("does not follow native pagination URLs into another account", async () => {
    const f = vi.fn(async () =>
      json({
        elements: [],
        paging: { links: [{ rel: "next", href: "https://evil.test/" }] },
      }),
    );
    vi.stubGlobal("fetch", f);
    await call("linkedin_get_media", {
      adAccountId: "1",
      mediaId: "urn:li:image:missing",
    });
    expect(f.mock.calls.length).toBe(10);
    expect(
      f.mock.calls.every((c) =>
        String(c[0]).startsWith("https://api.linkedin.com/rest/images?"),
      ),
    ).toBe(true);
  });
  it("preserves library URLs and actual ad names separately from landing page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/creatives?"))
          return json({
            elements: [
              {
                id: "urn:li:sponsoredCreative:9",
                account: "urn:li:sponsoredAccount:1",
                name: "Real Ad Name",
                content: { reference: "urn:li:share:8" },
              },
            ],
            metadata: { nextPageToken: "next" },
          });
        if (url.includes("/posts/"))
          return json({
            content: { media: { id: "urn:li:video:vid" } },
            contentLandingPage: "https://example.com",
          });
        return json({
          elements: [
            {
              id: "urn:li:video:vid",
              mediaLibraryMetadata: {
                associatedAccount: "urn:li:sponsoredAccount:1",
                assetName: "upload.mp4",
              },
              downloadUrl: "https://dms.licdn.com/file.mp4",
              thumbnail: "https://media.licdn.com/cover.jpg",
              status: "AVAILABLE",
            },
          ],
        });
      }),
    );
    const x = await call("linkedin_list_ad_creatives", { adAccountId: "1" });
    expect(x.data.assets[0]).toMatchObject({
      name: "Real Ad Name",
      assetName: "upload.mp4",
      video: "https://dms.licdn.com/file.mp4",
      link: "https://dms.licdn.com/file.mp4",
      landingPageUrl: "https://example.com",
    });
    expect(x.data.coverage.partial).toBe(true);
  });
  it("gallery routes LinkedIn without a performance query", async () => {
    const f = vi.fn(async () => ({
      assets: [],
      coverage: { partial: false },
      warnings: [],
    }));
    await getCreativeGallery(f, {
      platform: "linkedin_ads",
      account_id: "1",
      media_type: "all",
      limit: 60,
    });
    expect(f).toHaveBeenCalledWith("linkedin_list_ad_creatives", {
      adAccountId: "1",
      limit: 50,
    });
  });
  it("rejects date-filtered LinkedIn gallery instead of silently returning undated inventory", async () => {
    const f = vi.fn();
    await expect(
      getCreativeGallery(f, {
        platform: "linkedin_ads",
        account_id: "1",
        media_type: "all",
        limit: 20,
        since: "2026-09-01",
        until: "2026-09-02",
      }),
    ).rejects.toThrow("inventory");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("hosted CRM reporting for exports",()=>{
 it("keeps revenue attribution scoped to the selected account",async()=>{
  const fetcher=vi.fn(async(url:string)=>{const parsed=new URL(url);expect(parsed.pathname).toBe("/rest/adAnalytics");expect(parsed.searchParams.get("account")).toBe("urn:li:sponsoredAccount:1");return json({elements:[{pivotValues:["urn:li:sponsoredCampaign:9"],revenueAttributionMetrics:{revenueWonInUsd:123}}]});});
  vi.stubGlobal("fetch",fetcher);
  const denied=await call("linkedin_get_revenue_attribution",{adAccountId:"2",startDate:"2026-08-01",endDate:"2026-08-31"});expect(denied.r.isError).toBe(true);expect(fetcher).not.toHaveBeenCalled();
  const accepted=await call("linkedin_get_revenue_attribution",{adAccountId:"1",startDate:"2026-08-01",endDate:"2026-08-31"});expect(accepted.r.isError).toBeUndefined();expect(accepted.data.rows[0].revenueAttributionMetrics.revenueWonInUsd).toBe(123);
 });
});
