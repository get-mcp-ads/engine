import schema from "./schema.json";
const attributes = new Set(`ACCOUNT_ID AD_CREATE_TIME AD_EFFECTIVE_STATUS AGE AD_GROUP_ID AD_ID AD_UPDATE_TIME ADGROUP_CREATE_TIME ADGROUP_UPDATE_TIME BID_STRATEGY CAMPAIGN_CREATE_TIME CAMPAIGN_ID CAMPAIGN_UPDATE_TIME COMMUNITY COUNTRY CURRENCY DATE DATETIME DMA GALLERY_ITEM_CAPTION GALLERY_ITEM_ID GENDER HOUR INTEREST KEYWORD PLACEMENT POST_ID PRIORITY REGION CLICK_ATTRIBUTION_WINDOW VIEW_ATTRIBUTION_WINDOW`.split(" "));
function category(key: string) { return key.startsWith("APP_INSTALL") ? "app_conversion" : key.startsWith("CONVERSION") ? "web_conversion" : /VIDEO|VIEW|QUARTILE/.test(key) ? "video" : /SPEND|CPC|CPV|ECPM|COST/.test(key) ? "cost" : "delivery"; }
const fromEntities = new Set(["AD_EFFECTIVE_STATUS"]);
export const REDDIT_METRICS = schema.metrics.filter(key => !attributes.has(key) && !fromEntities.has(key)).map(key => ({key,name:key.replaceAll("_"," "),apiField:key,type:"api",category:category(key),description:key === "SPEND" ? "Native spend in microcurrency; divide by 1,000,000 for account currency." : "Native Reddit reporting metric, passed in fields. Retains provider units and attribution; availability depends on the breakdown, date range and privacy thresholds.",...(key === "SPEND" ? {format:"micro_currency"} : {})}));
export const REDDIT_ENTITY_FIELDS: Record<string, { entity: "campaign" | "ad_group" | "ad"; field: string; text: string }> = {
  CAMPAIGN_NAME: { entity: "campaign", field: "name", text: "Campaign name" },
  CAMPAIGN_CONFIGURED_STATUS: { entity: "campaign", field: "configured_status", text: "Campaign configured status (ACTIVE, PAUSED, ARCHIVED, DELETED)" },
  CAMPAIGN_EFFECTIVE_STATUS: { entity: "campaign", field: "effective_status", text: "Campaign effective (delivery) status" },
  CAMPAIGN_OBJECTIVE: { entity: "campaign", field: "objective", text: "Campaign objective" },
  CAMPAIGN_SPEND_CAP: { entity: "campaign", field: "spend_cap", text: "Campaign lifetime spend cap in microcurrency" },
  CAMPAIGN_GOAL_TYPE: { entity: "campaign", field: "goal_type", text: "Campaign budget type when the budget is set on the campaign" },
  CAMPAIGN_GOAL_VALUE: { entity: "campaign", field: "goal_value", text: "Campaign budget in microcurrency when the budget is set on the campaign" },
  AD_GROUP_NAME: { entity: "ad_group", field: "name", text: "Ad group name" },
  AD_GROUP_CONFIGURED_STATUS: { entity: "ad_group", field: "configured_status", text: "Ad group configured status" },
  AD_GROUP_EFFECTIVE_STATUS: { entity: "ad_group", field: "effective_status", text: "Ad group effective (delivery) status" },
  AD_GROUP_GOAL_TYPE: { entity: "ad_group", field: "goal_type", text: "Ad group budget type (DAILY_SPEND or LIFETIME_SPEND)" },
  AD_GROUP_GOAL_VALUE: { entity: "ad_group", field: "goal_value", text: "Ad group budget in microcurrency" },
  AD_GROUP_START_TIME: { entity: "ad_group", field: "start_time", text: "Ad group start time (ISO 8601)" },
  AD_GROUP_END_TIME: { entity: "ad_group", field: "end_time", text: "Ad group end time (ISO 8601), null when open-ended" },
  AD_NAME: { entity: "ad", field: "name", text: "Ad name" },
  AD_CONFIGURED_STATUS: { entity: "ad", field: "configured_status", text: "Ad configured status" },
  AD_EFFECTIVE_STATUS: { entity: "ad", field: "effective_status", text: "Ad effective (delivery) status" },
};
const levels = { campaign: ["campaign", "ad_group", "ad"], ad_group: ["ad_group", "ad"], ad: ["ad"] };
export const REDDIT_DIMENSIONS = [...[...new Set([...attributes,...schema.breakdowns])].filter(key => !fromEntities.has(key)).map(key => {
  const breakdown = schema.breakdowns.includes(key), column = schema.metrics.includes(key);
  return {key,name:key.replaceAll("_"," "),apiField:key,type:"api",category:breakdown ? "breakdowns" : "report_attributes",description: `${breakdown ? "Accepted in breakdowns; at most three per request. " : "Report attribute, not an accepted breakdown. "}${column ? "Also accepted in fields. " : "Not a fields selector. "}${key === "HOUR" ? "Hourly reports are limited to seven days. " : ""}Delivery reporting does not establish configured targeting.`,requiredLevel:breakdown ? "breakdowns" : "fields"};
}), ...Object.entries(REDDIT_ENTITY_FIELDS).map(([key, f]) => ({key,name:key.replaceAll("_"," "),apiField:f.field,type:"api",category:"entity_attributes",level:levels[f.entity],requiredLevel:"entity",description:`${f.text}. Current setting read from the ${f.entity.replace("_"," ")} list, not historical; available at ${levels[f.entity].join(", ")} level. Not a Reddit breakdown.`}))];
