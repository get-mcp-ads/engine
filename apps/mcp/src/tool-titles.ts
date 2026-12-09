const SOURCES: [prefix: string, label: string][] = [
  ["google_ads_", "Google Ads"], ["amazon_ads_", "Amazon Ads"], ["apple_ads_", "Apple Ads"], ["openai_ads_", "ChatGPT Ads"],
  ["rtb_house_", "RTB House"], ["pinterest_", "Pinterest"], ["snapchat_", "Snapchat"], ["linkedin_", "LinkedIn"],
  ["tiktok_", "TikTok"], ["reddit_", "Reddit"], ["adjust_", "Adjust"], ["appsflyer_", "AppsFlyer"], ["shopify_", "Shopify"], ["x_ads_", "X Ads"], ["meta_", "Meta"],
  ["bing_", "Microsoft Advertising"], ["ga4_", "Google Analytics"], ["gsc_", "Search Console"],
];

const WORDS: Record<string, string> = {
  adset: "ad set", adsets: "ad sets", adgroup: "ad group", adgroups: "ad groups", adsquad: "ad squad", adsquads: "ad squads",
  adcreative: "ad creative", ga4: "GA4", gaql: "GAQL", pmax: "PMax", cta: "CTA", url: "URL", urls: "URLs", uet: "UET",
  sb: "SB", sd: "SD", rpc: "RPC", id: "ID", bigquery: "BigQuery", tiktok: "TikTok", linkedin: "LinkedIn", openai: "OpenAI",
  rtb: "RTB", gsc: "Search Console", meta: "Meta", google: "Google", amazon: "Amazon", apple: "Apple", pinterest: "Pinterest",
  reddit: "Reddit", snapchat: "Snapchat", instagram: "Instagram", ecommerce: "e-commerce",
};

const NAMED: Record<string, string> = {
  run_read_tool: "Run a read-only tool",
  run_write_tool: "Run a tool that changes data",
  run_tool: "Run a tool",
  describe_tool: "Describe a tool",
  search_tools: "Search tools",
  remember: "Remember a client fact",
};

export function toolTitle(name: string): string {
  if (NAMED[name]) return NAMED[name];
  const source = SOURCES.find(([prefix]) => name.startsWith(prefix));
  const words = (source ? name.slice(source[0].length) : name).split("_").filter(Boolean).map((w) => WORDS[w] ?? w);
  const text = words.join(" ");
  const sentence = text.charAt(0).toUpperCase() + text.slice(1);
  return source ? `${source[1]}: ${sentence}` : sentence;
}

export function withTitle<T extends { name: string; title?: string; annotations?: object }>(tool: T): T & { title: string } {
  const declared = tool.annotations as { title?: string } | undefined;
  const title = tool.title ?? declared?.title ?? toolTitle(tool.name);
  return { ...tool, title, annotations: { ...tool.annotations, title } };
}
