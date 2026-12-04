type DisplayMode = "inline" | "fullscreen";

export function openaiResourceMeta(description: string, modes: DisplayMode[], preferred: DisplayMode = "inline") {
  return {
    "openai/ui": { preferredDisplayMode: preferred, availableDisplayModes: modes },
    "openai/widgetDescription": description,
  };
}

const SOURCE_LABELS: Record<string, string> = {
  meta: "Meta", tiktok: "TikTok", google_ads: "Google Ads", pinterest: "Pinterest", snapchat: "Snapchat", linkedin: "LinkedIn",
  reddit: "Reddit", bing: "Microsoft Ads", amazon_ads: "Amazon Ads", apple_ads: "Apple Ads", x_ads: "X Ads", rtb_house: "RTB House",
  ga4: "Google Analytics", gsc: "Search Console",
};

const GATEWAY_STATUS: Record<string, [string, string]> = {
  list_accounts: ["Checking your accounts", "Accounts ready"],
  list_workspaces: ["Checking your clients", "Clients ready"],
  get_capabilities: ["Checking capabilities", "Capabilities ready"],
  get_creative_gallery: ["Loading creatives", "Creatives ready"],
  get_creative_performance: ["Reading creative performance", "Creative performance ready"],
  get_creative_trends: ["Reading daily trends", "Trends ready"],
  open_daily_trends: ["Opening daily trends", "Daily trends ready"],
  create_creative_review: ["Building the creative review", "Creative review ready"],
  create_business_review: ["Building the business review", "Business review ready"],
  continue_business_review: ["Loading the next source", "Source loaded"],
  create_landing_page_review: ["Building the landing page review", "Landing page review ready"],
  prepare_campaign_launch: ["Preparing the launch proposal", "Launch proposal ready"],
  publish_campaign_launch: ["Publishing the approved launch", "Launch submitted"],
  prepare_alert: ["Previewing the alert", "Alert preview ready"],
  start_alert: ["Activating the alert", "Alert active"],
  prepare_sheet_export: ["Preparing the Sheets export", "Export draft ready"],
  start_sheet_export: ["Starting the Sheets export", "Export started"],
  choose_ad_account: ["Listing your ad accounts", "Account chosen"],
  choose_creatives: ["Loading the media library", "Creatives chosen"],
};

export function invocationMeta(name: string): Record<string, string> {
  const known = GATEWAY_STATUS[name];
  if (known) return { "openai/toolInvocation/invoking": known[0], "openai/toolInvocation/invoked": known[1] };
  const prefix = Object.keys(SOURCE_LABELS).sort((a, b) => b.length - a.length).find((p) => name.startsWith(`${p}_`));
  if (!prefix) return {};
  const label = SOURCE_LABELS[prefix];
  const write = /_(create|update|delete|pause|resume|rename|duplicate|upload|set|remove|add|archive|enable|disable)(_|$)/.test(name);
  return write
    ? { "openai/toolInvocation/invoking": `Sending the change to ${label}`, "openai/toolInvocation/invoked": `${label} responded` }
    : { "openai/toolInvocation/invoking": `Reading ${label}`, "openai/toolInvocation/invoked": `${label} data ready` };
}
