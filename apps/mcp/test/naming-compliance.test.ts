import { describe, expect, it, vi } from "vitest";
import { NAMES_MAX_CHARS, NAMES_MAX_ROWS, NAMES_TOOL, NamesError, checkNames, namesArgs } from "../src/naming-compliance";
import { namingSchema } from "../src/media-plan/document";
import { gatewayCatalogue, ALWAYS } from "../src/gateway";
import { featureFor, toolAllowed } from "../src/tool-access";
import { DIRECTORY_DESCRIPTIONS } from "../src/directory-descriptions";

const CONVENTION = {
  campaign: "{market}_{platformCode}_{objectiveCode}_{universe}_{megafamily}_{free}",
  adSet: "{market}_{audienceCode}_{free}",
  ad: "{creativeCode}_{free}",
  separator: "_", case: "keep", asciiOnly: false, enforcement: "warn",
  codes: { platform: { meta_ads: "META" }, objective: { traffic: "Cons", sales: "Perf" } },
  fields: {
    universe: { values: ["Clothing", "Home"] },
    megafamily: { dependsOn: "universe", valuesBy: { Clothing: ["Ready-To-Wear", "Shoes"], Home: ["Linen", "Decoration"] }, aliases: { ReadyToWear: "Ready-To-Wear" } },
    free: { keepSeparator: true, optional: true },
  },
};
const NAMING = namingSchema.parse(CONVENTION);
const ARGS = namesArgs.parse({ platform: "meta_ads", account_id: "act_1", levels: ["campaign"], since: "2026-10-01", until: "2026-10-31" });

const campaign = (id: string, name: string, spend: number) => ({ campaign_id: id, campaign_name: name, spend: String(spend), impressions: "100", clicks: "3" });
const fakeCall = (rows: Record<string, unknown>[]) => vi.fn(async (name: string) => {
  if (name === "meta_get_insights") return { data: rows };
  return { data: [] };
});

describe("names checked against the client's convention", () => {
  it("gives each name its verdict, the rewritten name of an old writing, and puts names to fix first by spend", async () => {
    const call = fakeCall([
      campaign("c1", "FR_META_Perf_Clothing_Shoes_Wave2", 900),
      campaign("c2", "FR_META_Perf_Clothing_ReadyToWear", 300),
      campaign("c3", "Promo Xmas FR", 120),
      campaign("c4", "FR_META_Cons_Home_Shoes", 500),
    ]);
    const result = await checkNames(call, { ...ARGS, convention: CONVENTION as never }, async () => null);
    expect(result.rows.map((r) => [r.id, r.verdict])).toEqual([["c4", "fix"], ["c3", "fix"], ["c2", "rewrite"], ["c1", "follows"]]);
    expect(result.rows.find((r) => r.id === "c2")).toMatchObject({ rewritten: "FR_META_Perf_Clothing_Ready-To-Wear" });
    expect(result.rows.find((r) => r.id === "c4")!.problems!.join(" ")).toMatch(/Shoes/);
    expect(result.rows.find((r) => r.id === "c1")).not.toHaveProperty("problems");
    expect(result.rows.find((r) => r.id === "c3")!.suggestion).toEqual({ name: "FR_META_TBD_Promo_Xmas", state: "incomplete", missing: ["objectiveCode"] });
    expect(result.rows.find((r) => r.id === "c2")!.suggestion).toEqual({ name: "FR_META_Perf_Clothing_Ready-To-Wear", state: "ready", missing: [] });
    expect(result.rows.find((r) => r.id === "c1")).not.toHaveProperty("suggestion");
    expect(result.summary.campaign).toEqual({ names: 4, follows: 1, rewrite: 1, fix: 2, spend: 1820, spendToFix: 620, capped: false });
    expect(result.convention).toMatchObject({ source: "passed in the call, not saved", separator: "_", enforcement: "warn" });
    expect(result.convention.templates.campaign).toBe(CONVENTION.campaign);
    expect(result.coverage).toEqual({ names: 4, shown: 4, leftOut: 0 });
    expect(result.next).toMatch(/confirmation/);
  });

  it("reads the convention saved for the account when none is passed, and names the client it comes from", async () => {
    const saved = vi.fn(async () => ({ clientKey: "acme", naming: NAMING }));
    const result = await checkNames(fakeCall([campaign("c1", "FR_META_Perf_Home_Linen", 10)]), ARGS, saved);
    expect(saved).toHaveBeenCalledWith("meta_ads", "act_1");
    expect(result.convention.source).toBe("saved for client acme");
    expect(result.rows[0].verdict).toBe("follows");
  });

  it("refuses before any read when no convention is saved or passed, and says how to give one", async () => {
    const call = fakeCall([]);
    await expect(checkNames(call, ARGS, async () => null)).rejects.toThrow(NamesError);
    await expect(checkNames(call, ARGS, async () => null)).rejects.toThrow(/save_launcher_client_settings/);
    await expect(checkNames(call, { ...ARGS, since: "2026-11-01" }, async () => ({ clientKey: "a", naming: NAMING }))).rejects.toThrow(/since/);
    expect(call).not.toHaveBeenCalled();
  });

  it("reads each level asked, with its parents", async () => {
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name !== "meta_get_insights") return { data: [] };
      if (args.level === "adset") return { data: [{ adset_id: "s1", adset_name: "FR_BRD2565", campaign_id: "c1", campaign_name: "FR_META_Perf_Home_Linen", spend: "5" }] };
      if (args.level === "ad") return { data: [{ ad_id: "a1", ad_name: "UGC 1", adset_id: "s1", adset_name: "FR_BRD2565", campaign_id: "c1", campaign_name: "FR_META_Perf_Home_Linen", spend: "5" }] };
      return { data: [campaign("c1", "FR_META_Perf_Home_Linen", 5)] };
    });
    const result = await checkNames(call, { ...ARGS, levels: undefined, convention: CONVENTION as never }, async () => null);
    expect(Object.keys(result.summary)).toEqual(["campaign", "adset", "ad"]);
    expect(result.rows.find((r) => r.level === "adset")).toMatchObject({ campaign: "FR_META_Perf_Home_Linen", adset: null });
    expect(result.rows.find((r) => r.level === "ad")).toMatchObject({ campaign: "FR_META_Perf_Home_Linen", adset: "FR_BRD2565" });
    expect(result.scope).toMatch(/campaigns, ad sets, ads/);
  });

  it("stays within its bounds and counts what it leaves out", async () => {
    const many = Array.from({ length: 600 }, (_, i) => campaign(`c${i}`, `Old name number ${i} ${"x".repeat(80)}`, 600 - i));
    const result = await checkNames(fakeCall(many), { ...ARGS, convention: CONVENTION as never }, async () => null);
    expect(result.rows.length).toBeLessThanOrEqual(NAMES_MAX_ROWS);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(NAMES_MAX_CHARS + 2_000);
    expect(result.coverage.names).toBe(600);
    expect(result.coverage.shown + result.coverage.leftOut).toBe(600);
    expect(result.summary.campaign.fix).toBe(600);
    expect(result.rows[0].id).toBe("c0");
  });

  it("accepts every ad platform and known levels, and needs a period on Meta, Google Ads and TikTok", async () => {
    expect(namesArgs.safeParse({ ...ARGS, platform: "pinterest_ads" }).success).toBe(true);
    expect(namesArgs.safeParse({ ...ARGS, platform: "search_console" }).success).toBe(false);
    await expect(checkNames(fakeCall([]), { ...ARGS, since: undefined, until: undefined, convention: CONVENTION as never }, async () => null)).rejects.toThrow(/Give since and until/);
    expect(namesArgs.safeParse({ ...ARGS, levels: ["keyword"] }).success).toBe(false);
    expect(namesArgs.safeParse({ ...ARGS, extra: 1 }).success).toBe(false);
  });
});

describe("a convention whose fields are not declared", () => {
  const DEMO = { campaign: "{platform} | {client} | {phase} | {buying} | {goal} | {market} | {month}", adSet: "{free}", ad: "{free}", separator: " | ", listSeparator: "+", case: "keep", asciiOnly: false, enforcement: "warn", codes: {}, custom: {}, fields: { free: { optional: true, keepSeparator: true } } };
  const SAMPLE = [
    "PROS-RET-ASC-WEB&APP-DPA-All-Products_Group", "RET_ASC_WEB&APP_Winter-Sale", "ASC_WEB&APP_Spring-Push", "ASC-WEB&APP-DPA-All-Products",
    "ASC-WEB&APP-DPA-All-Products_Geo-Test-A", "ASC-WEB&APP-DPA-All-Products_Geo-Test-B",
  ];

  it("never lets one field swallow a name that holds none of the template's separators", async () => {
    const call = fakeCall(SAMPLE.map((name, i) => campaign(`c${i}`, name, 1000 - i)));
    for (const enforcement of ["warn", "block"]) {
      const result = await checkNames(call, { ...ARGS, convention: { ...DEMO, enforcement } as never }, async () => null);
      expect(result.summary.campaign).toMatchObject({ names: 6, follows: 0, fix: 6 });
      for (const row of result.rows) {
        expect(row.verdict).toBe("fix");
        expect(row.problems).toEqual([expect.stringMatching(/holds no separator " \| ", where the template has 7 parts and 6 required$/)]);
        expect(row.suggestion).toMatchObject({ name: "META | TBD | TBD | TBD | TBD | TBD | TBD", state: "needs_person", missing: ["client", "phase", "buying", "goal", "market", "month"] });
      }
    }
  });

  it("still passes the names that follow it: several markets, a list, the platform left out", async () => {
    const follows = ["META | ACME | BF | AUC | CONV | UK-DE-AE | 202612", "META | ACME | BF | AUC | CONV | UK+DE | 202612", "ACME | XMAS | AUC | REACH | FR | 202612"];
    const fix = { "META | ACME | BF | UK | 202612": /it has 5 parts, where the template requires 6 of its 7/, "META | ACME | BF | AUC | CONV | UK | 202612 | extra": /it has 8 parts, where the template has 7/, "META | ACME | Black Friday | AUC | CONV | UK | 202612": /"Black Friday" holds a blank/ };
    const call = fakeCall([...follows, ...Object.keys(fix)].map((name, i) => campaign(`c${i}`, name, 10)));
    const result = await checkNames(call, { ...ARGS, convention: DEMO as never }, async () => null);
    for (const name of follows) expect(result.rows.find((r) => r.name === name), name).toMatchObject({ verdict: "follows" });
    for (const [name, problem] of Object.entries(fix)) expect(result.rows.find((r) => r.name === name)!.problems!.join(" "), name).toMatch(problem);
  });

  it("proposes the client the account's following names carry, or the one its saved profile names", async () => {
    const call = fakeCall([campaign("c1", "META | ACME | BF | AUC | CONV | UK | 202611", 50), campaign("c2", "RET_ASC_WEB&APP_Winter-Sale", 40)]);
    const peers = await checkNames(call, { ...ARGS, convention: DEMO as never }, async () => null);
    expect(peers.rows.find((r) => r.id === "c2")!.suggestion).toMatchObject({ name: "META | ACME | TBD | TBD | TBD | TBD | TBD", state: "needs_person", unplaced: ["RET", "ASC", "WEB&APP", "Winter-Sale"] });
    const alone = fakeCall([campaign("c2", "RET_ASC_WEB&APP_Winter-Sale", 40)]);
    const naming = namingSchema.parse(DEMO);
    expect((await checkNames(alone, ARGS, async () => ({ clientKey: "ACME", naming }))).rows[0].suggestion!.name).toBe("META | ACME | TBD | TBD | TBD | TBD | TBD");
    expect((await checkNames(alone, ARGS, async () => ({ clientKey: "long-client-name-x", naming }))).rows[0].suggestion!.name).toBe("META | TBD | TBD | TBD | TBD | TBD | TBD");
  });

  it("reads a free name that keeps a spaced separator inside it", async () => {
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name !== "meta_get_insights" || args.level !== "adset") return { data: [] };
      return { data: [{ adset_id: "s1", adset_name: "Broad_FR | Advantage+", campaign_id: "c1", campaign_name: "x", spend: "5" }, { adset_id: "s2", adset_name: "Broad FR", campaign_id: "c1", campaign_name: "x", spend: "5" }] };
    });
    const result = await checkNames(call, { ...ARGS, levels: ["adset"], convention: DEMO as never }, async () => null);
    expect(result.rows.map((r) => [r.name, r.verdict])).toEqual([["Broad FR", "fix"], ["Broad_FR | Advantage+", "follows"]]);
  });
});

describe("check_campaign_names in the catalogues", () => {
  it("is a read-only, titled, discoverable gateway tool, not listed on /mcp", () => {
    const tool = gatewayCatalogue().find((t) => t.name === NAMES_TOOL)!;
    expect(tool).toBeDefined();
    expect(tool.write).toBe(false);
    expect(tool.title).toBe("Check campaign names");
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(ALWAYS.some((t) => t.name === NAMES_TOOL)).toBe(false);
  });

  it("is open on every plan, and has its directory description", () => {
    expect(featureFor(NAMES_TOOL)).toBeNull();
    for (const plan of ["free", "starter", "pro", "team", "enterprise"] as const) expect(toolAllowed(NAMES_TOOL, plan)).toBe(true);
    expect(DIRECTORY_DESCRIPTIONS[NAMES_TOOL]).toMatch(/^Checks the names/);
  });
});

describe("check_campaign_names through the gateway", () => {
  const account = { orgId: "00000000-0000-4000-8000-000000000001", clerkUserId: "user_x", plan: "team" as const, orgCreatedAt: "2026-01-01T00:00:00.000Z", dev: true };
  it("checks its arguments, and refuses without a convention when no database holds one", async () => {
    const { callTool } = await import("../src/gateway");
    const bad = await callTool(NAMES_TOOL, { ...ARGS, platform: "search_console" }, account, null, {} as never);
    expect(JSON.stringify(bad.content)).toContain("Invalid naming check request");
    for (const [name, args] of [[NAMES_TOOL, ARGS], ["run_tool", { name: NAMES_TOOL, arguments: ARGS }]] as const) {
      const none = await callTool(name, args as Record<string, unknown>, account, null, {} as never);
      expect(none.isError).toBe(true);
      expect(JSON.stringify(none.content)).toContain("No naming convention is saved");
    }
  });
});
