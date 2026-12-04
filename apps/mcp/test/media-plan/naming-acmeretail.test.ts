import { describe, expect, it } from "vitest";
import { translate } from "../../src/media-plan/translate";
import { expandCells } from "../../src/media-plan/cells";
import { documentSchema, type PlanDocument } from "../../src/media-plan/document";
import { demoDocument, DEMO_ACCOUNTS } from "./demo";

const UNIVERSE = { Clothing: ["Accessories", "Lingerie", "Luggage", "Ready-To-Wear", "Shoes", "Other", "Mix"], Home: ["Bathroom", "Bedding", "Decoration", "Furniture", "Linen", "Outdoors", "Tableware", "Other", "Mix"], Mix: ["Mix"] };
const LR = {
  campaign: "{market}_{platformCode}_{objectiveCode}_{targeting}_{universe}_{megafamily}_{otherTargeting}_{gender}_{retailMedia}_{free}",
  adSet: "{market}_{audienceCode}", ad: "{creativeCode}",
  byPlatform: {
    google_ads: { campaign: "{market}_{platformCode}_{campaignTypeCode}_{objectiveCode}_{universe}_{megafamily}_{seller}_{targeting}_{otherTargeting}_{corpo}_{gender}_{retailMedia}_{productScore}_{free}", adSet: "{universe}_{category}_{matchTypeCode}_{audience2}_{context}_{free}" },
    bing_ads: { campaign: "{market}_{platformCode}_{campaignTypeCode}_{objectiveCode}_{universe}_{megafamily}_{seller}_{targeting}_{otherTargeting}_{corpo}_{gender}_{retailMedia}_{productScore}_{free}" },
  },
  separator: "_", case: "keep", asciiOnly: false, enforcement: "block",
  codes: {
    platform: { meta_ads: "META", google_ads: "G", bing_ads: "M", pinterest_ads: "P", tiktok_ads: "TT", snapchat_ads: "SN" },
    objective: { awareness: "Awar", traffic: "Cons", engagement: "Cons", sales: "Perf", app_promotion: "App" },
    campaignType: { search: "TXT", shopping: "SH", pmax: "PMAX", demand_gen: "GEN", youtube: "YT", display: "DIS", app: "APP" },
    matchType: { exact: "KwExact", phrase: "KwPhrase", broad: "KwBroad", mix: "KwMix" },
  },
  fields: {
    universe: { values: Object.keys(UNIVERSE), requiredOn: ["google_ads", "bing_ads"] },
    megafamily: { dependsOn: "universe", valuesBy: UNIVERSE, aliases: { ReadyToWear: "Ready-To-Wear" }, requiredOn: ["google_ads", "bing_ads"] },
    seller: { values: ["LR", "MKP", "Both"] },
    free: { keepSeparator: true, optional: true },
    ...Object.fromEntries(["targeting", "otherTargeting", "corpo", "gender", "retailMedia", "productScore", "audience2", "context", "category"].map(f => [f, { optional: true }])),
  },
};
const FACTS = DEMO_ACCOUNTS.map(a => ({ accountRef: a.accountRef, accountId: a.accountId, currency: "EUR", timezone: "Europe/Paris" }));
type Line = PlanDocument["lines"][number];
function campaignOf(edit: (line: Line, doc: ReturnType<typeof demoDocument>) => void, naming: Record<string, unknown> = LR) {
  const doc = demoDocument();
  doc.lines = doc.lines.filter(l => l.platform === "meta_ads").slice(0, 1);
  doc.naming = { listSeparator: "+", custom: {}, ...naming } as never;
  edit(doc.lines[0], doc);
  const t = translate(expandCells(documentSchema.parse(doc)), FACTS);
  const c = t.campaigns[0];
  return { name: c.campaignName, adSet: c.adSets[0]?.name, issues: c.issues.filter(i => i.code.startsWith("NAMING")).map(i => [i.code, i.blocking, i.message] as const) };
}
const market = (doc: ReturnType<typeof demoDocument>, id: string) => { doc.markets[0].id = id; for (const l of doc.lines) l.marketId = id; };
const objectiveOf = (doc: ReturnType<typeof demoDocument>, line: Line, objective: "awareness" | "traffic" | "sales") => { doc.objectives.find(o => o.id === line.objectiveId)!.objective = objective; };

describe("Acme Retail's naming convention", () => {
  it("writes a Google Shopping campaign of 14 fields, the V1 writing ReadyToWear becoming Ready-To-Wear", () => {
    const r = campaignOf((line, doc) => {
      market(doc, "GB"); objectiveOf(doc, line, "sales");
      Object.assign(line, { platform: "google_ads", platformSubtype: "shopping" });
      line.attributes = { universe: "Clothing", megafamily: "ReadyToWear", seller: "LR", targeting: "T-Mix", otherTargeting: "T-25-54", gender: "Woman", productScore: "PS-Low" };
    });
    expect(r.name).toBe("GB_G_SH_Perf_Clothing_Ready-To-Wear_LR_T-Mix_T-25-54_Woman_PS-Low");
    expect(r.issues.map(i => i[0])).toEqual(["NAMING_ALIAS"]);
  });
  it("writes a Microsoft search campaign and a Meta campaign of 10 fields with the separator kept in free text", () => {
    expect(campaignOf((line, doc) => {
      market(doc, "COM"); objectiveOf(doc, line, "sales");
      Object.assign(line, { platform: "bing_ads", platformSubtype: "search" });
      line.attributes = { universe: "Mix", megafamily: "Mix", seller: "LR", corpo: "Corpo", free: "SP" };
    }).name).toBe("COM_M_TXT_Perf_Mix_Mix_LR_Corpo_SP");
    expect(campaignOf((line, doc) => {
      market(doc, "BE"); objectiveOf(doc, line, "traffic");
      line.attributes = { targeting: "T-Mix", universe: "Home", free: "UGCs_Wave2" };
    }).name).toBe("BE_META_Cons_T-Mix_Home_UGCs_Wave2");
  });
  it("names a Google ad group by its keywords' match type", () => {
    const r = campaignOf((line, doc) => {
      market(doc, "FR"); objectiveOf(doc, line, "traffic");
      Object.assign(line, { platform: "google_ads", platformSubtype: "search", keywords: [{ text: "linge de lit", match: "exact" }, { text: "drap", match: "exact" }, { text: "promo", match: "broad", negative: true }] });
      line.attributes = { universe: "Home", megafamily: "Linen", seller: "LR", category: "Linen" };
    });
    expect(r.adSet).toBe("Home_Linen_KwExact");
  });
  it("refuses a MegaFamily outside its Universe and a missing Universe, and a name past Microsoft's 128 characters", () => {
    const wrong = campaignOf((line, doc) => { market(doc, "FR"); line.attributes = { universe: "Home", megafamily: "Lingerie", targeting: "T-Mix" }; });
    expect(wrong.issues).toEqual([["NAMING_VALUE_INVALID", true, expect.stringMatching(/megafamily "Lingerie" is not a value of the convention for universe Home/)]]);
    expect(campaignOf((line, doc) => { market(doc, "FR"); line.attributes = { targeting: "T-Mix" }; }).issues).toEqual([]);
    expect(campaignOf((line, doc) => { market(doc, "FR"); Object.assign(line, { platform: "google_ads", platformSubtype: "search" }); line.attributes = { seller: "LR", category: "Linen" }; }).issues.map(i => [i[0], i[1]])).toEqual([["NAMING_REQUIRED", true]]);
    const long = campaignOf((line, doc) => {
      market(doc, "FR"); Object.assign(line, { platform: "bing_ads", platformSubtype: "search" });
      line.attributes = { universe: "Home", megafamily: "Linen", seller: "LR", free: "x".repeat(60), otherTargeting: "y".repeat(60) };
    });
    expect(long.issues.map(i => [i[0], i[1]])).toEqual([["NAMING_TOO_LONG", true]]);
  });
  it("takes a separator the client writes, such as a dot or a double underscore", () => {
    expect(campaignOf((line, doc) => { market(doc, "FR"); line.attributes = { universe: "Home" }; }, { ...LR, campaign: "{market}.{platformCode}.{universe}", separator: "." }).name).toBe("FR.META.Home");
    expect(campaignOf((line, doc) => { market(doc, "FR"); line.attributes = { universe: "Home" }; }, { ...LR, campaign: "{market}__{platformCode}__{universe}", separator: "__" }).name).toBe("FR__META__Home");
  });
});
