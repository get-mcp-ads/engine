import { describe, expect, it, vi } from "vitest";
import { decryptToken as webDecrypt } from "@get-mcp-ads/db/crypto";
import { changeWorkspace, connectLink, disconnectSource, inviteTeammate, selectAccounts } from "../src/plugin-account";
import { changeCampaigns, planFor } from "../src/campaign-actions";
import { forChatgptPlugin } from "../src/plugin-policy";
import { handoffLink } from "../src/handoff";
import { refuse } from "../src/errors";
import type { BoundAccount } from "../src/types";

const KEY = "e".repeat(64);
const env = { TOKEN_ENCRYPTION_KEY: KEY, APP_BASE_URL: "https://app.example.com" };
const account: BoundAccount = {
  orgId: "11111111-1111-4111-8111-111111111111", userId: "22222222-2222-4222-8222-222222222222", clerkUserId: "clerk_1",
  plan: "team", orgCreatedAt: "2026-01-01", dev: false, workspaces: [{ id: "11111111-1111-4111-8111-111111111111", name: "Acme", permission: "write" }],
};

describe("connecting a source from ChatGPT", () => {
  it("mints a short link the web app can open, for this person and platform only", async () => {
    const now = Date.now();
    const link = await connectLink(env, account, "meta_ads", undefined, now);
    expect(link.url.startsWith("https://app.example.com/chatgpt/go?t=")).toBe(true);
    expect(link.label).toBe("Meta");
    const claim = JSON.parse(webDecrypt(decodeURIComponent(link.url.split("t=")[1]), KEY));
    expect(claim).toMatchObject({ v: 1, purpose: "handoff", to: "connect", platform: "meta_ads", orgId: account.orgId, userId: account.userId });
    expect(claim.exp - now).toBe(10 * 60_000);
  });

  it("refuses without the shared key", async () => {
    await expect(connectLink({}, account, "meta_ads")).rejects.toThrow(/unavailable/);
  });
});

describe("dashboard links opened from an assistant", () => {
  it("pins the organisation and workspace before the media connections page", async () => {
    const link = await handoffLink(env, account, "/dashboard/exports?source=google_drive", "33333333-3333-4333-8333-333333333333");
    const claim = JSON.parse(webDecrypt(decodeURIComponent(link.split("t=")[1]), KEY));
    expect(claim).toMatchObject({ purpose: "handoff", to: "path", path: "/dashboard/exports?source=google_drive", workspaceId: "33333333-3333-4333-8333-333333333333", orgId: account.orgId, userId: account.userId });
  });

  it("falls back to the plain page for other paths or without the key", async () => {
    expect(await handoffLink(env, account, "/dashboard/plan")).toBe("https://app.example.com/dashboard/plan");
    expect(await handoffLink({ APP_BASE_URL: "https://app.example.com" }, account, "/launcher/connect")).toBe("https://app.example.com/launcher/connect");
  });
});

describe("choosing accounts from ChatGPT", () => {
  it("sends the exact selection, sealed for two minutes at most, to the web app's rules", async () => {
    const post = vi.fn(async (_url: string, init: RequestInit) => {
      const token = JSON.parse(String(init.body)).token;
      const claim = JSON.parse(webDecrypt(token, KEY));
      expect(claim).toMatchObject({ purpose: "select-accounts", platform: "meta_ads", accountIds: ["act_1", "act_2"], orgId: account.orgId, userId: account.userId });
      return Response.json({ ok: true });
    });
    expect(await selectAccounts(env, account, "meta_ads", ["act_1", "act_2", "act_1"], post)).toEqual({ ok: true });
    expect(post.mock.calls[0][0]).toBe("https://app.example.com/api/internal/plugin/accounts");
  });

  it("carries the workspace the new accounts belong to, only when one is chosen", async () => {
    const claims: Record<string, unknown>[] = [];
    const post = vi.fn(async (_url: string, init: RequestInit) => { claims.push(JSON.parse(webDecrypt(JSON.parse(String(init.body)).token, KEY))); return Response.json({ ok: true }); });
    const ws = "7c1e4a90-2b6f-4d18-9a35-0f8e6b21c4d7";
    expect(await selectAccounts(env, account, "meta_ads", ["act_1"], post, Date.now(), ws)).toEqual({ ok: true });
    expect(await selectAccounts(env, account, "meta_ads", ["act_1"], post)).toEqual({ ok: true });
    expect(claims[0].workspaceId).toBe(ws);
    expect("workspaceId" in claims[1]).toBe(false);
  });

  it("returns the web app's plain explanation when the plan's count is passed", async () => {
    const post = async () => Response.json({ ok: false, error: "Your current plan covers 4 ad accounts and this selection reaches 6. Untick 2 to continue." }, { status: 409 });
    expect(await selectAccounts(env, account, "meta_ads", ["a", "b"], post)).toEqual({ ok: false, error: expect.stringContaining("Untick 2") });
    const down = async () => { throw new Error("network"); };
    expect(await selectAccounts(env, account, "meta_ads", ["a"], down)).toMatchObject({ ok: false, error: expect.stringContaining("Nothing was changed") });
  });
});

describe("disconnecting a source from ChatGPT", () => {
  const login = "33333333-3333-4333-8333-333333333333";

  it("seals one login, or the whole platform, for the dashboard's Disconnect", async () => {
    const claims: Record<string, unknown>[] = [];
    const post = vi.fn(async (_url: string, init: RequestInit) => {
      claims.push(JSON.parse(webDecrypt(JSON.parse(String(init.body)).token, KEY)));
      return Response.json({ ok: true, removed: [{ connectionId: login, accounts: 3 }] });
    });
    expect(await disconnectSource(env, account, "google_ads", login, post)).toEqual({ ok: true, removed: [{ connection_id: login, accounts: 3 }] });
    expect(post.mock.calls[0][0]).toBe("https://app.example.com/api/internal/plugin/sources");
    expect(claims[0]).toMatchObject({ v: 1, purpose: "disconnect-source", platform: "google_ads", connectionId: login, orgId: account.orgId, userId: account.userId });
    await disconnectSource(env, account, "google_ads", undefined, post);
    expect(claims[1]).not.toHaveProperty("connectionId");
  });

  it("passes the plain refusal through, and never says nothing changed when the answer is lost", async () => {
    const refused = async () => Response.json({ ok: false, error: "Complete or cancel the pending purchase first." }, { status: 409 });
    expect(await disconnectSource(env, account, "meta_ads", login, refused)).toEqual({ ok: false, error: "Complete or cancel the pending purchase first." });
    const down = async () => { throw new Error("network"); };
    const lost = await disconnectSource(env, account, "meta_ads", login, down);
    expect(lost).toMatchObject({ ok: false, error: expect.stringContaining("Call get_sources") });
    expect(lost).not.toMatchObject({ error: expect.stringContaining("Nothing was removed") });
  });
});

describe("inviting a teammate from ChatGPT", () => {
  it("seals one invitation for the web app's team rules", async () => {
    const post = vi.fn(async (_url: string, init: RequestInit) => {
      const claim = JSON.parse(webDecrypt(JSON.parse(String(init.body)).token, KEY));
      expect(claim).toMatchObject({ purpose: "invite-member", invite: { email: "sam@acme.test", role: "member", permission: "write" } });
      return Response.json({ ok: true, email: "sam@acme.test", role: "member", emailed: true });
    });
    expect(await inviteTeammate(env, account, { email: "sam@acme.test", role: "member", permission: "write" }, post)).toEqual({ ok: true, email: "sam@acme.test", role: "member", emailed: true });
    expect(post.mock.calls[0][0]).toBe("https://app.example.com/api/internal/plugin/team");
  });

  it("passes the plain refusal through", async () => {
    const post = async () => Response.json({ ok: false, error: "This organisation has no free seat left in its current Get MCP Ads plan." }, { status: 409 });
    expect(await inviteTeammate(env, account, { email: "a@b.co", role: "admin" }, post)).toEqual({ ok: false, error: expect.stringContaining("no free seat") });
  });
});

describe("pausing or changing budgets from the cockpit", () => {
  const base = { workspace_id: account.workspaces![0].id, account_id: "act_1", ids: ["c1", "c2"], names: { c1: "Prospecting" } };

  it("maps each platform to its own write tool", () => {
    expect(planFor({ ...base, platform: "meta_ads", level: "campaign", action: "pause" }, "c1")).toEqual({ tool: "meta_update_campaign_status", args: { campaignId: "c1", adAccountId: "act_1", status: "PAUSED" } });
    expect(planFor({ ...base, platform: "meta_ads", level: "adset", action: "set_daily_budget", daily_budget: 80, currency: "USD" }, "s1")).toEqual({ tool: "meta_update_adset_budget", args: { adSetId: "s1", adAccountId: "act_1", currency: "USD", dailyBudget: 80 } });
    expect(planFor({ ...base, platform: "google_ads", level: "adset", action: "activate" }, "g1")).toEqual({ tool: "google_ads_update_adgroup_status", args: { customerId: "act_1", adGroupId: "g1", status: "ENABLED" } });
    expect(planFor({ ...base, platform: "google_ads", level: "campaign", action: "set_daily_budget", daily_budget: 10 }, "g1")).toContain("could not be read");
    expect(planFor({ ...base, platform: "google_ads", level: "campaign", action: "set_daily_budget", daily_budget: 10 }, "g1", { g1: { budgetId: "5", shared: false } })).toEqual({ tool: "google_ads_update_campaign_budget", args: { customerId: "act_1", budgetId: "5", dailyAmount: 10 } });
    expect(planFor({ ...base, platform: "tiktok_ads", level: "adset", action: "set_daily_budget", daily_budget: 50 }, "t1")).toEqual({ tool: "tiktok_update_adgroup_budget", args: { advertiserId: "act_1", adGroupId: "t1", budget: 50, budgetMode: "BUDGET_MODE_DAY" } });
    expect(planFor({ ...base, platform: "pinterest_ads", level: "campaign", action: "pause" }, "p1")).toEqual({ tool: "pinterest_update_campaign_status", args: { adAccountId: "act_1", campaignId: "p1", status: "PAUSED" } });
    expect(typeof planFor({ ...base, platform: "meta_ads", level: "campaign", action: "set_daily_budget", daily_budget: 80 }, "c1")).toBe("string");
    expect(planFor({ ...base, platform: "snapchat_ads", level: "adset", action: "pause" }, "s1")).toEqual({ tool: "snapchat_update_status", args: { adAccountId: "act_1", kind: "adsquad", entityId: "s1", status: "PAUSED" } });
    expect(planFor({ ...base, platform: "linkedin_ads", level: "campaign", action: "pause" }, "l1")).toEqual({ tool: "linkedin_update_entity", args: { adAccountId: "act_1", kind: "adCampaignGroups", entityId: "l1", fields: { status: "PAUSED" } } });
    expect(planFor({ ...base, platform: "linkedin_ads", level: "adset", action: "set_daily_budget", daily_budget: 25, currency: "eur" }, "l2")).toEqual({ tool: "linkedin_update_entity", args: { adAccountId: "act_1", kind: "adCampaigns", entityId: "l2", fields: { dailyBudget: { amount: "25.00", currencyCode: "EUR" } } } });
    expect(planFor({ ...base, platform: "linkedin_ads", level: "adset", action: "activate" }, "l2")).toEqual({ tool: "linkedin_update_entity", args: { adAccountId: "act_1", kind: "adCampaigns", entityId: "l2", fields: { status: "ACTIVE" } } });
    expect(planFor({ ...base, platform: "linkedin_ads", level: "ad", action: "activate" }, "l3")).toEqual({ tool: "linkedin_update_entity", args: { adAccountId: "act_1", kind: "creatives", entityId: "l3", fields: { intendedStatus: "ACTIVE" } } });
  });

  it("changes Google budgets through each campaign's own budget, and a shared one once, naming every campaign on it", async () => {
    const call = vi.fn(async (tool: string, args: Record<string, unknown>) => {
      if (tool !== "google_ads_run_gaql") return { ok: true };
      const q = String(args.query);
      if (q.includes("amount_micros")) return { data: [
        { campaign: { id: "11", status: "ENABLED" }, campaignBudget: { amountMicros: "20000000", explicitlyShared: false, period: "DAILY" } },
        { campaign: { id: "12", status: "ENABLED" }, campaignBudget: { amountMicros: "90000000", explicitlyShared: true, period: "DAILY" } },
        { campaign: { id: "13", status: "ENABLED" }, campaignBudget: { amountMicros: "90000000", explicitlyShared: true, period: "DAILY" } },
      ] };
      if (q.includes("campaign_budget.id IN")) return { data: [
        { campaign: { id: "12", name: "Search_Brand" }, campaignBudget: { id: "902" } },
        { campaign: { id: "13", name: "Search_Generic" }, campaignBudget: { id: "902" } },
        { campaign: { id: "14", name: "Shopping_All" }, campaignBudget: { id: "902" } },
      ] };
      return { data: [{ campaign: { id: "11" }, campaignBudget: { id: "901", explicitlyShared: false } }, { campaign: { id: "12" }, campaignBudget: { id: "902", explicitlyShared: true } }, { campaign: { id: "13" }, campaignBudget: { id: "902", explicitlyShared: true } }] };
    });
    const args = { ...base, platform: "google_ads", account_id: "9900000001", level: "campaign", action: "set_daily_budget", daily_budget: 30, ids: ["11"] };
    const { preview } = await changeCampaigns(args, { env, account, call, writes: true }) as any;
    expect(call).toHaveBeenCalledWith("google_ads_run_gaql", expect.objectContaining({ query: expect.stringContaining("campaign.id IN (11)") }));
    expect(preview.items[0].before).toEqual({ dailyBudget: 20 });
    await changeCampaigns({ ...args, confirm_token: preview.confirmToken }, { env, account, call, writes: true });
    expect(call).toHaveBeenCalledWith("google_ads_update_campaign_budget", { customerId: "9900000001", budgetId: "901", dailyAmount: 30, confirm: true });

    call.mockClear();
    const shared = { ...args, ids: ["12", "13"], names: { "12": "Search_Brand", "13": "Search_Generic" } };
    const second = await changeCampaigns(shared, { env, account, call, writes: true }) as any;
    expect(second.preview.items[0].sharedWith.map((c: any) => c.name)).toEqual(["Search_Brand", "Search_Generic", "Shopping_All"]);
    expect(second.preview.warnings.join(" ")).toContain("applies to 3 campaigns (Search_Brand, Search_Generic, Shopping_All)");
    const applied = await changeCampaigns({ ...shared, confirm_token: second.preview.confirmToken }, { env, account, call, writes: true }) as any;
    expect(call.mock.calls.filter(([tool]) => tool === "google_ads_update_campaign_budget")).toEqual([["google_ads_update_campaign_budget", { customerId: "9900000001", budgetId: "902", dailyAmount: 30, confirm: true }]]);
    expect(applied.applied.results).toEqual([{ id: "12", ok: true, error: null }, { id: "13", ok: true, error: null }]);
  });

  it("fits each budget change to the budget the row has: daily, lifetime, the campaign's, none", async () => {
    const meta = (rows: Record<string, unknown>[], campaigns: Record<string, unknown>[] = []) => vi.fn(async (tool: string) =>
      tool === "meta_get_adsets" ? { data: rows } : tool === "meta_get_campaigns" ? { data: campaigns } : { success: true });
    const adsets = { ...base, platform: "meta_ads", level: "adset", currency: "EUR", ids: ["s1"], names: { s1: "Prospecting" } };
    const lifetimeRow = meta([{ id: "s1", effective_status: "ACTIVE", campaign_id: "c1", lifetime_budget: "160000" }]);
    expect(await changeCampaigns({ ...adsets, action: "set_daily_budget", daily_budget: 50 }, { env, account, call: lifetimeRow, writes: true })).toMatchObject({ error: expect.stringContaining("lifetime budget") });
    const lifetime = await changeCampaigns({ ...adsets, action: "set_lifetime_budget", lifetime_budget: 2000 }, { env, account, call: lifetimeRow, writes: true }) as any;
    expect(lifetime.preview.items[0]).toMatchObject({ before: { lifetimeBudget: 1600 }, after: { lifetimeBudget: 2000 } });
    await changeCampaigns({ ...adsets, action: "set_lifetime_budget", lifetime_budget: 2000, confirm_token: lifetime.preview.confirmToken }, { env, account, call: lifetimeRow, writes: true });
    expect(lifetimeRow).toHaveBeenCalledWith("meta_update_adset_budget", { adSetId: "s1", adAccountId: "act_1", currency: "EUR", lifetimeBudget: 2000, confirm: true });
    const cbo = meta([{ id: "s1", effective_status: "ACTIVE", campaign_id: "c1" }], [{ id: "c1", daily_budget: "175000" }]);
    expect(await changeCampaigns({ ...adsets, action: "set_daily_budget", daily_budget: 50 }, { env, account, call: cbo, writes: true })).toMatchObject({ error: expect.stringContaining("campaign's budget") });
    const abo = vi.fn(async () => ({ data: [{ id: "c1", effective_status: "ACTIVE" }] }));
    expect(await changeCampaigns({ ...base, platform: "meta_ads", level: "campaign", currency: "EUR", ids: ["c1"], action: "set_daily_budget", daily_budget: 50 }, { env, account, call: abo, writes: true })).toMatchObject({ error: expect.stringContaining("ad sets hold the budgets") });
    const tiktok = vi.fn(async (tool: string) => tool === "tiktok_get_adgroups" ? { data: { list: [{ adgroup_id: "201", operation_status: "ENABLE", budget: 500, budget_mode: "BUDGET_MODE_TOTAL" }] } }
      : tool === "tiktok_get_campaigns" ? { data: { list: [{ campaign_id: "101", operation_status: "ENABLE", budget: 0, budget_mode: "BUDGET_MODE_INFINITE" }] } } : { code: 0 });
    const groups = { ...base, platform: "tiktok_ads", account_id: "7001", level: "adset", ids: ["201"], action: "set_lifetime_budget", lifetime_budget: 800 };
    const t = await changeCampaigns(groups, { env, account, call: tiktok, writes: true }) as any;
    await changeCampaigns({ ...groups, confirm_token: t.preview.confirmToken }, { env, account, call: tiktok, writes: true });
    expect(tiktok).toHaveBeenCalledWith("tiktok_update_adgroup_budget", { advertiserId: "7001", adGroupId: "201", budget: 800, budgetMode: "BUDGET_MODE_TOTAL", confirm: true });
    expect(await changeCampaigns({ ...groups, action: "set_daily_budget", daily_budget: 50, lifetime_budget: undefined }, { env, account, call: tiktok, writes: true })).toMatchObject({ error: expect.stringContaining("lifetime budget") });
    expect(await changeCampaigns({ ...base, platform: "tiktok_ads", account_id: "7001", level: "campaign", ids: ["101"], action: "set_daily_budget", daily_budget: 50 }, { env, account, call: tiktok, writes: true })).toMatchObject({ error: expect.stringContaining("no budget limit") });
    expect(await changeCampaigns({ ...base, platform: "google_ads", account_id: "1", level: "campaign", ids: ["11"], action: "set_lifetime_budget", lifetime_budget: 50 }, { env, account, call: vi.fn(async () => ({ data: [] })), writes: true })).toMatchObject({ error: expect.stringContaining("daily budgets") });
  });

  it("previews up to 100 items at once", async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `c${i}`);
    const { preview } = await changeCampaigns({ ...base, ids, platform: "meta_ads", level: "campaign", action: "pause" }, { env, account, call: vi.fn(), writes: true }) as any;
    expect(preview.items).toHaveLength(100);
    expect(await changeCampaigns({ ...base, ids: [...ids, "c100"], platform: "meta_ads", level: "campaign", action: "pause" }, { env, account, call: vi.fn(), writes: true })).toMatchObject({ error: expect.any(String) });
  });

  it("previews first, then applies exactly the confirmed preview", async () => {
    const call = vi.fn(async () => ({ success: true }));
    const args = { ...base, platform: "meta_ads", level: "campaign", action: "pause" };
    const preview = await changeCampaigns(args, { env, account, call, writes: true }) as any;
    expect(call).not.toHaveBeenCalled();
    expect(preview.preview).toMatchObject({ preview: true, items: [{ id: "c1", name: "Prospecting", after: { status: "paused" } }, { id: "c2", name: null }] });
    const applied = await changeCampaigns({ ...args, confirm_token: preview.preview.confirmToken }, { env, account, call, writes: true }) as any;
    expect(applied.applied.results).toEqual([{ id: "c1", ok: true, error: null }, { id: "c2", ok: true, error: null }]);
    expect(call).toHaveBeenCalledWith("meta_update_campaign_status", { campaignId: "c1", adAccountId: "act_1", status: "PAUSED", confirm: true });
  });

  it("refuses a token used for different arguments, another person or without writes", async () => {
    const call = vi.fn(async () => ({}));
    const args = { ...base, platform: "meta_ads", level: "campaign", action: "pause" };
    const { preview } = await changeCampaigns(args, { env, account, call, writes: true }) as any;
    expect(await changeCampaigns({ ...args, ids: ["c9"], confirm_token: preview.confirmToken }, { env, account, call, writes: true })).toMatchObject({ error: expect.stringContaining("Nothing was changed") });
    expect(await changeCampaigns({ ...args, action: "activate", confirm_token: preview.confirmToken }, { env, account, call, writes: true })).toMatchObject({ error: expect.any(String) });
    expect(await changeCampaigns({ ...args, confirm_token: preview.confirmToken }, { env, account: { ...account, userId: "33333333-3333-4333-8333-333333333333" }, call, writes: true })).toMatchObject({ error: expect.any(String) });
    expect(await changeCampaigns(args, { env, account, call, writes: false })).toMatchObject({ error: expect.stringContaining("cannot change campaigns") });
    expect(call).not.toHaveBeenCalled();
  });

  it("reports each platform refusal without stopping the others", async () => {
    const call = vi.fn(async (_tool: string, a: Record<string, unknown>) => { if (a.campaignId === "c1") throw new Error("Campaign is archived."); return { ok: true }; });
    const args = { ...base, platform: "meta_ads", level: "campaign", action: "activate" };
    const { preview } = await changeCampaigns(args, { env, account, call, writes: true }) as any;
    expect(preview.warnings[0]).toContain("starts delivery");
    const { applied } = await changeCampaigns({ ...args, confirm_token: preview.confirmToken }, { env, account, call, writes: true }) as any;
    expect(applied.results).toEqual([{ id: "c1", ok: false, error: "Campaign is archived." }, { id: "c2", ok: true, error: null }]);
  });
});

const COMMERCE = /example\.com\/(?:pricing|dashboard\/plan|launcher\/billing)|plan\/trial|7-day|Stripe|card taken|Pro adds|upgrade for|review_upgrade|higher plan|unlimited calls|pricingUrl|billingUrl/i;

describe("OpenAI commerce rules on the plugin endpoint", () => {
  it("turns plan refusals into explanations that link nowhere", () => {
    for (const plan of ["Free", "Pro"]) {
      const refusal = refuse(`Writes are not available on the ${plan} plan. Read tools keep working. Pro adds pausing, budget changes and paused campaign creation.`, { code: "WRITE_NOT_ON_PLAN", recoverable: false, human_action_required: true, next_action: "Continue with read tools, and hand the upgrade decision to the account owner.", url: "https://app.example.com/dashboard/plan" });
      expect(JSON.stringify(refusal)).toMatch(/dashboard\/plan/);
      const clean = JSON.stringify(forChatgptPlugin(refusal));
      expect(clean.replace(/Do not suggest[^"]*/g, "")).not.toMatch(COMMERCE);
      expect(clean).not.toMatch(/"url"/);
      expect(clean).toContain("not included in this organisation's current Get MCP Ads plan");
    }
  });

  it("removes plan, pricing and billing links, keys and purchase actions from structured data", () => {
    const launcher = { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "LAUNCHER_QUOTA", message: "Monthly media used.", actions: ["reduce_selection", "inspect_usage", "review_upgrade"] } }) }],
      structuredContent: { usage: { used_bytes: 10, billingUrl: "https://app.example.com/launcher/billing" }, links: { plan: "https://www.example.com/pricing", sources: "https://app.example.com/dashboard/sources" }, pricingUrl: "https://www.example.com/pricing" } };
    const cleaned = forChatgptPlugin(launcher) as any;
    expect(JSON.stringify(cleaned)).not.toMatch(COMMERCE);
    expect(JSON.parse(cleaned.content[0].text).error.actions).toEqual(["reduce_selection", "inspect_usage"]);
    expect(cleaned.structuredContent).toEqual({ usage: { used_bytes: 10 }, links: { sources: "https://app.example.com/dashboard/sources" } });
  });

  it("drops a sentence that points at a plan page, and keeps campaign names exactly", () => {
    const text = "PMax launch requires Pro or higher. Saved drafts remain available. Review plans at app.example.com/dashboard/plan.";
    expect(forChatgptPlugin({ content: [{ type: "text", text }] }).content[0].text).toBe("PMax launch requires Pro or higher. Saved drafts remain available.");
    const names = { content: [{ type: "text", text: "ok" }], structuredContent: { rows: [{ name: "Trial  launch... FR  " }] } };
    expect(forChatgptPlugin(names)).toEqual(names);
  });

  it("scrubs upgrade sentences from any other answer", () => {
    const result = { isError: true, content: [{ type: "text", text: "Quota reached. Earn free calls at app.example.com/dashboard, or upgrade for unlimited calls." }] };
    expect(JSON.stringify(forChatgptPlugin(result))).not.toMatch(/upgrade/i);
    const launcher = { isError: true, content: [{ type: "text", text: "Reduce the selection, wait for renewal or review a higher plan." }], structuredContent: { url: "https://app.example.com/launcher/billing?launchId=x" } };
    const cleaned = forChatgptPlugin(launcher) as any;
    expect(cleaned.content[0].text).not.toMatch(/higher plan/);
    expect(cleaned.structuredContent).toEqual({});
  });

  it("leaves ordinary answers alone", () => {
    const ok = { content: [{ type: "text", text: "Spend 120 USD." }], structuredContent: { spend: 120 } };
    expect(forChatgptPlugin(ok)).toEqual(ok);
  });
});

describe("pausing a single ad from the drill-down", () => {
  const base = { workspace_id: "w", account_id: "act_1", ids: ["a1"], level: "ad" as const };
  it("maps ads to each platform's own ad status tool", () => {
    expect(planFor({ ...base, platform: "meta_ads", action: "pause" }, "a1")).toEqual({ tool: "meta_update_ad_status", args: { adId: "a1", adAccountId: "act_1", status: "PAUSED" } });
    expect(planFor({ ...base, platform: "tiktok_ads", action: "activate" }, "a1")).toEqual({ tool: "tiktok_update_ad_status", args: { advertiserId: "act_1", entityId: "a1", status: "ENABLE" } });
    expect(planFor({ ...base, platform: "pinterest_ads", action: "pause" }, "a1")).toEqual({ tool: "pinterest_update_ad_status", args: { adAccountId: "act_1", adId: "a1", status: "PAUSED" } });
  });
  it("refuses an ad budget and a single Google ad, in plain words", () => {
    expect(planFor({ ...base, platform: "meta_ads", action: "set_daily_budget", daily_budget: 10, currency: "EUR" }, "a1")).toMatch(/no budget of its own/);
    expect(planFor({ ...base, platform: "google_ads", action: "pause" }, "a1")).toMatch(/ad group/);
  });
});

describe("managing clients from ChatGPT", () => {
  it("seals one change for the dashboard's workspace rules", async () => {
    const post = vi.fn(async (_url: string, init: RequestInit) => {
      const claim = JSON.parse(webDecrypt(JSON.parse(String(init.body)).token, KEY));
      expect(claim).toMatchObject({ purpose: "workspace-change", orgId: account.orgId, userId: account.userId, change: { action: "rename", workspaceId: "w1", name: "Acme EU" } });
      expect(claim.exp - Date.now()).toBeLessThanOrEqual(60_000);
      return Response.json({ ok: true, action: "rename", workspaceId: "w1" });
    });
    expect(await changeWorkspace(env, account, { action: "rename", workspaceId: "w1", name: "Acme EU" }, post)).toEqual({ ok: true, action: "rename", workspaceId: "w1" });
    expect(post.mock.calls[0][0]).toBe("https://app.example.com/api/internal/plugin/workspaces");
  });

  it("passes the plain refusal through, and changes nothing when the web app is unreachable", async () => {
    const refuse = async () => Response.json({ ok: false, error: "Move this workspace's ad accounts before archiving it. Its jobs and credentials will stop working." }, { status: 409 });
    expect(await changeWorkspace(env, account, { action: "archive", workspaceId: "w1" }, refuse)).toMatchObject({ ok: false, error: expect.stringContaining("Move this workspace") });
    const down = async () => { throw new Error("network"); };
    expect(await changeWorkspace(env, account, { action: "archive", workspaceId: "w1" }, down)).toMatchObject({ ok: false, error: expect.stringContaining("Nothing was changed") });
  });
});
