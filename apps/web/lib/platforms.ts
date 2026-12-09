export type OAuthPlatformId =
  | "amazon_ads"
  | "apple_ads"
  | "x_ads"
  | "google_ads"
  | "meta_ads"
  | "tiktok_ads"
  | "bing_ads"
  | "pinterest_ads"
  | "snapchat_ads"
  | "linkedin_ads"
  | "reddit_ads"
  | "ga4"
  | "search_console";

export const MCP_PUBLIC_URL = (process.env.MCP_PUBLIC_URL || "http://localhost:8787/mcp").replace(/\/+$/, "");

export type PlatformId = OAuthPlatformId | "rtb_house" | "adjust" | "appsflyer" | "openai_ads" | "shopify";

export function connectionHref(platform: string, options: { from?: "onboarding"; connectionId?: string } = {}): string {
  const base = platform === "openai_ads" ? "/dashboard/sources/chatgpt-ads" : platform === "adjust" ? "/dashboard/sources/adjust" : platform === "appsflyer" ? "/dashboard/sources/appsflyer" : platform === "apple_ads" ? "/dashboard/sources/apple-ads" : platform === "rtb_house" ? "/dashboard/sources/rtb-house" : `/oauth/${platform}/start`;
  const params = new URLSearchParams();
  if(options.from) params.set("return",options.from);
  if(options.connectionId) params.set("connection",options.connectionId);
  return base+(params.size?`?${params}`:"");
}
