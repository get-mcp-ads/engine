import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { OpenAIAdsMutations, type AdsMutationRow, type AdsMutationScope, type AdsMutationStore } from "@get-mcp-ads/db/openai-ads-mutations";
import { PLATFORM_SPECS, allTools, collect, writeToolNames, type PlatformKey } from "../src/registry";
import { DEFERRED_RENAMES, RENAME_MATRIX, RENAME_NOT_APPLICABLE } from "../src/rename";
import { changeLabel } from "../src/change-history";
import { registerOpenAIAdsWrites } from "../src/sources/openai_ads/native-tools";

type Call = { method: string; url: string; path: string; body: any; headers: Record<string, string> };
const parse = (body: unknown) => {
  if (body instanceof URLSearchParams) return Object.fromEntries(body);
  if (typeof body !== "string") return body ?? null;
  try { return JSON.parse(body); } catch { return body; }
};
function provider(answer: (c: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    const c: Call = { method: (init.method ?? "GET").toUpperCase(), url, path: new URL(url).pathname, body: parse(init.body), headers: (init.headers ?? {}) as Record<string, string> };
    calls.push(c);
    const value = answer(c);
    return value instanceof Response ? value : new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return calls;
}
async function run(platform: PlatformKey, config: unknown, name: string, args: Record<string, unknown>) {
  const tool = collect(platform, config).find(t => t.name === name);
  if (!tool) throw new Error(`${name} is not registered`);
  const r = await tool.handler(args) as { isError?: boolean; content: { text: string }[] };
  return { isError: r.isError, data: JSON.parse(r.content[0].text) };
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("rename matrix", () => {
  const sources = Object.keys(PLATFORM_SPECS) as PlatformKey[];
  it("declares exactly the rename tools each source registers, all as writes", () => {
    for (const platform of sources) {
      const declared = (RENAME_MATRIX[platform] ?? []).flatMap(e => (e.tool ? [e.tool] : []));
      const registered = allTools().filter(t => t.platform === platform && t.name.includes("_rename_")).map(t => t.name);
      expect(registered.sort(), platform).toEqual([...declared].sort());
      for (const name of declared) expect(writeToolNames(platform), name).toContain(name);
    }
  });
  it("knows every source of the registry, and no other", () => {
    const known = new Set([...Object.keys(RENAME_MATRIX), ...RENAME_NOT_APPLICABLE]);
    expect([...known].sort()).toEqual([...sources].sort());
  });
  it("covers account, campaign, ad group and ad on every advertising source", () => {
    for (const platform of sources) {
      if (RENAME_NOT_APPLICABLE.includes(platform)) { expect(RENAME_MATRIX[platform], platform).toBeUndefined(); continue; }
      const levels = new Set(RENAME_MATRIX[platform]!.map(e => e.level));
      const expected = platform === "rtb_house" ? ["account", "campaign"] : ["account", "campaign", "ad_group", "ad"];
      expect([...levels].sort(), platform).toEqual(expected.sort());
    }
  });
  it("gives a documented reason for every level the API cannot rename", () => {
    for (const entry of Object.values(RENAME_MATRIX).flat()) {
      expect(entry.doc).toMatch(/^https:\/\//);
      if (entry.tool === null) expect(entry.reason?.length, entry.native).toBeGreaterThan(30);
      else expect(entry.reason).toBeUndefined();
    }
    expect(RENAME_MATRIX.google_ads!.find(e => e.level === "ad")).toMatchObject({ tool: null, reason: expect.stringContaining("immutable") });
    expect(RENAME_MATRIX.rtb_house!.every(e => e.tool === null)).toBe(true);
  });
  it("keeps the meta_rename contract: listed params, name and confirm, nothing gateway-only", () => {
    for (const [platform, entries] of Object.entries(RENAME_MATRIX)) for (const entry of entries!) {
      if (!entry.tool) continue;
      const schema = allTools().find(t => t.name === entry.tool)!.inputSchema as { properties: Record<string, unknown>; required?: string[] };
      const params = Object.keys(schema.properties);
      for (const p of [...entry.params!, "name", "confirm"]) expect(params, `${platform} ${entry.tool}`).toContain(p);
      for (const p of [...entry.params!, "name"]) expect(schema.required, `${entry.tool} ${p}`).toContain(p);
      expect(params, entry.tool).not.toContain("reason");
      expect(params, entry.tool).not.toContain("override_rules");
    }
  });
  it("keeps new renames out of tools/list but leaves the four historical ones in place", () => {
    expect(DEFERRED_RENAMES.has("bing_rename_campaign")).toBe(true);
    expect(DEFERRED_RENAMES.has("meta_rename_ad_account")).toBe(true);
    for (const name of ["meta_rename_campaign", "meta_rename_adset", "meta_rename_ad", "google_ads_rename_campaign"]) expect(DEFERRED_RENAMES.has(name)).toBe(false);
  });
  it("labels every rename at its own level in the change history", () => {
    expect(changeLabel("linkedin_rename_ad_account", {}).label).toBe("Renamed ad account");
    expect(changeLabel("linkedin_rename_campaign_group", {}).label).toBe("Renamed campaign group");
    expect(changeLabel("x_ads_rename_line_item", {}).label).toBe("Renamed line item");
    expect(changeLabel("snapchat_rename_adsquad", {}).label).toBe("Renamed ad squad");
    expect(changeLabel("openai_ads_rename_ad", {}).label).toBe("Renamed ad");
    expect(changeLabel("meta_rename_adset", {}).label).toBe("Renamed ad set");
  });
});

describe("Meta ad account", () => {
  it("previews without a request, then verifies the account and posts its new name", async () => {
    const calls = provider(c => (c.method === "GET" ? { id: "act_123", currency: "EUR" } : { success: true }));
    const p = await run("meta_ads", { accessToken: "token" }, "meta_rename_ad_account", { adAccountId: "act_123", name: "FR_Brand_2026" });
    expect(p.data).toMatchObject({ applied: false, action: "meta_rename_ad_account", change: { target: "act_123", newName: "FR_Brand_2026" } });
    expect(calls).toHaveLength(0);
    const r = await run("meta_ads", { accessToken: "token" }, "meta_rename_ad_account", { adAccountId: "123", name: "FR_Brand_2026", confirm: true });
    expect(r.data).toMatchObject({ applied: true, action: "meta_rename_ad_account" });
    const posts = calls.filter(c => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe("https://graph.facebook.com/v26.0/act_123");
    expect(posts[0].body).toMatchObject({ name: "FR_Brand_2026" });
  });
});

describe("TikTok advertiser", () => {
  it("renames the Business Center ad account with advertiser_name and reads it back", async () => {
    const calls = provider(c => ({ code: 0, request_id: "fixture", data: c.method === "POST" ? {} : { list: [{ advertiser_id: "123", name: "FR_Brand", currency: "USD" }] } }));
    const config = { accessToken: "secret-fixture", tiktokEnvironment: "sandbox", sandboxAdvertiserId: "123" };
    expect((await run("tiktok_ads", config, "tiktok_rename_advertiser", { advertiserId: "123", name: "FR_Brand" })).data.applied).toBe(false);
    expect(calls).toHaveLength(0);
    const r = await run("tiktok_ads", config, "tiktok_rename_advertiser", { advertiserId: "123", name: "FR_Brand", confirm: true });
    expect(r.data).toMatchObject({ applied: true, verification: { confirmed: true, name: "FR_Brand" } });
    expect(calls.filter(c => c.method === "POST").map(c => ({ path: c.path, body: c.body }))).toEqual([{ path: "/open_api/v1.3/advertiser/update/", body: { advertiser_id: "123", advertiser_name: "FR_Brand" } }]);
  });
});

describe("Google Ads", () => {
  const config = { clientId: "c", clientSecret: "s", refreshToken: "r", developerToken: "d" };
  const google = () => provider(c => (c.url.includes("oauth2") ? { access_token: "access" } : { results: [{ resourceName: "x" }] }));
  it.each([
    ["google_ads_rename_adgroup", "adGroupId", "adGroups"],
    ["google_ads_rename_asset_group", "assetGroupId", "assetGroups"],
  ])("%s mutates the name field only", async (name, param, resource) => {
    const calls = google();
    expect((await run("google_ads", config, name, { customerId: "123-456-7890", [param]: "42", name: "FR_Search" })).data.applied).toBe(false);
    expect(calls).toHaveLength(0);
    await run("google_ads", config, name, { customerId: "123-456-7890", [param]: "42", name: "FR_Search", confirm: true });
    const mutate = calls.filter(c => !c.url.includes("oauth2"));
    expect(mutate.map(c => [c.url, c.body])).toEqual([[
      `https://googleads.googleapis.com/v26/customers/1234567890/${resource}:mutate`,
      { operations: [{ update: { resourceName: `customers/1234567890/${resource}/42`, name: "FR_Search" }, updateMask: "name" }] },
    ]]);
  });
  it("renames the account through CustomerService's single update operation", async () => {
    const calls = google();
    await run("google_ads", config, "google_ads_rename_account", { customerId: "1234567890", name: "Client FR", confirm: true });
    expect(calls.filter(c => !c.url.includes("oauth2")).map(c => [c.url, c.body])).toEqual([[
      "https://googleads.googleapis.com/v26/customers/1234567890:mutate",
      { operation: { update: { resourceName: "customers/1234567890", descriptiveName: "Client FR" }, updateMask: "descriptive_name" } },
    ]]);
  });
  it("refuses line breaks in ad group names before any request", () => {
    const shape = allTools().find(t => t.name === "google_ads_rename_adgroup")!;
    const tool = collect("google_ads", config).find(t => t.name === shape.name)!;
    expect(z.object(tool.shape).safeParse({ customerId: "1", adGroupId: "2", name: "a\nb" }).success).toBe(false);
  });
});

describe("Apple Ads", () => {
  const entities: Record<string, Record<string, unknown>> = {
    "/v1/campaigns/11": { id: 11, adAccountId: 24, name: "Old" },
    "/v1/adgroups/22": { id: 22, campaignId: 11, name: "Old" },
    "/v1/ads/33": { id: 33, adGroupId: 22, name: "Old" },
    "/v1/ad-accounts/24": { id: 24, name: "Old" },
  };
  it.each([
    ["apple_ads_rename_campaign", { campaignId: "11" }, "/v1/campaigns/11"],
    ["apple_ads_rename_adgroup", { adGroupId: "22" }, "/v1/adgroups/22"],
    ["apple_ads_rename_ad", { adId: "33" }, "/v1/ads/33"],
    ["apple_ads_rename_ad_account", {}, "/v1/ad-accounts/24"],
  ])("%s checks ownership, then PUTs the name alone", async (name, ids, path) => {
    const calls = provider(c => ({ result: c.method === "PUT" ? { ...entities[c.path], ...c.body } : entities[c.path] }));
    const p = await run("apple_ads", { accessToken: "token" }, name, { adAccountId: "24", ...ids, name: "FR_Brand" });
    expect(p.data).toMatchObject({ applied: false, change: { newName: "FR_Brand", currentName: "Old" } });
    expect(calls.every(c => c.method === "GET")).toBe(true);
    await run("apple_ads", { accessToken: "token" }, name, { adAccountId: "24", ...ids, name: "FR_Brand", confirm: true });
    const puts = calls.filter(c => c.method === "PUT");
    expect(puts.map(c => [c.path, c.body, c.headers["X-AP-Context"]])).toEqual([[path, { name: "FR_Brand" }, "adAccountId=24"]]);
  });
  it("refuses an ad whose parent belongs to another account", async () => {
    provider(c => ({ result: c.path === "/v1/campaigns/11" ? { id: 11, adAccountId: 99 } : entities[c.path] }));
    await expect(run("apple_ads", { accessToken: "token" }, "apple_ads_rename_ad", { adAccountId: "24", adId: "33", name: "X", confirm: true })).rejects.toThrow("does not belong");
  });
});

describe("Amazon Ads", () => {
  const config = { accessToken: "private-access", clientId: "client", allowedAccountIds: ["EU:123"], jobSigningKey: "a".repeat(64), orgId: "org-a" };
  const answer = (c: Call) => {
    if (c.path === "/sp/campaigns/list") return { campaigns: [{ campaignId: "5", name: "Old", state: "PAUSED" }] };
    if (c.path === "/sp/campaigns") return { campaigns: { success: [{ campaignId: "5", index: 0 }], error: [] } };
    if (c.path === "/sb/v4/ads/list") return { ads: [{ adId: "7", name: "Old", state: "PAUSED" }] };
    if (c.path === "/sb/v4/ads") return { ads: { success: [{ adId: "7", index: 0 }], error: [] } };
    if (c.path === "/sd/adGroups/9") return { adGroupId: 9, name: "Old", state: "enabled" };
    if (c.path === "/sd/adGroups") return [{ code: "SUCCESS", adGroupId: 9 }];
    throw new Error(`Unexpected ${c.method} ${c.path}`);
  };
  it.each([
    ["amazon_ads_rename_campaign", { adProduct: "SPONSORED_PRODUCTS", campaignId: "5" }, "/sp/campaigns", { campaigns: [{ campaignId: "5", name: "FR_Brand" }] }, "spCampaign.v3"],
    ["amazon_ads_rename_ad", { adId: "7" }, "/sb/v4/ads", { ads: [{ adId: "7", name: "FR_Brand" }] }, "sbadresource.v4"],
    ["amazon_ads_rename_ad_group", { adProduct: "SPONSORED_DISPLAY", adGroupId: "9" }, "/sd/adGroups", [{ adGroupId: 9, name: "FR_Brand" }], "application/json"],
  ])("%s reads the entity, then PUTs its ID and name only", async (name, ids, path, body, media) => {
    const calls = provider(answer);
    const p = await run("amazon_ads", config, name, { accountId: "EU:123", ...ids, name: "FR_Brand" });
    expect(p.data).toMatchObject({ applied: false, change: { newName: "FR_Brand", currentName: "Old" } });
    expect(calls.some(c => c.method === "PUT")).toBe(false);
    const r = await run("amazon_ads", config, name, { accountId: "EU:123", ...ids, name: "FR_Brand", confirm: true });
    expect(r.isError).toBeUndefined();
    expect(r.data).toMatchObject({ applied: true, change: { from: "Old", newName: "FR_Brand" } });
    const puts = calls.filter(c => c.method === "PUT");
    expect(puts.map(c => [c.path, c.body])).toEqual([[path, body]]);
    expect(JSON.stringify(puts[0].headers)).toContain(media);
  });
  it("offers no product ad rename: only Sponsored Brands ads have a name", () => {
    const schema = allTools().find(t => t.name === "amazon_ads_rename_ad")!.inputSchema as { properties: Record<string, unknown> };
    expect(Object.keys(schema.properties)).not.toContain("adProduct");
  });
  it("does not claim a rename Amazon did not acknowledge", async () => {
    provider(c => (c.path === "/sp/campaigns" ? { campaigns: { success: [], error: [{ index: 0, errors: [{ errorType: "NAME_NOT_UNIQUE" }] }] } } : answer(c)));
    const r = await run("amazon_ads", config, "amazon_ads_rename_campaign", { accountId: "EU:123", adProduct: "SPONSORED_PRODUCTS", campaignId: "5", name: "Taken", confirm: true });
    expect(r).toMatchObject({ isError: true, data: { applied: false } });
  });
});

describe("X Ads", () => {
  const config = { accessToken: "private-test-token", allowedAccountIds: ["abc123"], scope: "ads.read ads.write offline.access" };
  const reply = (value: unknown) => new Response(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(value) }] } })}\r\n\r\n`, { headers: { "content-type": "text/event-stream" } });
  it.each([
    ["x_ads_rename_campaign", "campaign_id", "update_campaign"],
    ["x_ads_rename_line_item", "line_item_id", "update_line_item"],
  ])("%s calls X's %s with the name alone", async (name, param, update) => {
    const calls = provider(() => reply({ data: { id: "e1", name: "FR_Brand" } }));
    const tool = collect("x_ads", config).find(t => t.name === name)!;
    const p = await tool.handler({ account_id: "abc123", [param]: "e1", name: "FR_Brand" }) as { content: { text: string }[] };
    expect(JSON.parse(p.content[0].text)).toMatchObject({ applied: false, change: { target: "e1", newName: "FR_Brand" } });
    expect(calls).toHaveLength(0);
    await tool.handler({ account_id: "abc123", [param]: "e1", name: "FR_Brand", confirm: true });
    expect(calls.map(c => [c.url, c.body.params])).toEqual([["https://ads-api.x.com/mcp", { name: update, arguments: { account_id: "abc123", [param]: "e1", name: "FR_Brand" } }]]);
  });
  it("refuses an account that is not selected", async () => {
    const tool = collect("x_ads", config).find(t => t.name === "x_ads_rename_campaign")!;
    await expect(tool.handler({ account_id: "other", campaign_id: "e1", name: "X", confirm: true })).rejects.toThrow("not selected");
  });
});

describe("LinkedIn", () => {
  const config = { accessToken: "private-token", allowedAccountIds: ["1"], jobSigningKey: "private-signing-key-".repeat(4) };
  const answer = (c: Call) => {
    if (c.method === "POST") return new Response(null, { status: 204 });
    if (c.path === "/rest/adAccounts/1") return { id: 1, status: "ACTIVE", name: "Old" };
    return { id: 5, account: "urn:li:sponsoredAccount:1", name: "Old" };
  };
  it.each([
    ["linkedin_rename_campaign_group", { campaignGroupId: "5" }, "https://api.linkedin.com/rest/adAccounts/1/adCampaignGroups/5"],
    ["linkedin_rename_campaign", { campaignId: "5" }, "https://api.linkedin.com/rest/adAccounts/1/adCampaigns/5"],
    ["linkedin_rename_ad", { adId: "9" }, "https://api.linkedin.com/rest/adAccounts/1/creatives/urn%3Ali%3AsponsoredCreative%3A9"],
    ["linkedin_rename_ad_account", {}, "https://api.linkedin.com/rest/adAccounts/1"],
  ])("%s sends a partial update of the name", async (name, ids, url) => {
    const calls = provider(answer);
    expect((await run("linkedin_ads", config, name, { adAccountId: "1", ...ids, name: "FR_Brand" })).data.applied).toBe(false);
    expect(calls.some(c => c.method === "POST")).toBe(false);
    const r = await run("linkedin_ads", config, name, { adAccountId: "1", ...ids, name: "FR_Brand", confirm: true });
    expect(r.data.applied).toBe(true);
    const posts = calls.filter(c => c.method === "POST");
    expect(posts.map(c => [c.url, c.body, c.headers["X-RestLi-Method"]])).toEqual([[url, { patch: { $set: { name: "FR_Brand" } } }, "PARTIAL_UPDATE"]]);
  });
});

describe("Pinterest", () => {
  const config = { accessToken: "fixture", environment: "sandbox", logLevel: "error" } as const;
  it.each([
    ["pinterest_rename_campaign", "campaignId", "campaigns"],
    ["pinterest_rename_adgroup", "adGroupId", "ad_groups"],
    ["pinterest_rename_ad", "adId", "ads"],
  ])("%s PATCHes the id and name only", async (name, param, entity) => {
    const current = { id: "549755885175", ad_account_id: "549755885176", campaign_id: "549755885177", name: "Old", status: "PAUSED" };
    const calls = provider(c => {
      if (c.method === "PATCH") return { items: [{ data: { ...current, ...c.body[0] }, exceptions: [] }] };
      if (c.path.endsWith("/ad_accounts/549755885176")) return { id: "549755885176", owner: { id: "u" } };
      return c.path.includes("/campaigns/") && entity !== "campaigns" ? { ...current, id: "549755885177" } : current;
    });
    const p = await run("pinterest_ads", config, name, { adAccountId: "549755885176", [param]: "549755885175", name: "FR_Brand" });
    expect(p.data).toMatchObject({ applied: false, payload: { id: "549755885175", name: "FR_Brand" } });
    expect(calls).toHaveLength(0);
    const r = await run("pinterest_ads", config, name, { adAccountId: "549755885176", [param]: "549755885175", name: "FR_Brand", confirm: true });
    expect(r.isError).toBeUndefined();
    const item = { id: "549755885175", name: "FR_Brand", ...(entity === "campaigns" ? { ad_account_id: "549755885176" } : {}) };
    expect(calls.filter(c => c.method === "PATCH").map(c => [c.path.replace(/^\/v5/, ""), c.body])).toEqual([[`/ad_accounts/549755885176/${entity}`, [item]]]);
  });
});

describe("Reddit", () => {
  const config = { accessToken: "TEST_TOKEN", jobSigningKey: "test-signing-key" };
  it.each([
    ["reddit_rename_campaign", { campaignId: "c1" }, "/api/v3/campaigns/c1"],
    ["reddit_rename_ad_group", { adGroupId: "g1" }, "/api/v3/ad_groups/g1"],
    ["reddit_rename_ad", { adId: "d1" }, "/api/v3/ads/d1"],
    ["reddit_rename_ad_account", {}, "/api/v3/ad_accounts/a2_qa"],
  ])("%s checks ownership, then PATCHes the name", async (name, ids, path) => {
    const calls = provider(c => ({ data: c.method === "PATCH" ? { id: "x", ...c.body.data } : { id: c.path.split("/").pop(), ad_account_id: "a2_qa" } }));
    expect((await run("reddit_ads", config, name, { adAccountId: "a2_qa", ...ids, name: "FR_Brand" })).data.applied).toBe(false);
    expect(calls).toHaveLength(0);
    const r = await run("reddit_ads", config, name, { adAccountId: "a2_qa", ...ids, name: "FR_Brand", confirm: true });
    expect(r.error ?? r.isError).toBeFalsy();
    expect(calls.filter(c => c.method === "PATCH").map(c => [c.path, c.body])).toEqual([[path, { data: { name: "FR_Brand" } }]]);
  });
  it("refuses names Reddit would reject before any request", async () => {
    const calls = provider(() => ({}));
    expect((await run("reddit_ads", config, "reddit_rename_ad", { adAccountId: "a2_qa", adId: "d1", name: "ab", confirm: true })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("Snapchat", () => {
  const account = "e2388280-0000-4000-8000-000000000001", org = "0d3c3e9f-8d43-4b3f-9a52-0bba6b3a8a11";
  const campaign = "7a544b38-3037-42ec-8514-464610058e8c", squad = "2c1f8a5e-1b0f-4a43-9c1e-7c8b6f5d4e3a", ad = "5d6e7f80-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
  const world = () => {
    const state: Record<string, Record<string, unknown>> = {
      [`campaigns/${campaign}`]: { id: campaign, ad_account_id: account, name: "Old" },
      [`adsquads/${squad}`]: { id: squad, campaign_id: campaign, name: "Old" },
      [`ads/${ad}`]: { id: ad, ad_squad_id: squad, name: "Old" },
      [`adaccounts/${account}`]: { id: account, organization_id: org, name: "Old", currency: "EUR", billing_center_id: "b1", lifetime_spend_cap_micro: 0, created_at: "2026-01-01", updated_at: "2026-01-02" },
    };
    const calls = provider(c => {
      const [collection, id] = c.path.replace("/v1/", "").split("/").slice(-2);
      if (c.method === "PATCH") { const key = `${collection}/${id}`; for (const op of c.body) state[key][op.path.slice(1)] = op.value; return { request_status: "SUCCESS" }; }
      if (c.method === "PUT") { const item = c.body.adaccounts[0]; state[`adaccounts/${item.id}`] = item; return { request_status: "SUCCESS", adaccounts: [{ sub_request_status: "SUCCESS", adaccount: item }] }; }
      const key = `${collection}/${id}`, singular = collection === "media" ? "media" : collection.slice(0, -1);
      return { request_status: "SUCCESS", [collection]: [{ sub_request_status: "SUCCESS", [singular]: state[key] }] };
    });
    return { state, calls };
  };
  it.each([
    ["snapchat_rename_campaign", { campaignId: campaign }, `/v1/adaccounts/${account}/campaigns/${campaign}`],
    ["snapchat_rename_adsquad", { adSquadId: squad }, `/v1/campaigns/${campaign}/adsquads/${squad}`],
    ["snapchat_rename_ad", { adId: ad }, `/v1/adsquads/${squad}/ads/${ad}`],
  ])("%s sends a JSON Patch of /name only and reads it back", async (name, ids, path) => {
    const { calls } = world();
    expect((await run("snapchat_ads", { accessToken: "TEST_TOKEN" }, name, { adAccountId: account, ...ids, name: "FR_Brand" })).data.applied).toBe(false);
    expect(calls).toHaveLength(0);
    const r = await run("snapchat_ads", { accessToken: "TEST_TOKEN" }, name, { adAccountId: account, ...ids, name: "FR_Brand", confirm: true });
    expect(r.data).toMatchObject({ applied: true, verification: { confirmed: true } });
    expect(calls.filter(c => c.method === "PATCH").map(c => [c.path, c.body])).toEqual([[path, [{ op: "replace", path: "/name", value: "FR_Brand" }]]]);
  });
  it("rewrites the ad account exactly as read, except its name", async () => {
    const { calls } = world();
    const r = await run("snapchat_ads", { accessToken: "TEST_TOKEN" }, "snapchat_rename_ad_account", { adAccountId: account, name: "FR_Brand", confirm: true });
    expect(r.data).toMatchObject({ applied: true, verification: { confirmed: true } });
    expect(calls.filter(c => c.method === "PUT").map(c => [c.path, c.body])).toEqual([[`/v1/organizations/${org}/adaccounts`, {
      adaccounts: [{ id: account, organization_id: org, name: "FR_Brand", currency: "EUR", billing_center_id: "b1", lifetime_spend_cap_micro: 0 }],
    }]]);
  });
});

describe("Microsoft Advertising", () => {
  const config = { accessToken: "secret-token", environment: "sandbox", identityProvider: "Google", allowedAccounts: { "1": "2" } };
  const answer = (c: Call) => {
    if (c.path.endsWith("/Account/Query")) return { Account: { Id: "1", ParentCustomerId: "2", Name: "Old", LastModifiedTime: "2026-10-01T10:00:00" } };
    if (c.path.endsWith("/Campaigns/QueryByIds")) return { Campaigns: [{ Id: "5" }] };
    if (c.path.endsWith("/AdGroups/QueryByIds")) return { AdGroups: [{ Id: "6" }] };
    return { PartialErrors: [] };
  };
  it.each([
    ["bing_rename_campaign", { campaignId: "5", campaignType: "Search" }, "/CampaignManagement/v13/Campaigns", { AccountId: "1", Campaigns: [{ Id: "5", Name: "FR_Search" }] }],
    ["bing_rename_ad_group", { campaignId: "5", campaignType: "Search", adGroupId: "6" }, "/CampaignManagement/v13/AdGroups", { CampaignId: "5", AdGroups: [{ Id: "6", Name: "FR_Search" }] }],
    ["bing_rename_account", {}, "/CustomerManagement/v13/Account", { Account: { Id: "1", ParentCustomerId: "2", Name: "FR_Search", LastModifiedTime: "2026-10-01T10:00:00" } }],
  ])("%s checks ownership, then PUTs the name", async (name, ids, path, body) => {
    const calls = provider(answer);
    expect((await run("bing_ads", config, name, { accountId: "1", ...ids, name: "FR_Search" })).data.applied).toBe(false);
    expect(calls).toHaveLength(0);
    const r = await run("bing_ads", config, name, { accountId: "1", ...ids, name: "FR_Search", confirm: true });
    expect(r.isError).toBeUndefined();
    const puts = calls.filter(c => c.method === "PUT");
    expect(puts.map(c => [c.path, c.body])).toEqual([[path, body]]);
    expect(puts[0].url).toContain("sandbox");
  });
});

describe("ChatGPT Ads", () => {
  const id = "adacct_test", scope: AdsMutationScope = { orgId: "org", connectionId: "connection", actor: "user", grantHash: "grant", workspaceId: "workspace" };
  function fixture() {
    const rows = new Map<string, AdsMutationRow>(), requests: { path: string; method: string; body: any; headers: any }[] = [];
    const entities = new Map<string, any>([["/campaigns/cmpn_1", { id: "cmpn_1", name: "Old", status: "paused", budget: { lifetime_spend_limit_micros: 1_000_000 } }], ["/campaigns/cmpn_2", { id: "cmpn_2", name: "Live", status: "active", budget: { daily_spend_limit_micros: 20_000_000 } }]]);
    const store: AdsMutationStore = {
      async preview(s, i) { const key = JSON.stringify(s) + i.requestId; let r = rows.get(key); if (!r) { r = { ...i, id: crypto.randomUUID(), state: "PREVIEW", expiresAt: new Date(Date.now() + 1800000).toISOString() }; rows.set(key, r); } return r; },
      async read(s, rid) { return [...rows.entries()].find(([k, r]) => k.startsWith(JSON.stringify(s)) && r.id === rid)?.[1] ?? null; },
      async claim(s, rid) { const r = await this.read(s, rid); if (!r || r.state !== "PREVIEW") return false; r.state = "APPLYING"; return true; },
      async finish(s, rid, state, result) { const r = await this.read(s, rid); if (!r || r.state !== "APPLYING") throw new Error("Store failed"); r.state = state; r.result = result; },
    };
    const fetcher = vi.fn(async (url: any, init: any) => {
      const path = new URL(url).pathname.replace("/v1", "");
      requests.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
      if (init.method === "GET") return new Response(JSON.stringify(path === "/ad_account" ? { id, name: "Test", currency_code: "EUR", timezone: "Europe/Paris", status: "active" } : entities.get(path) ?? {}));
      const action = path.match(/^(.*)\/(pause|activate)$/);
      const target = action ? action[1] : path;
      const next = { ...entities.get(target), ...(init.body ? JSON.parse(init.body) : {}), ...(action ? { status: action[2] === "pause" ? "paused" : "active" } : {}) }; entities.set(target, next);
      return new Response(JSON.stringify(next));
    });
    const mutations = new OpenAIAdsMutations({ scope, store, authorize: async accountId => { if (accountId !== id) throw new Error("Wrong account"); } });
    const config = { accessToken: "synthetic-ads-management-key", verifiedAccountId: id, allowedAccountIds: [id], writesEnabled: true, activationEnabled: false, fetch: fetcher, mutations };
    const tools: any[] = []; registerOpenAIAdsWrites({ tool: (name: string, _d: string, shape: any, handler: any) => tools.push({ name, shape, handler }) } as any, config as any);
    const call = async (name: string, args: any) => JSON.parse((await tools.find(t => t.name === name).handler({ adAccountId: id, ...args })).content[0].text);
    return { requests, entities, call };
  }
  it("saves the preview, applies exactly it once, and replays the receipt instead of writing twice", async () => {
    const f = fixture();
    const p = await f.call("openai_ads_rename_campaign", { campaignId: "cmpn_1", name: "FR_Brand" });
    expect(p).toMatchObject({ applied: false, action: "openai_ads_rename_campaign", change: { campaign_id: "cmpn_1", body: { name: "FR_Brand" } }, state: "PREVIEW" });
    expect(f.requests.every(r => r.method === "GET")).toBe(true);
    const r = await f.call("openai_ads_rename_campaign", { campaignId: "cmpn_1", name: "FR_Brand", confirm: true });
    expect(r).toMatchObject({ applied: true, action: "openai_ads_rename_campaign", verification: { confirmed: true } });
    const posts = f.requests.filter(x => x.method === "POST");
    expect(posts.map(x => [x.path, x.body])).toEqual([["/campaigns/cmpn_1", { name: "FR_Brand" }]]);
    const again = await f.call("openai_ads_rename_campaign", { campaignId: "cmpn_1", name: "FR_Brand", confirm: true });
    expect(again).toMatchObject({ applied: false, unchanged: true });
    expect(f.requests.filter(x => x.method === "POST")).toHaveLength(1);
  });
  it("pauses a campaign through the native pause call, with the current status in the preview", async () => {
    const f = fixture();
    const p = await f.call("openai_ads_update_campaign_status", { campaignId: "cmpn_2", status: "paused" });
    expect(p).toMatchObject({ applied: false, state: "PREVIEW", summary: { target: "cmpn_2", currentStatus: "active", newStatus: "paused" } });
    expect(f.requests.every(r => r.method === "GET")).toBe(true);
    const r = await f.call("openai_ads_update_campaign_status", { campaignId: "cmpn_2", status: "paused", confirm: true });
    expect(r).toMatchObject({ applied: true, verification: { confirmed: true } });
    expect(f.requests.filter(x => x.method === "POST").map(x => x.path)).toEqual(["/campaigns/cmpn_2/pause"]);
    const again = await f.call("openai_ads_update_campaign_status", { campaignId: "cmpn_2", status: "paused", confirm: true });
    expect(again).toMatchObject({ applied: false, unchanged: true });
  });
  it("changes a budget in major units, refuses the wrong budget kind, and sends nothing before confirm", async () => {
    const f = fixture();
    const wrong = await f.call("openai_ads_update_campaign_budget", { campaignId: "cmpn_1", dailyBudget: 5 });
    expect(JSON.stringify(wrong)).toMatch(/lifetime budget: set lifetimeBudget instead/);
    const p = await f.call("openai_ads_update_campaign_budget", { campaignId: "cmpn_2", dailyBudget: 25 });
    expect(p).toMatchObject({ state: "PREVIEW", summary: { budgetKind: "daily", currentBudget: 20, newBudget: 25 } });
    expect(f.requests.some(r => r.method === "POST")).toBe(false);
    const r = await f.call("openai_ads_update_campaign_budget", { campaignId: "cmpn_2", dailyBudget: 25, confirm: true });
    expect(r).toMatchObject({ applied: true });
    expect(f.requests.filter(x => x.method === "POST").map(x => [x.path, x.body])).toEqual([["/campaigns/cmpn_2", { budget: { daily_spend_limit_micros: 25_000_000 } }]]);
  });
  it("derives a new request when the entity changed, rather than replaying an old preview", async () => {
    const f = fixture();
    const first = await f.call("openai_ads_rename_campaign", { campaignId: "cmpn_1", name: "FR_Brand" });
    f.entities.get("/campaigns/cmpn_1").status = "active";
    const second = await f.call("openai_ads_rename_campaign", { campaignId: "cmpn_1", name: "FR_Brand" });
    expect(second.requestId).not.toBe(first.requestId);
    expect(first.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
