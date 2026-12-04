import { SNAP_METRICS } from "./catalog";
export const SNAP_ALERT_METRICS = [
  ...SNAP_METRICS.map((f) => ({
    ...f,
    format: f.format === "micro_currency" ? "currency" : "number",
  })),
  ...Object.entries({
    cpc: ["spend", "swipes"],
    cpm: ["spend", "impressions"],
    cpa: ["spend", "conversion_purchases"],
    roas: ["conversion_purchases_value", "spend"],
    ctr: ["swipes", "impressions"],
    video_completion_rate: ["view_completion", "video_views"],
  }).map(([key, requiredFields]) => ({
    key,
    name: key.replaceAll("_", " "),
    apiField: key,
    type: "calculated",
    format: ["ctr", "video_completion_rate"].includes(key)
      ? "percentage"
      : key === "roas"
        ? "ratio"
        : "currency",
    requiredFields,
  })),
];
