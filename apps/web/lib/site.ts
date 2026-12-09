import type { PlatformMarkId } from "@/components/brand/platform-mark";
import { MCP_PUBLIC_URL } from "./platforms";

export { MCP_PUBLIC_URL };

export type Source = {
  id: PlatformMarkId;
  name: string;
  reach: string;
  writes: string | null;
  status: "live" | "restricted";
  accessNote?: string;
  reportingNote?: string;
};

export const SOURCES: Source[] = [
  {
    id: "openai_ads",
    name: "ChatGPT Ads",
    reach: "Campaigns, ad groups, ads and image creatives, native performance, conversion tracking, product feeds, existing audiences and delivery diagnostics. Saved business reviews and reporting exports.",
    writes: "Create paused campaigns, ad groups and image ads; edit budgets, bids, targeting, schedules and creative content. Upload images, pause or archive entities, and prepare bulk changes. Activation is a separate confirmed action. Every write previews before confirmation and requires a paid plan.",
    status: "live",
    accessNote: "Connect with the Ads Management API key from Ads Manager Settings, then select the verified advertising account. Native account permissions and feature eligibility apply.",
    reportingNote: "Keeps the account currency, timezone, attribution window and report completeness visible. Report cost is in major currency units; write budgets and bids use integer micros. Empty reports are not treated as measured zero performance.",
  },
  { id: "adjust", name: "Adjust", reach: "Application attribution, installs, in-app events, revenue and performance reporting by OS, network and campaign. Period comparisons, saved business reviews and aggregated exports.", writes: null, status: "live", accessNote: "Connect with your Adjust reporting API token and choose the applications your assistant may read. Adjust user permissions apply.", reportingNote: "Preserves native totals, operating system, attribution settings, reporting currency and UTC offset. SDK and SKAdNetwork metrics remain distinct; overlapping platform conversions and spend are not added together." },
  { id: "appsflyer", name: "AppsFlyer", reach: "Application attribution, installs, in-app events, revenue, retention, cohorts, SKAN and aggregate reporting by media source, campaign and country. Period comparisons, saved business reviews and exports.", writes: null, status: "live", accessNote: "Connect with your AppsFlyer API V2 token and choose the applications your assistant may read. An optional token of type MCP adds AppsFlyer dashboard analytics. The app owner's API access applies.", reportingNote: "Preserves native totals, install and activity dates, reporting currency and timezone. SDK attribution, SKAN and aggregate reports remain distinct; overlapping conversions and spend are not added together." },
  { id: "amazon_ads", name: "Amazon Ads", reach: "Regional profiles, Sponsored Products, Brands and Display campaigns, targeting, image/video assets, product visuals, reports and saved creative views.", writes: "Create paused sponsored campaigns, groups and ads; manage budgets, bids, targeting, exclusions and creatives. Import image/video assets. Preview and confirmation required; native eligibility and moderation apply.", status: "live", accessNote: "Connect Amazon and explicitly select the profiles your assistant may access. Product, brand and format eligibility are enforced by Amazon; DSP and AMC are separate products.", reportingNote: "Ten asynchronous report configurations, 31 days per request. Creative performance supports SP/SB/SD with explicit click attribution and native media joins. Brands ad reports exclude legacy single-group campaigns." },
  { id: "apple_ads", name: "Apple Ads", reach: "App Store campaigns, ad groups, keywords and performance reports with native attribution metrics.", writes: "Create paused campaigns, ad groups and keywords; update names, status and campaign budgets. Create additional ad accounts in your Apple organization.", status: "live", accessNote: "Connect Apple Ads and select the organizations your assistant may access. Apple account roles apply.", reportingNote: "Native Apple attribution metrics, currency and timezone are preserved. Report coverage is limited to the requested campaigns and page." },
  {id:"linkedin_ads",name:"LinkedIn Ads",status:"live",reach:"Campaign groups, campaigns, ad creatives, image/video libraries and native reporting.",writes:"Create draft campaign groups, campaigns and text, image or video ads. Edit budgets, bids, targeting, schedules and ad content; pause or archive entities and manage media libraries. Every write previews before confirmation and requires a paid plan.",accessNote:"Connect LinkedIn and select the advertising accounts your assistant may access. Native account roles and organization permissions apply.",reportingNote:"Native attribution, field compatibility, privacy thresholds and reporting retention apply."},
  { id: "reddit_ads", name: "Reddit Ads", reach: "Campaigns, ad groups, ads, communities and audience targeting, creative assets, catalogs and native reporting.", writes: "Create and edit paused campaigns, ad groups and ads; import creative assets, manage posts, audience configuration and catalog products. Every write previews before confirmation.", status: "live", accessNote: "Connect Reddit and select the ad accounts your assistant may access. Native account eligibility and permissions apply.", reportingNote: "Pinned Reddit v3 reporting fields and breakdowns. Attribute fields are distinguished from numeric metrics. Field and breakdown compatibility, privacy thresholds and native units still apply; only SPEND is labelled microcurrency here." },
  { id: "bing_ads", name: "Microsoft Advertising", reach: "Search, Audience and Performance Max account structure, keywords, targeting, audiences, UET, image and video assets, and asynchronous reports.", writes: "Native campaign, ad group, ad, keyword, targeting, audience, conversion and asset operations. Writes require an eligible paid plan and confirmation; new advertising entities are created Paused.", status: "live", accessNote: "Connect through Microsoft, then explicitly select the advertising accounts your assistant may access. Reads are available on Free; writes require an eligible paid plan.", reportingNote: "Documented Microsoft report columns are a reference for the eight implemented report types. Choose a compatible report type and column set. Reports are asynchronous: submit the report, then download up to 2,000 rows per read." },
  {id:"snapchat_ads",name:"Snapchat Ads",reach:"Campaigns, ad squads, ads, targeting, audiences, creatives and performance reporting.",writes:"Create and update campaigns, ad squads, ads and creatives. Upload media, rename entities, adjust targeting, budgets and status. Preview before confirmation.",status:"live",reportingNote:"Curated Snapchat reporting reference. Native get_insights fields may cover more metrics; requested fields, breakdowns and attribution windows must be compatible. Spend uses microcurrency. Account-level stats without a breakdown return spend only; use a campaign or ad breakdown for other delivery counters."},

  { id: "x_ads", name: "X Ads", reach: "Campaigns, ad groups, promoted posts, image/video libraries, website cards and carousels, targeting, conversion events and native performance.", writes: "Create paused campaigns and ad groups; update budgets, bids, schedules and targeting. Upload PNG, JPEG, GIF and MP4 media, manage library assets, website cards and conversion events, and attach promoted-only posts. Every write previews before confirmation.", status: "live", accessNote: "Connect your own X Ads account and select the advertisers to expose. Free permits reads; Pro, Team and Enterprise permit writes. Reconnect older connections for media.write. X controls account verification and delivery eligibility.", reportingNote: "Native X pagination, attribution and account-currency micros are preserved. Uploads take images up to 5 MB, GIFs up to 15 MB and MP4 videos up to 16 MB. Cross-platform business reviews and creative galleries do not yet include X Ads." },
  { id: "rtb_house", name: "RTB House", reach: "Advertisers, campaigns, attribution-aware reporting, creatives and product offers.", writes: "Pause or activate a campaign or the entire advertiser. Previews include the current status and affected scope. Campaign creation and budget changes are not exposed by the documented API.", status: "live" },
  {
    id: "meta_ads",
    name: "Meta Ads",
    reach: "Facebook and Instagram delivery, creatives, audiences, lift studies, catalogue joins.",
    writes: "Pause or resume a campaign, ad set or single ad. Rename any of the three. Change an ad set or campaign budget, and an ad set schedule. Create a campaign, always paused.",
    status: "live",
  },
  {
    id: "pinterest_ads",
    name: "Pinterest Ads",
    reach: "Delivery and catalogue reporting, targeting analytics, audience insights, billing.",
    writes: "Pause, resume or archive a campaign or ad group. Change a campaign or ad group budget. Create a campaign, always paused.",
    status: "live",
  },
  {
    id: "google_ads",
    name: "Google Ads",
    reach: "Raw GAQL, search terms, Shopping, Performance Max diagnostics, change history.",
    writes: "Pause, resume or remove a campaign or ad group. Rename a campaign, change its dates, change a daily budget or an ad group CPC bid. Create a campaign, always paused.",
    status: "live",
  },
  {
    id: "tiktok_ads",
    name: "TikTok Ads",
    reach: "Auction reporting, creative fatigue recipes, audience overlap, Spark Ads joins.",
    writes: "Create paused campaigns, ad groups and ads, including native Smart+ workflows. Edit targeting, budgets, schedules and supported creative fields; upload images and videos. Preview and confirm changes.",
    status: "live",
  },
  {
    id: "search_console",
    name: "Search Console",
    reach: "Search Analytics, cannibalisation, query clustering, indexation watchlists, sitemaps.",
    writes: null,
    status: "live",
  },
  {
    id: "ga4",
    name: "Google Analytics 4",
    reach: "Reports, realtime, funnels, key events, ecommerce and server-side tagging diagnostics.",
    writes: null,
    status: "live",
  },
];

export function sourceSlug(id: string): string {
  if (id === "openai_ads") return "chatgpt-ads";
  return id.replace(/_/g, "-");
}
