import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";
import { listTools } from "../src/gateway";
import { DEFERRED_META_WRITES } from "../src/meta-writes";
import { TIKTOK_EXTENDED_WRITES } from "../src/tiktok-writes";
import { PINTEREST_EXTENDED_WRITES } from "../src/pinterest-writes";
import { GOOGLE_EXTENDED_WRITES, googleSendTo } from "../src/google-ads-writes";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

type Call = { url: URL; method: string; body: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError });
const handler = (platform: Parameters<typeof collect>[0], config: unknown, name: string) =>
  collect(platform, config).find((t) => t.name === name)!.handler;
function stub(answer: (c: Call) => unknown) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = init.method || "GET";
    let body: any = init.body;
    try { body = typeof body === "string" ? JSON.parse(body) : body; } catch { body = new URLSearchParams(body); }
    const call = { url, method, body };
    calls.push(call);
    const value = answer(call);
    return value instanceof Response ? value : Response.json(value);
  }));
}
afterEach(() => vi.unstubAllGlobals());

const NEW_TOOLS = {
  meta_ads: ["meta_create_pixel"],
  tiktok_ads: ["tiktok_create_pixel", "tiktok_update_pixel_settings", "tiktok_create_pixel_event"],
  pinterest_ads: ["pinterest_create_conversion_tag"],
  google_ads: ["google_ads_create_conversion_action"],
} as const;

describe("conversion tag tools", () => {
  it("are writes, discovered on demand and absent from the starter list", async () => {
    for (const [platform, names] of Object.entries(NEW_TOOLS))
      for (const name of names) expect(writeToolNames(platform as keyof typeof NEW_TOOLS)).toContain(name);
    expect(DEFERRED_META_WRITES.has("meta_create_pixel")).toBe(true);
    expect(TIKTOK_EXTENDED_WRITES).toEqual(expect.arrayContaining(NEW_TOOLS.tiktok_ads));
    expect(PINTEREST_EXTENDED_WRITES.has("pinterest_create_conversion_tag")).toBe(true);
    expect(GOOGLE_EXTENDED_WRITES.has("google_ads_create_conversion_action")).toBe(true);
    const sql = vi.fn(async () => Object.keys(NEW_TOOLS).map((platform) => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
    const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
    const listed = (await listTools(sql, account, undefined, {} as never)).map((t) => t.name);
    for (const names of Object.values(NEW_TOOLS)) for (const name of names) expect(listed).not.toContain(name);
  });
});

describe("meta_create_pixel", () => {
  const run = (args: object) => handler("meta_ads", { accessToken: "private-token", apiVersion: "v26.0" }, "meta_create_pixel")({ adAccountId: "act_123", name: "example.com", ...args }).then(parsed);

  it("previews without calling Meta", async () => {
    stub(() => ({}));
    const r = await run({});
    expect(r).toMatchObject({ applied: false, adAccountId: "act_123", payload: { name: "example.com" } });
    expect(calls).toHaveLength(0);
  });

  it("creates one pixel on the ad account edge and reads it back", async () => {
    stub(({ url, method }) => method === "POST" ? { id: "900" } : url.pathname.endsWith("/adspixels") ? { data: [] } : url.pathname.endsWith("/900") ? { id: "900", name: "example.com" } : { id: "act_123", currency: "EUR" });
    const r = await run({ confirm: true });
    expect(r).toMatchObject({ applied: true, result: { id: "900" }, verification: { confirmed: true } });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url.pathname).toBe("/v26.0/act_123/adspixels");
    expect(posts[0].body.get("name")).toBe("example.com");
    expect(JSON.stringify(r)).not.toContain("private-token");
  });

  it("returns the existing pixel instead of creating a second one", async () => {
    stub(({ url }) => url.pathname.endsWith("/adspixels") ? { data: [{ id: "777", name: "Site" }] } : { id: "act_123", currency: "EUR" });
    const r = await run({ confirm: true });
    expect(r).toMatchObject({ applied: false, outcome: "not_applied", existingPixels: [{ id: "777", name: "Site" }] });
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
});

describe("tiktok_create_pixel and tiktok_update_pixel_settings", () => {
  const config = { accessToken: "secret-fixture" };
  const run = (name: string, args: object) => handler("tiktok_ads", config, name)({ advertiserId: "7990000000000000001", ...args }).then(parsed);
  const answer = (pixel: Record<string, unknown>) => ({ url, method }: Call) => ({
    code: 0, request_id: "fixture",
    data: url.pathname.endsWith("/advertiser/info/") ? { list: [{ advertiser_id: "7990000000000000001", currency: "EUR" }] }
      : method === "POST" ? (url.pathname.endsWith("/pixel/create/") ? { pixel_id: "7001", pixel_code: "CABC123" } : {})
      : { pixels: [{ pixel_id: "7001", pixel_code: "CABC123", pixel_name: "example.com", pixel_setup_mode: "DEVELOPER", ...pixel }] },
  });

  it("previews, then creates the pixel and returns its public code", async () => {
    stub(answer({}));
    expect(await run("tiktok_create_pixel", { pixelName: "example.com" })).toMatchObject({ applied: false, payload: { pixel_name: "example.com" } });
    expect(calls).toHaveLength(0);
    const r = await run("tiktok_create_pixel", { pixelName: "example.com", confirm: true });
    expect(r).toMatchObject({ applied: true, verification: { confirmed: true, pixelId: "7001", pixelCode: "CABC123" } });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url.pathname).toBe("/open_api/v1.3/pixel/create/");
    expect(posts[0].body).toEqual({ advertiser_id: "7990000000000000001", pixel_name: "example.com" });
    expect(calls.find((c) => c.url.pathname.endsWith("/pixel/list/"))!.url.searchParams.get("page_size")).toBe("20");
  });

  it("rejects names TikTok refuses before any call", async () => {
    stub(answer({}));
    expect((await run("tiktok_create_pixel", { pixelName: "x".repeat(41), confirm: true })).error).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("turns automatic collection off on an owned pixel only", async () => {
    stub(answer({ enable_expanded_data_sharing: false }));
    const r = await run("tiktok_update_pixel_settings", { pixelId: "7001", expandedDataSharing: false, confirm: true });
    expect(r).toMatchObject({ applied: true, verification: { confirmed: true } });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url.pathname).toBe("/open_api/v1.3/pixel/update/");
    expect(post.body).toEqual({ advertiser_id: "7990000000000000001", pixel_id: "7001", pixel_name: "", enable_expanded_data_sharing: false });
    stub(({ url }) => ({ code: 0, data: url.pathname.endsWith("/advertiser/info/") ? { list: [{ advertiser_id: "7990000000000000001", currency: "EUR" }] } : { pixels: [] } }));
    expect((await run("tiktok_update_pixel_settings", { pixelId: "9999", expandedDataSharing: false, confirm: true })).error).toContain("does not belong");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect((await run("tiktok_update_pixel_settings", { pixelId: "7001" })).error).toContain("at least one");
  });

  it("adds the standard event a CONVERT ad group optimises for, once, on an owned pixel", async () => {
    stub(answer({ events: [] }));
    expect(await run("tiktok_create_pixel_event", { pixelId: "7001", eventType: "ON_WEB_REGISTER" })).toMatchObject({ applied: false, payload: { pixel_id: "7001", pixel_events: [{ event_type: "ON_WEB_REGISTER" }] } });
    expect(calls).toHaveLength(0);
    const r = await run("tiktok_create_pixel_event", { pixelId: "7001", eventType: "ON_WEB_REGISTER", eventName: "Sign-up", confirm: true });
    expect(r).toMatchObject({ applied: true, verification: { confirmed: false, pending: true } });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url.pathname).toBe("/open_api/v1.3/pixel/event/create/");
    expect(posts[0].body).toEqual({ advertiser_id: "7990000000000000001", pixel_id: "7001", pixel_events: [{ event_type: "ON_WEB_REGISTER", event_name: "Sign-up" }] });
    stub(answer({ events: [{ event_id: "88", event_type: "ON_WEB_REGISTER", optimization_event: "ON_WEB_REGISTER", name: "Sign-up" }] }));
    const again = await run("tiktok_create_pixel_event", { pixelId: "7001", eventType: "ON_WEB_REGISTER", confirm: true });
    expect(again.error).toContain("already has a ON_WEB_REGISTER event (88)");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    stub(({ url }) => ({ code: 0, data: url.pathname.endsWith("/advertiser/info/") ? { list: [{ advertiser_id: "7990000000000000001", currency: "EUR" }] } : { pixels: [] } }));
    expect((await run("tiktok_create_pixel_event", { pixelId: "9999", eventType: "ON_WEB_REGISTER", confirm: true })).error).toContain("does not belong");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect((await run("tiktok_create_pixel_event", { pixelId: "7001", eventType: "CompleteRegistration" })).error).toBeTruthy();
  });
});

describe("pinterest_create_conversion_tag", () => {
  const config = { accessToken: "fixture", logLevel: "error" } as const;
  const run = (args: object) => handler("pinterest_ads", config, "pinterest_create_conversion_tag")({ adAccountId: "549000000001", name: "example.com", ...args }).then(parsed);

  it("previews with enhanced match off", async () => {
    stub(() => ({}));
    const r = await run({});
    expect(r).toMatchObject({ applied: false, method: "POST", path: "/ad_accounts/549000000001/conversion_tags", payload: { name: "example.com", aem_enabled: false } });
    expect(calls).toHaveLength(0);
  });

  it("creates the tag once and reads it back in the same account", async () => {
    stub(({ url, method }) => method === "POST" ? { id: "2612345678901", name: "example.com", ad_account_id: "549000000001", status: "ACTIVE" }
      : url.pathname.endsWith("/conversion_tags/2612345678901") ? { id: "2612345678901", name: "example.com", ad_account_id: "549000000001", status: "ACTIVE" }
      : { id: "549000000001", name: "Northpeak Media", currency: "EUR" });
    const r = await run({ confirm: true });
    expect(r).toMatchObject({ applied: true, tagId: "2612345678901", verification: { confirmed: true } });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(calls.find((c) => c.method === "POST")!.url.pathname).toBe("/v5/ad_accounts/549000000001/conversion_tags");
  });

  it("reports a refusal as conclusive", async () => {
    stub(({ method }) => method === "POST" ? new Response(JSON.stringify({ code: 2, message: "Not allowed" }), { status: 403 }) : { id: "549000000001" });
    expect(await run({ confirm: true })).toMatchObject({ applied: false, outcome: "rejected", isError: true });
  });
});

describe("google_ads_create_conversion_action", () => {
  const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
  const run = (args: object) => handler("google_ads", config, "google_ads_create_conversion_action")({ customerId: "990-000-0001", currency: "EUR", name: "Get MCP Ads sign-up", category: "SIGNUP", ...args }).then(parsed);
  const google = (tracking = "customers/9900000001") => ({ url, body }: Call) => {
    if (url.hostname === "oauth2.googleapis.com") return { access_token: "access" };
    if (url.pathname.endsWith("conversionActions:mutate")) return body.validateOnly ? {} : { results: [{ resourceName: "customers/9900000001/conversionActions/555" }] };
    const query = String(body.query);
    if (query.includes("conversion_tracking_setting")) return { results: [{ customer: { conversionTrackingSetting: { googleAdsConversionCustomer: tracking, conversionTrackingId: "17123456789" } } }] };
    if (query.includes("FROM conversion_action")) return { results: [{ conversionAction: { name: "Get MCP Ads sign-up", type: "WEBPAGE", status: "ENABLED", category: "SIGNUP", primaryForGoal: false,
      tagSnippets: [{ type: "WEBPAGE", pageFormat: "HTML", eventSnippet: "<script>gtag('event', 'conversion', {'send_to': 'AW-17123456789/AbC-dEf_123'});</script>" }] } }] };
    return { results: [{ customer: { id: "9900000001", currencyCode: "EUR", testAccount: false } }] };
  };

  it("previews a secondary WEBPAGE action and needs its plan hash", async () => {
    stub(google());
    const preview = await run({});
    expect(preview).toMatchObject({ applied: false, create: { type: "WEBPAGE", category: "SIGNUP", status: "ENABLED", countingType: "ONE_PER_CLICK", primaryForGoal: false } });
    expect(calls).toHaveLength(0);
    await expect(run({ confirm: true })).rejects.toThrow("expectedPlanHash");
    const r = await run({ confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: true, conversionActionId: "555", conversionTrackingId: "17123456789",
      verification: { confirmed: true, sendTo: "AW-17123456789/AbC-dEf_123", conversionId: "17123456789", label: "AbC-dEf_123" } });
    const mutate = calls.filter((c) => c.url.pathname.endsWith("conversionActions:mutate"));
    expect(mutate).toHaveLength(1);
    expect(mutate[0].body.operations[0].create.name).toBe("Get MCP Ads sign-up");
  });

  it("asks Google to validate without creating", async () => {
    stub(google());
    expect(await run({ validateOnly: true })).toMatchObject({ applied: false, validatedByGoogle: true });
    expect(calls.find((c) => c.url.pathname.endsWith("conversionActions:mutate"))!.body.validateOnly).toBe(true);
  });

  it("refuses a customer whose conversions a manager tracks", async () => {
    stub(google("customers/9999999999"));
    const preview = await run({});
    const r = await run({ confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: false, outcome: "rejected" });
    expect(r.error).toContain("9999999999");
    expect(calls.some((c) => c.url.pathname.endsWith("conversionActions:mutate"))).toBe(false);
  });

  it("reads the label from a snippet", () => {
    expect(googleSendTo([{ eventSnippet: `gtag('event', 'conversion', {"send_to": "AW-1/x_Y"})` }])).toEqual({ sendTo: "AW-1/x_Y", conversionId: "1", label: "x_Y" });
    expect(googleSendTo(undefined)).toBeNull();
  });
});
