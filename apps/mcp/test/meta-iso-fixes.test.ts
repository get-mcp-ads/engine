import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { collect } from "../src/registry";
import { callTool, searchTermScore } from "../src/gateway";
import { adsetHours, zonedIso } from "../src/meta-writes";
import { PLATFORM_SPECS } from "../src/registry";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

afterEach(() => vi.unstubAllGlobals());
const tools = () => collect("meta_ads" as any, { accessToken: "T" });
async function run(name: string, args: Record<string, unknown>) {
  const t = tools().find((x) => x.name === name)!;
  const r: any = await t.handler(z.object(t.shape).strict().parse(args));
  return JSON.parse(r.content[0].text);
}
const graph = (answer: (u: URL) => unknown) => {
  const urls: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const u = new URL(String(input)); urls.push(u);
    const body = answer(u);
    return body instanceof Response ? body : Response.json(body);
  }));
  return urls;
};

describe("meta_get_pixels reads the datasets of the ad account's Business", () => {
  it("finds the Business from the ad account and lists its owned and shared datasets", async () => {
    const urls = graph((u) => {
      if (u.pathname.endsWith("/act_1")) return { business: { id: "77", name: "Brand" }, id: "act_1" };
      if (u.pathname.endsWith("/adspixels")) return { data: [{ id: "P1", name: "Main pixel" }], paging: {} };
      if (u.pathname.endsWith("/77/owned_pixels")) return { data: [{ id: "P1", name: "Main pixel" }, { id: "P2", name: "Offline sales" }], paging: {} };
      if (u.pathname.endsWith("/77/client_pixels")) return { data: [{ id: "P3", name: "Shared by partner" }], paging: {} };
      throw new Error(u.pathname);
    });
    const b = await run("meta_get_pixels", { adAccountId: "act_1" });
    expect(b.pixels.map((p: any) => p.id).sort()).toEqual(["P1", "P2", "P3"]);
    expect(Object.fromEntries(b.pixels.map((p: any) => [p.id, p.sources]))).toEqual({ P1: ["ad_account", "business_owned"], P2: ["business_owned"], P3: ["business_client"] });
    expect(urls.some((u) => /data_sets/.test(u.pathname))).toBe(false);
    expect(urls.find((u) => u.pathname.endsWith("/adspixels"))!.searchParams.get("fields")).toBe("id,name,last_fired_time,creation_time");
    expect(b.coverage.business).toEqual({ id: "77", resolved_from: "ad_account" });
    expect(b.coverage.business_pixels).toEqual({ complete: true });
    expect(urls.find((u) => u.pathname.endsWith("/act_1"))!.searchParams.get("fields")).toBe("business{id,name}");
  });

  it("says when the ad account has no Business instead of implying the list is the whole picture", async () => {
    graph((u) => (u.pathname.endsWith("/act_1") ? { id: "act_1" } : { data: [{ id: "P1" }], paging: {} }));
    const b = await run("meta_get_pixels", { adAccountId: "act_1" });
    expect(b.pixels.map((p: any) => p.id)).toEqual(["P1"]);
    expect(b.coverage.business).toEqual({ id: null, resolved_from: "ad_account" });
    expect(b.warnings.map((w: any) => w.message).join(" ")).toMatch(/no owning Business/);
  });

  it("a Business edge with a next page is not complete", async () => {
    graph((u) => {
      if (u.pathname.endsWith("/act_1")) return { business: { id: "77" } };
      if (u.pathname.endsWith("/77/owned_pixels")) return { data: [{ id: "P2" }], paging: { next: "https://graph.facebook.com/v26.0/77/owned_pixels?after=X" } };
      return { data: [], paging: {} };
    });
    const b = await run("meta_get_pixels", { adAccountId: "act_1" });
    expect(b.coverage.business_pixels).toEqual({ complete: false });
  });

  it("an explicit businessId is used as is, without reading the ad account node", async () => {
    const urls = graph(() => ({ data: [], paging: {} }));
    await run("meta_get_pixels", { adAccountId: "act_1", businessId: "88" });
    expect(urls.some((u) => u.pathname.endsWith("/act_1"))).toBe(false);
    expect(urls.some((u) => u.pathname.endsWith("/88/owned_pixels"))).toBe(true);
  });
});

describe("meta_get_ad_activity includes the end day", () => {
  it("sends the next midnight for a YYYY-MM-DD until, and says so", async () => {
    const urls = graph(() => ({ data: [], paging: {} }));
    const b = await run("meta_get_ad_activity", { adAccountId: "act_1", since: "2026-11-19", until: "2026-11-26" });
    expect(urls[0].searchParams.get("until")).toBe("2026-11-27");
    expect(urls[0].searchParams.get("since")).toBe("2026-11-19");
    expect(b.range).toEqual({ since: "2026-11-19", until: "2026-11-26", until_included: true, until_sent: "2026-11-27" });
  });

  it("crosses month ends and leaves a Unix time untouched", async () => {
    const urls = graph(() => ({ data: [], paging: {} }));
    await run("meta_get_ad_activity", { adAccountId: "act_1", until: "2026-11-30" });
    expect(urls[0].searchParams.get("until")).toBe("2026-12-01");
    const b = await run("meta_get_ad_activity", { adAccountId: "act_1", until: "1795700000" });
    expect(urls[1].searchParams.get("until")).toBe("1795700000");
    expect(b.range).toBeUndefined();
  });
});

describe("meta_get_ad_activity reads busy accounts in pages of 100", () => {
  it("asks 100 at a time and follows the cursor up to the limit", async () => {
    let n = 0;
    const urls = graph((u) => {
      n++;
      const size = Number(u.searchParams.get("limit"));
      return { data: Array.from({ length: size }, (_, i) => ({ object_id: `${n}-${i}` })), paging: { cursors: { after: `c${n}` }, next: "https://graph.facebook.com/next" } };
    });
    const b = await run("meta_get_ad_activity", { adAccountId: "act_1", limit: 250 });
    expect(urls.map((u) => u.searchParams.get("limit"))).toEqual(["100", "100", "50"]);
    expect(urls.map((u) => u.searchParams.get("after"))).toEqual([null, "c1", "c2"]);
    expect(b.count).toBe(250);
  });
});

describe("dates and delivery hours are set the way people say them", () => {
  it("reads a day or a local time in the ad account time zone, with the end day included", () => {
    expect(zonedIso("2026-12-01", "Europe/Paris")).toBe("2026-12-01T00:00:00+01:00");
    expect(zonedIso("2026-12-15", "Europe/Paris", true)).toBe("2026-12-15T23:59:59+01:00");
    expect(zonedIso("2026-07-01T09:30", "Europe/Paris")).toBe("2026-07-01T09:30:00+02:00");
    expect(zonedIso("2026-03-29T03:00", "Europe/Paris")).toBe("2026-03-29T03:00:00+02:00");
    expect(zonedIso("2026-11-27", "America/Los_Angeles", true)).toBe("2026-11-27T23:59:59-08:00");
    expect(zonedIso("2026-12-01T00:00:00Z", "Europe/Paris")).toBe("2026-12-01T00:00:00Z");
  });

  it("turns hours into Meta's day-parting windows", () => {
    expect(adsetHours([{ days: [5, 1, 1], startHour: 9, endHour: 18 }])).toEqual([{ days: [1, 5], start_minute: 540, end_minute: 1080, timezone_type: "ADVERTISER" }]);
    expect(() => adsetHours([{ days: [1], startHour: 18, endHour: 9 }])).toThrow(/end after it starts/);
  });

  it("an ad set end date given as a day is sent at the end of that day in the account zone, and the preview says so", async () => {
    const urls = graph((u) => {
      if (u.pathname.endsWith("/act_1")) return { id: "act_1", timezone_name: "Europe/Paris", currency: "EUR" };
      return { id: "300", account_id: "1", campaign_id: "200", start_time: "2026-11-20T00:00:00+0100", daily_budget: "5000" };
    });
    const b = await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", endTime: "2026-12-15" });
    expect(b.payload).toEqual({ end_time: "2026-12-15T23:59:59+01:00" });
    expect(b.times).toEqual({ accountTimeZone: "Europe/Paris", converted: [{ field: "endTime", given: "2026-12-15", sent: "2026-12-15T23:59:59+01:00" }] });
    expect(urls.filter((u) => u.searchParams.get("fields") === "timezone_name")).toHaveLength(1);
  });

  it("delivery hours are refused with a daily budget, before any change", async () => {
    const posts: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: any = {}) => {
      const u = new URL(String(input)); if (init.method === "POST") posts.push(u);
      if (u.pathname.endsWith("/act_1")) return Response.json({ id: "act_1", currency: "EUR", timezone_name: "Europe/Paris" });
      if (u.pathname.endsWith("/300")) return Response.json({ id: "300", account_id: "1", campaign_id: "200", daily_budget: "5000" });
      return Response.json({ id: "200", account_id: "1" });
    }));
    const b = await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", hours: [{ days: [1, 2, 3, 4, 5], startHour: 9, endHour: 18 }], confirm: true });
    expect(b.error).toMatch(/lifetime budget/);
    expect(posts).toHaveLength(0);
  });

  it("delivery hours with a lifetime budget set day-parting pacing, and [] removes them", async () => {
    const posts: URLSearchParams[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: any = {}) => {
      const u = new URL(String(input));
      if (init.method === "POST") { posts.push(new URLSearchParams(init.body)); return Response.json({ success: true }); }
      if (u.pathname.endsWith("/act_1")) return Response.json({ id: "act_1", currency: "EUR" });
      if (u.pathname.endsWith("/300")) return Response.json({ id: "300", account_id: "1", campaign_id: "200", status: "PAUSED", lifetime_budget: "100000", end_time: "2026-12-31T23:59:59+0100" });
      return Response.json({ id: "200", account_id: "1" });
    }));
    const on = await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", hours: [{ days: [6, 0], startHour: 10, endHour: 22 }], confirm: true });
    expect(on.error).toBeUndefined();
    expect(JSON.parse(posts.at(-1)!.get("adset_schedule")!)).toEqual([{ days: [0, 6], start_minute: 600, end_minute: 1320, timezone_type: "ADVERTISER" }]);
    expect(JSON.parse(posts.at(-1)!.get("pacing_type")!)).toEqual(["day_parting"]);
    await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", hours: [], confirm: true });
    expect(JSON.parse(posts.at(-1)!.get("pacing_type")!)).toEqual(["standard"]);
  });

  it("a campaign's dates are set on each of its ad sets, since Meta takes them from there", async () => {
    const posts: { path: string; body: URLSearchParams }[] = [];
    const stored: Record<string, Record<string, string>> = { "301": { start_time: "2026-12-10T00:00:00+0100" }, "302": { start_time: "2026-12-01T00:00:00+0100" } };
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: any = {}) => {
      const u = new URL(String(input)); const id = u.pathname.split("/").pop()!;
      if (init.method === "POST") { const body = new URLSearchParams(init.body); posts.push({ path: id, body }); stored[id] = { ...stored[id], end_time: body.get("end_time")!.replace(/([+-]\d\d):(\d\d)$/, "$1$2") }; return Response.json({ success: true }); }
      if (u.pathname.endsWith("/act_1")) return Response.json({ id: "act_1", timezone_name: "Europe/Paris" });
      if (u.pathname.endsWith("/200/adsets")) return Response.json({ data: [{ id: "301", name: "A", ...stored["301"], effective_status: "PAUSED" }, { id: "302", name: "B", ...stored["302"], effective_status: "ACTIVE" }, { id: "303", name: "Old", effective_status: "ARCHIVED" }] });
      if (u.pathname.endsWith("/200")) return Response.json({ id: "200", account_id: "1" });
      return Response.json({ id, ...stored[id] });
    }));
    const tooEarly = await run("meta_update_campaign_schedule", { adAccountId: "act_1", campaignId: "200", endTime: "2026-12-05", confirm: true });
    expect(tooEarly.error).toMatch(/Ad set A \(301\) would end before it starts/);
    expect(posts).toHaveLength(0);
    const preview = await run("meta_update_campaign_schedule", { adAccountId: "act_1", campaignId: "200", endTime: "2026-12-24" });
    expect(preview.payload.adSets.map((x: any) => x.adSetId)).toEqual(["301", "302"]);
    const ok = await run("meta_update_campaign_schedule", { adAccountId: "act_1", campaignId: "200", endTime: "2026-12-24", confirm: true });
    expect(posts.map((p) => [p.path, p.body.get("end_time")])).toEqual([["301", "2026-12-24T23:59:59+01:00"], ["302", "2026-12-24T23:59:59+01:00"]]);
    expect(ok.verification.confirmed).toBe(true);
    expect(ok.result.adSets.every((x: any) => x.storedAsSent)).toBe(true);
  });

  it("an ad set write Meta answers with success but does not keep is not reported as done", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: any = {}) => {
      const u = new URL(String(input));
      if (init.method === "POST") return Response.json({ success: true });
      if (u.pathname.endsWith("/act_1")) return Response.json({ id: "act_1", currency: "EUR" });
      if (u.pathname.endsWith("/300")) return Response.json({ id: "300", account_id: "1", campaign_id: "200", lifetime_budget: "100000", end_time: "2026-12-31T23:59:59+0100" });
      return Response.json({ id: "200", account_id: "1" });
    }));
    const r = await run("meta_update_adset_schedule", { adAccountId: "act_1", adSetId: "300", hours: [{ days: [1], startHour: 9, endHour: 18 }], confirm: true });
    expect(r.verification.confirmed).toBe(false);
    expect(r.verification.notStoredAsSent[0].field).toBe("adset_schedule");
  });
});

describe("search_tools understands the words people use", () => {
  it("scores synonyms and plurals below a direct hit", () => {
    expect(searchTermScore("meta_get_ad_activity", "read ad account activity logs", "activity")).toBe(3);
    expect(searchTermScore("meta_get_ad_activity", "read ad account activity logs", "history")).toBe(2);
    expect(searchTermScore("meta_get_opportunity_score", "account recommendations", "recommendation")).toBe(2);
    expect(searchTermScore("meta_get_catalog_products", "read product catalogs", "catalogs")).toBe(2);
    expect(searchTermScore("meta_get_campaigns", "list campaigns", "history")).toBe(0);
  });

  it("history and pixel health reach the Meta tools that answer them", async () => {
    const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
    const sql = vi.fn(async () => Object.keys(PLATFORM_SPECS).map((platform) => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
    const names = async (query: string) => {
      const r: any = await callTool("search_tools", { platform: "meta_ads", query }, account, sql, {});
      return JSON.parse(r.content.find((c: any) => c.type === "text").text).tools.map((t: any) => t.name);
    };
    expect((await names("history")).slice(0, 3)).toContain("meta_get_ad_activity");
    expect(await names("change history")).toContain("meta_get_ad_activity");
    expect(await names("recommendations")).toContain("meta_get_opportunity_score");
    expect(await names("pixel health")).toEqual(expect.arrayContaining(["meta_get_pixels", "meta_get_dataset_quality"]));
    expect((await names("campaign end date")).slice(0, 3)).toContain("meta_update_campaign_schedule");
    expect((await names("dayparting hours")).slice(0, 3)).toContain("meta_update_adset_schedule");
  });
});

describe("live test of the catalog and signal tools on the test account", () => {
  it("yesterday is read in the ad account time zone, not in UTC", async () => {
    const { yesterdayIn } = await import("../src/meta-native");
    const lateParis = Date.parse("2026-11-27T23:30:00Z");
    expect(yesterdayIn("Europe/Paris", lateParis)).toBe("2026-11-27");
    expect(yesterdayIn(undefined, lateParis)).toBe("2026-11-26");
    expect(yesterdayIn("Not/AZone", lateParis)).toBe("2026-11-26");
  });

  it("a lead account counts leads when no result type is given, and says when nothing counts", async () => {
    const { resultTypeOf } = await import("../src/meta-native");
    const lead = [{ actions: [{ action_type: "link_click", value: "40" }, { action_type: "lead", value: "6" }] }];
    expect(resultTypeOf(lead)).toEqual({ type: "lead", source: "auto" });
    expect(resultTypeOf(lead, "omni_purchase")).toEqual({ type: "omni_purchase", source: "given" });
    const none = resultTypeOf([{ actions: [{ action_type: "link_click", value: "40" }] }]);
    expect(none.type).toBe("omni_purchase");
    expect(none.note).toMatch(/results are 0/);
  });

  it("the trend reads the account zone for its default end day and counts leads on a lead account", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-27T23:30:00Z"), toFake: ["Date"] });
    try {
      const urls = graph((u) => {
        if (u.pathname.endsWith("/act_1")) return { timezone_name: "Europe/Paris" };
        return { data: [{ date_start: "2026-11-27", spend: "30", impressions: "1000", inline_link_clicks: "20", actions: [{ action_type: "lead", value: "3" }] }], paging: {} };
      });
      const b = await run("meta_get_performance_trend", { adAccountId: "act_1" });
      expect(b.period.until).toBe("2026-11-27");
      expect(b.resultActionType).toBe("lead");
      expect(b.resultActionTypeSource).toBe("auto");
      expect(b.entities[0].current.costPerResult).toBe(10);
      expect(JSON.parse(urls.find((u) => u.pathname.endsWith("/insights"))!.searchParams.get("time_range")!).until).toBe("2026-11-27");
    } finally { vi.useRealTimers(); }
  });

  it("offers no feed rule delete, since Meta exposes none", () => {
    expect(tools().some((x) => x.name === "meta_delete_feed_rule")).toBe(false);
  });

  it("validateOnly is only declared where Meta validates, and a feed's deletion cannot be turned off", async () => {
    const { META_VALIDATING_WRITES } = await import("../src/meta-writes");
    const all = tools();
    for (const t of all.filter((x) => /^meta_/.test(x.name) && "confirm" in x.shape))
      expect("validateOnly" in t.shape, t.name).toBe(META_VALIDATING_WRITES.has(t.name));
    graph((u) => (u.pathname.endsWith("/act_1") ? { id: "act_1", business: { id: "77" } } : {}));
    const catalogTool = all.find((x) => x.name === "meta_create_catalog")!;
    const r: any = await catalogTool.handler({ adAccountId: "act_1", name: "X", validateOnly: false } as any);
    expect(JSON.parse(r.content[0].text).applied).toBe(false);
    const refused: any = await catalogTool.handler({ adAccountId: "act_1", name: "X", validateOnly: true } as any);
    expect(refused.content[0].text).toMatch(/does not expose validate_only/);
    expect(() => z.object(all.find((x) => x.name === "meta_update_product_feed")!.shape).strict().parse({ adAccountId: "1", catalogId: "9", feedId: "5", deletionEnabled: false })).toThrow();
  });
});
