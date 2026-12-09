import { beforeEach, describe, expect, it, vi } from "vitest";
import { alertConfigSchema, type KindAlertConfig } from "@get-mcp-ads/data/alerts";

const mocks = vi.hoisted(() => ({ checkNames: vi.fn(), checkDestinations: vi.fn() }));
vi.mock("../src/naming-compliance", async (original) => ({ ...(await original<object>()), checkNames: mocks.checkNames }));
vi.mock("../src/ad-destinations", async (original) => ({ ...(await original<object>()), checkDestinations: mocks.checkDestinations }));
vi.mock("../src/launcher/settings", async (original) => ({ ...(await original<object>()), conventionsOf: async () => () => null, utmOf: async () => () => null }));

const { readAlertKind } = await import("../src/alert-kinds");
const { NamesError } = await import("../src/naming-compliance");
const { DestinationsError } = await import("../src/ad-destinations");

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

describe("scheduled destinations audits", () => {
  it("reports broken pages and UTM differences of delivering ads, one stable key each", async () => {
    mocks.checkDestinations.mockResolvedValue({
      rows: [
        { level: "ad", id: "9", name: "Ad 9", status: "active", spend: 20, campaign: "C", adset: "A", verdict: "broken", destinations: [{ url: "https://shop.test/gone", page: "missing", status: 404, utm: { missing: [], mismatched: [], dynamic: [] } }] },
        { level: "ad", id: "8", name: "Ad 8", status: "active", spend: 10, campaign: "C", adset: "A", verdict: "utm", destinations: [{ url: "https://shop.test/?utm_source=fb", page: "ok", utm: { missing: ["utm_campaign"], mismatched: [{ param: "utm_source", found: "fb", expected: "facebook" }], dynamic: [] } }] },
        { level: "ad", id: "6", name: "Ad 6", status: "paused", spend: 5, campaign: "C", adset: "A", verdict: "broken", destinations: [{ url: "https://shop.test/old", page: "unreachable", utm: { missing: [], mismatched: [], dynamic: [] } }] },
        { level: "ad", id: "7", name: "Ad 7", status: "active", spend: 1, campaign: "C", adset: "A", verdict: "no_destination", destinations: [] },
      ],
      coverage: { ads: 4, shown: 4, leftOut: 0 }, warnings: [], summary: { broken: { ads: 2 }, utm: { ads: 1 }, noDestination: { ads: 1 }, catalog: { ads: 4 }, hosted: { ads: 0 }, ok: { ads: 9 } }, utmTemplate: { source: "saved for client sample", params: { utm_source: "facebook" } },
    });
    const config = parse({ kind: "destinations", name: "d", source: "meta_ads", account_id: "act_1", cadence: "daily" });
    const { result } = await readAlertKind(config, ctx());
    expect(mocks.checkDestinations.mock.calls[0][1]).toEqual({ platform: "meta_ads", account_id: "act_1", since: "2026-12-04", until: "2026-12-10", check_pages: true });
    expect(mocks.checkDestinations.mock.calls[0][4]).toMatchObject({ rows: 5000 });
    expect(result.findings?.map((f) => [f.key, f.problem])).toEqual([
      ["destinations:broken:ad:9", "Page answers 404: https://shop.test/gone"],
      ["destinations:utm:ad:8", "Missing utm_campaign; utm_source is fb, expected facebook"],
    ]);
    expect(result.findings?.[0]).toMatchObject({ url: "https://shop.test/gone", link: "https://adsmanager.facebook.com/adsmanager/manage/ads?act=1&selected_ad_ids=9" });
    expect(result.counts).toEqual({ broken: 2, utm: 1, no_destination: 1, catalog: 4, hosted: 0, ok: 9 });
    const utmOnly = parse({ kind: "destinations", name: "d", source: "google_ads", account_id: "1234567890", findings: ["utm"] });
    await readAlertKind(utmOnly, ctx());
    expect(mocks.checkDestinations.mock.calls[1][1]).toMatchObject({ check_pages: false });
  });
  it("has insufficient data, not a failure, when the ads cannot be read", async () => {
    mocks.checkDestinations.mockRejectedValue(new DestinationsError("The ads of this account could not be read."));
    const { result } = await readAlertKind(parse({ kind: "destinations", name: "d", source: "tiktok_ads", account_id: "7000000000000000001" }), ctx());
    expect(result).toMatchObject({ kind: "destinations", state: "insufficient_data", reason: "The ads of this account could not be read." });
  });
});
