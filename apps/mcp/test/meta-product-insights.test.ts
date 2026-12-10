import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { collect } from "../src/registry";
import { decodeCursor, encodeCursor, lastDaysRange, todayIn, mergeProductRows, rangeBlocks, selectRows } from "../src/sources/meta_ads/platforms/meta/product-insights";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const tool = () => collect("meta_ads" as any, { accessToken: "T" }).find((x) => x.name === "meta_get_product_insights")!;
async function run(args: Record<string, unknown>) {
  const t = tool();
  const r: any = await t.handler(z.object(t.shape).strict().parse(args));
  return JSON.parse(r.content[0].text);
}

type Call = { method: string; url: URL; body: string };
function graph(answer: (c: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const c = { method: init.method ?? "GET", url: new URL(String(input)), body: String(init.body ?? "") };
    calls.push(c);
    const body = answer(c);
    return body instanceof Response ? body : Response.json(body);
  }));
  return calls;
}

const row = (id: string, spend: number, impressions: number, clicks: number, purchases = 0, value = 0) => ({
  product_id: id, spend: String(spend), impressions: String(impressions), clicks: String(clicks),
  actions: purchases ? [{ action_type: "omni_purchase", value: String(purchases) }, { action_type: "offsite_conversion.fb_pixel_purchase", value: String(purchases) }] : [],
  action_values: value ? [{ action_type: "omni_purchase", value: String(value) }] : [],
});

describe("product insights blocks", () => {
  it("splits 90 days into three blocks of 30 and refuses more than 92", () => {
    const range = lastDaysRange(90, "2026-12-09");
    expect(range).toEqual({ since: "2026-09-10", until: "2026-12-08" });
    expect(rangeBlocks(range)).toEqual([
      { since: "2026-09-10", until: "2026-10-09" },
      { since: "2026-10-10", until: "2026-11-08" },
      { since: "2026-11-09", until: "2026-12-08" },
    ]);
    expect(rangeBlocks(lastDaysRange(30, "2026-12-09"))).toHaveLength(1);
    expect(rangeBlocks(lastDaysRange(60, "2026-12-09"))).toHaveLength(2);
    expect(() => rangeBlocks({ since: "2026-01-01", until: "2026-06-01" })).toThrow(/at most 92/);
    expect(() => rangeBlocks({ since: "2026-02-30", until: "2026-03-01" })).toThrow(/Invalid date/);
  });

  it("adds blocks up per product and counts each purchase type once", () => {
    const rows = mergeProductRows([[row("A", 10, 100, 5, 1, 50)], [row("A", 5, 50, 5, 1, 30), row("B", 20, 10, 1)]], "product_id");
    expect(rows.find((r) => r.key === "A")).toMatchObject({ spend: 15, impressions: 150, clicks: 10, purchases: 2, purchase_value: 80 });
    expect(selectRows(rows, "spend", null).map((r) => r.key)).toEqual(["B", "A"]);
    expect(selectRows(rows, "purchases", "a").map((r) => r.key)).toEqual(["A"]);
  });

  it("reads today in the ad account's timezone", () => {
    const now = new Date("2026-12-10T01:00:00Z");
    expect(todayIn("America/Los_Angeles", now)).toBe("2026-12-09");
    expect(todayIn("Europe/Paris", now)).toBe("2026-12-10");
    expect(todayIn("Not/AZone", now)).toBe("2026-12-10");
  });

  it("refuses a tampered cursor", () => {
    const c = { v: 1 as const, account: "act_1", group: "product_id" as const, sort: "spend" as const, match: null, size: 2, offset: 0, campaigns: [], blocks: [{ since: "2026-11-01", until: "2026-11-30", run: "9" }], started: 1 };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(() => decodeCursor(encodeCursor({ ...c, blocks: [{ ...c.blocks[0], run: "9/../x" }] }))).toThrow(/not valid/);
    expect(() => decodeCursor("nope")).toThrow(/not valid/);
  });
});

describe("meta_get_product_insights", () => {
  it("starts one async report per 30-day block, sums them, sorts and pages with a cursor", async () => {
    let seq = 0;
    const calls = graph((c) => {
      if (c.method === "POST" && c.url.pathname.endsWith("/act_1/insights")) return { report_run_id: String(++seq) };
      if (c.url.pathname.endsWith("/act_1")) return { timezone_name: "Europe/Paris" };
      if (/^\/v[\d.]+\/\d+$/.test(c.url.pathname)) return { id: "x", account_id: "1", async_status: "Job Completed", async_percent_completion: 100 };
      if (c.url.pathname.endsWith("/1/insights")) return { data: [row("A", 10, 100, 5, 1, 50), row("B", 1, 10, 1)], paging: {} };
      if (c.url.pathname.endsWith("/2/insights")) return { data: [row("A", 5, 50, 5), row("C", 8, 80, 4, 2, 90)], paging: {} };
      throw new Error(c.url.pathname);
    });
    const first = await run({ adAccountId: "act_1", lastDays: 60, pageSize: 2 });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    const body = new URLSearchParams(posts[0].body);
    expect(body.get("breakdowns")).toBe("product_id");
    expect(body.get("level")).toBe("account");
    expect(JSON.parse(body.get("time_range")!).since).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(first.status).toBe("complete");
    expect(first.rows.map((r: any) => [r.key, r.spend])).toEqual([["A", 15], ["C", 8]]);
    expect(first.rows[0]).toMatchObject({ purchases: 1, purchase_value: 50, roas: 3.33, cpc: 1.5 });
    expect(first.row_range).toEqual({ from: 1, to: 2, of: 3 });
    expect(first.totals).toMatchObject({ spend: 24, impressions: 240, clicks: 15, purchases: 3, purchase_value: 140 });
    const before = calls.filter((c) => c.method === "POST").length;
    const second = await run({ adAccountId: "act_1", cursor: first.next_cursor });
    expect(calls.filter((c) => c.method === "POST").length).toBe(before);
    expect(second.rows.map((r: any) => r.key)).toEqual(["B"]);
    expect(second.next_cursor).toBeNull();
    await expect(run({ adAccountId: "act_2", cursor: first.next_cursor })).resolves.toMatchObject({ error: expect.stringMatching(/another ad account/) });
  });

  it("hands back a cursor while Meta is still building the report", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    graph((c) => {
      if (c.method === "POST") return { report_run_id: "7" };
      if (c.url.pathname.endsWith("/act_1")) return { timezone_name: "America/Los_Angeles" };
      return { id: "7", account_id: "1", async_status: "Job Running", async_percent_completion: 40 };
    });
    const pending = run({ adAccountId: "act_1", lastDays: 30 });
    await vi.advanceTimersByTimeAsync(45_000);
    const out = await pending;
    expect(out.status).toBe("running");
    expect(out.progress[0]).toMatchObject({ run: "7", percent: 40 });
    expect(decodeCursor(out.next_cursor).blocks[0].run).toBe("7");
  });

  it("refuses a cursor carrying a report run of another ad account", async () => {
    graph((c) => {
      if (/^\/v[\d.]+\/\d+$/.test(c.url.pathname)) return { id: "55", account_id: "2", async_status: "Job Completed", async_percent_completion: 100 };
      return { data: [row("SECRET", 999, 1, 1)], paging: {} };
    });
    const forged = encodeCursor({ v: 1, account: "act_1", group: "product_id", sort: "spend", match: null, size: 50, offset: 0, campaigns: [], blocks: [{ since: "2026-11-01", until: "2026-11-30", run: "55" }], started: 0 });
    const out = await run({ adAccountId: "act_1", cursor: forged });
    expect(out.error).toMatch(/another ad account/);
    expect(JSON.stringify(out)).not.toContain("SECRET");
  });

  it("keeps the cursor when Meta answers with a temporary error while polling", async () => {
    graph((c) => {
      if (c.method === "POST") return { report_run_id: "8" };
      if (c.url.pathname.endsWith("/act_1")) return { timezone_name: "Europe/Paris" };
      return new Response(JSON.stringify({ error: { message: "Please retry", type: "OAuthException", code: 2 } }), { status: 500 });
    });
    const out = await run({ adAccountId: "act_1", lastDays: 30 });
    expect(out.status).toBe("running");
    expect(decodeCursor(out.next_cursor).blocks[0].run).toBe("8");
  });
});
