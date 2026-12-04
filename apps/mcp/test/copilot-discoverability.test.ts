import { describe, expect, it } from "vitest";
import { callTool } from "../src/gateway";

const account = { orgId: "o", plan: "enterprise" } as never;
const CASES: [string, string, string][] = [
  ["meta_ads", "custom audience customer list", "meta_create_custom_audience"],
  ["meta_ads", "lead form", "meta_create_lead_form"],
  ["meta_ads", "upload image", "meta_upload_ad_image"],
  ["google_ads", "customer match list", "google_ads_upload_customer_match"],
  ["google_ads", "conversion action", "google_ads_create_conversion_action"],
  ["google_ads", "keywords negative keywords", "google_ads_apply_plan"],
  ["tiktok_ads", "custom audience file", "tiktok_create_audience_from_file"],
  ["tiktok_ads", "lookalike audience", "tiktok_create_lookalike_audience"],
  ["tiktok_ads", "upload image", "tiktok_upload_ad_image"],
  ["pinterest_ads", "keywords", "pinterest_create_keywords"],
  ["pinterest_ads", "audience", "pinterest_create_audience"],
  ["snapchat_ads", "customer list audience", "snapchat_create_segment"],
  ["snapchat_ads", "lead form", "snapchat_create_lead_generation_form"],
  ["reddit_ads", "saved audience", "reddit_create_saved_audience"],
  ["reddit_ads", "custom audience", "reddit_create_custom_audience"],
  ["x_ads", "targeting criteria", "x_ads_add_targeting_criterion"],
  ["x_ads", "custom audience", "x_ads_create_custom_audience"],
  ["bing_ads", "negative keywords", "bing_add_negative_keywords"],
  ["bing_ads", "callout extension", "bing_create_ad_extension"],
  ["bing_ads", "keyword", "bing_create_keyword"],
  ["amazon_ads", "negative keyword", "amazon_ads_create_negative_keyword"],
  ["amazon_ads", "sponsored brands keyword", "amazon_ads_create_sb_keyword"],
  ["openai_ads", "custom audience", "openai_ads_create_custom_audience"],
  ["openai_ads", "pause campaign", "openai_ads_update_campaign_status"],
  ["openai_ads", "campaign budget", "openai_ads_update_campaign_budget"],
];

describe("Copilot finds the write tool for common requests", () => {
  it.each(CASES)("%s: %s finds %s", async (platform, query, expected) => {
    const r = await callTool("search_tools", { query, platform }, account, null, { ADS_OPENAI_ENABLED: "true", ADS_OPENAI_WRITES_ENABLED: "true", ADS_BING_MCP_ENABLED: "true", ADS_REDDIT_MCP_ENABLED: "true", ADS_AMAZON_MCP_ENABLED: "true" } as never, undefined, undefined, { copilot: true });
    const names = (JSON.parse((r as { content: { text: string }[] }).content[0].text).tools as { name: string }[]).map((t) => t.name);
    expect(names, names.join(" ")).toContain(expected);
  });
});
