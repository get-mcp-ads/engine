export const APPLE_ADDITIVE_METRICS = [
  "impressions",
  "taps",
  "tapInstalls",
  "viewInstalls",
  "totalInstalls",
  "tapNewDownloads",
  "tapRedownloads",
  "viewNewDownloads",
  "viewRedownloads",
  "totalNewDownloads",
  "totalRedownloads",
  "tapPreOrdersPlaced",
  "viewPreOrdersPlaced",
  "totalPreOrdersPlaced",
];
export const APPLE_ALERT_RATIOS: Record<string, [string, string, number]> = {
  ttr: ["taps", "impressions", 1],
  cpt: ["localSpend", "taps", 1],
  cpm: ["localSpend", "impressions", 1000],
  tapInstallCPI: ["localSpend", "tapInstalls", 1],
  totalAvgCPI: ["localSpend", "totalInstalls", 1],
  tapInstallRate: ["tapInstalls", "taps", 1],
  totalInstallRate: ["totalInstalls", "taps", 1],
  ctr: ["taps", "impressions", 100],
  cpc: ["localSpend", "taps", 1],
  cpa: ["localSpend", "totalInstalls", 1],
  tap_install_rate_percent: ["tapInstalls", "taps", 100],
  total_install_rate_percent: ["totalInstalls", "taps", 100],
};
export const APPLE_ALERT_METRICS = [
  ...APPLE_ADDITIVE_METRICS.map((key) => ({
    key,
    name: key,
    apiField: key,
    type: "native",
    format: "number",
  })),
  ...["localSpend", "spend"].map((key) => ({
    key,
    name: "Spend",
    apiField: "localSpend",
    type: "native",
    format: "currency",
  })),
  ...Object.entries(APPLE_ALERT_RATIOS).map(([key, [a, b, scale]]) => ({
    key,
    name: ["ttr", "tapInstallRate", "totalInstallRate"].includes(key)
      ? `${key} [fraction]`
      : key,
    apiField: key,
    type: "calculated",
    format:
      scale === 100 ? "percentage" : a === "localSpend" ? "currency" : "number",
    requiredFields: [a, b],
  })),
];
export const APPLE_ALERT_DIMENSIONS = [
  "deviceClass",
  "ageRange",
  "gender",
  "countryCode",
  "adminArea",
  "locality",
  "storefront",
  "countryOrRegion",
].map((key) => ({ key, name: key, apiField: key, category: "audience" }));
