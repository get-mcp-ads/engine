export const SNAP_METRICS = [
  "spend",
  "impressions",
  "swipes",
  "video_views",
  "quartile_1",
  "quartile_2",
  "quartile_3",
  "view_completion",
  "conversion_purchases",
  "conversion_purchases_value",
  "conversion_add_cart",
  "conversion_sign_ups",
].map((key) => ({
  key,
  name: key.replaceAll("_", " "),
  description:
    key === "spend" || key.endsWith("_value")
      ? "Native monetary value in micro currency (divide by 1,000,000)."
      : "Native Snapchat reporting count; availability depends on level and breakdown.",
  category: "reporting",
  apiField: key,
  type: "api",
  format:
    key === "spend" || key.endsWith("_value") ? "micro_currency" : "number",
}));
export const SNAP_DIMENSIONS = [
  "ad",
  "adsquad",
  "campaign",
  "age",
  "gender",
  "country",
  "region",
  "dma",
  "os",
  "lifestyle_category",
].map((key) => ({
  key,
  name: key.replaceAll("_", " "),
  description: ["ad", "adsquad", "campaign"].includes(key)
    ? "Entity breakdown; supported levels vary."
    : "Delivery audience pivot; pass report_dimension. Not configured targeting.",
  category: "reporting",
  apiField: key,
  type: "api",
} as Record<string, unknown>)).concat(Object.entries({
  campaign_name: ["campaign", "name", "Campaign name"],
  campaign_status: ["campaign", "status", "Campaign status (ACTIVE, PAUSED)"],
  campaign_daily_budget_micro: ["campaign", "daily_budget_micro", "Campaign daily budget in micro currency"],
  campaign_lifetime_spend_cap_micro: ["campaign", "lifetime_spend_cap_micro", "Campaign lifetime spend cap in micro currency"],
  campaign_start_time: ["campaign", "start_time", "Campaign start time (ISO 8601)"],
  campaign_end_time: ["campaign", "end_time", "Campaign end time (ISO 8601), null when open-ended"],
  adsquad_name: ["adsquad", "name", "Ad squad name"],
  adsquad_status: ["adsquad", "status", "Ad squad status (ACTIVE, PAUSED)"],
  adsquad_daily_budget_micro: ["adsquad", "daily_budget_micro", "Ad squad daily budget in micro currency"],
  adsquad_lifetime_budget_micro: ["adsquad", "lifetime_budget_micro", "Ad squad lifetime budget in micro currency"],
  adsquad_start_time: ["adsquad", "start_time", "Ad squad start time (ISO 8601)"],
  adsquad_end_time: ["adsquad", "end_time", "Ad squad end time (ISO 8601), null when open-ended"],
  ad_name: ["ad", "name", "Ad name"],
  ad_status: ["ad", "status", "Ad status (ACTIVE, PAUSED)"],
  ad_review_status: ["ad", "review_status", "Ad review status"],
} as const).map(([key, [entity, apiField, text]]) => {
  const level = { campaign: ["campaign", "ad_group", "ad"], adsquad: ["ad_group", "ad"], ad: ["ad"] }[entity];
  return { key, name: text, entity, apiField, type: "api", category: "entity_attributes", level, description: `${text}. Current setting read from the ${entity} list, not historical; available at ${level.join(", ")} level.` };
}));
