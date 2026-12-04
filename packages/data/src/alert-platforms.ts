import { NATIVE_ALERT_FIELDS as fields } from "./report-fields.generated";

export const PINTEREST_ALERT_TARGETS: Record<string, string> = {
  age: "AGE_BUCKET",
  gender: "GENDER",
  ageAndGender: "AGE_BUCKET_AND_GENDER",
  country: "COUNTRY",
  region: "REGION",
  geo: "GEO",
  placement: "PLACEMENT",
  device: "APPTYPE",
  keyword: "KEYWORD",
  targetedInterest: "TARGETED_INTEREST",
  pinnerInterest: "PINNER_INTEREST",
  audience: "AUDIENCE_INCLUDE",
};
export const BING_PRODUCT_BREAKDOWNS = [
  "MerchantProductId",
  "Brand",
  "ProductCategory1",
  "ProductCategory2",
  "ProductCategory3",
  "ProductCategory4",
  "ProductCategory5",
  "ProductType1",
  "ProductType2",
  "ProductType3",
  "ProductType4",
  "ProductType5",
  "CustomLabel0",
  "CustomLabel1",
  "CustomLabel2",
  "CustomLabel3",
  "CustomLabel4",
  "StoreId",
  "CountryOfSale",
  "FeedLabel",
  "OfferLanguage",
];
export const BING_ALERT_BREAKDOWNS = [
  "DeviceType",
  "DeviceOS",
  "Network",
  "AdDistribution",
  "AgeGroup",
  "Gender",
  "Country",
  "State",
  "City",
  ...BING_PRODUCT_BREAKDOWNS,
];
export const BING_ALERT_ALIASES: Record<string, string[]> = {
  spend: ["Spend"],
  impressions: ["Impressions"],
  clicks: ["Clicks"],
  conversions: ["Conversions"],
  cpc: ["Spend", "Clicks"],
  cpm: ["Spend", "Impressions"],
  cpa: ["Spend", "Conversions"],
  roas: ["Revenue", "Spend"],
  ctr: ["Clicks", "Impressions"],
};
type Selection = {
  source?: string;
  level?: string;
  resource?: string;
  period?: string;
  breakdowns?: string[];
  metric?: string;
};
export function bingAlertResource(c: Selection) {
  if (c.source !== "bing_ads") return undefined;
  if (c.resource) return c.resource;
  const dims = c.breakdowns ?? [];
  if (dims.some((d) => BING_PRODUCT_BREAKDOWNS.includes(d)))
    return "ProductDimensionPerformanceReportRequest";
  if (dims.some((d) => ["AgeGroup", "Gender"].includes(d)))
    return "AgeGenderAudienceReportRequest";
  if (dims.some((d) => ["Country", "State", "City"].includes(d)))
    return "GeographicPerformanceReportRequest";
  return (
    (
      {
        account: "Account",
        campaign: "Campaign",
        ad_group: "AdGroup",
        ad: "Ad",
      } as Record<string, string>
    )[c.level ?? "campaign"] + "PerformanceReportRequest"
  );
}
export function bingAlertColumns(c: Selection) {
  const level = c.level ?? "campaign";
  return [
    ...new Set([
      ...(level !== "account" ? ["CampaignId"] : []),
      ...(["ad_group", "ad"].includes(level) ? ["AdGroupId"] : []),
      ...(level === "ad" ? ["AdId"] : []),
      "Spend",
      ...(BING_ALERT_ALIASES[c.metric ?? "spend"] ?? [c.metric!]),
      ...(c.breakdowns ?? []),
    ]),
  ];
}
export function validateExtendedAlert(c: Selection): string[] {
  if (c.source === "x_ads")
    return c.period === "today"
      ? ["X alerts require complete UTC days; today is unavailable."]
      : [];
  if (c.source === "apple_ads")
    return c.level === "ad" &&
      (c.breakdowns ?? []).some(
        (d) => !["storefront", "countryOrRegion"].includes(d),
      )
      ? ["Apple ad reports support storefront/countryOrRegion breakdowns only."]
      : [];
  if (c.source === "pinterest_ads") {
    return (c.breakdowns?.length ?? 0) > 1
      ? [
          "Pinterest targeting reports are separate distributions. Choose one breakdown (ageAndGender is a native joint breakdown).",
        ]
      : [];
  }
  if (c.source !== "bing_ads") return [];
  const report = bingAlertResource(c)!;
  const errors = bingAlertColumns(c)
    .filter(
      (key) =>
        !(
          fields.bing_ads.metrics[key] ?? fields.bing_ads.dimensions[key]
        )?.compatibleResources?.includes(report),
    )
    .map((key) => `${key} is not compatible with ${report} at this level.`);
  if (report === "ProductDimensionPerformanceReportRequest" && c.level === "ad")
    errors.push(
      "Microsoft product catalogue alerts support account, campaign and ad_group levels; PMAX asset groups are not ad groups.",
    );
  return errors;
}
