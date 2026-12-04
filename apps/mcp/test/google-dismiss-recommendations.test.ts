import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";

type Call = { url: URL; body: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError });
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
const run = (args: object) =>
  collect("google_ads", config).find((t) => t.name === "google_ads_dismiss_recommendations")!
    .handler({ customerId: "990-000-0001", currency: "EUR", ...args }).then(parsed);
const A = "customers/9900000001/recommendations/aaa";
const B = "customers/9900000001/recommendations/bbb";
function stub(dismissed: string[]) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    let body: any;
    try { body = typeof init.body === "string" ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
    calls.push({ url, body });
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "access" });
    if (url.pathname.endsWith("recommendations:dismiss")) return Response.json({ results: body.operations.map((o: any) => ({ resourceName: o.resourceName })) });
    if (String(body?.query).includes("FROM recommendation")) return Response.json({ results: [A, B].map((n) => ({ recommendation: { resourceName: n, dismissed: dismissed.includes(n) } })) });
    return Response.json({ results: [{ customer: { id: "9900000001", currencyCode: "EUR", testAccount: false } }] });
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe("google_ads_dismiss_recommendations", () => {
  it("is a write", () => { expect(writeToolNames("google_ads")).toContain("google_ads_dismiss_recommendations"); });
  it("previews, then dismisses once with the plan hash and reads the state back", async () => {
    stub([A, B]);
    const preview = await run({ resourceNames: [A, B, A] });
    expect(preview).toMatchObject({ applied: false, dismiss: [A, B] });
    expect(calls).toHaveLength(0);
    await expect(run({ resourceNames: [A, B], confirm: true })).rejects.toThrow("expectedPlanHash");
    const r = await run({ resourceNames: [A, B], confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: true, dismissed: [A, B], verification: { confirmed: true } });
    const dismiss = calls.filter((c) => c.url.pathname.endsWith("recommendations:dismiss"));
    expect(dismiss).toHaveLength(1);
    expect(dismiss[0].url.pathname).toBe("/v26/customers/9900000001/recommendations:dismiss");
    expect(dismiss[0].body).toEqual({ operations: [{ resourceName: A }, { resourceName: B }], partialFailure: true });
  });
  it("says which ones Google kept", async () => {
    stub([A]);
    const preview = await run({ resourceNames: [A, B] });
    const r = await run({ resourceNames: [A, B], confirm: true, expectedPlanHash: preview.planHash });
    expect(r.verification).toEqual({ confirmed: false, notDismissed: [B] });
  });
  it("refuses a recommendation of another customer before any call", async () => {
    stub([]);
    await expect(run({ resourceNames: ["customers/1111111111/recommendations/x"] })).rejects.toThrow("selected customer");
    expect(calls).toHaveLength(0);
  });
});
