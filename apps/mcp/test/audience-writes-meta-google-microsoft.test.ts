import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";
import { listTools } from "../src/gateway";
import { DEFERRED_META_WRITES } from "../src/meta-writes";
import { GOOGLE_EXTENDED_WRITES, googleUserList } from "../src/google-ads-writes";
import { e164, normalizeEmail } from "../src/audience-hash";
import { registerBingTools, registerBingWrites, type BingToolConfig } from "../src/sources/bing_ads/tools";
import { auditSnapshot } from "@get-mcp-ads/db/audit";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

type Call = { url: URL; method: string; body: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError });
const handler = (platform: Parameters<typeof collect>[0], config: unknown, name: string) => collect(platform, config).find((t) => t.name === name)!.handler;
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
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const EMAIL = "Jane.Doe+promo@Gmail.com ", PHONE = "+33 6 12 34 56 78";

describe("audience tools", () => {
  it("are writes, discovered on demand and absent from the starter list", async () => {
    const names = { google_ads: ["google_ads_create_user_list", "google_ads_upload_customer_match", "google_ads_create_custom_audience"], meta_ads: ["meta_add_custom_audience_users"] } as const;
    for (const [platform, list] of Object.entries(names)) for (const n of list) expect(writeToolNames(platform as keyof typeof names)).toContain(n);
    for (const n of names.google_ads) expect(GOOGLE_EXTENDED_WRITES.has(n)).toBe(true);
    expect(DEFERRED_META_WRITES.has("meta_add_custom_audience_users")).toBe(true);
    const sql = vi.fn(async () => Object.keys(names).map((platform) => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
    const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
    const listed = (await listTools(sql, account, undefined, {} as never)).map((t) => t.name);
    for (const list of Object.values(names)) for (const n of list) expect(listed).not.toContain(n);
  });

  it("normalize contacts as the platforms document, and refuse what cannot match", () => {
    expect(normalizeEmail(EMAIL)).toBe("jane.doe+promo@gmail.com");
    expect(normalizeEmail(EMAIL, true)).toBe("janedoe@gmail.com");
    expect(normalizeEmail("A.B+c@Example.com", true)).toBe("a.b+c@example.com");
    expect(e164(PHONE)).toBe("+33612345678");
    expect(e164("0033 612-345-678")).toBe("+33612345678");
    expect(() => e164("06 12 34 56 78")).toThrow("international format");
    expect(() => normalizeEmail("not an email")).toThrow("Nothing was uploaded");
  });

  it("never keeps a member in the audit snapshot", () => {
    const snapshot = JSON.stringify(auditSnapshot({ requested: { members: [{ email: EMAIL, phone: PHONE }] } }));
    expect(snapshot).not.toContain("Jane");
    expect(snapshot).not.toContain("612");
  });
});

describe("google_ads_create_user_list", () => {
  const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
  const run = (args: object) => handler("google_ads", config, "google_ads_create_user_list")({ customerId: "990-000-0001", currency: "EUR", name: "Visitors pricing", ...args }).then(parsed);
  const google = ({ url, body }: Call) => {
    if (url.hostname === "oauth2.googleapis.com") return { access_token: "access" };
    if (url.pathname.endsWith("userLists:mutate")) return body.validateOnly ? {} : { results: [{ resourceName: "customers/9900000001/userLists/777" }] };
    if (String(body.query).includes("FROM user_list")) return { results: [{ userList: { name: "Visitors pricing", type: "RULE_BASED", membershipStatus: "OPEN", eligibleForSearch: true, eligibleForDisplay: true } }] };
    return { results: [{ customer: { id: "9900000001", currencyCode: "EUR", testAccount: false } }] };
  };

  it("builds a website visitors list on the url__ rule, previews, then creates once", async () => {
    stub(google);
    const preview = await run({ kind: "website_visitors", urlRules: [{ operator: "CONTAINS", value: "example.com/pricing" }], excludeUrlRules: [{ operator: "CONTAINS", value: "/thanks" }], lookbackWindowDays: 30 });
    expect(calls).toHaveLength(0);
    expect(preview.create).toEqual({ name: "Visitors pricing", membershipStatus: "OPEN", membershipLifeSpan: "30", ruleBasedUserList: { flexibleRuleUserList: {
      inclusiveRuleOperator: "AND",
      inclusiveOperands: [{ rule: { ruleItemGroups: [{ ruleItems: [{ name: "url__", stringRuleItem: { operator: "CONTAINS", value: "example.com/pricing" } }] }] }, lookbackWindowDays: "30" }],
      exclusiveOperands: [{ rule: { ruleItemGroups: [{ ruleItems: [{ name: "url__", stringRuleItem: { operator: "CONTAINS", value: "/thanks" } }] }] } }],
    } } });
    await expect(run({ kind: "website_visitors", urlRules: [{ operator: "CONTAINS", value: "example.com/pricing" }], confirm: true })).rejects.toThrow("expectedPlanHash");
    const r = await run({ kind: "website_visitors", urlRules: [{ operator: "CONTAINS", value: "example.com/pricing" }], excludeUrlRules: [{ operator: "CONTAINS", value: "/thanks" }], lookbackWindowDays: 30, confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: true, userListId: "777", verification: { confirmed: true, type: "RULE_BASED" } });
    expect(calls.filter((c) => c.url.pathname.endsWith("userLists:mutate"))).toHaveLength(1);
  });

  it("asks Google to validate without creating", async () => {
    stub(google);
    expect(await run({ kind: "customer_match", uploadKeyType: "CONTACT_INFO", validateOnly: true })).toMatchObject({ applied: false, validatedByGoogle: true });
    const mutate = calls.find((c) => c.url.pathname.endsWith("userLists:mutate"))!;
    expect(mutate.body).toMatchObject({ validateOnly: true, operations: [{ create: { crmBasedUserList: { uploadKeyType: "CONTACT_INFO", dataSourceType: "FIRST_PARTY" }, membershipLifeSpan: "540" } }] });
  });

  it("builds combinations and lookalikes in the selected customer only", () => {
    expect(googleUserList("9900000001", { kind: "combined", name: "Not customers", rules: [{ operator: "ANY", userListIds: ["1", "2"] }, { operator: "NONE", userListIds: ["3"] }] }).logicalUserList).toEqual({ rules: [
      { operator: "ANY", ruleOperands: [{ userList: "customers/9900000001/userLists/1" }, { userList: "customers/9900000001/userLists/2" }] },
      { operator: "NONE", ruleOperands: [{ userList: "customers/9900000001/userLists/3" }] },
    ] });
    expect(googleUserList("9900000001", { kind: "lookalike", name: "Lookalike", seedUserListIds: ["9"], expansionLevel: "BALANCED", countryCodes: ["FR"] }).lookalikeUserList).toEqual({ seedUserListIds: ["9"], expansionLevel: "BALANCED", countryCodes: ["FR"] });
    expect(() => googleUserList("9900000001", { kind: "customer_match", name: "x", uploadKeyType: "CONTACT_INFO", urlRules: [{ operator: "CONTAINS", value: "a" }] })).toThrow("does not apply");
    expect(() => googleUserList("9900000001", { kind: "lookalike", name: "x", seedUserListIds: ["9"] })).toThrow("expansionLevel");
  });

  it("returns a 4xx refusal as rejected, with Google's codes", async () => {
    stub((c) => c.url.pathname.endsWith("userLists:mutate") ? Response.json({ error: { details: [{ errors: [{ errorCode: { userListError: "INVALID_NAME" }, message: "Name taken" }] }] } }, { status: 400 }) : google(c));
    const preview = await run({ kind: "website_visitors", urlRules: [{ operator: "EQUALS", value: "https://www.example.com/" }] });
    const r = await run({ kind: "website_visitors", urlRules: [{ operator: "EQUALS", value: "https://www.example.com/" }], confirm: true, expectedPlanHash: preview.planHash });
    expect(r).toMatchObject({ applied: false, outcome: "rejected", isError: true, errors: [{ code: { userListError: "INVALID_NAME" } }] });
  });
});

describe("google_ads_create_custom_audience", () => {
  const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
  it("maps keywords, URLs and apps to native members", async () => {
    stub(() => ({}));
    const r = await handler("google_ads", config, "google_ads_create_custom_audience")({ customerId: "9900000001", currency: "EUR", name: "Ads in AI", keywords: ["ads reporting"], urls: ["https://www.example.com"], apps: ["com.example.app"] }).then(parsed);
    expect(r.create).toEqual({ name: "Ads in AI", type: "AUTO", members: [{ memberType: "KEYWORD", keyword: "ads reporting" }, { memberType: "URL", url: "https://www.example.com" }, { memberType: "APP", app: "com.example.app" }] });
    expect(calls).toHaveLength(0);
    await expect(handler("google_ads", config, "google_ads_create_custom_audience")({ customerId: "9900000001", currency: "EUR", name: "Empty" })).rejects.toThrow("keywords, urls or apps");
  });
});

describe("Meta audiences", () => {
  const config = { accessToken: "private-token", apiVersion: "v26.0" };
  const run = (name: string, args: object) => handler("meta_ads", config, name)({ adAccountId: "act_123", ...args }).then(parsed);

  it("sends subtype only for customer lists and lookalikes (2654/1870053 otherwise)", async () => {
    stub(() => ({}));
    const rule = { inclusions: { operator: "or", rules: [{ event_sources: [{ id: "111", type: "pixel" }], retention_seconds: 2592000 }] } };
    expect((await run("meta_create_custom_audience", { name: "Site", subtype: "WEBSITE", rule })).payload.subtype).toBeUndefined();
    expect((await run("meta_create_custom_audience", { name: "Page", subtype: "ENGAGEMENT", rule })).payload.subtype).toBeUndefined();
    expect((await run("meta_create_custom_audience", { name: "List", subtype: "CUSTOM", customerFileSource: "USER_PROVIDED_ONLY" })).payload.subtype).toBe("CUSTOM");
  });

  it("hashes customer-list members, previews counts only and uploads once to a CUSTOM audience", async () => {
    stub(({ method, url }) => method === "POST" ? { audience_id: "700", session_id: "1", num_received: 2, num_invalid_entries: 0 } : url.pathname.endsWith("/700") ? { id: "700", account_id: "123", subtype: "CUSTOM", name: "List" } : { id: "act_123", currency: "EUR" });
    const members = [{ email: EMAIL, phone: PHONE }, { phone: "+1 650 253 1234" }];
    const preview = await run("meta_add_custom_audience_users", { audienceId: "700", members });
    expect(preview).toMatchObject({ applied: false, payload: { members: 2, emails: 1, phones: 2 } });
    expect(JSON.stringify(preview)).not.toContain("Jane");
    expect(calls).toHaveLength(0);
    const r = await run("meta_add_custom_audience_users", { audienceId: "700", members, confirm: true });
    expect(r).toMatchObject({ applied: true, result: { num_received: 2 } });
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url.pathname).toBe("/v26.0/700/users");
    expect(JSON.parse(posts[0].body.get("payload"))).toEqual({ schema: ["EMAIL", "PHONE"], data: [[sha("jane.doe+promo@gmail.com"), sha("33612345678")], ["", sha("16502531234")]] });
    expect(JSON.parse(posts[0].body.get("session"))).toMatchObject({ batch_seq: 1, last_batch_flag: true, estimated_num_total: 2 });
    expect(posts[0].body.toString()).not.toContain("Jane");
  });

  it("reads audiences by their own node, since Graph v26 refuses the ids batch parameter", async () => {
    stub(({ url }) => url.pathname.endsWith("/700") ? { id: "700", name: "Page", subtype: "ENGAGEMENT" } : url.pathname.endsWith("/701") ? { id: "701", name: "Lookalike", subtype: "LOOKALIKE" } : { error: { message: "unexpected", code: 100 } });
    const r = await handler("meta_ads", config, "meta_get_audience_details")({ adAccountId: "act_123", audienceIds: ["700", "701", "700"] }).then(parsed);
    expect(calls.some((c) => c.url.searchParams.has("ids"))).toBe(false);
    expect(calls.map((c) => c.url.pathname).sort()).toEqual(["/v26.0/700", "/v26.0/701"]);
    expect(JSON.stringify(r)).toContain("\"custom_audiences\":[{\"id\":\"700\"");
    expect(JSON.stringify(r)).toContain("\"lookalike_audiences\":[{\"id\":\"701\"");
  });

  it("lists audiences with a real page size when the limit is omitted (limit=undefined returned none)", async () => {
    stub(() => ({ data: [{ id: "700", subtype: "WEBSITE" }] }));
    const r = await handler("meta_ads", config, "meta_get_audiences")({ adAccountId: "act_123" }).then(parsed);
    expect(calls[0].url.pathname).toBe("/v26.0/act_123/customaudiences");
    expect(calls[0].url.searchParams.get("limit")).toBe("100");
    expect(JSON.stringify(r)).toContain("\"700\"");
  });

  it("refuses to upload people to an audience that is not a customer list", async () => {
    stub(({ url }) => url.pathname.endsWith("/700") ? { id: "700", account_id: "123", subtype: "WEBSITE" } : { id: "act_123", currency: "EUR" });
    const r = await run("meta_add_custom_audience_users", { audienceId: "700", members: [{ email: "a@example.com" }], confirm: true });
    expect(r.error).toContain("CUSTOM");
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
});

describe("bing_apply_customer_list_user_data", () => {
  const config: BingToolConfig = { accessToken: "secret-token", environment: "sandbox", identityProvider: "Google", allowedAccounts: { "1": "2" } };
  function tools() {
    const entries = new Map<string, (a: Record<string, unknown>) => Promise<unknown>>();
    const collector: Parameters<typeof registerBingTools>[0] = { tool: (name, _d, _s, fn) => { entries.set(name, fn); } };
    registerBingTools(collector, config); registerBingWrites(collector, config);
    return async (name: string, args: Record<string, unknown>) => JSON.parse((await entries.get(name)!(args) as { content: { text: string }[] }).content[0]!.text);
  }
  const answer = (scope = "Account", parent = "1") => ({ url }: Call) => url.pathname.endsWith("/Account/Query") ? { Account: { Id: "1", ParentCustomerId: "2" } }
    : url.pathname.endsWith("/Audiences/QueryByIds") ? { Audiences: [{ Id: "9", Type: "CustomerList", Scope: scope, ParentId: parent }], PartialErrors: [] }
    : { PartialErrors: [] };

  it("previews counts only, then sends hashed emails once to an owned customer list", async () => {
    stub(answer());
    const run = tools();
    const preview = await run("bing_apply_customer_list_user_data", { accountId: "1", audienceId: "9", members: [{ email: EMAIL }] });
    expect(preview).toMatchObject({ preview: true, members: 1, actionType: "Add" });
    expect(JSON.stringify(preview)).not.toContain("Jane");
    expect(calls).toHaveLength(0);
    const r = await run("bing_apply_customer_list_user_data", { accountId: "1", audienceId: "9", members: [{ email: EMAIL }], acceptCustomerMatchTerms: true, confirm: true });
    expect(r).toMatchObject({ applied: true, members: 1 });
    const apply = calls.find((c) => c.url.pathname.endsWith("/CustomerListUserData/Apply"))!;
    expect(apply.body).toEqual({ CustomerListUserData: { ActionType: "Add", AudienceId: "9", CustomerListItemSubType: "Email", CustomerListItems: [sha("jane.doe+promo@gmail.com")], AcceptCustomerMatchTerm: true } });
  });

  it("refuses a list of another account before any upload, and phones Microsoft does not take", async () => {
    stub(answer("Customer", "2"));
    const run = tools();
    const r = await run("bing_apply_customer_list_user_data", { accountId: "1", audienceId: "9", members: [{ email: "a@example.com" }], confirm: true });
    expect(r.error).toContain("not a customer list owned");
    expect(calls.some((c) => c.url.pathname.endsWith("/Apply"))).toBe(false);
    expect((await run("bing_apply_customer_list_user_data", { accountId: "1", audienceId: "9", members: [{ phone: PHONE }] })).error).toBeTruthy();
  });

  it("reads customer list, combined list and impression-based associations", async () => {
    stub(({ url }) => url.pathname.endsWith("/Account/Query") ? { Account: { Id: "1", ParentCustomerId: "2" } } : url.pathname.endsWith("/Campaigns/QueryByIds") ? { Campaigns: [{ Id: "3" }] } : { CampaignCriterions: [] });
    const run = tools();
    for (const criterionType of ["CustomerList", "CombinedList", "ImpressionBasedRemarketingList"]) {
      const r = await run("bing_get_targeting", { accountId: "1", campaignId: "3", campaignType: "Search", criterionType });
      expect(r.error).toBeUndefined();
    }
    expect(calls.filter((c) => c.url.pathname.endsWith("/CampaignCriterions/QueryByIds")).map((c) => c.body.CriterionType)).toEqual(["CustomerList", "CombinedList", "ImpressionBasedRemarketingList"]);
  });
});
