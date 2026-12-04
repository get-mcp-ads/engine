import { REDDIT_METRICS } from "./catalog";
export const REDDIT_ALERT_METRICS = [
  ...REDDIT_METRICS.map((f) => ({ ...f, format: "number" })),
  ...Object.entries({
    spend: ["SPEND"],
    impressions: ["IMPRESSIONS"],
    clicks: ["CLICKS"],
    cpc: ["SPEND", "CLICKS"],
    cpm: ["SPEND", "IMPRESSIONS"],
    ctr: ["CLICKS", "IMPRESSIONS"],
    cost_per_purchase_click: ["SPEND", "CONVERSION_PURCHASE_CLICKS"],
  }).map(([key, requiredFields]) => ({
    key,
    name: key.replaceAll("_", " "),
    apiField: key,
    type: "calculated",
    format:
      key === "ctr"
        ? "percentage"
        : ["impressions", "clicks"].includes(key)
          ? "number"
          : "currency",
    requiredFields,
  })),
];
