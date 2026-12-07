import { beforeEach, describe, expect, it, vi } from "vitest";
import { alertConfigSchema, type KindAlertConfig } from "@get-mcp-ads/data/alerts";

const mocks = vi.hoisted(() => ({ checkNames: vi.fn() }));
vi.mock("../src/naming-compliance", async (original) => ({ ...(await original<object>()), checkNames: mocks.checkNames }));
vi.mock("../src/launcher/settings", async (original) => ({ ...(await original<object>()), conventionsOf: async () => () => null }));

const { readAlertKind } = await import("../src/alert-kinds");
const { NamesError } = await import("../src/naming-compliance");

const account = { orgId: "o", workspaceId: "w", clerkUserId: "alert_service", plan: "team" as const, orgCreatedAt: "2026-01-01T00:00:00Z", dev: false };
const ctx = (call = vi.fn(async () => ({}))) => ({ sql: (async () => []) as never, account, call: call as never, now: new Date("2026-12-11T06:00:00Z") });
const parse = (raw: Record<string, unknown>) => alertConfigSchema.parse(raw) as KindAlertConfig;

beforeEach(() => vi.clearAllMocks());

describe("scheduled naming audits", () => {
  it("reports active names that break the convention over the last 7 complete days, with links", async () => {
    mocks.checkNames.mockResolvedValue({
      rows: [
        { level: "campaign", id: "1", name: "promo", verdict: "fix", status: "active", spend: 50, campaign: null, adset: null, problems: ["Missing market"], suggestion: { name: "UK_BF_promo", state: "incomplete", missing: [] } },
        { level: "campaign", id: "2", name: "old", verdict: "fix", status: "paused", spend: 10, campaign: null, adset: null, problems: ["x"] },
        { level: "campaign", id: "5", name: "idle", verdict: "fix", status: "active", spend: 0, campaign: null, adset: null, problems: ["x"] },
        { level: "ad", id: "3", name: "uk_bf", verdict: "rewrite", status: "ACTIVE", spend: 5, campaign: "c", adset: "a", rewritten: "UK_BF" },
        { level: "ad", id: "4", name: "UK_BF_ok", verdict: "follows", status: "active", spend: 5, campaign: "c", adset: "a" },
      ],
      coverage: { names: 5, shown: 5, leftOut: 0 }, warnings: [], summary: { campaign: { names: 3, follows: 0, rewrite: 0, fix: 3 }, ad: { names: 2, follows: 1, rewrite: 1, fix: 0 } },
    });
    const naming = parse({ kind: "naming", name: "n", source: "meta_ads", account_id: "act_1" });
    const { result } = await readAlertKind(naming, ctx());
    expect(mocks.checkNames.mock.calls[0][1]).toEqual({ platform: "meta_ads", account_id: "act_1", since: "2026-12-04", until: "2026-12-10" });
    expect(mocks.checkNames.mock.calls[0][3]).toMatchObject({ rows: 5000 });
    expect(result).toMatchObject({ kind: "naming", state: "breach", breach_count: 1, checked: 5, period: { since: "2026-12-04", until: "2026-12-10" }, counts: { fix: 3, rewrite: 1, follows: 1 } });
    expect(result.findings?.[0]).toMatchObject({ key: "naming:campaign:1:promo", problem: "Missing market", suggestion: "UK_BF_promo", link: "https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1&selected_campaign_ids=1" });
    const rewrite = await readAlertKind(parse({ kind: "naming", name: "n", source: "meta_ads", account_id: "act_1", include_rewrite: true }), ctx());
    expect(rewrite.result.findings?.map((f) => f.id)).toEqual(["1", "3"]);
    expect(rewrite.result.findings?.[1].problem).toBe("Old writing: rewrite as UK_BF");
  });
  it("has insufficient data, not a failure, when no convention is saved", async () => {
    mocks.checkNames.mockRejectedValue(new NamesError("No naming convention is saved for meta_ads account act_1. Save the client's convention with save_launcher_client_settings, or pass it as convention to check against it without saving."));
    const { result } = await readAlertKind(parse({ kind: "naming", name: "n", source: "pinterest_ads", account_id: "549700000001" }), ctx());
    expect(result).toMatchObject({ state: "insufficient_data", reason: "No naming convention is saved for meta_ads account act_1. Save the client's naming convention in the Launcher settings." });
    expect(result.entities).toBeUndefined();
    expect(mocks.checkNames.mock.calls[0][1]).toEqual({ platform: "pinterest_ads", account_id: "549700000001" });
  });
});
