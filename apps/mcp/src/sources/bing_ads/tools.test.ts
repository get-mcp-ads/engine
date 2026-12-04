import { afterEach, describe, expect, it, vi } from "vitest";
import { registerBingTools, registerBingWrites, type BingToolConfig } from "./tools";
import { reportReceipt, verifyReportReceipt, readBingReport } from "./reporting";
import { zipSync, strToU8 } from "fflate";
const config: BingToolConfig = { accessToken: "secret-token", environment: "sandbox", identityProvider: "Google", allowedAccounts: { "1": "2" } };
function tools(c = config) {
  const entries = new Map<string, (a: Record<string, unknown>) => Promise<unknown>>();
  const collector: Parameters<typeof registerBingTools>[0] = { tool: (name, _d, _s, fn) => { entries.set(name, fn); } };
  registerBingTools(collector, c); registerBingWrites(collector, c);
  return async (name: string, args: Record<string, unknown>) => JSON.parse((await entries.get(name)!(args) as { content: { text: string }[] }).content[0]!.text);
}
afterEach(() => vi.unstubAllGlobals());
describe("Microsoft native tools isolation", () => {
  it("requests complete Summary product totals in the selected timezone without unsupported AccountId", async () => {
    const f = vi.fn().mockResolvedValueOnce(Response.json({ Account: { Id: "1", ParentCustomerId: "2" } })).mockResolvedValueOnce(Response.json({ ReportRequestId: "job" }));
    vi.stubGlobal("fetch", f);
    const r = await tools({ ...config, jobSigningKey: "x".repeat(64) })("bing_get_insights", { accountId: "1", campaignId: "3", reportType: "ProductDimensionPerformanceReportRequest", aggregation: "Summary", reportTimeZone: "BrusselsCopenhagenMadridParis", returnOnlyCompleteData: true, since: "2026-09-01", until: "2026-09-07", columns: ["CampaignId", "MerchantProductId", "Spend"] });
    expect(r.status).toBe("Submitted");
    const request = JSON.parse(f.mock.calls[1]![1].body).ReportRequest;
    expect(request).toMatchObject({ Aggregation: "Summary", ReturnOnlyCompleteData: true, Columns: ["AccountNumber", "CampaignId", "MerchantProductId", "Spend"], Scope: { Campaigns: [{ AccountId: "1", CampaignId: "3" }] }, Time: { ReportTimeZone: "BrusselsCopenhagenMadridParis" } });
  });
  it("rejects incompatible report columns before calling Microsoft", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const r = await tools({ ...config, jobSigningKey: "x".repeat(64) })("bing_get_insights", { accountId: "1", reportType: "AccountPerformanceReportRequest", since: "2026-09-01", until: "2026-09-07", columns: ["MerchantProductId"] });
    expect(r.error).toContain("incompatible"); expect(f).not.toHaveBeenCalled();
  });
  it("reads product CSV with native AccountNumber and preserves SKU strings", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('AccountNumber,MerchantProductId,Spend\n000ABC,001-Sku,12.50\n')));
    expect((await readBingReport("https://reporting.api.bingads.microsoft.com/report.csv")).rows).toEqual([{ AccountNumber: "000ABC", MerchantProductId: "001-Sku", Spend: "12.50" }]);
  });
  it("refuses malformed CSV instead of silently dropping an entity", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('AccountId,Spend\n1,120\n2\n')));
    await expect(readBingReport("https://reporting.api.bingads.microsoft.com/report.csv")).rejects.toThrow(/incomplete row/);
  });
  it("previews paused creation without any network request", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const result = await tools()("bing_create_campaign", { accountId: "1", data: { Name: "test", CampaignType: "Search", DailyBudget: 5 } });
    expect(result.preview).toBe(true); expect(result.body.Campaigns[0].Status).toBe("Paused"); expect(fetcher).not.toHaveBeenCalled();
  });
  it("previews video imports without fetching the source and rejects non-public schemes", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f); const run = tools();
    const r = await run("bing_import_video", { accountId: "1", sourceUrl: "https://cdn.example/sandbox.mp4", description: "sandbox" });
    expect(r).toMatchObject({ preview: true, operation: "addvideos", providerValidation: false });
    for (const sourceUrl of ["file:///tmp/a.mp4", "http://cdn.example/a.mp4", "https://localhost/a.mp4", "https://127.0.0.1/a.mp4"]) expect((await run("bing_import_video", { accountId: "1", sourceUrl, description: "sandbox" })).error).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });
  it("refuses a video update when the selected account does not return that video", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ Account: { Id: "1", ParentCustomerId: "2" } }))).mockResolvedValueOnce(new Response(JSON.stringify({ Videos: [] })));
    vi.stubGlobal("fetch", f);
    const r = await tools()("bing_update_video", { accountId: "1", videoId: "99", description: "sandbox", confirm: true });
    expect(r.error).toMatch(/not in the selected account/); expect(f).toHaveBeenCalledTimes(2);
  });
  it("creates conversion goals paused and excluded, unless explicitly included in bidding", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); const run = tools();
    const goal = { Name: "ISO sign-up", Type: "Url", UrlExpression: "example.com/fr", UrlOperator: "Contains", TagId: "187284649", Status: "Active", ExcludeFromBidding: false };
    const kept = await run("bing_create_conversion_goal", { accountId: "1", data: goal });
    expect(kept.body.ConversionGoals[0]).toMatchObject({ Scope: "Account", Status: "Paused", ExcludeFromBidding: true });
    const included = await run("bing_create_conversion_goal", { accountId: "1", data: goal, includeInBidding: true });
    expect(included).toMatchObject({ preview: true, operation: "addconversiongoals" });
    expect(included.body.ConversionGoals[0]).toMatchObject({ Scope: "Account", Status: "Active", ExcludeFromBidding: false, TagId: "187284649" });
    expect((await run("bing_create_uet_tag", { accountId: "1", data: { Name: "tag" }, includeInBidding: true })).error).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects active creation, cross-account payloads and unselected accounts locally", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); const run = tools();
    for (const args of [{ accountId: "1", data: { CampaignType: "Search", Status: "Active" } }, { accountId: "3", data: { CampaignType: "Search" } }, { accountId: "1", data: { CampaignType: "Search", AccountId: "3" } }]) expect((await run("bing_create_campaign", args)).error).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects a mismatched customer before a confirmed write", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ Account: { Id: "1", ParentCustomerId: "3" } }))); vi.stubGlobal("fetch", f);
    const r = await tools()("bing_create_campaign", { accountId: "1", confirm: true, data: { CampaignType: "Search", Name: "test" } });
    expect(r.error).toMatch(/scope mismatch/); expect(f).toHaveBeenCalledTimes(1);
  });
  const account = () => Response.json({ Account: { Id: "1", ParentCustomerId: "2" } });
  const owned = () => [account(), Response.json({ Campaigns: [{ Id: "3" }] }), Response.json({ AdGroups: [{ Id: "4" }] })];
  const fetchOnce = (...responses: Response[]) => { const f = vi.fn(); for (const r of responses) f.mockResolvedValueOnce(r); vi.stubGlobal("fetch", f); return f; };
  it("reports a refusal in PartialErrors as rejected, without Microsoft's free-form message", async () => {
    fetchOnce(account(), Response.json({ CampaignIds: [null], PartialErrors: [{ Index: 0, Code: 4733, ErrorCode: "ConversionGoalCriteriaNotMetForBiddingScheme", FieldPath: null, Message: "There must be a conversion goal" }] }));
    const r = await tools()("bing_create_campaign", { accountId: "1", confirm: true, data: { Name: "x", CampaignType: "Search" } });
    expect(r).toMatchObject({ applied: false, outcome: "rejected", errors: [{ code: 4733, errorCode: "ConversionGoalCriteriaNotMetForBiddingScheme" }] });
    expect(r.error).toContain("4733 ConversionGoalCriteriaNotMetForBiddingScheme"); expect(JSON.stringify(r)).not.toContain("There must");
  });
  it("reports an HTTP 400 on a write as rejected, never as an uncertain write", async () => {
    fetchOnce(account(), Response.json({ Errors: [{ Code: 100, ErrorCode: "InvalidValue", FieldPath: "Campaigns[0].BiddingScheme" }] }, { status: 400 }));
    const r = await tools()("bing_create_campaign", { accountId: "1", confirm: true, data: { Name: "x", CampaignType: "Search", BiddingScheme: { Type: "MaxConversionValue" } } });
    expect(r).toMatchObject({ applied: false, outcome: "rejected" }); expect(r.error).toContain("HTTP 400: 100 InvalidValue at Campaigns[0].BiddingScheme");
  });
  it("keeps the receipt of a partly applied write and never marks it rejected", async () => {
    const f = fetchOnce(...owned(), Response.json({ AdGroupCriterionIds: ["7", null, "9"], NestedPartialErrors: [{ Index: 1, Code: 1234 }] }));
    const devices = ["Computers", "Smartphones", "Tablets"].map(DeviceName => ({ Type: "BiddableAdGroupCriterion", Criterion: { Type: "DeviceCriterion", DeviceName }, CriterionBid: { Type: "BidMultiplier", Multiplier: 0 } }));
    const r = await tools()("bing_add_ad_group_targeting", { accountId: "1", campaignId: "3", campaignType: "Search", adGroupId: "4", criterionType: "Targets", data: devices, confirm: true });
    expect(r).toMatchObject({ applied: "partial", result: { AdGroupCriterionIds: ["7", null, "9"] } }); expect(r.outcome).toBeUndefined();
    expect(JSON.parse(f.mock.calls[3]![1].body).AdGroupCriterions).toEqual(devices.map(d => ({ ...d, AdGroupId: "4" })));
  });
  it("returns warnings when every entity was created despite PartialErrors", async () => {
    fetchOnce(account(), Response.json({ CampaignIds: ["5"], PartialErrors: [{ Index: 0, Code: 1234 }] }));
    expect(await tools()("bing_create_campaign", { accountId: "1", confirm: true, data: { Name: "x", CampaignType: "App" } })).toEqual({ CampaignIds: ["5"], PartialErrors: [{ Index: 0, Code: 1234 }], warnings: [{ code: 1234 }] });
  });
  it("leaves a refused read as an ordinary error", async () => {
    fetchOnce(...owned(), Response.json({ Errors: [{ Code: 5123 }] }, { status: 400 }));
    const r = await tools()("bing_get_targeting", { accountId: "1", campaignId: "3", campaignType: "Search", adGroupId: "4", criterionType: "Genre" });
    expect(r.error).toContain("400 (5123)"); expect(r.outcome).toBeUndefined();
  });
  it("reads audiences under Microsoft's short audience type names", async () => {
    const f = fetchOnce(account(), Response.json({ Audiences: [] }));
    await tools()("bing_get_audiences", { accountId: "1", type: "InMarketAudience" });
    expect(JSON.parse(f.mock.calls[1]![1].body)).toMatchObject({ AudienceIds: null, Type: "InMarket" });
  });
  it("adds negative keywords to an owned ad group and reads them back with the campaign as parent", async () => {
    const run = tools(); vi.stubGlobal("fetch", vi.fn());
    const preview = await run("bing_add_negative_keywords", { accountId: "1", campaignId: "3", campaignType: "Search", adGroupId: "4", keywords: [{ text: "free", matchType: "Phrase" }] });
    expect(preview.body).toEqual({ EntityNegativeKeywords: [{ EntityId: "4", EntityType: "AdGroup", NegativeKeywords: [{ Text: "free", MatchType: "Phrase" }] }] });
    expect((await run("bing_add_negative_keywords", { accountId: "1", campaignId: "3", campaignType: "Search", keywords: [{ text: "free", matchType: "Broad" }] })).error).toBeTruthy();
    const f = fetchOnce(...owned(), Response.json({ EntityNegativeKeywords: [] }));
    await run("bing_get_negative_keywords", { accountId: "1", campaignId: "3", campaignType: "Search", adGroupId: "4" });
    expect(JSON.parse(f.mock.calls[3]![1].body)).toEqual({ EntityIds: ["4"], EntityType: "AdGroup", ParentEntityId: "3" });
  });
  it("creates ad extensions without a status and attaches them only to an owned campaign or ad group", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f); const run = tools();
    const sitelink = { Type: "SitelinkAdExtension", DisplayText: "Pricing", FinalUrls: ["https://www.example.com/pricing"] };
    expect((await run("bing_create_ad_extension", { accountId: "1", data: sitelink })).body).toEqual({ AccountId: "1", AdExtensions: [sitelink] });
    for (const data of [{ ...sitelink, Status: "Active" }, { ...sitelink, Type: "Sitelink2" }]) expect((await run("bing_create_ad_extension", { accountId: "1", data })).error).toBeTruthy();
    expect((await run("bing_associate_ad_extension", { accountId: "1", campaignId: "3", campaignType: "Search", adExtensionId: "8" })).body).toEqual({ AccountId: "1", AssociationType: "Campaign", AdExtensionIdToEntityIdAssociations: [{ AdExtensionId: "8", EntityId: "3" }] });
    expect(f).not.toHaveBeenCalled();
  });
  it("sends the 4X1 and 1X2 image sub types Microsoft accepts, whatever the case written", async () => {
    vi.stubGlobal("fetch", vi.fn()); const run = tools();
    const images = [{ Asset: { Type: "ImageAsset", SubType: "ImageMedia4x1", Id: "7" } }, { Asset: { Type: "ImageAsset", SubType: "ImageMedia1X2", Id: "8" } }, { Asset: { Type: "ImageAsset", SubType: "SquareImageMedia", Id: "9" } }];
    const ad = await run("bing_create_ad", { accountId: "1", campaignId: "3", campaignType: "Search", adGroupId: "4", data: { Type: "ResponsiveAd", Images: images } });
    const group = await run("bing_create_asset_group", { accountId: "1", campaignId: "3", data: { Name: "x", Images: images } });
    for (const sent of [ad.body.Ads[0].Images, group.body.AssetGroups[0].Images]) expect(sent.map((i: any) => i.Asset.SubType)).toEqual(["ImageMedia4X1", "ImageMedia1X2", "SquareImageMedia"]);
  });
  it("binds report receipts to account and environment, excluding extra configuration secrets", async () => {
    const key = "x".repeat(64); const receipt = await reportReceipt(key, config, "1", "job");
    expect(atob(receipt.split(".")[0]!.replaceAll("-", "+").replaceAll("_", "/"))).not.toContain("secret-token");
    expect(await verifyReportReceipt(receipt, key, config, "1")).toBe("job");
    await expect(verifyReportReceipt(receipt, key, config, "3")).rejects.toThrow();
    await expect(verifyReportReceipt(receipt, key, { ...config, environment: "production" }, "1")).rejects.toThrow();
    await expect(verifyReportReceipt(receipt, "y".repeat(64), config, "1")).rejects.toThrow();
  });
  it("submits account reports with the selected account scope and a signed receipt", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ Account: { Id: "1", ParentCustomerId: "2" } }))).mockResolvedValueOnce(new Response(JSON.stringify({ ReportRequestId: "job" })));
    vi.stubGlobal("fetch", f);
    const r = await tools({ ...config, jobSigningKey: "x".repeat(64) })("bing_get_insights", { accountId: "1", reportType: "AccountPerformanceReportRequest", since: "2026-09-11", until: "2026-09-11", columns: ["TimePeriod", "Spend"] });
    expect(r.status).toBe("Submitted");
    expect(JSON.parse(f.mock.calls[1]![1].body).ReportRequest).toMatchObject({ Type: "AccountPerformanceReportRequest", Scope: { AccountIds: ["1"] }, Columns: ["AccountId", "TimePeriod", "Spend"] });
    expect(await verifyReportReceipt(r.receipt, "x".repeat(64), config, "1")).toBe("job");
  });
  it("rejects untrusted report hosts without network activity", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(readBingReport("https://example.com/report.zip")).rejects.toThrow(/untrusted/); expect(fetcher).not.toHaveBeenCalled();
  });
  it("decodes Microsoft CSV files with UTF-8 and UTF-16 byte-order marks", async () => {
    const csv = 'AccountId,CampaignName,Spend\r\n1,Caf\u00e9 Sale,0\r\n';
    const utf16 = new Uint8Array(2 + csv.length * 2); utf16.set([0xff, 0xfe]);
    const view = new DataView(utf16.buffer); for (let i = 0; i < csv.length; i++) view.setUint16(2 + 2*i, csv.charCodeAt(i), true);
    for (const bytes of [new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8(csv)]), zipSync({ "report.csv": utf16 })]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(bytes)));
      const r = await readBingReport("https://reporting.api.sandbox.bingads.microsoft.com/report.zip");
      expect(r.rows).toEqual([{ AccountId: "1", CampaignName: "Caf\u00e9 Sale", Spend: "0" }]);
    }
  });
  it("parses zipped CSV with quoted commas and embedded newlines", async () => {
    const bytes = zipSync({ "report.csv": strToU8('AccountId,CampaignName,Spend\r\n1,"hello,\nworld",0\r\n') });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(bytes)));
    const r = await readBingReport("https://reporting.api.sandbox.bingads.microsoft.com/report.zip");
    expect(r.rows).toEqual([{ AccountId: "1", CampaignName: "hello,\nworld", Spend: "0" }]);
  });
});
describe("Microsoft Ads deletion", () => {
  it("previews without a request, then deletes the campaign after the ownership read and confirms it is gone", async () => {
    const calls: { method: string; url: string; body: any }[] = [];
    let deleted = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      calls.push({ method: init.method, url: String(url), body: JSON.parse(init.body) });
      if (String(url).endsWith("/Accounts/QueryByIds") || /getaccount|Account/.test(String(url)) && !String(url).includes("Campaign")) return Response.json({ Account: { Id: "1", ParentCustomerId: "2" } });
      if (init.method === "DELETE") { deleted = true; return Response.json({ PartialErrors: [] }); }
      if (String(url).endsWith("/Campaigns/QueryByIds")) return Response.json({ Campaigns: deleted ? [null] : [{ Id: "3", Status: "Paused" }] });
      return Response.json({});
    }));
    const run = tools();
    const preview = await run("bing_delete_campaign", { accountId: "1", campaignId: "3", campaignType: "Search" });
    expect(preview).toMatchObject({ preview: true, permanent: true });
    expect(calls).toHaveLength(0);
    const done = await run("bing_delete_campaign", { accountId: "1", campaignId: "3", campaignType: "Search", confirm: true });
    const del = calls.find(c => c.method === "DELETE")!;
    expect(del.url).toMatch(/\/CampaignManagement\/v13\/Campaigns$/);
    expect(del.body).toEqual({ AccountId: "1", CampaignIds: ["3"] });
    expect(done).toMatchObject({ applied: true, verification: { confirmed: true } });
  });
});
