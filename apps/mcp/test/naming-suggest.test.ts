import { describe, expect, it } from "vitest";
import { suggestName } from "../src/naming-suggest";
import { namingSchema } from "../src/media-plan/document";

const MSA = namingSchema.parse({ campaign: "{market}_{platformCode}_{objectiveCode}_{free}", adSet: "{free}", ad: "{free}", separator: "_",
  codes: { platform: { bing_ads: "GMA" }, objective: { traffic: "TRA" } }, fields: { free: { keepSeparator: true, optional: true } } });
const UNIVERSE = { Clothing: ["Accessories", "Lingerie", "Ready-To-Wear", "Shoes", "Mix"], Home: ["Bathroom", "Decoration", "Linen", "Mix"], Mix: ["Mix"] };
const LR = namingSchema.parse({
  campaign: "{market}_{platformCode}_{objectiveCode}_{targeting}_{universe}_{megafamily}_{free}", adSet: "{market}_{audienceCode}_{free}", ad: "{creativeCode}_{free}",
  separator: "_", case: "keep", enforcement: "warn",
  codes: { platform: { meta_ads: "META", tiktok_ads: "TT" }, objective: { awareness: "Awar", traffic: "Cons", sales: "Perf" } },
  fields: {
    universe: { values: Object.keys(UNIVERSE) },
    megafamily: { dependsOn: "universe", valuesBy: UNIVERSE, aliases: { ReadyToWear: "Ready-To-Wear" } },
    targeting: { optional: true }, free: { keepSeparator: true, optional: true },
  },
});

describe("the name a convention proposes for an old one", () => {
  it("finds the market, the platform and the objective in another order and other marks, and keeps the rest in the free part", () => {
    expect(suggestName(MSA, "bing_ads", "campaign", "MSA|FR|GMA|TRA|LNCH")).toEqual({ name: "FR_GMA_TRA_MSA_LNCH", state: "ready", missing: [] });
    expect(suggestName(MSA, "bing_ads", "campaign", "fr traffic launch")).toMatchObject({ name: "FR_GMA_TRA_launch", state: "ready" });
  });

  it("writes what it cannot find as the placeholder, and says which parts are missing", () => {
    expect(suggestName(MSA, "bing_ads", "campaign", "ISO_MICROSOFT_search_rsa_20261030")).toEqual({
      name: "TBD_GMA_TBD_ISO_MICROSOFT_search_rsa_20261030", state: "incomplete", missing: ["market", "objectiveCode"] });
    expect(suggestName(MSA, "bing_ads", "campaign", "GETMCPADS_OWNED_PROD_QA_20260914_VERIFIED")).toMatchObject({
      name: "TBD_GMA_TBD_GETMCPADS_OWNED_PROD_QA_20260914_VERIFIED", missing: ["market", "objectiveCode"] });
    expect(suggestName(MSA, "bing_ads", "campaign", "brand_search_it_launch").missing).toContain("market");
    expect(suggestName(MSA, "bing_ads", "campaign", "it_brand_traffic")).toMatchObject({ name: "IT_GMA_TRA_brand", state: "ready" });
  });

  it("writes values and old writings as the convention does, and keeps a part with no list at its place", () => {
    expect(suggestName(LR, "meta_ads", "campaign", "fr_meta_perf_T-Mix_clothing_readytowear_Wave2")).toEqual({
      name: "FR_META_Perf_T-Mix_Clothing_Ready-To-Wear_Wave2", state: "ready", missing: [] });
    expect(suggestName(LR, "tiktok_ads", "campaign", "Promo Xmas FR Home Linen Cons")).toMatchObject({ name: "FR_TT_Cons_Home_Linen_Promo_Xmas", state: "ready" });
  });

  it("never calls ready a value the convention refuses, nor a name it could not change", () => {
    const home = suggestName(LR, "meta_ads", "campaign", "FR_META_Cons_T-Mix_Home_Lingerie");
    expect(home.state).toBe("incomplete");
    const same = suggestName(MSA, "bing_ads", "campaign", "FR_GMA_TRA_launch");
    expect(same).toMatchObject({ name: "FR_GMA_TRA_launch", state: "incomplete" });
  });
});
