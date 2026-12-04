import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { collect } from "../src/registry";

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
const RANGE = { since: "2026-10-13", until: "2026-10-26" };

describe("meta_get_insights: current object metadata is named as such (checks 2, 7, 8)", () => {
  it("reads ad_review_feedback from the ads edge, says so, and lists ads the edge did not return", async () => {
    const urls = graph((u) => {
      if (u.pathname.endsWith("/insights")) return { data: [{ ad_id: "71", ad_name: "RTG 1", spend: "15.29", impressions: "900", date_start: RANGE.since, date_stop: RANGE.until },
        { ad_id: "72", ad_name: "RTG 2", spend: "187.46", impressions: "9000", date_start: RANGE.since, date_stop: RANGE.until }], paging: {} };
      if (u.pathname.endsWith("/ads")) return { data: [{ id: "71" }], paging: {} };
      throw new Error(u.pathname);
    });
    const b = await run("meta_get_insights", { adAccountId: "act_1", level: "ad", metrics: ["spend", "impressions"], dimensions: ["ad_review_feedback"], timeRange: RANGE });
    const edge = urls.find((u) => u.pathname.endsWith("/ads"))!;
    expect(edge.searchParams.get("fields")).toContain("ad_review_feedback");
    expect(b.evidence.metadata_sources).toEqual([expect.objectContaining({ fields: ["ad_review_feedback"], source: "/act_1/ads", basis: "current_configuration", entities_asked: 2, entities_returned: 1 })]);
    const p71 = b.evidence.row_provenance.find((r: any) => r.key.ad_id === "71"), p72 = b.evidence.row_provenance.find((r: any) => r.key.ad_id === "72");
    expect(p71).toMatchObject({ metadata_fields: ["ad_review_feedback"], absent_on_object: ["ad_review_feedback"] });
    expect(p71.missing_requested_fields).not.toContain("ad_review_feedback");
    expect(p72.missing_requested_fields).toContain("ad_review_feedback");
    expect(b.limitations.join(" ")).toMatch(/current configuration/);
  });

  it("absent_on_object names each field once per row, however many rows the object has (daily rows, breakdowns)", async () => {
    const days = Array.from({ length: 30 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
    graph((u) => {
      if (u.pathname.endsWith("/insights")) return { data: days.map((d) => ({ ad_id: "71", spend: "1", date_start: d, date_stop: d })), paging: {} };
      return { data: [{ id: "71" }], paging: {} };
    });
    const b = await run("meta_get_insights", { adAccountId: "act_1", level: "ad", metrics: ["spend"], dimensions: ["ad_review_feedback"], timeRange: { since: days[0], until: days[29] }, timeIncrement: 1 });
    expect(b.evidence.row_provenance).toHaveLength(30);
    for (const p of b.evidence.row_provenance) expect(p.absent_on_object).toEqual(["ad_review_feedback"]);
  });

  it("explicit windows: value_field never claims every action follows the ad set setting (engagement counts click and view, check 6)", async () => {
    graph(() => ({ data: [{ campaign_id: "1", spend: "1", date_start: RANGE.since, date_stop: RANGE.until }], paging: {} }));
    const b = await run("meta_get_insights", { adAccountId: "act_1", level: "campaign", metrics: ["spend", "actions"], timeRange: RANGE, attributionMode: "explicit", attributionWindows: ["7d_click", "1d_view"] });
    expect(b.reporting_context.attribution.value_field).not.toMatch(/^Each action's value/);
    expect(b.reporting_context.attribution.value_field).toMatch(/engagement/);
  });

  it("an Advantage+ creative whose story spec holds only the page gets its asset_feed_spec (check 8)", async () => {
    graph((u) => {
      if (u.pathname.endsWith("/insights")) return { data: [{ ad_id: "81", spend: "100", date_start: RANGE.since, date_stop: RANGE.until }], paging: {} };
      expect(u.searchParams.get("fields")).toContain("asset_feed_spec");
      return { data: [{ id: "81", creative: { object_story_spec: { page_id: "1", instagram_user_id: "2" }, asset_feed_spec: { bodies: [{ text: "Nouvelle collection" }], titles: [{ text: "Shop now" }], images: [{ hash: "abc" }] } } }], paging: {} };
    });
    const b = await run("meta_get_insights", { adAccountId: "act_1", level: "ad", metrics: ["spend"], dimensions: ["creative_object_story_spec"], timeRange: RANGE });
    expect(b.data[0]).toMatchObject({ creative_content_source: "asset_feed_spec", creative_asset_feed_spec: { bodies: [{ text: "Nouvelle collection" }] } });
  });

  it("says limit is a page size, not a row cap (checks 3 and 8: 79 rows for limit 20)", async () => {
    graph(() => ({ data: Array.from({ length: 79 }, (_, i) => ({ ad_id: String(i), spend: "1", date_start: RANGE.since, date_stop: RANGE.until })), paging: {} }));
    const b = await run("meta_get_insights", { adAccountId: "act_1", level: "ad", metrics: ["spend"], timeRange: RANGE, limit: 20 });
    expect(b.data).toHaveLength(79);
    expect(b.reporting_context.limit).toEqual({ asked: 20, applied_as: "page_size", rows_returned: 79 });
  });

  it("names the tool's own status filter when Meta refuses it, with Meta's message (checks 3 and 8)", async () => {
    let first = true;
    graph(() => {
      if (first) { first = false; return Response.json({ error: { message: "Invalid parameter: filtering", type: "OAuthException", code: 100 } }, { status: 400 }); }
      return { data: [{ ad_id: "1", spend: "1", date_start: RANGE.since, date_stop: RANGE.until }], paging: {} };
    });
    const b = await run("meta_get_insights", { adAccountId: "act_1", level: "ad", metrics: ["spend"], timeRange: RANGE });
    const note = b.notes.find((n: string) => /status/.test(n));
    expect(note).toMatch(/added by this tool/);
    expect(note).toMatch(/Invalid parameter: filtering/);
    expect(note).not.toMatch(/^Meta refused the ad status filter on this read/);
  });

  it("explicit windows: says the conversions value follows each ad set's own setting (check 6)", async () => {
    graph(() => ({ data: [{ campaign_id: "1", spend: "85741.86", actions: [{ action_type: "omni_purchase", value: "3622", "7d_click": "3622", "1d_view": "2039", "1d_click": "3100" }], date_start: RANGE.since, date_stop: RANGE.until }], paging: {} }));
    const b = await run("meta_get_insights", { adAccountId: "act_1", level: "campaign", metrics: ["spend", "actions"], timeRange: RANGE, attributionMode: "explicit", attributionWindows: ["1d_click", "7d_click", "1d_view"] });
    expect(b.reporting_context.attribution.value_field).toMatch(/each ad set's own attribution setting/);
  });
});

describe("entity reads", () => {
  it("meta_get_adsets reads bid_strategy, bid_amount and bid_constraints (check 5), its input unchanged", async () => {
    const t = tools().find((x) => x.name === "meta_get_adsets")!;
    expect(Object.keys(t.shape)).toEqual(["adAccountId", "campaignId", "statusFilter", "limit", "cursor", "compact"]);
    const urls = graph(() => ({ data: [], paging: {} }));
    await run("meta_get_adsets", { adAccountId: "act_1", statusFilter: "ACTIVE", limit: 5 });
    expect(urls[0].searchParams.get("fields")!.split(",")).toEqual(expect.arrayContaining(["bid_strategy", "bid_amount", "bid_constraints", "targeting"]));
    await run("meta_get_adsets", { adAccountId: "act_1", limit: 500, compact: true });
    expect(urls[1].searchParams.get("fields")!.split(",")).toEqual(["id", "name", "status", "effective_status", "campaign_id", "daily_budget", "lifetime_budget"]);
  });

  it("meta_get_pixels follows the paging cursor instead of returning a partial list (check 4)", async () => {
    const urls = graph((u) => {
      if (u.pathname.endsWith("/offline_conversion_data_sets")) return { data: [], paging: {} };
      return u.searchParams.get("after") === "B" ? { data: [{ id: "2", name: "Second" }], paging: { cursors: { before: "B", after: "C" } } }
        : { data: [{ id: "9900000000000202", name: "Pixel Harrington", last_fired_time: "2026-10-27T00:59:59+0100" }], paging: { cursors: { before: "A", after: "B" }, next: "https://graph.facebook.com/v26.0/act_1/adspixels?after=B" } };
    });
    const b = await run("meta_get_pixels", { adAccountId: "act_1" });
    expect(b.pixels.map((p: any) => p.id)).toEqual(["9900000000000202", "2"]);
    expect(urls.filter((u) => u.pathname.endsWith("/adspixels"))).toHaveLength(2);
    expect(b.coverage.ad_account_pixels).toMatchObject({ pages_read: 2, complete: true });
  });

  it("meta_get_pixels never says complete when a next page failed, and pages on with the field set that answered", async () => {
    const urls = graph((u) => {
      if (u.pathname.endsWith("/offline_conversion_data_sets")) return { data: [], paging: {} };
      if (u.searchParams.get("fields")!.includes("business")) return Response.json({ error: { message: "(#200) Permissions error", type: "OAuthException", code: 200 } }, { status: 400 });
      return u.searchParams.get("after") === "B" ? { data: [{ id: "2", name: "Second" }], paging: { cursors: { before: "B", after: "C" } } }
        : { data: [{ id: "1", name: "First" }], paging: { cursors: { before: "A", after: "B" }, next: "https://graph.facebook.com/v26.0/act_1/adspixels?after=B" } };
    });
    const b = await run("meta_get_pixels", { adAccountId: "act_1" });
    expect(b.pixels.map((p: any) => p.id)).toEqual(["1", "2"]);
    expect(b.coverage.ad_account_pixels).toMatchObject({ pages_read: 2, complete: true });
    expect(urls.filter((u) => u.pathname.endsWith("/adspixels") && u.searchParams.get("after") === "B").every((u) => !u.searchParams.get("fields")!.includes("business"))).toBe(true);

    graph((u) => {
      if (u.pathname.endsWith("/offline_conversion_data_sets")) return { data: [], paging: {} };
      if (u.searchParams.get("after") === "B") return Response.json({ error: { message: "Service temporarily unavailable", type: "OAuthException", code: 2 } }, { status: 500 });
      return { data: [{ id: "1", name: "First" }], paging: { cursors: { before: "A", after: "B" }, next: "https://graph.facebook.com/v26.0/act_1/adspixels?after=B" } };
    });
    const c = await run("meta_get_pixels", { adAccountId: "act_1" });
    expect(c.coverage.ad_account_pixels).toMatchObject({ pages_read: 1, complete: false });
  });

  it("meta_get_delivery_diagnostics reads ads' review feedback and says which field set answered", async () => {
    const urls = graph((u) => (u.pathname.endsWith("/insights") ? { data: [], paging: {} }
      : { data: [{ id: "9", effective_status: "WITH_ISSUES", configured_status: "PAUSED", issues_info: [{ level: "AD", error_code: 2490455, error_summary: "Pause ads for compromised user", error_type: "HARD_ERROR" }] }], paging: {} }));
    const b = await run("meta_get_delivery_diagnostics", { adAccountId: "act_1", level: "ad", effectiveStatusFilter: ["DISAPPROVED", "WITH_ISSUES"] });
    expect(urls[0].searchParams.get("fields")).toContain("ad_review_feedback");
    expect(b.field_sets).toEqual({ ads: "rich" });
    expect(b.diagnostics.ads[0].ad_review_feedback).toBeNull();
    expect(b.warnings.map((w: any) => w.message).join(" ")).toMatch(/simple_insights.*not filtered/);
  });
});
