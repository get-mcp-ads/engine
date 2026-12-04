import spExpression from "./contracts/sp-expression.json";
import { nativeSchema } from "./native-schema";
import { z } from "zod";
import { decryptToken, encryptToken } from "../../crypto";
import { account, date, id, ok, register, scoped, states, type Collector, type AmazonConfig } from "./shared";

const money = z.number().finite().positive().max(1_000_000).describe("Positive budget or bid in the selected profile currency, not micros. Amazon enforces marketplace-specific limits.");
const name = z.string().trim().min(1).max(128);
const confirm = { confirm: z.boolean().default(false).describe("False previews only. True applies the exact preview explicitly approved by the user."), previewToken: z.string().max(16000).optional().describe("Token from this exact preview. Confirm only the change approved by the user; expires in ten minutes.") };
const specs = {
  campaign: { path: "campaigns", key: "campaigns", id: "campaignId", media: "spCampaign" },
  ad_group: { path: "adGroups", key: "adGroups", id: "adGroupId", media: "spAdGroup" },
  product_ad: { path: "productAds", key: "productAds", id: "adId", media: "spProductAd" },
  keyword: { path: "keywords", key: "keywords", id: "keywordId", media: "spKeyword" },
  target: { path: "targets", key: "targetingClauses", id: "targetId", media: "spTargetingClause" },
  negative_target: { path: "negativeTargets", key: "negativeTargetingClauses", id: "targetId", media: "spNegativeTargetingClause" },
  campaign_negative_keyword: { path: "campaignNegativeKeywords", key: "campaignNegativeKeywords", id: "keywordId", media: "spCampaignNegativeKeyword" },
  campaign_negative_target: { path: "campaignNegativeTargets", key: "campaignNegativeTargetingClauses", id: "targetId", media: "spCampaignNegativeTargetingClause" },
  negative_keyword: { path: "negativeKeywords", key: "negativeKeywords", id: "keywordId", media: "spNegativeKeyword" },
} as const;
type Kind = keyof typeof specs;

export async function read(config: AmazonConfig, accountId: string, kind: Kind, entityId: string): Promise<Record<string, any>> {
  const spec = specs[kind], { api, region, profileId } = scoped(config, accountId);
  const response = await api.request<Record<string, any>>(region, `/sp/${spec.path}/list`, profileId, "POST", {
    [`${kind === "negative_keyword" ? "negativeKeywordId" : kind === "negative_target" ? "negativeTargetId" : kind === "campaign_negative_keyword" ? "campaignNegativeKeywordId" : kind === "campaign_negative_target" ? "campaignNegativeTargetId" : spec.id}Filter`]: { include: [entityId] }, maxResults: 1,
    stateFilter: { include: ["ENABLED", "PAUSED", "ARCHIVED"] },
  }, `application/vnd.${spec.media}.v3+json`);
  const row = response[spec.key]?.find((r: Record<string, any>) => String(r[spec.id]) === entityId);
  if (!row) throw new Error("Entity is not accessible in the selected Amazon profile.");
  if (row.state === "ARCHIVED") throw new Error("Archived Amazon entities cannot be modified or receive children.");
  return row;
}

function canonical(value: any): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
async function fingerprint(value: unknown) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

async function mutate(config: AmazonConfig, a: Record<string, any>, operation: string, kind: Kind, method: "POST" | "PUT", entity: Record<string, any>, before: unknown, archive = false) {
  const spec = specs[kind], { api, region, profileId } = scoped(config, a.accountId);
  const change = { operation, accountId: a.accountId, before, proposed: entity };
  const hash = await fingerprint(change);
  if (!a.confirm) return ok({ applied: false, change, previewToken: await encryptToken(JSON.stringify({ orgId: config.orgId, hash, expires: Date.now() + 600_000 }), config.jobSigningKey),
    message: "Preview only. Obtain user approval of this exact change, then repeat with confirm:true and previewToken. Creation retries can create duplicates; inspect inventory after an uncertain result." });
  let preview;
  try { preview = JSON.parse(await decryptToken(a.previewToken ?? "", config.jobSigningKey)); } catch { throw new Error("A valid Amazon preview token is required."); }
  if (preview.orgId !== config.orgId || preview.hash !== hash || !Number.isFinite(preview.expires) || preview.expires < Date.now()) throw new Error("Amazon preview has expired, belongs to another workspace, or the entity/request has changed. Preview again.");
  const response = archive
    ? await api.request<Record<string, any>>(region, `/sp/${spec.path}/delete`, profileId, "POST", { [`${spec.id}Filter`]: { include: [entity[spec.id]] } }, `application/vnd.${spec.media}.v3+json`)
    : await api.request<Record<string, any>>(region, `/sp/${spec.path}`, profileId, method, { [spec.key]: [entity] }, `application/vnd.${spec.media}.v3+json`);
  const result = response[spec.key];
  const success = result?.success;
  if (!Array.isArray(success) || success.length !== 1 || result.error?.length) return { isError: true, ...ok({ applied: false, change, result,
    message: "Amazon did not acknowledge the entire change. Inspect inventory before retrying; HTTP 207 alone is not success." }) };
  const createdId = success[0][spec.id] ?? success[0].negativeKeywordId ?? success[0].campaignNegativeKeywordId ?? success[0].campaignNegativeTargetingClauseId;
  return ok({ applied: true, change, result, entityId: createdId ?? entity[spec.id], verified: false,
    message: "Amazon acknowledged this change. Read the entity to verify delivery/eligibility. Never automatically retry a creation." });
}

export function registerAmazonManagement(c: Collector, config: AmazonConfig) {
  register(c, "amazon_ads_create_campaign", "Create one Sponsored Products campaign in PAUSED state. Preview then confirm the exact name, targeting, dates, daily budget and bidding strategy. Currency is the profile currency. Does not activate spend; requires a paid plan.", {
    ...account, name, targetingType: z.enum(["AUTO", "MANUAL"]).describe("AUTO: Amazon chooses the targets; MANUAL: you add keywords or product targets."), dailyBudget: money, startDate: date.describe("Day the campaign starts, YYYY-MM-DD."), endDate: date.optional().describe("Day the campaign ends, YYYY-MM-DD."),
    biddingStrategy: z.enum(["LEGACY_FOR_SALES", "AUTO_FOR_SALES", "MANUAL"]).default("LEGACY_FOR_SALES").describe("Native dynamic bidding strategy."), ...confirm,
  }, async a => {
    if (a.endDate && a.endDate < a.startDate) throw new Error("End date must not precede start date.");
    return mutate(config, a, "create_campaign", "campaign", "POST", { name: a.name, targetingType: a.targetingType, budget: { budgetType: "DAILY", budget: a.dailyBudget },
      startDate: a.startDate, ...(a.endDate ? { endDate: a.endDate } : {}), dynamicBidding: { strategy: a.biddingStrategy }, state: "PAUSED" }, null);
  });
  register(c, "amazon_ads_update_campaign_budget", "Change one Sponsored Products daily budget in profile currency. Can change spend on enabled campaigns. Preview binds the previous budget and state; confirmation refuses stale previews. Requires a paid plan.", {
    ...account, campaignId: id, dailyBudget: money, ...confirm,
  }, async a => {
    const before = await read(config, a.accountId, "campaign", a.campaignId);
    if (before.budget?.budgetType !== "DAILY") throw new Error("Only daily campaign budgets are supported by this tool.");
    return mutate(config, a, "update_campaign_budget", "campaign", "PUT", { campaignId: a.campaignId, budget: { budgetType: "DAILY", budget: a.dailyBudget } }, { budget: before.budget, state: before.state });
  });
  register(c, "amazon_ads_create_ad_group", "Create a PAUSED Sponsored Products ad group with a default bid in profile currency. Checks the selected parent campaign. Preview and confirm before creating; requires a paid plan.", {
    ...account, campaignId: id, name, defaultBid: money, ...confirm,
  }, async a => {
    const parent = await read(config, a.accountId, "campaign", a.campaignId);
    return mutate(config, a, "create_ad_group", "ad_group", "POST", { campaignId: a.campaignId, name: a.name, defaultBid: a.defaultBid, state: "PAUSED" }, { campaignId: parent.campaignId, state: parent.state });
  });
  const definitions: { kind: Kind; shape: Record<string, z.ZodTypeAny>; fields: string[] }[] = [
    { kind: "product_ad" as const, shape: { asin: z.string().regex(/^[A-Z0-9]{10}$/).describe("Ten-character Amazon Standard Identification Number in this marketplace.").optional(), sku: z.string().min(1).max(200).describe("Seller SKU in this advertiser profile, used instead of ASIN.").optional() }, fields: ["asin", "sku"] },
    { kind: "keyword" as const, shape: { keywordText: z.string().trim().min(1).max(80).describe("Exact keyword text to add; negative keywords suppress matching traffic."), matchType: z.enum(["EXACT", "PHRASE", "BROAD"]), bid: money }, fields: ["keywordText", "matchType", "bid"] },
    { kind: "target" as const, shape: { asin: z.string().regex(/^[A-Z0-9]{10}$/).describe("Exact-ASIN shortcut; use this or expression.").optional(), expression:z.array(nativeSchema(spExpression)).min(1).max(100).optional().describe("Native manual product/category/brand refinements. Supply this or asin, never both. Amazon validates compatible predicate combinations."), bid: money }, fields: ["bid"] },
    { kind: "negative_keyword" as const, shape: { keywordText: z.string().trim().min(1).max(80).describe("Exact keyword text to add; negative keywords suppress matching traffic."), matchType: z.enum(["NEGATIVE_EXACT", "NEGATIVE_PHRASE"]) }, fields: ["keywordText", "matchType"] },
  ];
  for (const def of definitions) register(c, `amazon_ads_create_${def.kind}`,
    `Create one Sponsored Products ${def.kind.replaceAll("_", " ")}. Validates campaign/ad group ownership. Positive ads/targets/keywords start PAUSED; a negative keyword starts ENABLED and can suppress traffic. Product ads require exactly one seller SKU or vendor/author ASIN. Product targeting accepts an exact ASIN or native manual product/category/brand expressions. Preview and confirm; requires a paid plan.`,
    { ...account, campaignId: id, adGroupId: id, ...def.shape, ...confirm }, async a => {
      if(def.kind === "target" && Boolean(a.asin) === Boolean(a.expression))throw new Error("Provide exactly one ASIN or targeting expression.");
      if (def.kind === "product_ad" && Boolean(a.asin) === Boolean(a.sku)) throw new Error("Provide exactly one ASIN or seller SKU.");
      const [parent, group] = await Promise.all([read(config, a.accountId, "campaign", a.campaignId), read(config, a.accountId, "ad_group", a.adGroupId)]);
      if (String(group.campaignId) !== a.campaignId) throw new Error("Ad group does not belong to the selected campaign.");
      if (["keyword", "target"].includes(def.kind) && parent.targetingType !== "MANUAL") throw new Error("Positive keywords and manual product targets require a manual campaign.");
      const entity: Record<string, any> = { campaignId: a.campaignId, adGroupId: a.adGroupId, state: def.kind === "negative_keyword" ? "ENABLED" : "PAUSED" };
      for (const field of def.fields) if (a[field] !== undefined) entity[field] = a[field];
      if (def.kind === "target") { entity.expressionType = "MANUAL"; entity.expression = a.expression ?? [{ type: "ASIN_SAME_AS", value: a.asin }]; }
      return mutate(config, a, `create_${def.kind}`, def.kind, "POST", entity, { campaignState: parent.state, adGroupState: group.state, targetingType: parent.targetingType });
    });
  for (const kind of ["ad_group", "product_ad", "keyword", "target"] as const) {
    const spec = specs[kind];
    register(c, `amazon_ads_update_${kind}`, `Update one Sponsored Products ${kind.replaceAll("_", " ")}: state${kind === "product_ad" ? "" : " and bid"}. Enabling may spend; archiving is irreversible. Preview binds current values, and confirm refuses a stale or changed request. Requires a paid plan.`, {
      ...account, entityId: id, state: states.describe("ENABLED can spend; PAUSED stops this entity; ARCHIVED is irreversible.").optional(), ...(kind !== "product_ad" ? { bid: money.optional() } : {}), ...confirm,
    }, async a => {
      if (a.state === undefined && a.bid === undefined) throw new Error("Provide a state or bid change.");
      const before = await read(config, a.accountId, kind, a.entityId);
      const bidField = kind === "ad_group" ? "defaultBid" : "bid";
      return mutate(config, a, `update_${kind}`, kind, "PUT", { [spec.id]: a.entityId, ...(a.state ? { state: a.state } : {}), ...(a.bid !== undefined ? { [bidField]: a.bid } : {}) },
        { state: before.state, ...(kind !== "product_ad" ? { [bidField]: before[bidField] } : {}) });
    });
  }
  register(c,"amazon_ads_update_campaign","Update Sponsored Products campaign name, state, dates or bidding strategy. ARCHIVED is irreversible. Preview binds the current campaign; changing bidding on an enabled campaign can change spend. Use update_campaign_budget for the daily budget.",{
    ...account,campaignId:id,name:name.optional(),state:states.optional().describe("ENABLED can spend; PAUSED stops delivery; ARCHIVED permanently archives the campaign."),startDate:date.optional(),endDate:date.optional(),biddingStrategy:z.enum(["LEGACY_FOR_SALES","AUTO_FOR_SALES","MANUAL"]).optional().describe("Native dynamic bidding strategy."),...confirm,
  },async a=>{
    const before=await read(config,a.accountId,"campaign",a.campaignId);
    if(!a.name&&!a.state&&!a.startDate&&!a.endDate&&!a.biddingStrategy)throw new Error("Provide a field to change.");
    if((a.endDate??before.endDate)&&(a.endDate??before.endDate)<(a.startDate??before.startDate))throw new Error("End date must not precede start date.");
    if(a.state==="ARCHIVED"){if(a.name||a.startDate||a.endDate||a.biddingStrategy)throw new Error("Archive the campaign alone: Amazon archives through its own request, without other changes.");return mutate(config,a,"archive_campaign","campaign","POST",{campaignId:a.campaignId,state:"ARCHIVED"},before,true);}
    return mutate(config,a,"update_campaign","campaign","PUT",{campaignId:a.campaignId,...(a.state?{state:a.state}:{}),...(a.name?{name:a.name}:{}),...(a.startDate?{startDate:a.startDate}:{}),...(a.endDate?{endDate:a.endDate}:{}),...(a.biddingStrategy?{dynamicBidding:{strategy:a.biddingStrategy}}:{})},before);
  });
  for(const kind of ["negative_target","campaign_negative_keyword","campaign_negative_target"] as const){
    const keyword=kind.includes("keyword"),group=kind==="negative_target";
    register(c,`amazon_ads_create_${kind}`,`Create one Sponsored Products ${kind.replaceAll("_"," ")}. Negative criteria start ENABLED and suppress matching traffic in their parent scope. Preview and confirm; requires a paid plan.`,{
      ...account,campaignId:id,...(group?{adGroupId:id}:{}),...(keyword?{keywordText:z.string().trim().min(1).max(80).describe("Exact text to exclude."),matchType:z.enum(["NEGATIVE_EXACT","NEGATIVE_PHRASE"]).describe("Native negative keyword matching.")}:{expression:z.array(z.object({type:z.enum(["ASIN_SAME_AS","ASIN_BRAND_SAME_AS"]),value:z.string().min(1).max(100)}).strict()).min(1).max(10).describe("Native product or brand exclusions. Use exact native identifiers.")}),...confirm,
    },async a=>{
      const parent=await read(config,a.accountId,"campaign",a.campaignId);if(kind==="campaign_negative_target"&&parent.targetingType!=="AUTO")throw new Error("Campaign-level negative targets require an AUTO Sponsored Products campaign.");let before:any={campaignId:parent.campaignId,state:parent.state};
      if(group){const g=await read(config,a.accountId,"ad_group",a.adGroupId);if(String(g.campaignId)!==a.campaignId)throw new Error("Ad group does not belong to the selected campaign.");before={...before,adGroupId:g.adGroupId,adGroupState:g.state};}
      return mutate(config,a,`create_${kind}`,kind,"POST",{campaignId:a.campaignId,...(group?{adGroupId:a.adGroupId}:{}),state:"ENABLED",...(keyword?{keywordText:a.keywordText,matchType:a.matchType}:{expression:a.expression})},before);
    });
  }
  for(const kind of ["negative_keyword","negative_target","campaign_negative_keyword","campaign_negative_target"] as const){
    register(c,`amazon_ads_update_${kind}`,`Change the state of a Sponsored Products ${kind.replaceAll("_"," ")}. Enabling suppresses matching traffic; archiving is irreversible. Preview and confirm the exact entity.`,{...account,entityId:id,state:states.describe("Native state. ENABLED excludes matching traffic; ARCHIVED is irreversible. Amazon validates supported state transitions."),...confirm},async a=>{
      const before=await read(config,a.accountId,kind,a.entityId);return mutate(config,a,`update_${kind}`,kind,"PUT",{[specs[kind].id]:a.entityId,state:a.state},before);
    });
  }

}
