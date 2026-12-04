import { describe, expect, it, vi } from "vitest";
import { entityStatuses, minorFactor, normalizeStatus, tiktokRowStatus } from "../src/entity-status";
import { accountEntities } from "../src/entity-drilldown";

describe("running state of campaigns, ad sets and ads", () => {
  it("reads each platform's vocabulary as one state", () => {
    expect(normalizeStatus("ACTIVE")).toBe("active");
    expect(normalizeStatus("ENABLED")).toBe("active");
    expect(normalizeStatus("ENABLE")).toBe("active");
    expect(normalizeStatus("CAMPAIGN_PAUSED")).toBe("paused");
    expect(normalizeStatus("DISABLE")).toBe("paused");
    expect(normalizeStatus("REMOVED")).toBe("archived");
    expect(normalizeStatus("PENDING_REVIEW")).toBe("pending");
    expect(normalizeStatus("DISAPPROVED")).toBe("issue");
    expect(normalizeStatus("")).toBeNull();
  });

  it("reads Meta's effective status, which says when a parent pauses the row", async () => {
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe("meta_get_adsets");
      expect(args).toMatchObject({ adAccountId: "act_1", campaignId: "c1", limit: 500, compact: true });
      return { data: [{ id: "s1", status: "ACTIVE", effective_status: "CAMPAIGN_PAUSED" }, { id: "s2", effective_status: "ACTIVE" }] };
    });
    const states = await entityStatuses(call, "meta_ads", "act_1", "adset", ["s1", "s2"], { campaignIds: ["c1"] });
    expect(states.get("s1")).toEqual({ status: "paused", raw: "CAMPAIGN_PAUSED", budget: null });
    expect(states.get("s2")?.status).toBe("active");
  });

  it("brings each Meta ad's thumbnail from the same read, only from a host the cockpit may load", async () => {
    const call = vi.fn(async (name: string) => {
      expect(name).toBe("meta_get_ads");
      return { data: [
        { id: "a1", effective_status: "ACTIVE", creative: { id: "cr1", thumbnail_url: "https://scontent.xx.fbcdn.net/v/t45/a1.jpg" } },
        { id: "a2", effective_status: "PAUSED", creative: { id: "cr2", thumbnail_url: "https://evil.example.com/a2.jpg" } },
        { id: "a3", effective_status: "ACTIVE" },
      ] };
    });
    const states = await entityStatuses(call, "meta_ads", "act_1", "ad", ["a1", "a2", "a3"], { adsetIds: ["s1"] });
    expect(call).toHaveBeenCalledTimes(1);
    expect(states.get("a1")).toEqual({ status: "active", raw: "ACTIVE", thumbnail: "https://scontent.xx.fbcdn.net/v/t45/a1.jpg" });
    expect(states.get("a2")).toEqual({ status: "paused", raw: "PAUSED", thumbnail: null });
    expect(states.get("a3")).toEqual({ status: "active", raw: "ACTIVE" });
  });

  it("reads Meta ad sets compact, with their budget in the account currency, or their campaign's when they have none", async () => {
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "meta_get_adsets") {
        expect(args).toMatchObject({ adAccountId: "act_1", limit: 500, compact: true });
        return { data: [
          { id: "s1", effective_status: "ACTIVE", campaign_id: "c1", daily_budget: "394000" },
          { id: "s2", effective_status: "ACTIVE", campaign_id: "c2" },
          { id: "s3", effective_status: "PAUSED", campaign_id: "c1", lifetime_budget: "50000" },
        ] };
      }
      expect(name).toBe("meta_get_campaigns");
      return { data: [{ id: "c1" }, { id: "c2", daily_budget: "175000" }] };
    });
    const states = await entityStatuses(call, "meta_ads", "act_1", "adset", ["s1", "s2", "s3"], {}, { currency: "EUR" });
    expect(states.get("s1")).toMatchObject({ status: "active", budget: { amount: 3940, period: "daily", from: "self" } });
    expect(states.get("s2")?.budget).toEqual({ amount: 1750, period: "daily", from: "campaign" });
    expect(states.get("s3")?.budget).toEqual({ amount: 500, period: "lifetime", from: "self" });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("reads Meta's minor units by currency: cents for euros, whole yen", () => {
    expect(minorFactor("EUR")).toBe(100);
    expect(minorFactor("JPY")).toBe(1);
    expect(minorFactor(null)).toBe(100);
  });

  it("does not read campaign budgets when every Meta ad set has its own", async () => {
    const call = vi.fn(async () => ({ data: [{ id: "s1", effective_status: "ACTIVE", campaign_id: "c1", daily_budget: "600" }] }));
    const states = await entityStatuses(call, "meta_ads", "act_1", "adset", ["s1"], {}, { currency: "USD" });
    expect(states.get("s1")?.budget).toEqual({ amount: 6, period: "daily", from: "self" });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("reads a TikTok ad group reported as no limit as running on its campaign's budget, when the campaign has one", async () => {
    const call = vi.fn(async (name: string) => name === "tiktok_get_adgroups"
      ? { data: { list: [
        { adgroup_id: "201", campaign_id: "101", operation_status: "ENABLE", budget: 0, budget_mode: "BUDGET_MODE_INFINITE" },
        { adgroup_id: "202", campaign_id: "102", operation_status: "ENABLE", budget: 0, budget_mode: "BUDGET_MODE_INFINITE" },
      ] } }
      : { data: { list: [{ campaign_id: "101", budget: 300, budget_mode: "BUDGET_MODE_DAY" }, { campaign_id: "102", budget: 0, budget_mode: "BUDGET_MODE_INFINITE" }] } });
    const states = await entityStatuses(call, "tiktok_ads", "7001", "adset", ["201", "202"]);
    expect(states.get("201")?.budget).toEqual({ amount: 300, period: "daily", from: "campaign" });
    expect(states.get("202")?.budget).toEqual({ amount: 0, period: "unlimited", from: "self" });
  });

  it("reads TikTok ad group budgets by ID, 100 at a time, and Google campaign budgets with their shared flag", async () => {
    const tiktok = vi.fn(async (_name: string, args: Record<string, unknown>) => ({ data: { list: (args.adgroupIds as string[]).map((id, i) => ({ adgroup_id: id, operation_status: "ENABLE", budget: i === 0 ? 120 : 0, budget_mode: i === 0 ? "BUDGET_MODE_DAY" : "BUDGET_MODE_INFINITE" })) } }));
    const ids = Array.from({ length: 150 }, (_, i) => String(1000 + i));
    const t = await entityStatuses(tiktok, "tiktok_ads", "7001", "adset", ids);
    expect(tiktok).toHaveBeenCalledTimes(2);
    expect(t.get("1000")?.budget).toEqual({ amount: 120, period: "daily", from: "self" });
    expect(t.get("1001")?.budget).toEqual({ amount: 0, period: "unlimited", from: "self" });
    const google = vi.fn(async () => ({ data: [
      { campaign: { id: "11", status: "ENABLED" }, campaignBudget: { amountMicros: "250000000", explicitlyShared: false, period: "DAILY" } },
      { campaign: { id: "12", status: "ENABLED" }, campaignBudget: { amountMicros: "90000000", explicitlyShared: true, period: "DAILY" } },
    ] }));
    const g = await entityStatuses(google, "google_ads", "123", "campaign", ["11", "12"]);
    expect(g.get("11")?.budget).toEqual({ amount: 250, period: "daily", from: "self", shared: false });
    expect(g.get("12")?.budget).toMatchObject({ amount: 90, shared: true });
  });

  it("asks Google for the states by id, ad groups and asset groups alike", async () => {
    const call = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      const q = String(args.query);
      if (q.includes("FROM ad_group ")) return { data: [{ adGroup: { id: "11", status: "PAUSED" } }] };
      if (q.includes("FROM asset_group")) return { data: [{ assetGroup: { id: "22", status: "ENABLED" } }] };
      return { data: [] };
    });
    const states = await entityStatuses(call, "google_ads", "123", "adset", ["11", "22", "bad id"]);
    expect(states.get("11")?.status).toBe("paused");
    expect(states.get("22")?.status).toBe("active");
    const ads = await entityStatuses(vi.fn(async () => ({ data: [{ adGroupAd: { ad: { id: "5" }, status: "ENABLED" } }] })), "google_ads", "123", "ad", ["5"]);
    expect(ads.get("5")?.status).toBe("active");
  });

  it("takes TikTok's state from the row, and never fails the figures when a lookup fails", async () => {
    expect(tiktokRowStatus({ adgroup_operation_status: "DISABLE" }, "adset")).toEqual({ status: "paused", raw: "DISABLE" });
    expect(await entityStatuses(vi.fn(async () => { throw new Error("rate limit"); }), "meta_ads", "act_1", "ad", ["a1"])).toEqual(new Map());
  });

  it("puts the state on each drill-down row", async () => {
    const call = vi.fn(async (name: string) => {
      if (name === "meta_get_insights") return { data: [{ adset_id: "s1", adset_name: "Broad", campaign_id: "c1", spend: 10, impressions: 100 }] };
      if (name === "meta_get_adsets") return { data: [{ id: "s1", effective_status: "PAUSED" }] };
      return {};
    });
    const result = await accountEntities(call, { platform: "meta_ads", account_id: "act_1", level: "adset", since: "2026-09-25", until: "2026-10-01", previous: null });
    expect((result as any).rows[0]).toMatchObject({ id: "s1", status: "paused", statusRaw: "PAUSED" });
  });
});
