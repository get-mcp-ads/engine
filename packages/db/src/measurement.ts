export const PROVIDERS = [
  "openai_ads",
  "meta_ads",
  "google_ads",
  "tiktok_ads",
  "pinterest_ads",
  "snapchat_ads",
  "linkedin_ads",
  "reddit_ads",
  "bing_ads",
  "amazon_ads",
  "apple_ads",
  "x_ads",
  "rtb_house",
  "adjust",
  "appsflyer",
  "shopify",
  "ga4",
  "search_console",
  "google_sheets",
  "google_cloud",
  "google_drive",
  "dropbox",
  "figma",
  "frameio",
  "keepeek",
  "sharepoint",
] as const;
export const AGENTS = [
  "claude",
  "openai",
  "claude-code",
  "codex",
  "cursor",
  "muse",
  "hermes",
  "openclaw",
  "other",
] as const;
export const FEATURES = [
  "sources",
  "agents",
  "alerts",
  "sheets",
  "creative_import",
  "launcher",
  "reports",
  "creatives",
  "reviews",
  "saved_views",
  "briefs",
  "skills",
  "data_api",
  "workspaces",
  "team",
  "accounts",
  "requests",
  "billing",
  "write",
  "read",
  "other",
] as const;
export const REASONS = [
  "cancelled",
  "invalid_state",
  "permissions",
  "not_configured",
  "exchange_failed",
  "connection_failed",
  "no_accounts",
  "account_limit",
  "request_limit",
  "plan_required",
  "quota",
  "payment_required",
  "expired",
  "other",
] as const;
export type ProductDetail = {
  provider?: (typeof PROVIDERS)[number];
  agent?: (typeof AGENTS)[number];
  feature?: (typeof FEATURES)[number];
  reason?: (typeof REASONS)[number];
  plan?: "free" | "starter" | "pro" | "team" | "enterprise";
  cadence?: "monthly" | "yearly";
  count?: "0" | "1" | "2-5" | "6-20" | "21+";
};
const vocabulary: Record<keyof ProductDetail, readonly string[]> = {
  provider: PROVIDERS,
  agent: AGENTS,
  feature: FEATURES,
  reason: REASONS,
  plan: ["free", "starter", "pro", "team", "enterprise"],
  cadence: ["monthly", "yearly"],
  count: ["0", "1", "2-5", "6-20", "21+"],
};
export function cleanDetail(value: unknown): ProductDetail {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([k, v]) =>
        Object.hasOwn(vocabulary, k) &&
        typeof v === "string" &&
        vocabulary[k as keyof ProductDetail].includes(v),
    ),
  );
}
export function countBucket(n: number): ProductDetail["count"] {
  return n <= 0
    ? "0"
    : n === 1
      ? "1"
      : n <= 5
        ? "2-5"
        : n <= 20
          ? "6-20"
          : "21+";
}
export function agentKind(
  value: string | null | undefined,
): (typeof AGENTS)[number] {
  const s = (value || "").toLowerCase();
  if (/claude.?code/.test(s)) return "claude-code";
  if (/claude|anthropic/.test(s)) return "claude";
  if (/codex/.test(s)) return "codex";
  if (/chatgpt|openai/.test(s)) return "openai";
  for (const k of ["cursor", "muse", "hermes", "openclaw"] as const)
    if (s.includes(k)) return k;
  return "other";
}
export function toolFeature(name: string): ProductDetail["feature"] {
  if (/alert/.test(name)) return "alerts";
  if (/workspace/.test(name)) return "workspaces";
  if (/team|invite|member/.test(name)) return "team";
  if (/filter|csv|audit/.test(name)) return "data_api";
  if (/sheet_export/.test(name)) return "sheets";
  if (/media|import|drive|dropbox|figma|frameio|keepeek|sharepoint/.test(name)) return "creative_import";
  if (/campaign_launch|launcher/.test(name)) return "launcher";
  if (/creative_review|business_review|landing_page/.test(name))
    return "reviews";
  if (/creative_view/.test(name)) return "saved_views";
  if (/brief/.test(name)) return "briefs";
  if (/creative/.test(name)) return "creatives";
  if (/skill/.test(name)) return "skills";
  if (/report|insight|performance|analytics/.test(name)) return "reports";
  if (/create|update|delete|duplicate|set_|pause|budget/.test(name))
    return "write";
  return "read";
}
export function failureReason(code: unknown): ProductDetail["reason"] {
  const s = typeof code === "string" ? code.toUpperCase() : "";
  if (/PLAN|UPGRADE|PAID_REQUIRED/.test(s)) return "plan_required";
  if (/QUOTA|LIMIT|CAPACITY|ALLOWANCE/.test(s)) return "quota";
  if (/PAYMENT|BILLING/.test(s)) return "payment_required";
  if (/PERMISSION|FORBIDDEN|SCOPE/.test(s)) return "permissions";
  return "other";
}
