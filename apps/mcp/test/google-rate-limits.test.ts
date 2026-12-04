import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { nativePayload } from "../src/launcher/engine";
import { nextPacificMidnight } from "../src/google-ads-writes";

const cid = "9900000002", root = `customers/${cid}/`;
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev", loginCustomerId: "9900000006" };
const args = { customerId: cid, currency: "EUR", testAccountOnly: true, operations: [{ kind: "adGroupOperation", create: { name: "Test", campaign: root + "campaigns/123" } }] };
const tool = (name: string) => collect("google_ads", config).find((t) => t.name === name)!;
const data = (r: any) => JSON.parse(r.content[0].text);
const failure = (errors: unknown[], status = 429) => () => Response.json({ error: { code: status, message: "Resource has been exhausted (e.g. check quota).", status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure", errors, requestId: "req" }] } }, { status });
const quota = (code: string, retryDelay?: string) => failure([{ errorCode: { quotaError: code }, message: "Too many requests.", ...(retryDelay ? { details: { quotaErrorDetails: { rateScope: "DEVELOPER", rateName: "Number of operations", retryDelay } } } : {}) }]);
let mutates: string[];
function google(reply: { search?: () => Response; mutate?: () => Response | Promise<Response> } = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("oauth2")) return Response.json({ access_token: "x" });
    if (url.endsWith("search")) return reply.search?.() ?? Response.json({ results: [{ customer: { id: cid, currencyCode: "EUR", testAccount: true } }] });
    mutates.push(url);
    return reply.mutate?.() ?? Response.json({ mutateOperationResponses: [{ adGroupResult: { resourceName: root + "adGroups/1" } }] });
  }));
}
async function confirmed(extra: Record<string, unknown> = {}) {
  const plan = data(await tool("google_ads_apply_plan").handler({ ...args, ...extra }));
  return (await tool("google_ads_apply_plan").handler({ ...args, ...extra, confirm: true, expectedPlanHash: plan.planHash })) as any;
}
beforeEach(() => { mutates = []; vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-30T16:56:30Z")); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Google quota refusals on apply_plan", () => {
  it("waits for the daily operations quota until the next Pacific midnight, and says so", async () => {
    google({ mutate: quota("RESOURCE_EXHAUSTED", "86400s") });
    const result = await confirmed();
    expect(result).toMatchObject({ isError: true, _meta: { providerNotApplied: "rate_limited", providerRetryAt: "2026-10-31T07:05:00.000Z" } });
    const receipt = data(result);
    expect(receipt).toMatchObject({ applied: false, outcome: "rate_limited", quota: "daily_operations", httpStatus: 429, customerId: cid, errors: [{ code: { quotaError: "RESOURCE_EXHAUSTED" } }] });
    expect(receipt.planHash).toMatch(/^[a-f0-9]{64}$/);
    expect(receipt.error).toContain("midnight Pacific");expect(receipt.error).toContain("Nothing was created");
    expect(mutates).toHaveLength(1);
    expect(() => nativePayload(result)).toThrow("resume after 2026-10-31T07:05:00.000Z");
  });
  it.each([
    ["30 October, daylight time", "2026-10-30T16:56:30Z", "2026-10-31T07:00:00.000Z"],
    ["the night daylight time ends, before the change", "2026-11-01T08:30:00Z", "2026-11-02T08:00:00.000Z"],
    ["the night daylight time starts, before the change", "2026-03-08T09:30:00Z", "2026-03-09T07:00:00.000Z"],
    ["the last day of the year", "2026-12-31T23:00:00Z", "2027-01-01T08:00:00.000Z"],
    ["one second before midnight", "2026-10-31T06:59:59Z", "2026-10-31T07:00:00.000Z"],
  ])("finds the next Pacific midnight on %s", (_, now, midnight) => {
    expect(new Date(nextPacificMidnight(Date.parse(now))).toISOString()).toBe(midnight);
  });
  it.each([
    ["RESOURCE_TEMPORARILY_EXHAUSTED", quota("RESOURCE_TEMPORARILY_EXHAUSTED"), 60],
    ["RESOURCE_TEMPORARILY_EXHAUSTED with a longer retryDelay", quota("RESOURCE_TEMPORARILY_EXHAUSTED", "90s"), 90],
    ["a shorter retryDelay", quota("RESOURCE_TEMPORARILY_EXHAUSTED", "5s"), 60],
    ["a bare 429", () => Response.json({ error: { code: 429, message: "Quota exceeded for quota metric 'Requests' per minute", status: "RESOURCE_EXHAUSTED" } }, { status: 429 }), 60],
  ])("retries the per-minute limit after a minute: %s", async (_, mutate, seconds) => {
    google({ mutate });
    const result = await confirmed();
    expect(result._meta).toEqual({ providerNotApplied: "rate_limited", providerRetryAt: new Date(Date.parse("2026-10-30T16:56:30Z") + seconds * 1000).toISOString() });
    expect(data(result).quota).toBe("short_term");
  });
  it("waits when the account read before the mutate is refused for quota, without sending it", async () => {
    google({ search: quota("RESOURCE_TEMPORARILY_EXHAUSTED") });
    expect((await confirmed())._meta).toMatchObject({ providerNotApplied: "rate_limited" });
    expect(mutates).toHaveLength(0);
  });
  it("keeps every other answer as it was", async () => {
    google({ mutate: failure([{ errorCode: { dateError: "CANNOT_SET_DATE_TO_PAST" }, message: "Past date" }], 400) });
    const rejected = await confirmed();
    expect(rejected._meta).toBeUndefined();expect(data(rejected)).toMatchObject({ applied: false, outcome: "rejected", httpStatus: 400 });
    google({ mutate: failure([{ errorCode: { quotaError: "RESOURCE_EXHAUSTED" } }], 500) });
    await expect(confirmed()).rejects.toThrow("Google Ads");
    google({ mutate: () => Promise.reject(new TypeError("network lost")) });
    await expect(confirmed()).rejects.toThrow("network lost");
    google({ mutate: quota("RESOURCE_EXHAUSTED") });
    await expect(tool("google_ads_apply_plan").handler({ ...args, validateOnly: true })).rejects.toThrow("RESOURCE_EXHAUSTED");
  });
});

describe("Google quota refusals on the other writes", () => {
  it.each([
    ["google_ads_update_campaign_status", { customerId: cid, campaignId: "456", status: "ENABLED" }],
    ["google_ads_rename_campaign", { customerId: cid, campaignId: "456", name: "Renamed" }],
    ["google_ads_update_adgroup_status", { customerId: cid, adGroupId: "789", status: "PAUSED" }],
  ])("%s refused for the daily quota waits for midnight Pacific", async (name, input) => {
    google({ mutate: quota("RESOURCE_EXHAUSTED") });
    const result = (await tool(name).handler({ ...input, confirm: true })) as any;
    expect(result).toMatchObject({ isError: true, _meta: { providerNotApplied: "rate_limited", providerRetryAt: "2026-10-31T07:05:00.000Z" } });
    expect(mutates).toHaveLength(1);
  });
  it("keeps their other refusals thrown, and a validation refused for quota too", async () => {
    google({ mutate: failure([{ errorCode: { fieldError: "REQUIRED" } }], 400) });
    await expect(tool("google_ads_update_campaign_status").handler({ customerId: cid, campaignId: "456", status: "ENABLED", confirm: true })).rejects.toThrow("REQUIRED");
    google({ mutate: quota("RESOURCE_EXHAUSTED") });
    await expect(tool("google_ads_create_campaign").handler({ customerId: cid, name: "C", channelType: "SEARCH", dailyBudget: 10, euPoliticalAdvertising: false, validateOnly: true })).rejects.toThrow("RESOURCE_EXHAUSTED");
  });
  it("waits for a conversion action refused for quota, and a video upload whose account read was", async () => {
    google({ mutate: quota("RESOURCE_TEMPORARILY_EXHAUSTED") });
    const conversion = { customerId: cid, currency: "EUR", name: "Sign-up", category: "SIGNUP", testAccountOnly: true };
    const preview = data(await tool("google_ads_create_conversion_action").handler(conversion));
    const created = (await tool("google_ads_create_conversion_action").handler({ ...conversion, confirm: true, expectedPlanHash: preview.planHash })) as any;
    expect(created._meta).toMatchObject({ providerNotApplied: "rate_limited" });
    expect(mutates).toHaveLength(1);
    mutates = [];
    google({ search: quota("RESOURCE_EXHAUSTED") });
    const video = { customerId: cid, currency: "EUR", testAccountOnly: true, bytesBase64: "aGVsbG8=", mimeType: "video/mp4", title: "Test", description: "Synthetic", visibility: "UNLISTED" };
    const plan = data(await tool("google_ads_upload_video").handler(video));
    const uploaded = (await tool("google_ads_upload_video").handler({ ...video, confirm: true, expectedPlanHash: plan.planHash })) as any;
    expect(uploaded._meta).toMatchObject({ providerNotApplied: "rate_limited", providerRetryAt: "2026-10-31T07:05:00.000Z" });
    expect(mutates).toHaveLength(0);
    expect((fetch as any).mock.calls.some(([url]: string[]) => url.includes("resumable"))).toBe(false);
  });
  it("waits for a video upload whose start was refused for quota, before any byte was sent", async () => {
    const puts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "x" });
      if (url.endsWith("search")) return Response.json({ results: [{ customer: { id: cid, currencyCode: "EUR", testAccount: true } }] });
      if (url.includes("resumable")) return quota("RESOURCE_TEMPORARILY_EXHAUSTED", "90s")();
      puts.push(`${init.method} ${url}`);
      return new Response("", { status: 500 });
    }));
    const video = { customerId: cid, currency: "EUR", testAccountOnly: true, bytesBase64: "aGVsbG8=", mimeType: "video/mp4", title: "Test", description: "Synthetic", visibility: "UNLISTED" };
    const plan = data(await tool("google_ads_upload_video").handler(video));
    const uploaded = (await tool("google_ads_upload_video").handler({ ...video, confirm: true, expectedPlanHash: plan.planHash })) as any;
    expect(uploaded._meta).toEqual({ providerNotApplied: "rate_limited", providerRetryAt: "2026-10-30T16:58:00.000Z" });
    expect(puts).toEqual([]);
    expect(() => nativePayload(uploaded)).toThrow("resume after 2026-10-30T16:58:00.000Z");
  });
});
