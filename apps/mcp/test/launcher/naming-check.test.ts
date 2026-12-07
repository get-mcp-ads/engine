import { describe, expect, it } from "vitest";
import { namingSchema } from "../../src/media-plan/document";
import { applyConvention, namesOf, readName } from "../../src/launcher/naming-check";
import { conventionsOf } from "../../src/launcher/settings";
import type { LaunchPlan } from "../../src/launcher/schema";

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
const NAMING = namingSchema.parse(LR);
const LAUNCH_NAMING = namingSchema.parse({ ...LR, adSet: "{market}_{audienceCode}_{free}", ad: "{creativeCode}_{ratio}_{free}" });
const read = (platform: string, name: string, level: "campaign" | "adSet" | "ad" = "campaign") => readName(NAMING, platform, level, name);

describe("names held to a client's convention outside media plans", () => {
  it("reads the Name Builder's own names and the names of the live test of 03/11/2026 as conforming", () => {
    for (const [platform, name] of [
      ["google_ads", "GB_G_SH_Perf_Clothing_Ready-To-Wear_LR_T-Mix_T-25-54_Woman_PS-Low"],
      ["google_ads", "ES_G_APP_App_Clothing_Lingerie_Both_T-Mix_T-Parent_CorpoPure_Man-Woman"],
      ["google_ads", "FR_G_TXT_Cons_Home_Linen_LR_T-Mix_TEST_GMA"],
      ["bing_ads", "FR_M_TXT_Cons_Mix_Mix_LR_Corpo_TEST_GMA"],
      ["meta_ads", "FR_META_Cons_T-Prospects_Home_Linen_TEST_GMA"],
      ["meta_ads", "BE_META_Cons_T-Mix_Home_UGCs_Wave2"],
      ["tiktok_ads", "FR_TT_Cons_T-Mix_Clothing_Ready-To-Wear_Woman_TEST_GMA"],
      ["pinterest_ads", "FR_P_Cons_T-DecoLovers_Home_Decoration_TEST_GMA"],
    ]) expect(read(platform, name), name).toMatchObject({ ok: true, name });
    expect(readName(LAUNCH_NAMING, "meta_ads", "adSet", "FR_BRD2565_TEST_GMA").ok).toBe(true);
  });
  it("writes the current form of an old writing, and refuses what the convention does not allow", () => {
    expect(read("tiktok_ads", "FR_TT_Cons_T-Mix_Clothing_ReadyToWear_Woman")).toMatchObject({ ok: true, name: "FR_TT_Cons_T-Mix_Clothing_Ready-To-Wear_Woman", aliases: [expect.stringContaining("ReadyToWear")] });
    expect(read("meta_ads", "FR_META_Cons_T-Mix_Home_Lingerie").problems).toEqual([expect.stringMatching(/megafamily "Lingerie" is not a value of the convention for universe Home/)]);
    expect(read("bing_ads", "FR_M_TXT_Cons_LR").ok).toBe(false);
    expect(read("google_ads", "FR_G_XYZ_Perf_Home_Linen_LR").ok).toBe(false);
    expect(read("meta_ads", "FR_TT_Cons_T-Mix_Home").ok).toBe(false);
    expect(read("bing_ads", `FR_M_TXT_Cons_Home_Linen_LR_${"x".repeat(120)}`).problems).toEqual([expect.stringMatching(/at most 128/)]);
  });
  it("finds the names every create tool writes, Google's mutate included, never a reference or a creative's title", () => {
    const plan = {
      targets: [
        { id: "t", platform: "tiktok_ads", accountId: "1", steps: [
          { id: "c0", tool: "tiktok_create_campaign_advanced", arguments: { configuration: { campaign_name: "A" } } },
          { id: "s", tool: "tiktok_create_adgroup", arguments: { configuration: { adgroup_name: "B", campaign_id: { $ref: "c0#/result/campaign_id" } } } },
          { id: "a", tool: "tiktok_create_ads", arguments: { configuration: { creatives: [{ ad_name: "C1" }, { ad_name: "C2" }] } } },
        ] },
        { id: "g", platform: "google_ads", accountId: "2", steps: [{ id: "c0", tool: "google_ads_apply_plan", arguments: { operations: [
          { kind: "campaignBudgetOperation", create: { name: "budget" } }, { kind: "campaignOperation", create: { name: "D" } }, { kind: "adGroupOperation", create: { name: "E" } },
        ] } }] },
        { id: "m", platform: "meta_ads", accountId: "act_3", steps: [{ id: "cr", tool: "meta_create_adcreative", arguments: { name: "creative", spec: { object_story_spec: { link_data: { name: "title" } } } } }] },
      ],
    } as unknown as LaunchPlan;
    expect(namesOf(plan).map(f => `${f.level}:${f.name}`)).toEqual(["campaign:A", "adSet:B", "ad:C1", "ad:C2", "campaign:D", "adSet:E"]);
  });
  it("rewrites old writings in the proposal, refuses a chosen name and only reports a name a copy keeps", () => {
    const plan = { provenance: {}, targets: [{ id: "tt", platform: "tiktok_ads", accountId: "7990000000000000001", steps: [
      { id: "c0", tool: "tiktok_create_campaign_advanced", arguments: { configuration: { campaign_name: "FR_TT_Cons_T-Mix_Clothing_ReadyToWear_Woman" } } },
      { id: "c0s0", tool: "tiktok_create_adgroup", arguments: { configuration: { adgroup_name: "Prospection large" } } },
    ] }] } as unknown as LaunchPlan;
    const lr = () => ({ clientKey: "Acme Retail", naming: LAUNCH_NAMING });
    const strict = applyConvention(plan, lr);
    expect(strict.refused).toEqual([expect.stringMatching(/^tiktok_ads ad set: "Prospection large" does not follow/)]);
    const copied = applyConvention(plan, lr, name => name === "Prospection large");
    expect(copied.refused).toEqual([]);
    expect(copied.notes).toHaveLength(1);
    expect((copied.plan.targets[0].steps[0].arguments as any).configuration.campaign_name).toBe("FR_TT_Cons_T-Mix_Clothing_Ready-To-Wear_Woman");
    expect(copied.plan.provenance?.["tt/c0/configuration/campaign_name"]).toMatchObject({ source: "client_settings", reference: expect.stringContaining("Acme Retail") });
    expect((plan.targets[0].steps[0].arguments as any).configuration.campaign_name).toBe("FR_TT_Cons_T-Mix_Clothing_ReadyToWear_Woman");
    expect(applyConvention(plan, () => ({ clientKey: "Acme Retail", naming: { ...LAUNCH_NAMING, enforcement: "warn" } })).refused).toEqual([]);
    expect(applyConvention(plan, () => null)).toMatchObject({ refused: [], notes: [], plan });
  });
  it("applies the convention saved for an account, and refuses an account two conventions claim", async () => {
    const owner = { orgId: "o", workspaceId: "w" } as never;
    const rows = (r: unknown[]) => (async () => r) as never;
    const lr = { client_key: "Acme Retail", settings: { convention: LR, accounts: [{ platform: "meta_ads", accountId: "9900000000000002" }] } };
    const of = await conventionsOf(rows([lr]), owner);
    expect(of({ platform: "meta_ads", accountId: "act_9900000000000002" })?.clientKey).toBe("Acme Retail");
    expect(of({ platform: "meta_ads", accountId: "act_1" })).toBeNull();
    const whole = await conventionsOf(rows([{ client_key: "Demo", settings: { convention: LR } }, lr]), owner);
    expect(whole({ platform: "meta_ads", accountId: "act_9900000000000002" })?.clientKey).toBe("Acme Retail");
    expect(whole({ platform: "meta_ads", accountId: "act_1" })?.clientKey).toBe("Demo");
    const twice = await conventionsOf(rows([lr, { ...lr, client_key: "Other" }]), owner);
    expect(() => twice({ platform: "meta_ads", accountId: "act_9900000000000002" })).toThrow(/Several client naming conventions/);
  });
});

describe("a convention whose fields are not declared", () => {
  const DEMO = namingSchema.parse({ campaign: "{platform} | {client} | {phase} | {buying} | {goal} | {market} | {month}", adSet: "{market} | {free}", ad: "{free}", separator: " | ", listSeparator: "+", case: "keep", enforcement: "block", fields: { free: { optional: true, keepSeparator: true } } });
  const plan = (campaign: string, adset: string) => ({ provenance: {}, targets: [{ id: "m", platform: "meta_ads", accountId: "act_1", steps: [
    { id: "c", tool: "meta_create_campaign", arguments: { name: campaign } },
    { id: "s", tool: "meta_create_adset", arguments: { name: adset } },
  ] }] }) as unknown as LaunchPlan;
  const demo = (naming = DEMO) => () => ({ clientKey: "Example", naming });

  it("lets the Launcher write a name that follows it, under block too", () => {
    for (const [campaign, adset] of [["META | ACME | BF | AUC | CONV | UK-DE-AE | 202612", "UK-DE-AE | Broad | Advantage+"], ["META | ACME | XMAS | AUC | CONV | UK+DE | 202612", "UK+DE"]]) {
      expect(applyConvention(plan(campaign, adset), demo())).toMatchObject({ refused: [], notes: [] });
    }
  });

  it("refuses under block, and reports under warn, a name with none of its separators", () => {
    const bad = plan("RET_ASC_WEB&APP_Winter-Sale", "UK | Broad");
    expect(applyConvention(bad, demo()).refused).toEqual([expect.stringMatching(/^meta_ads campaign: .*holds no separator " \| "/)]);
    const warned = applyConvention(bad, demo({ ...DEMO, enforcement: "warn" }));
    expect(warned.refused).toEqual([]);
    expect(warned.notes).toEqual([expect.stringMatching(/^meta_ads campaign: .*holds no separator/)]);
    expect(readName({ ...DEMO, enforcement: "warn" }, "meta_ads", "campaign", "ASC-WEB&APP-DPA-All-Products")).toMatchObject({ ok: false });
  });
});

describe("a copy renamed after a native copy", () => {
  it("holds the new name of a Meta campaign copy to the convention, as the live test of 04/11/2026 showed it was not", () => {
    const plan = { provenance: {}, targets: [{ id: "meta", platform: "meta_ads", accountId: "act_9900000000000002", steps: [
      { id: "campaign", tool: "meta_copy_campaign", arguments: { keepName: true, campaignId: "52573216048969" } },
      { id: "campaign_name", tool: "meta_rename_campaign", arguments: { name: "Copie de test", campaignId: { $ref: "campaign#/result/copied_campaign_id" } } },
      { id: "adset_1", tool: "meta_duplicate_adset", arguments: { adSetId: "52573216055969", keepName: true } },
    ] }] } as unknown as LaunchPlan;
    expect(namesOf(plan).map(f => `${f.level}:${f.name}`)).toEqual(["campaign:Copie de test"]);
    const r = applyConvention(plan, () => ({ clientKey: "Acme Retail", naming: LAUNCH_NAMING }), name => name !== "Copie de test");
    expect(r.refused).toEqual([expect.stringMatching(/^meta_ads campaign: "Copie de test" does not follow/)]);
    expect(namesOf({ targets: [{ id: "l", platform: "linkedin_ads", accountId: "1", steps: [
      { id: "g", tool: "linkedin_rename_campaign_group", arguments: { name: "G" } }, { id: "c", tool: "linkedin_rename_campaign", arguments: { name: "C" } },
    ] }] } as unknown as LaunchPlan).map(f => `${f.level}:${f.name}`)).toEqual(["campaign:G", "adSet:C"]);
  });
});
