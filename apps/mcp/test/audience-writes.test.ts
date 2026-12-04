import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allTools, collect, writeToolNames } from "../src/registry";
import { listTools } from "../src/gateway";
import { TIKTOK_EXTENDED_WRITES } from "../src/tiktok-writes";
import { PINTEREST_EXTENDED_WRITES } from "../src/pinterest-writes";
import { DEFERRED_X_ADS_WRITES } from "../src/sources/x_ads/tools";
import { auditSnapshot } from "@get-mcp-ads/db/audit";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const EMAIL = createHash("sha256").update("test@example.com").digest("hex");
const PHONE = createHash("sha256").update("33600000000").digest("hex");
type Call = { url: URL; method: string; body: any; headers: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError, _meta: r._meta });
const handler = (platform: Parameters<typeof collect>[0], config: unknown, name: string) => collect(platform, config).find((t) => t.name === name)!.handler;
function stub(answer: (c: Call) => unknown) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    let body: any = init.body;
    try { body = typeof body === "string" ? JSON.parse(body) : body; } catch { }
    const call = { url, method: init.method || "GET", body, headers: init.headers };
    calls.push(call);
    const value = answer(call);
    return value instanceof Response ? value : Response.json(value);
  }));
}
afterEach(() => vi.unstubAllGlobals());

const NEW_WRITES = {
  tiktok_ads: ["tiktok_upload_audience_file", "tiktok_create_audience_from_file", "tiktok_create_rule_audience", "tiktok_create_lookalike_audience"],
  pinterest_ads: ["pinterest_create_customer_list", "pinterest_create_audience"],
  x_ads: ["x_ads_create_custom_audience", "x_ads_update_custom_audience_users"],
} as const;

describe("audience tools", () => {
  it("are writes, discovered on demand and absent from the starter list, with X reads beside them", async () => {
    for (const [platform, names] of Object.entries(NEW_WRITES))
      for (const name of names) expect(writeToolNames(platform as keyof typeof NEW_WRITES)).toContain(name);
    expect(TIKTOK_EXTENDED_WRITES).toEqual(expect.arrayContaining(NEW_WRITES.tiktok_ads));
    for (const name of NEW_WRITES.pinterest_ads) expect(PINTEREST_EXTENDED_WRITES.has(name)).toBe(true);
    for (const name of NEW_WRITES.x_ads) expect(DEFERRED_X_ADS_WRITES.has(name)).toBe(true);
    for (const name of ["x_ads_list_custom_audiences", "x_ads_get_custom_audience", "x_ads_list_custom_audience_targeted"]) expect(allTools().find((t) => t.name === name)?.write).toBe(false);
    const sql = vi.fn(async () => Object.keys(NEW_WRITES).map((platform) => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
    const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
    const listed = (await listTools(sql, account, undefined, {} as never)).map((t) => t.name);
    for (const names of Object.values(NEW_WRITES)) for (const name of names) expect(listed).not.toContain(name);
  });

  it("keep hashed members out of audit snapshots", () => {
    const snapshot = JSON.stringify(auditSnapshot({ account_id: "abc123", members: [{ emailSha256: EMAIL, phoneSha256: PHONE }] }));
    expect(snapshot).not.toContain(EMAIL);
    expect(snapshot).not.toContain(PHONE);
  });
});

describe("Pinterest customer lists and audiences", () => {
  const config = { accessToken: "fixture", logLevel: "error" } as const;
  const run = (name: string, args: object) => handler("pinterest_ads", config, name)({ adAccountId: "549000000001", ...args }).then(parsed);
  const account = { id: "549000000001", name: "Get MCP Ads", currency: "EUR" };

  it("previews a customer list by counts only, with phones in multi-field rows", async () => {
    stub(() => ({}));
    const both = await run("pinterest_create_customer_list", { name: "ISO list", members: [{ emailSha256: EMAIL, phoneSha256: PHONE }] });
    expect(both).toMatchObject({ applied: false, path: "/ad_accounts/549000000001/customer_lists", payload: { name: "ISO list", format: "records_v2", members: 1, emails: 1, phones: 1 } });
    expect(JSON.stringify(both)).not.toContain(EMAIL);
    expect((await run("pinterest_create_customer_list", { name: "ISO list", members: [{ emailSha256: EMAIL }] })).payload.format).toBe("records EMAIL");
    expect((await run("pinterest_create_customer_list", { name: "ISO list", members: [{ emailSha256: "test@example.com" }], confirm: true })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("creates the list once and reads it back in the same account", async () => {
    stub(({ url, method }) => method === "POST" ? { id: "3972849", name: "ISO list", status: "PROCESSING", num_uploaded_user_records: 1 }
      : url.pathname.endsWith("/customer_lists/3972849") ? { id: "3972849", name: "ISO list", ad_account_id: "549000000001", status: "PROCESSING" } : account);
    const r = await run("pinterest_create_customer_list", { name: "ISO list", members: [{ emailSha256: EMAIL, phoneSha256: PHONE }], confirm: true });
    expect(r).toMatchObject({ applied: true, id: "3972849", verification: { confirmed: true, status: "PROCESSING" } });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url.pathname).toBe("/v5/ad_accounts/549000000001/customer_lists");
    expect(posts[0].body).toEqual({ name: "ISO list", records_v2: [{ email: EMAIL, hashed_phone_number: PHONE }] });
    stub(({ method }) => method === "POST" ? { id: "3972850", name: "Emails" } : { id: "3972850", name: "Emails" });
    await run("pinterest_create_customer_list", { name: "Emails", members: [{ emailSha256: EMAIL }, { emailSha256: PHONE }], confirm: true });
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ name: "Emails", records: `${EMAIL},${PHONE}`, list_type: "EMAIL" });
  });

  it("turns an owned customer list into an audience and reads it back", async () => {
    stub(({ url, method }) => method === "POST" ? { id: "2542623177808", name: "ISO customers", audience_type: "CUSTOMER_LIST", status: "INITIALIZING" }
      : url.pathname.endsWith("/audiences/2542623177808") ? { id: "2542623177808", name: "ISO customers", audience_type: "CUSTOMER_LIST", ad_account_id: "549000000001", status: "TOO_SMALL", size: 0 }
      : url.pathname.endsWith("/customer_lists/3972849") ? { id: "3972849" } : account);
    const r = await run("pinterest_create_audience", { name: "ISO customers", audienceType: "CUSTOMER_LIST", rule: { customer_list_id: "3972849" }, confirm: true });
    expect(r).toMatchObject({ applied: true, id: "2542623177808", verification: { confirmed: true, status: "TOO_SMALL", size: 0 } });
    expect(calls.some((c) => c.url.pathname.endsWith("/customer_lists/3972849"))).toBe(true);
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ ad_account_id: "549000000001", name: "ISO customers", audience_type: "CUSTOMER_LIST", rule: { customer_list_id: "3972849" } });
  });

  it("checks the visitor tag and actalike seeds in this account before posting", async () => {
    stub(({ url }) => url.pathname.endsWith("/conversion_tags/2610000000001") ? new Response(JSON.stringify({ code: 404, message: "Not found" }), { status: 404 }) : account);
    const visitor = await run("pinterest_create_audience", { name: "Visitors", audienceType: "VISITOR", rule: { visitor_source_id: "2610000000001", retention_days: 30, event: "pagevisit" }, confirm: true });
    expect(visitor).toMatchObject({ applied: false, outcome: "not_applied", isError: true });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    stub(() => account);
    for (const rule of [{}, { visitor_source_id: "tag" }]) expect((await run("pinterest_create_audience", { name: "Visitors", audienceType: "VISITOR", rule, confirm: true })).error).toContain("visitor_source_id");
    for (const rule of [{ seed_id: ["2542623177808"], country: "FR" }, { seed_id: [], country: "FR", percentage: 5 }]) expect((await run("pinterest_create_audience", { name: "Actalike", audienceType: "ACTALIKE", rule, confirm: true })).error).toContain("ACTALIKE");
    expect((await run("pinterest_create_audience", { name: "Visitors", audienceType: "VISITOR", rule: { visitor_source_id: ["2610000000001"] }, confirm: true })).error).toContain("one tag ID string");
    expect((await run("pinterest_create_audience", { name: "Engaged", audienceType: "ENGAGEMENT", rule: { engagement_type: "click", retention_days: 30 }, confirm: true })).error).toContain("lookback_window");
    expect((await run("pinterest_create_audience", { name: "Visitors", audienceType: "VISITOR", rule: { visitor_source_id: "2610000000001", retention_days: 900 }, confirm: true })).error).toContain("540");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("reports a refusal of the creation as conclusive", async () => {
    stub(({ method }) => method === "POST" ? new Response(JSON.stringify({ code: 2, message: "Audience too small" }), { status: 400 }) : account);
    expect(await run("pinterest_create_customer_list", { name: "ISO list", members: [{ emailSha256: EMAIL }], confirm: true })).toMatchObject({ applied: false, outcome: "rejected", isError: true });
  });
});

describe("X Ads custom audiences", () => {
  const config = { accessToken: "private-test-token", allowedAccountIds: ["abc123"], scope: "ads.read ads.write media.write offline.access" };
  const run = (name: string, args: object) => handler("x_ads", config, name)(args).then(parsed);
  const mcp = (value: unknown) => new Response(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(value) }] } })}\r\n\r\n`, { headers: { "content-type": "text/event-stream" } });
  const list = { id: "1nmth", name: "ISO list", audience_type: "CRM", targetable: false, reasons_not_targetable: ["PROCESSING"], audience_size: null };
  const x = (users: () => unknown, audience: unknown = list) => ({ url }: Call) => url.pathname === "/mcp" ? mcp({ data: audience }) : users();
  const members = [{ emailSha256: EMAIL, phoneSha256: PHONE }];

  it("creates a customer list shell through the official MCP once", async () => {
    stub(() => mcp({ data: list }));
    expect(await run("x_ads_create_custom_audience", { account_id: "abc123", name: "ISO list" })).toMatchObject({ applied: false, action: "x_ads_create_custom_audience" });
    expect(calls).toHaveLength(0);
    await run("x_ads_create_custom_audience", { account_id: "abc123", name: "ISO list", confirm: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.params).toEqual({ name: "create_custom_audience", arguments: { account_id: "abc123", name: "ISO list" } });
  });

  it("previews members by counts only and refuses raw identifiers before HTTP", async () => {
    stub(() => ({}));
    const preview = await run("x_ads_update_custom_audience_users", { account_id: "abc123", custom_audience_id: "1nmth", members });
    expect(preview).toMatchObject({ applied: false, operation: "Update", members: 1, emails: 1, phones: 1 });
    expect(JSON.stringify(preview)).not.toContain(EMAIL);
    await expect(run("x_ads_update_custom_audience_users", { account_id: "abc123", custom_audience_id: "1nmth", members: [{ emailSha256: "test@example.com" }], confirm: true })).rejects.toThrow();
    await expect(run("x_ads_update_custom_audience_users", { account_id: "foreign", custom_audience_id: "1nmth", members, confirm: true })).rejects.toThrow("not selected");
    expect(calls).toHaveLength(0);
  });

  it("checks the list in the account, sends one atomic batch of digests and reads the audience back", async () => {
    stub(x(() => ({ data: { success_count: 1, total_count: 1 }, request: { params: {} } })));
    const r = await run("x_ads_update_custom_audience_users", { account_id: "abc123", custom_audience_id: "1nmth", members, confirm: true });
    expect(r).toMatchObject({ applied: true, result: { success_count: 1, total_count: 1 }, audience: { id: "1nmth", audience_type: "CRM", targetable: false } });
    const upload = calls.filter((c) => c.url.pathname !== "/mcp");
    expect(upload).toHaveLength(1);
    expect(upload[0].url.href).toBe("https://ads-api.x.com/12/accounts/abc123/custom_audiences/1nmth/users");
    expect(upload[0].headers.Authorization).toBe("Bearer private-test-token");
    expect(upload[0].body).toEqual([{ operation_type: "Update", params: { users: [{ email: [EMAIL], phone_number: [PHONE] }] } }]);
    expect(JSON.stringify(r)).not.toContain("private-test-token");
  });

  it("sends nothing to a list outside the account or of another type", async () => {
    stub(x(() => ({}), { ...list, id: "other" }));
    expect(await run("x_ads_update_custom_audience_users", { account_id: "abc123", custom_audience_id: "1nmth", members, confirm: true })).toMatchObject({ applied: false, outcome: "not_applied" });
    stub(x(() => ({}), { ...list, audience_type: "FLEXIBLE" }));
    expect((await run("x_ads_update_custom_audience_users", { account_id: "abc123", custom_audience_id: "1nmth", members, confirm: true })).error).toContain("FLEXIBLE");
    expect(calls.every((c) => c.url.pathname === "/mcp")).toBe(true);
  });

  it("classifies X's answers: refusal, rate limit, server error and partial batch", async () => {
    const args = { account_id: "abc123", custom_audience_id: "1nmth", members, confirm: true };
    stub(x(() => new Response(JSON.stringify({ errors: [{ code: "UNAUTHORIZED_ACCESS", message: "This request is not properly authenticated" }] }), { status: 401 })));
    expect(await run("x_ads_update_custom_audience_users", args)).toMatchObject({ applied: false, outcome: "rejected", status: 401, error: "This request is not properly authenticated", isError: true });
    stub(x(() => new Response("", { status: 429, headers: { "retry-after": "60" } })));
    expect(await run("x_ads_update_custom_audience_users", args)).toMatchObject({ applied: false, outcome: "rate_limited", _meta: { providerNotApplied: "rate_limited" } });
    stub(x(() => new Response("oops", { status: 503 })));
    expect(await run("x_ads_update_custom_audience_users", args)).toMatchObject({ applied: false, outcome: "unknown", retrySafe: false });
    stub(x(() => ({ data: { success_count: 0, total_count: 1 }, operation_errors: [[{ message: "Invalid hash" }]] })));
    expect(await run("x_ads_update_custom_audience_users", args)).toMatchObject({ applied: false, outcome: "rejected", error: "Invalid hash" });
    expect(calls.filter((c) => c.url.pathname !== "/mcp")).toHaveLength(1);
  });
});
