export const INTERNAL_SPEND_HOURLY_UNITS = 120;
export const pooledRateScope = (orgId: string) => `pool:${orgId}:hour`;
export const sourceUsageScope = (orgId: string, platform: string) => `usage:${orgId}:${platform}:hour`;

export type PlatformLimits = {
  documented: string;
  onBreach: string;
};

export const PLATFORM_RATE_LIMITS: Record<string, PlatformLimits> = {
  shopify: { documented: "Shopify limits the GraphQL Admin API per app and store by calculated query cost: a bucket that refills every second, larger on higher Shopify plans.", onBreach: "A THROTTLED error or HTTP 429; the request was not executed and can be sent again once the bucket has refilled." },
  openai_ads: { documented: "OpenAI Ads may apply endpoint or account throttling; no fixed quota is assumed by this connector.", onBreach: "No automatic retry. Preserve HTTP status and request reference; stop on Cloudflare 1010 or access rejection." },
  appsflyer: { documented: "Aggregate Pull: 1 call/minute/app/report for periods of up to 2 days; longer periods: 120/day/account and 24/day/app. Cohort: 60/minute/account. SKAN aggregate: 10/minute/account. App List: 20/minute and 100/day. Master: unlimited report generation. Native MCP: 20 tool calls/minute/user and 200/day. Other entitlements depend on subscription.", onBreach: "Respect native report quotas and Retry-After. A denied request can reflect token permissions, API entitlement or report quota; do not assume a revoked token from HTTP 403 alone." },
  adjust: { documented: "Adjust Report Service permits 50 requests per second per source IP, with a burst allowance of 100. Shared proxies share this provider limit.", onBreach: "HTTP 429 responses; respect Retry-After and retry with backoff." },
  apple_ads: { documented: "Apple does not publish a fixed quota for the Apple Ads API and may throttle requests.", onBreach: "HTTP 429 responses until Apple lifts the throttle." },
  amazon_ads: { documented: "Amazon applies per-endpoint and application throttling to the Amazon Ads API, without a single published quota.", onBreach: "HTTP 429 responses; respect Retry-After." },
  x_ads: { documented: "X applies endpoint, user and account limits to the X Ads API, published per endpoint.", onBreach: "HTTP 429 responses until the endpoint window resets." },
  rtb_house: { documented: "RTB House does not publish a fixed quota and may throttle API requests.", onBreach: "HTTP 429 responses until RTB House lifts the throttle." },
  meta_ads: {
    documented:
      "300 + 40 x active ads per ad account per hour for management calls, and 600 + 400 x active ads for insights, on the Development tier; higher on Standard access. Both are rolling one hour windows.",
    onBreach:
      "Error 80000, 80003, 80004 or 80014, and the ad account is blocked until the window rolls.",
  },
  google_ads: {
    documented:
      "15,000 API operations per day per developer token on Basic access, shared by every customer of this application. Keyword planning is additionally capped at 1 request per second per customer.",
    onBreach: "RESOURCE_EXHAUSTED, for every customer at once, until the day rolls over.",
  },
  ga4: {
    documented:
      "40,000 core tokens per property per hour, 14,000 per project per property per hour, and 10 concurrent requests per property. Ten server errors per hour on a project and property pair block every request to that property.",
    onBreach: "Quota exhausted, and on the error quota, a full block on the property.",
  },
  search_console: {
    documented:
      "1,200 queries per minute per site and per user for Search Analytics. URL Inspection is capped at 600 per minute and 2,000 per day per site.",
    onBreach: "A quotaExceeded error until the window rolls.",
  },
  tiktok_ads: {
    documented:
      "10 queries per second, 600 per minute and 864,000 per day per developer app on the Basic level, shared by every customer of this application.",
    onBreach:
      "Code 40100. A per-minute breach suspends calls for five minutes, a per-day breach until 00:00 UTC.",
  },
  linkedin_ads: { documented: "LinkedIn applies daily application and member limits per endpoint, shown in its developer portal.", onBreach: "HTTP 429 responses until the daily window resets." },
  reddit_ads: { documented: "Reddit applies endpoint-specific quotas to the Ads API and returns Retry-After when throttling.", onBreach: "HTTP 429 responses; respect Retry-After." },
  bing_ads: { documented: "Microsoft Advertising applies per-user and per-account call limits to its API.", onBreach: "Error 117 (call rate exceeded) until the window resets." },
  snapchat_ads: { documented: "Snap averages 20 requests per second per app and 10 requests per second per access token.", onBreach: "HTTP 429 responses until the window resets." },
  pinterest_ads: {
    documented:
      "Trial access allows 1,000 requests per day for the whole application. Standard access raises this to 100 requests per second per user, with 1,000 per minute on ads reads and 300 per minute on ads analytics.",
    onBreach: "Requests are throttled for the rest of the day.",
  },
};
