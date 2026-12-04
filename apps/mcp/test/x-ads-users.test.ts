import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { checkXAccounts } from "../src/launcher/x-account";
import type { LaunchPlan } from "../src/launcher/schema";

const ads = "ads.read ads.write media.write offline.access";
const tools = (scope = ads) => collect("x_ads", { accessToken: "private-test-token", allowedAccountIds: ["abc123"], scope });
const run = (name: string, args: Record<string, unknown>, scope?: string) => tools(scope).find(t => t.name === name)!.handler(args) as Promise<any>;
const data = (result: any) => JSON.parse(result.content[0].text);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const promotable = { request: { params: { account_id: "abc123" } }, next_cursor: null, data: [
  { user_id: "799000000000000001", id: "l310s", promotable_user_type: "FULL", created_at: "2016-07-21T19:12:01Z", updated_at: "2016-07-21T19:12:01Z", deleted: false },
  { user_id: "2990000000000000001", id: "l310t", promotable_user_type: "RETWEETS_ONLY", deleted: false },
  { user_id: "1", id: "gone", promotable_user_type: "FULL", deleted: true },
] };

describe("X promotable users and handle lookup", () => {
  it("lists the selected account's promotable users from the Ads API, without deleted ones", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(promotable)); vi.stubGlobal("fetch", fetcher);
    const result = data(await run("x_ads_list_promotable_users", { account_id: "abc123", count: 1000 }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("https://ads-api.x.com/12/accounts/abc123/promotable_users?count=1000");
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", redirect: "manual", headers: { Authorization: "Bearer private-test-token" } });
    expect(result.data).toEqual([{ id: "l310s", user_id: "799000000000000001", promotable_user_type: "FULL" }, { id: "l310t", user_id: "2990000000000000001", promotable_user_type: "RETWEETS_ONLY" }]);
    expect(result.note).toContain("users.read and tweet.read");
  });
  it("adds usernames when the connection may read users", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(promotable))
      .mockResolvedValueOnce(Response.json({ data: [{ id: "799000000000000001", username: "lumora", name: "Lumora" }] }));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await run("x_ads_list_promotable_users", { account_id: "abc123" }, `${ads} users.read tweet.read`));
    expect(fetcher.mock.calls[1][0]).toBe("https://api.x.com/2/users?ids=799000000000000001,2990000000000000001&user.fields=protected");
    expect(result.data[0]).toMatchObject({ user_id: "799000000000000001", username: "lumora", name: "Lumora" });
    expect(result.data[1]).not.toHaveProperty("username");
    expect(result).not.toHaveProperty("note");
  });
  it("refuses a foreign account or a missing ads.read grant before any request", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(run("x_ads_list_promotable_users", { account_id: "other" })).rejects.toThrow("not selected");
    await expect(run("x_ads_list_promotable_users", { account_id: "abc123" }, "media.write")).rejects.toThrow("ads.read");
    await expect(run("x_ads_list_promotable_users", { account_id: "abc123", promotable_user_ids: ["../x"] })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("says what to do instead when handles cannot be resolved with the current grant, and sends nothing", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const result = await run("x_ads_lookup_users", { usernames: ["@getmcpads"] });
    expect(result.isError).toBe(true);
    expect(data(result)).toMatchObject({ outcome: "not_permitted", missing_scopes: ["users.read", "tweet.read"] });
    expect(data(result).instead).toContain("x_ads_list_promotable_users");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("resolves handles to user IDs for FOLLOWERS_OF_USER and names the ones X does not know", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [{ id: "2244994945", username: "XDevelopers", name: "Developers" }],
      errors: [{ value: "nobody_here_1", detail: "Could not find user with usernames: [nobody_here_1].", title: "Not Found Error" }] }));
    vi.stubGlobal("fetch", fetcher);
    const result = data(await run("x_ads_lookup_users", { usernames: ["@xdevelopers", "nobody_here_1", "xdevelopers"] }, `${ads} users.read tweet.read`));
    expect(fetcher.mock.calls[0][0]).toBe("https://api.x.com/2/users/by?usernames=xdevelopers,nobody_here_1&user.fields=protected");
    expect(result.data).toEqual([{ id: "2244994945", username: "XDevelopers", name: "Developers", protected: false }]);
    expect(result.not_found).toEqual(["nobody_here_1"]);
    expect(result.targeting).toContain("FOLLOWERS_OF_USER");
    await expect(run("x_ads_lookup_users", { usernames: ["not a handle!"] }, `${ads} users.read tweet.read`)).rejects.toThrow();
  });
  it("turns X's 429 into a rate-limited answer and its 402 into a credits message, with the token redacted", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 429, headers: { "retry-after": "30" } })));
    const limited = await run("x_ads_lookup_users", { usernames: ["a"] }, `${ads} users.read tweet.read`);
    expect(limited._meta.providerNotApplied).toBe("rate_limited");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ errors: [{ message: "private-test-token exhausted" }] }, { status: 402 })));
    const credits = await run("x_ads_list_promotable_users", { account_id: "abc123" });
    expect(credits.isError).toBe(true);
    expect(data(credits).error).toContain("credits");
    expect(credits.content[0].text).not.toContain("private-test-token");
  });
});

describe("X account checks before approval", () => {
  const plan = (asUser: string, intent = "create") => ({ intent, targets: [{ id: "x", platform: "x_ads", accountId: "abc123", currency: "EUR", formats: ["image"], steps: [
    { id: "camp", label: "Campaign", tool: "x_ads_create_campaign", arguments: { name: "C" } },
    { id: "post", label: "Post A", tool: "x_ads_create_ad_post", arguments: { as_user_id: asUser, text: "Hi" } },
  ] }] }) as unknown as LaunchPlan;
  const reply = (value: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
  const xCall = (account: Record<string, unknown>, users: unknown = promotable) => vi.fn(async (name: string) =>
    name === "x_ads_list_ads_accounts" ? reply({ data: [account], next_cursor: null }) : name === "x_ads_list_promotable_users" ? reply(users) : reply({ error: "unexpected" }, true));

  it("notes an account X has not approved, without refusing the paused creation", async () => {
    const call = xCall({ id: "abc123", approval_status: "REJECTED" });
    const notes = await checkXAccounts(plan("799000000000000001"), call);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("REJECTED");
    expect(notes[0]).toContain("Premium verification");
    expect(call).toHaveBeenCalledWith("x_ads_list_ads_accounts", { account_ids: "abc123" });
    expect(await checkXAccounts(plan("799000000000000001"), xCall({ id: "abc123", approval_status: "ACCEPTED" }))).toEqual([]);
  });
  it("refuses an ad post in the name of a user the account cannot promote, naming the ones it can", async () => {
    await expect(checkXAccounts(plan("999"), xCall({ id: "abc123", approval_status: "ACCEPTED" }))).rejects.toMatchObject({ code: "X_PROMOTABLE_USER", message: expect.stringContaining('step "Post A" posts as 999') });
    await expect(checkXAccounts(plan("999"), xCall({ id: "abc123" }))).rejects.toThrow("799000000000000001");
    expect((await checkXAccounts(plan("2990000000000000001"), xCall({ id: "abc123", approval_status: "ACCEPTED" })))[0]).toContain("RETWEETS_ONLY");
  });
  it("never blocks on what it cannot read, on a post already created, or on a pause", async () => {
    const unreadable = vi.fn(async () => reply({ error: "X Ads returned HTTP 500." }, true));
    expect(await checkXAccounts(plan("999"), unreadable)).toEqual([]);
    expect(await checkXAccounts(plan("999"), xCall({ id: "abc123" }, { data: [], next_cursor: null }))).toEqual([]);
    expect(await checkXAccounts(plan("999"), xCall({ id: "abc123" }), (_t, step) => step.id === "post")).toEqual([]);
    const pause = xCall({ id: "abc123", approval_status: "REJECTED" });
    expect(await checkXAccounts(plan("999", "pause"), pause)).toEqual([]);
    expect(pause).not.toHaveBeenCalled();
  });
});

describe("X funding instruments", () => {
  const placeholder = { id: "1e195f", type: "CREDIT_CARD", entity_status: "ACTIVE", able_to_fund: true, reasons_not_able_to_fund: [], description: "(no payment method has been set up yet)", credit_limit_local_micro: 0, funded_amount_local_micro: 0, deleted: false };
  const card = { id: "1e7abc", type: "CREDIT_CARD", entity_status: "ACTIVE", able_to_fund: true, description: "Visa ending in 4242", deleted: false };
  const reply = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
  const plan = (funding: string) => ({ intent: "create", targets: [{ id: "x1", platform: "x_ads", accountId: "abc123", steps: [
    { id: "camp", label: "Campaign", tool: "x_ads_create_campaign", arguments: { name: "C", funding_instrument_id: funding } },
  ] }] }) as unknown as LaunchPlan;
  const xCall = (instruments: unknown[]) => vi.fn(async (name: string) =>
    name === "x_ads_list_ads_accounts" ? reply({ data: [{ id: "abc123", approval_status: "ACCEPTED" }] }) : name === "x_ads_list_funding_instruments" ? reply({ data: instruments, next_cursor: null }) : reply({ data: [], next_cursor: null }));

  it("marks X's placeholder instrument in the list it returns", async () => {
    vi.spyOn((await import("@get-mcp-ads/db/x-ads")).XAdsClient.prototype, "call").mockResolvedValue(reply({ data: [placeholder, card], next_cursor: null }));
    const result = data(await run("x_ads_list_funding_instruments", { account_id: "abc123" }));
    expect(result.data[0]).toMatchObject({ id: "1e195f", payment_method_missing: true });
    expect(result.data[1].payment_method_missing).toBeUndefined();
    expect(result.warning).toContain("no payment method");
  });
  it("notes a campaign billed to the placeholder, and refuses an instrument the account does not list", async () => {
    const notes = await checkXAccounts(plan("1e195f"), xCall([placeholder]));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("will not deliver until a card is added");
    expect(await checkXAccounts(plan("1e7abc"), xCall([placeholder, card]))).toEqual([]);
    await expect(checkXAccounts(plan("zzz"), xCall([placeholder, card]))).rejects.toThrow("lists 1e195f, 1e7abc");
    expect(await checkXAccounts(plan("zzz"), xCall([]))).toEqual([]);
  });
});
