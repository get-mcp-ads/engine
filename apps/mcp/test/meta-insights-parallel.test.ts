import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";

type Answer = (url: URL) => unknown;
function graph(answer: Answer, latency = 20) {
  let active = 0, peak = 0;
  const seen: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    seen.push(url);
    active++; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, latency));
    active--;
    const body = answer(url);
    return body instanceof Response ? body : Response.json(body);
  }));
  return { peak: () => peak, seen };
}
const purchases = (url: URL) => {
  const fields = url.searchParams.get("fields") ?? "";
  const account = url.searchParams.get("level") === "account";
  const base = { account_id: "1", date_start: "2026-12-01", date_stop: "2026-12-07", ...(account ? {} : { campaign_id: "9", campaign_name: "A" }) };
  return { data: [fields.includes("actions") ? { ...base, actions: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "3" }], action_values: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: "120" }] } : { ...base, spend: "40", impressions: "1000" }] };
};
const insights = () => collect("meta_ads", { accessToken: "x", allowedAccountIds: ["act_1"] }).find((t) => t.name === "meta_get_insights")!;
const args = { adAccountId: "act_1", level: "campaign", metrics: ["spend", "purchases", "purchaseValue", "roas"], datePreset: "last_7d", includeAccountTotals: true };
const body = (out: unknown) => JSON.parse((out as { content: { text: string }[] }).content[0].text);

describe("meta_get_insights sub-queries", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it("never runs more than three at once and merges exactly as in sequence", async () => {
    const g = graph(purchases);
    const out = body(await insights().handler(args));
    expect(g.seen.length).toBeGreaterThanOrEqual(3);
    expect(g.peak()).toBeLessThanOrEqual(3);
    expect(g.peak()).toBeGreaterThan(1);
    expect(out.data).toEqual([expect.objectContaining({ campaign_id: "9", spend: "40" })]);
    expect(out.account_totals).toEqual([expect.objectContaining({ spend: "40" })]);
    expect(out.debug.requestCount).toBe(g.seen.length);
  });
  it("sends nothing more once a sub-query fails, and never asks for totals after a failure", async () => {
    const g = graph((url) => ((url.searchParams.get("fields") ?? "").includes("actions") ? new Response(JSON.stringify({ error: { message: "Invalid parameter", code: 100 } }), { status: 400 }) : purchases(url)), 5);
    const out = await insights().handler(args) as { isError?: boolean };
    expect(out.isError).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(g.seen.filter((u) => u.searchParams.get("level") === "account")).toHaveLength(0);
    expect(g.seen.length).toBeLessThanOrEqual(2);
  });
  it("still fails when the account totals fail, instead of answering without them", async () => {
    graph((url) => (url.searchParams.get("level") === "account" ? new Response(JSON.stringify({ error: { message: "Totals refused", code: 1 } }), { status: 400 }) : purchases(url)));
    const out = await insights().handler(args) as { isError?: boolean; content: { text: string }[] };
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toMatch(/Totals refused|error/i);
  });
});
