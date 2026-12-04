export const RTB_ALERT_ALIASES: Record<string, string> = {
  spend: "campaignCost",
  impressions: "impsCount",
  clicks: "clicksCount",
  cpc: "ecpc",
  cpm: "ecpm",
  cpa: "ecpa",
};
export const RTB_CONVERSION_METRICS = [
  "conversionsCount",
  "conversionsValue",
  "roas",
  "ecpa",
  "cr",
  "ecps",
  "cpa",
];
export const RTB_ALERT_BREAKDOWNS = [
  "userSegment",
  "deviceType",
  "creativeType",
  "creativePack",
  "creativeNamesPackBusiness",
  "creativeNamesBusiness",
  "creativeNamesFamily",
  "category",
  "country",
];
export const SNAP_ALERT_BREAKDOWNS: Record<
  string,
  { parameter: string; field: string }
> = {
  age: { parameter: "age", field: "age_bucket" },
  gender: { parameter: "gender", field: "gender" },
  country: { parameter: "country", field: "country" },
  region: { parameter: "region", field: "region" },
  dma: { parameter: "dma", field: "dma" },
  os: { parameter: "device_os", field: "operating_system" },
  lifestyle_category: { parameter: "interest", field: "interest_category_id" },
};
export const REDDIT_ALERT_BREAKDOWNS = [
  "COUNTRY",
  "DMA",
  "GALLERY_ITEM_ID",
  "GENDER",
  "INTEREST",
  "KEYWORD",
  "PLACEMENT",
  "OS_TYPE",
  "ASSET_ID",
  "REGION",
  "COMMUNITY",
  "LANGUAGE",
];
export function validateRrsAlert(c: {
  source: string;
  level?: string;
  campaign_id?: string;
  breakdowns?: string[];
  metric: string;
  count_convention?: string;
}) {
  const errors: string[] = [],
    dims = c.breakdowns ?? [];
  if (c.count_convention && c.source !== "rtb_house")
    errors.push("count_convention applies only to RTB House.");
  if (c.source === "rtb_house") {
    if (c.level === "ad_group")
      errors.push(
        "RTB House has no native ad-group level; use account, campaign or ad (creative).",
      );
    if (c.level === "ad" && !c.campaign_id)
      errors.push(
        "RTB House creative alerts require campaign_id to keep campaign membership unambiguous.",
      );
    if (RTB_CONVERSION_METRICS.includes(c.metric) && !c.count_convention)
      errors.push(
        "Choose an explicit RTB count_convention for conversion metrics.",
      );
    if (dims.length + (c.level === "ad" ? 2 : 1) > 4)
      errors.push(
        "RTB supports at most four grouping axes including entity axes.",
      );
  }
  if (c.source === "snapchat_ads" && dims.length > 1)
    errors.push("Snapchat alerts support one report dimension per rule.");
  if (c.source === "reddit_ads") {
    if (dims.length + (c.level === "account" ? 0 : 1) > 3)
      errors.push(
        "Reddit supports at most three breakdowns including the entity level.",
      );
    const special = dims.filter((d) =>
      ["KEYWORD", "COMMUNITY", "INTEREST", "LANGUAGE"].includes(d),
    );
    if (
      special.length > 1 ||
      (special.length &&
        dims.some((d) =>
          ["DMA", "REGION", "GALLERY_ITEM_ID", "OS_TYPE", "COUNTRY"].includes(
            d,
          ),
        ))
    )
      errors.push(
        "Incompatible Reddit audience breakdowns; use separate alerts.",
      );
  }
  return errors;
}
