import { describe, expect, it, vi } from "vitest";
import { changeCampaigns, MAX_ITEMS } from "../src/campaign-actions";
import type { BoundAccount } from "../src/types";

const env = { TOKEN_ENCRYPTION_KEY: "e".repeat(64), APP_BASE_URL: "https://app.example.com" } as any;
const account: BoundAccount = {
  orgId: "11111111-1111-4111-8111-111111111111", userId: "22222222-2222-4222-8222-222222222222", clerkUserId: "clerk_1",
  plan: "team", orgCreatedAt: "2026-01-01", dev: false, workspaces: [{ id: "11111111-1111-4111-8111-111111111111", name: "Maison Arlo", permission: "write" }],
};
const ws = account.workspaces![0].id;

function platform() {
  return vi.fn(async (tool: string, args: Record<string, unknown>) => {
    if (tool === "meta_get_adsets") return { data: [
      { id: "s1", effective_status: "ACTIVE", campaign_id: "c1", daily_budget: "394000" },
      { id: "s2", effective_status: "ACTIVE", campaign_id: "c1", daily_budget: "131500" },
      { id: "s3", effective_status: "ACTIVE", campaign_id: "c2", daily_budget: "175000" },
    ] };
    if (tool === "meta_get_ads") return { data: [
      { id: "a1", effective_status: "ACTIVE" }, { id: "a2", effective_status: "ACTIVE" }, { id: "a3", effective_status: "PAUSED" },
    ] };
    if (tool === "tiktok_get_adgroups") return { data: { list: [{ adgroup_id: "201", operation_status: "DISABLE", budget: 50, budget_mode: "BUDGET_MODE_DAY" }] } };
    if (tool === "meta_update_adset_budget" && args.adSetId === "s3") return { isError: true, error: "Budget below the minimum for this ad set." };
    return { success: true };
  });
}

const sheet = {
  workspace_id: ws,
  changes: [
    { platform: "meta_ads", account_id: "act_1", level: "adset", ids: ["s1"], names: { s1: "PROSP_DPA" }, action: "set_daily_budget", daily_budget: 4100, currency: "EUR" },
    { platform: "meta_ads", account_id: "act_1", level: "adset", ids: ["s2"], names: { s2: "RTG_DPA" }, action: "set_daily_budget", daily_budget: 1350, currency: "EUR" },
    { platform: "meta_ads", account_id: "act_1", level: "adset", ids: ["s3"], names: { s3: "ASC" }, action: "set_daily_budget", daily_budget: 1750, currency: "EUR" },
    { platform: "meta_ads", account_id: "act_1", level: "ad", ids: ["a1", "a2", "a3"], names: { a3: "Collection, lamps" }, action: "pause" },
    { platform: "tiktok_ads", account_id: "7001", level: "adset", ids: ["201"], action: "activate" },
  ],
};

describe("several changes in one preview and one confirmation", () => {
  it("previews every change with its current value, the totals and the largest increase, and changes nothing", async () => {
    const call = platform();
    const { preview } = await changeCampaigns(sheet, { env, account, call, writes: true }) as any;
    expect(preview).toMatchObject({ preview: true, batch: true, count: 7 });
    expect(preview.changes).toHaveLength(5);
    expect(preview.changes[0].items[0]).toMatchObject({ id: "s1", name: "PROSP_DPA", before: { dailyBudget: 3940 }, after: { dailyBudget: 4100 } });
    expect(preview.changes[3].items.map((i: any) => i.before)).toEqual([{ status: "active" }, { status: "active" }, { status: "paused" }]);
    expect(preview.changes[4]).toMatchObject({ platformLabel: "TikTok", items: [{ id: "201", before: { status: "paused" }, after: { status: "active" } }] });
    expect(preview.dailyTotals).toEqual([{ currency: "EUR", before: 7005, after: 7200 }]);
    expect(preview.largestIncrease).toEqual({ id: "s1", name: "PROSP_DPA", percent: 4.1 });
    expect(preview.warnings.join(" ")).toContain("Already paused: Collection, lamps.");
    expect(preview.warnings.join(" ")).toContain("Reactivating starts delivery");
    expect(typeof preview.confirmToken).toBe("string");
    expect(call.mock.calls.some(([tool]) => /update/.test(tool))).toBe(false);
  });

  it("applies all of it with the one token, passes the reason to each write, and reports a refusal without stopping the others", async () => {
    const call = platform();
    const { preview } = await changeCampaigns(sheet, { env, account, call, writes: true }) as any;
    const { applied } = await changeCampaigns({ ...sheet, reason: "Shift budget to prospecting before Black Friday", confirm_token: preview.confirmToken }, { env, account, call, writes: true }) as any;
    expect(applied).toMatchObject({ applied: true, batch: true, count: 7, ok: 6 });
    expect(applied.changes[2].results).toEqual([{ id: "s3", ok: false, error: "Budget below the minimum for this ad set." }]);
    expect(call).toHaveBeenCalledWith("meta_update_adset_budget", { adSetId: "s1", adAccountId: "act_1", currency: "EUR", dailyBudget: 4100, confirm: true, reason: "Shift budget to prospecting before Black Friday" });
    expect(call).toHaveBeenCalledWith("meta_update_ad_status", { adId: "a2", adAccountId: "act_1", status: "PAUSED", confirm: true, reason: "Shift budget to prospecting before Black Friday" });
    expect(call).toHaveBeenCalledWith("tiktok_update_adgroup_status", { advertiserId: "7001", adGroupId: "201", status: "ENABLE", confirm: true, reason: "Shift budget to prospecting before Black Friday" });
  });

  it("refuses a token for other changes, and an apply after the changes moved", async () => {
    const call = platform();
    const { preview } = await changeCampaigns(sheet, { env, account, call, writes: true }) as any;
    const edited = { ...sheet, changes: sheet.changes.map((c, i) => i === 0 ? { ...c, daily_budget: 9000 } : c) };
    expect(await changeCampaigns({ ...edited, confirm_token: preview.confirmToken }, { env, account, call, writes: true })).toMatchObject({ error: expect.stringContaining("expired or changed") });
    expect(call.mock.calls.some(([tool]) => /update/.test(tool))).toBe(false);
  });

  it("refuses an item in two changes, too many items, a change that does not fit, and a read-only plan, before any write", async () => {
    const call = platform();
    const twice = { workspace_id: ws, changes: [sheet.changes[0], { ...sheet.changes[0], action: "pause", daily_budget: undefined }] };
    expect(await changeCampaigns(twice, { env, account, call, writes: true })).toMatchObject({ error: expect.stringContaining("PROSP_DPA is in changes 1 and 2") });
    const many = { workspace_id: ws, changes: Array.from({ length: 6 }, (_, i) => ({ platform: "meta_ads", account_id: "act_1", level: "ad", ids: Array.from({ length: 20 }, (_, j) => `x${i}_${j}`), action: "pause" })) };
    expect(await changeCampaigns(many, { env, account, call, writes: true })).toMatchObject({ error: expect.stringContaining(`At most ${MAX_ITEMS} items`) });
    const misfit = { workspace_id: ws, changes: [sheet.changes[3], { platform: "meta_ads", account_id: "act_1", level: "ad", ids: ["a9"], action: "set_daily_budget", daily_budget: 10, currency: "EUR" }] };
    expect(await changeCampaigns(misfit, { env, account, call, writes: true })).toMatchObject({ error: expect.stringMatching(/^Change 2 \(Meta, set daily budget\): An ad has no budget/) });
    expect(await changeCampaigns(sheet, { env, account, call, writes: false })).toMatchObject({ error: expect.stringContaining("cannot change campaigns") });
    expect(call.mock.calls.some(([tool]) => /update/.test(tool))).toBe(false);
  });

  it("keeps a single change as it was, with the reason given at the confirmation only", async () => {
    const call = platform();
    const one = { workspace_id: ws, platform: "meta_ads", account_id: "act_1", level: "ad", ids: ["a1"], action: "pause" };
    const { preview } = await changeCampaigns(one, { env, account, call, writes: true }) as any;
    expect(call).not.toHaveBeenCalled();
    expect(preview.items[0].before).toBeNull();
    expect(preview.batch).toBeUndefined();
    const { applied } = await changeCampaigns({ ...one, reason: "Fatigued creative", confirm_token: preview.confirmToken }, { env, account, call, writes: true }) as any;
    expect(applied.results).toEqual([{ id: "a1", ok: true, error: null }]);
    expect(call).toHaveBeenCalledWith("meta_update_ad_status", { adId: "a1", adAccountId: "act_1", status: "PAUSED", confirm: true, reason: "Fatigued creative" });
  });
});
