import { z } from "zod";
import { AmazonInteger } from "@get-mcp-ads/db/amazon-ads";
import { account, id, ok, register, scoped, type Collector, type AmazonConfig } from "./shared";
import { acknowledged, readNative } from "./native-management";
import { read } from "./management";
import { renamePreview } from "../../rename";

type Row = Record<string, any>;
type Level = "campaign" | "ad_group" | "ad";
const products = { SPONSORED_PRODUCTS: "sp", SPONSORED_BRANDS: "sb", SPONSORED_DISPLAY: "sd" } as const;
const adProduct = z.enum(Object.keys(products) as [keyof typeof products, ...(keyof typeof products)[]]).describe("Ad product of the entity. Names are per product: Sponsored Products, Brands or Display.");
const entities = { campaign: "campaigns", ad_group: "adGroups", ad: "ads" } as const;
const ids = { campaign: "campaignId", ad_group: "adGroupId", ad: "adId" } as const;
const sbMedia = { campaign: "sbcampaignresource", ad_group: "sbadgroupresource", ad: "sbadresource" } as const;
const spMedia = { campaign: "spCampaign", ad_group: "spAdGroup" } as const;

async function rename(config: AmazonConfig, a: Row, level: Level, family: "sp" | "sb" | "sd") {
  const key = ids[level], entity = entities[level], target = String(a[key]);
  const tool = `amazon_ads_rename_${level}`;
  const current = family === "sp" ? await read(config, a.accountId, level as "campaign" | "ad_group", target) : await readNative(config, a.accountId, family, entity, target);
  if (!a.confirm) return ok(renamePreview(tool, target, a.name, { accountId: a.accountId, adProduct: a.adProduct ?? "SPONSORED_BRANDS", currentName: current.name ?? null }));
  const { api, region, profileId } = scoped(config, a.accountId);
  const change = family === "sd" ? { [key]: new AmazonInteger(target), name: a.name } : { [key]: target, name: a.name };
  const path = family === "sp" ? `/sp/${entity}` : family === "sb" ? `/sb/v4/${entity}` : `/sd/${entity}`;
  const media = family === "sp" ? `application/vnd.${spMedia[level as "campaign" | "ad_group"]}.v3+json` : family === "sb" ? `application/vnd.${sbMedia[level]}.v4+json` : "application/json";
  const result = await api.request<Row>(region, path, profileId, "PUT", family === "sd" ? [change] : { [entity]: [change] }, media);
  const applied = acknowledged(result, entity, key) === target;
  return { ...(!applied ? { isError: true } : {}), ...ok({ applied, action: tool, change: { target, from: current.name ?? null, newName: a.name }, result, verified: false,
    message: applied ? "Amazon acknowledged the rename. Read the entity to verify it." : "Amazon did not acknowledge the rename. Read the entity before retrying; HTTP 207 alone is not success." }) };
}

export function registerAmazonRenames(c: Collector, config: AmazonConfig) {
  const confirm = { confirm: z.boolean().default(false).describe("False previews only. True applies the exact rename explicitly approved by the user.") };
  for (const level of ["campaign", "ad_group"] as const) {
    register(c, `amazon_ads_rename_${level}`, `Rename one Amazon Sponsored Products, Brands or Display ${level.replace("_", " ")}. The name is the only thing that changes. Previews by default; archived entities cannot be renamed.`, {
      ...account, adProduct, [ids[level]]: id, name: z.string().trim().min(1).max(level === "campaign" ? 128 : 255).describe(`New ${level.replace("_", " ")} name. This is the only thing the call changes.`), ...confirm,
    }, a => rename(config, a, level, products[a.adProduct as keyof typeof products]));
  }
  register(c, "amazon_ads_rename_ad", "Rename one Amazon Sponsored Brands ad. Sponsored Products and Display product ads have no name. The name is the only thing that changes. Previews by default.", {
    ...account, adId: id, name: z.string().trim().min(1).max(255).describe("New ad name. This is the only thing the call changes."), ...confirm,
  }, a => rename(config, a, "ad", "sb"));
}
