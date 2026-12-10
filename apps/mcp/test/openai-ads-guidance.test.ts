import { describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { openaiAdsBiddingNotice, openaiAdsReviewGuidance, withOpenAIAdsPageGuidance } from "../src/sources/openai_ads/guidance";

const id = "adacct_guidance";
const config = { accessToken: "synthetic-key", verifiedAccountId: id, allowedAccountIds: [id] };

describe("ChatGPT Ads guidance", () => {
  it("turns a native rejection reason into the fix, and keeps an unknown reason actionable", () => {
    expect(openaiAdsReviewGuidance({ status: "rejected", reason: "robots_txt", screenshot_url: "https://example.com/s.png" })).toMatchObject({ status: "rejected", reason: "robots_txt", fix: expect.stringContaining("robots.txt"), screenshot_url: "https://example.com/s.png" });
    expect(openaiAdsReviewGuidance({ status: "rejected", reason: "new_policy_code" })?.fix).toContain("Policy Center");
    expect(openaiAdsReviewGuidance({ status: "in_review" })?.status).toBe("in_review");
    expect(openaiAdsReviewGuidance({ status: "approved" })).toBeNull();
  });

  it("flags only click and conversion groups still on Max Bid", () => {
    expect(openaiAdsBiddingNotice({ billing_event_type: "click", strategy: "fixed_bid", max_bid_micros: 500000 })).toMatchObject({ code: "MAX_BID_RETIRING", retiresOn: "2027-01-01" });
    expect(openaiAdsBiddingNotice({ billing_event_type: "impression", strategy: "fixed_bid", max_bid_micros: 500000 })).toBeNull();
    expect(openaiAdsBiddingNotice({ billing_event_type: "click", target_strategy: "target_cpc", target_micros: 500000 })).toBeNull();
    expect(openaiAdsBiddingNotice({ billing_event_type: "click", strategy: "maximize_clicks" })).toBeNull();
  });

  it("adds guidance to native reads without touching entities that need none", async () => {
    const page = withOpenAIAdsPageGuidance({ data: [{ id: "ad_1", review: { status: "rejected", reason: "crawler_403" } }, { id: "ad_2", review: { status: "approved" } }], has_more: false });
    expect(page.data[0]).toMatchObject({ guidance: { review: { reason: "crawler_403" } } });
    expect(page.data[1]).not.toHaveProperty("guidance");
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ id: "adgrp_1", bidding_config: { billing_event_type: "click", strategy: "fixed_bid", max_bid_micros: 700000 } })));
    const tool = collect("openai_ads", { ...config, fetch: fetcher }).find(t => t.name === "openai_ads_get_ad_group")!;
    const result = JSON.parse(((await tool.handler({ adAccountId: id, adGroupId: "adgrp_1" })) as any).content[0].text);
    expect(JSON.stringify(result)).toContain("MAX_BID_RETIRING");
  });
});
