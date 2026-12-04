import { describe, expect, it, vi } from "vitest";
import { changeCampaigns, oneChangeTool, renamePlan, type NamingLookup } from "../src/campaign-actions";
import { namingSchema } from "../src/media-plan/document";
import type { BoundAccount } from "../src/types";

const env = { TOKEN_ENCRYPTION_KEY: "e".repeat(64), APP_BASE_URL: "https://app.example.com" } as any;
const account: BoundAccount = {
  orgId: "11111111-1111-4111-8111-111111111111", userId: "22222222-2222-4222-8222-222222222222", clerkUserId: "clerk_1",
  plan: "team", orgCreatedAt: "2026-01-01", dev: false, workspaces: [{ id: "11111111-1111-4111-8111-111111111111", name: "Arlo Home", permission: "write" }],
};

const CONVENTION = {
  campaign: "{market}_{platformCode}_{objectiveCode}_{universe}_{megafamily}_{free}",
  adSet: "{market}_{audienceCode}_{free}", ad: "{creativeCode}_{free}",
  separator: "_", case: "keep", asciiOnly: false, enforcement: "warn",
  codes: { platform: { meta_ads: "META", tiktok_ads: "TT" }, objective: { traffic: "Cons", sales: "Perf" } },
  fields: {
    universe: { values: ["Clothing", "Home"] },
    megafamily: { dependsOn: "universe", valuesBy: { Clothing: ["Ready-To-Wear", "Shoes"], Home: ["Linen"] }, aliases: { ReadyToWear: "Ready-To-Wear" } },
    free: { keepSeparator: true, optional: true },
  },
};
const lookup = (enforcement: "warn" | "block" = "warn"): NamingLookup =>
  vi.fn(async () => ({ clientKey: "arlo", naming: namingSchema.parse({ ...CONVENTION, enforcement }) }));

const rename = {
  platform: "meta_ads", account_id: "act_1", level: "campaign", action: "rename",
  ids: ["c1", "c2", "c3"],
  names: { c1: "Promo Xmas FR", c2: "FR_META_Perf_Clothing_ReadyToWear", c3: "FR_META_Perf_Home_Linen" },
  new_names: { c1: "FR_META_Perf_Clothing_Shoes_Xmas", c2: "FR_META_Perf_Clothing_ReadyToWear", c3: "FR_META_Perf_Home_Linen" },
};
const writes = () => vi.fn(async () => ({ success: true }));

describe("renaming campaigns, ad sets and ads in one preview", () => {
  it("previews each name before and after with its verdict against the convention, and writes nothing", async () => {
    const call = writes(), naming = lookup();
    const { preview } = await changeCampaigns(rename, { env, account, call, writes: true, naming }) as any;
    expect(naming).toHaveBeenCalledWith("meta_ads", "act_1");
    expect(preview).toMatchObject({ preview: true, action: "rename", level: "campaign", convention: { clientKey: "arlo", enforcement: "warn" } });
    expect(preview.items).toEqual([
      { id: "c1", name: "Promo Xmas FR", before: { name: "Promo Xmas FR" }, after: { name: "FR_META_Perf_Clothing_Shoes_Xmas" }, naming: { verdict: "follows" } },
      { id: "c2", name: "FR_META_Perf_Clothing_ReadyToWear", before: { name: "FR_META_Perf_Clothing_ReadyToWear" }, after: { name: "FR_META_Perf_Clothing_Ready-To-Wear" },
        naming: { verdict: "rewrite", asked: "FR_META_Perf_Clothing_ReadyToWear" } },
      { id: "c3", name: "FR_META_Perf_Home_Linen", before: { name: "FR_META_Perf_Home_Linen" }, after: { name: "FR_META_Perf_Home_Linen" }, naming: { verdict: "follows" } },
    ]);
    const notes = preview.warnings.join(" ");
    expect(notes).toContain("FR_META_Perf_Clothing_ReadyToWear → FR_META_Perf_Clothing_Ready-To-Wear");
    expect(notes).toContain("Already named so: FR_META_Perf_Home_Linen.");
    expect(notes).toContain("delivery, budgets and results are untouched");
    expect(typeof preview.confirmToken).toBe("string");
    expect(call).not.toHaveBeenCalled();
  });

  it("applies the previewed names through each platform's own rename tool, with the token and the reason", async () => {
    const call = writes(), naming = lookup();
    const { preview } = await changeCampaigns(rename, { env, account, call, writes: true, naming }) as any;
    const { applied } = await changeCampaigns({ ...rename, confirm_token: preview.confirmToken, reason: "Naming audit, November" }, { env, account, call, writes: true, naming }) as any;
    expect(applied).toMatchObject({ applied: true, action: "rename", results: [{ id: "c1", ok: true }, { id: "c2", ok: true }, { id: "c3", ok: true }] });
    expect(applied.names).toEqual({ c1: "FR_META_Perf_Clothing_Shoes_Xmas", c2: "FR_META_Perf_Clothing_Ready-To-Wear", c3: "FR_META_Perf_Home_Linen" });
    expect(call.mock.calls.map(([tool, args]) => [tool, args])).toEqual([
      ["meta_rename_campaign", { adAccountId: "act_1", campaignId: "c1", name: "FR_META_Perf_Clothing_Shoes_Xmas", confirm: true, reason: "Naming audit, November" }],
      ["meta_rename_campaign", { adAccountId: "act_1", campaignId: "c2", name: "FR_META_Perf_Clothing_Ready-To-Wear", confirm: true, reason: "Naming audit, November" }],
      ["meta_rename_campaign", { adAccountId: "act_1", campaignId: "c3", name: "FR_META_Perf_Home_Linen", confirm: true, reason: "Naming audit, November" }],
    ]);
  });

  it("warns about a name outside the convention, and refuses it when the convention blocks such names", async () => {
    const outside = { ...rename, ids: ["c1"], names: { c1: "Promo Xmas FR" }, new_names: { c1: "Promo Xmas 2026" } };
    const { preview } = await changeCampaigns(outside, { env, account, call: writes(), writes: true, naming: lookup("warn") }) as any;
    expect(preview.items[0].naming.verdict).toBe("fix");
    expect(preview.items[0].naming.problems.length).toBeGreaterThan(0);
    expect(preview.warnings.join(" ")).toContain("does not follow the client's naming convention (warn only): Promo Xmas 2026.");
    const blocked = await changeCampaigns(outside, { env, account, call: writes(), writes: true, naming: lookup("block") }) as any;
    expect(blocked.error).toMatch(/do not follow the naming convention saved for client arlo, which blocks such names: Promo Xmas 2026/);
    expect(blocked.error).toMatch(/Nothing was changed\.$/);
  });

  it("says so when no convention is saved, and refuses when several apply", async () => {
    const { preview } = await changeCampaigns(rename, { env, account, call: writes(), writes: true, naming: async () => null }) as any;
    expect(preview.items[0]).not.toHaveProperty("naming");
    expect(preview.convention).toBeNull();
    expect(preview.warnings.join(" ")).toContain("No naming convention is saved for this account");
    const several = await changeCampaigns(rename, { env, account, call: writes(), writes: true,
      naming: async () => { throw new Error("Several client naming conventions apply to meta_ads account act_1 (a, b): list the account in only one of them with save_launcher_client_settings. Nothing was prepared."); } }) as any;
    expect(several.error).toMatch(/Several client naming conventions apply.*Nothing was changed\.$/);
  });

  it("needs a new name for every ID and only for them, and refuses a level the platform cannot rename", async () => {
    const missing = await changeCampaigns({ ...rename, new_names: { c1: "A_B" } }, { env, account, call: writes(), writes: true }) as any;
    expect(missing.error).toMatch(/Give the new name of every item: FR_META_Perf_Clothing_ReadyToWear, FR_META_Perf_Home_Linen have none/);
    const extra = await changeCampaigns({ ...rename, ids: ["c1"], new_names: { c1: "A", c9: "B" } }, { env, account, call: writes(), writes: true }) as any;
    expect(extra.error).toMatch(/not in ids \(c9\)/);
    const googleAd = await changeCampaigns({ platform: "google_ads", account_id: "123", level: "ad", action: "rename", ids: ["9"], new_names: { "9": "x" } }, { env, account, call: writes(), writes: true }) as any;
    expect(googleAd.error).toMatch(/Google Ads ads cannot be renamed: Ad\.name is immutable/);
  });

  it("knows each platform's rename tool and the arguments it takes", () => {
    const plan = (platform: string, level: "campaign" | "adset" | "ad") => renamePlan({ platform, account_id: "A", level, action: "rename", ids: ["1"] } as any, "1", "N");
    expect(plan("tiktok_ads", "adset")).toEqual({ tool: "tiktok_rename_adgroup", args: { advertiserId: "A", entityId: "1", name: "N" } });
    expect(plan("google_ads", "adset")).toEqual({ tool: "google_ads_rename_adgroup", args: { customerId: "A", adGroupId: "1", name: "N" } });
    expect(plan("pinterest_ads", "ad")).toEqual({ tool: "pinterest_rename_ad", args: { adAccountId: "A", adId: "1", name: "N" } });
    expect(plan("snapchat_ads", "adset")).toEqual({ tool: "snapchat_rename_adsquad", args: { adAccountId: "A", adSquadId: "1", name: "N" } });
    expect(plan("linkedin_ads", "campaign")).toEqual({ tool: "linkedin_rename_campaign_group", args: { adAccountId: "A", campaignGroupId: "1", name: "N" } });
    expect(plan("reddit_ads", "ad")).toEqual({ tool: "reddit_rename_ad", args: { adAccountId: "A", adId: "1", name: "N" } });
    expect(plan("x_ads", "adset")).toEqual({ tool: "x_ads_rename_line_item", args: { account_id: "A", line_item_id: "1", name: "N" } });
    expect(plan("apple_ads", "campaign")).toEqual({ tool: "apple_ads_rename_campaign", args: { adAccountId: "A", campaignId: "1", name: "N" } });
    expect(plan("openai_ads", "adset")).toEqual({ tool: "openai_ads_rename_ad_group", args: { adAccountId: "A", adGroupId: "1", name: "N" } });
    expect(plan("x_ads", "ad")).toMatch(/promoted posts cannot be renamed/);
    expect(plan("bing_ads", "ad")).toMatch(/No Microsoft Advertising ad type has a name field/);
  });

  it("takes what Microsoft and Amazon need besides the ID, and says what is missing", () => {
    const plan = (platform: string, level: "campaign" | "adset", details?: Record<string, string>) =>
      renamePlan({ platform, account_id: "A", level, action: "rename", ids: ["9"] } as any, "9", "N", details);
    expect(plan("bing_ads", "campaign")).toMatch(/needs campaignType for 9, in rename_details/);
    expect(plan("bing_ads", "campaign", { campaignType: "Search" })).toEqual({ tool: "bing_rename_campaign", args: { accountId: "A", campaignType: "Search", campaignId: "9", name: "N" } });
    expect(plan("bing_ads", "adset", { campaignType: "Search" })).toMatch(/needs campaignId for 9/);
    expect(plan("bing_ads", "adset", { campaignType: "Search", campaignId: "3" })).toEqual({ tool: "bing_rename_ad_group", args: { accountId: "A", campaignId: "3", campaignType: "Search", adGroupId: "9", name: "N" } });
    expect(plan("amazon_ads", "campaign", { adProduct: "SP" })).toEqual({ tool: "amazon_ads_rename_campaign", args: { accountId: "A", adProduct: "SP", campaignId: "9", name: "N" } });
  });

  it("renames on every source, but pauses and budgets only where they are planned", async () => {
    const call = writes();
    const reddit = { platform: "reddit_ads", account_id: "t2_1", level: "adset", action: "rename", ids: ["g1"], names: { g1: "old" }, new_names: { g1: "FR_new" } };
    const { preview } = await changeCampaigns(reddit, { env, account, call, writes: true, naming: async () => null }) as any;
    expect(preview.items[0]).toMatchObject({ before: { name: "old" }, after: { name: "FR_new" } });
    const { applied } = await changeCampaigns({ ...reddit, confirm_token: preview.confirmToken }, { env, account, call, writes: true, naming: async () => null }) as any;
    expect(applied.results).toEqual([{ id: "g1", ok: true, error: null }]);
    expect(call).toHaveBeenCalledWith("reddit_rename_ad_group", { adAccountId: "t2_1", adGroupId: "g1", name: "FR_new", confirm: true });
    const pause = await changeCampaigns({ platform: "reddit_ads", account_id: "t2_1", level: "campaign", action: "pause", ids: ["c1"] }, { env, account, call, writes: true }) as any;
    expect(pause.error).toMatch(/Pausing, reactivating and budgets of Reddit are not available here/);
  });

  it("renames inside a batch, beside other changes, under one token", async () => {
    const call = vi.fn(async (tool: string) => tool === "meta_get_ads" ? { data: [{ id: "a1", effective_status: "ACTIVE" }] } : { success: true });
    const batch = { changes: [
      { platform: "meta_ads", account_id: "act_1", level: "ad", ids: ["a1"], action: "pause" },
      { platform: "meta_ads", account_id: "act_1", level: "campaign", ids: ["c1"], names: { c1: "Promo Xmas FR" }, action: "rename", new_names: { c1: "FR_META_Perf_Home_Linen_Xmas" } },
    ] };
    const { preview } = await changeCampaigns(batch, { env, account, call, writes: true, naming: lookup() }) as any;
    expect(preview.changes[1].items[0]).toMatchObject({ before: { name: "Promo Xmas FR" }, after: { name: "FR_META_Perf_Home_Linen_Xmas" }, naming: { verdict: "follows" } });
    const { applied } = await changeCampaigns({ ...batch, confirm_token: preview.confirmToken }, { env, account, call, writes: true, naming: lookup() }) as any;
    expect(applied.ok).toBe(2);
    expect(call.mock.calls.map(([tool]) => tool)).toContain("meta_rename_campaign");
  });

  it("stays out of the one-change tool of Codex", () => {
    const tool = oneChangeTool({ name: "change_campaigns", inputSchema: { type: "object", properties: {
      action: { type: "string", enum: ["pause", "activate", "set_daily_budget", "rename"], description: "The change to make." },
      new_names: { type: "object" }, changes: { type: "array" }, reason: { type: "string" }, ids: { type: "array" },
    }, additionalProperties: false } });
    const props = (tool.inputSchema as any).properties;
    expect(props.action).toEqual({ type: "string", enum: ["pause", "activate", "set_daily_budget"], description: "The change to make." });
    expect(Object.keys(props)).toEqual(["action", "ids"]);
    const platforms = oneChangeTool({ name: "change_campaigns", inputSchema: { type: "object", properties: {
      platform: { type: "string", enum: ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "reddit_ads", "x_ads"], description: "Advertising platform." },
      rename_details: { type: "object" } } } });
    expect((platforms.inputSchema as any).properties).toEqual({ platform: { type: "string", enum: ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads"], description: "Advertising platform." } });
  });
});
