import { afterEach, describe, expect, it, vi } from "vitest";
import { allTools, collect } from "../src/registry";
import { allowedTools, launcherOptions, validatePlan } from "../src/launcher/policy";
import { planSchema } from "../src/launcher/schema";
import { recipes } from "../src/launcher/recipes";
import { targetingPage } from "../src/sources/reddit_ads/tools";
import { DEFERRED_X_ADS_WRITES } from "../src/sources/x_ads/tools";
import { TIKTOK_EXTENDED_WRITES } from "../src/tiktok-writes";

afterEach(() => vi.unstubAllGlobals());
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const parse = (r: any) => JSON.parse(r.content[0].text);

describe("LinkedIn activation and draft deletion", () => {
  const tools = collect("linkedin_ads", { accessToken: "private-token", allowedAccountIds: ["1"], jobSigningKey: "k".repeat(64) });
  const call = async (n: string, a: any) => { const r: any = await tools.find(t => t.name === n)!.handler(a); return { r, data: parse(r) }; };
  const account = { id: 1, currency: "EUR", reference: "urn:li:organization:5", status: "ACTIVE" };
  function linkedin(entity: () => any, onWrite: (init: any) => Response = () => new Response(null, { status: 204 })) {
    const writes: { url: string; init: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (init.method !== "GET") { writes.push({ url, init }); return onWrite(init); }
      return url.endsWith("/adAccounts/1") ? json(account) : json(entity());
    }));
    return writes;
  }

  it("activates a campaign on request with status ACTIVE", async () => {
    let status = "DRAFT";
    const writes = linkedin(() => ({ id: 2, account: "urn:li:sponsoredAccount:1", status }), init => { status = JSON.parse(init.body).patch.$set.status; return new Response(null, { status: 204 }); });
    const x = await call("linkedin_update_entity", { adAccountId: "1", kind: "adCampaigns", entityId: "2", fields: { status: "ACTIVE" }, confirm: true });
    expect(x.r.isError).toBeUndefined();
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toBe("https://api.linkedin.com/rest/adAccounts/1/adCampaigns/2");
    expect(writes[0].init.headers["X-RestLi-Method"]).toBe("PARTIAL_UPDATE");
    expect(JSON.parse(writes[0].init.body)).toEqual({ patch: { $set: { status: "ACTIVE" } } });
    expect(x.data).toMatchObject({ applied: true, entity: { status: "ACTIVE" } });
  });

  it("activates a DRAFT ad and says it serves only after LinkedIn review", async () => {
    let creative: any = { id: "urn:li:sponsoredCreative:9", account: "urn:li:sponsoredAccount:1", intendedStatus: "DRAFT" };
    const writes = linkedin(() => creative, () => { creative = { ...creative, intendedStatus: "ACTIVE", review: { status: "PENDING" } }; return new Response(null, { status: 204 }); });
    const x = await call("linkedin_update_entity", { adAccountId: "1", kind: "creatives", entityId: "9", fields: { intendedStatus: "ACTIVE" }, confirm: true });
    expect(writes).toHaveLength(1);
    expect(writes[0].url).toBe("https://api.linkedin.com/rest/adAccounts/1/creatives/urn%3Ali%3AsponsoredCreative%3A9");
    expect(x.data).toMatchObject({ applied: true, review: "PENDING" });
    expect(x.data.note).toContain("approves");
  });

  it("sends nothing when the status is already the one asked", async () => {
    const writes = linkedin(() => ({ id: "urn:li:sponsoredCreative:9", account: "urn:li:sponsoredAccount:1", intendedStatus: "ACTIVE", review: { status: "PENDING" } }));
    const x = await call("linkedin_update_entity", { adAccountId: "1", kind: "creatives", entityId: "9", fields: { intendedStatus: "ACTIVE" }, confirm: true });
    expect(writes).toHaveLength(0);
    expect(x.data).toMatchObject({ applied: true, result: { unchanged: true, status: "ACTIVE" } });
  });

  it("turns LinkedIn's refusal of a DRAFT ad in review into a clear, conclusive outcome pointing to deletion", async () => {
    const writes = linkedin(
      () => ({ id: "urn:li:sponsoredCreative:9", account: "urn:li:sponsoredAccount:1", intendedStatus: "DRAFT", review: { status: "PENDING" } }),
      () => json({ status: 400, message: "Creative status cannot be updated while it is under review" }, 400),
    );
    for (const intendedStatus of ["PAUSED", "ARCHIVED"]) {
      const x = await call("linkedin_update_entity", { adAccountId: "1", kind: "creatives", entityId: "9", fields: { intendedStatus }, confirm: true });
      expect(x.r.isError).toBe(true);
      expect(x.data).toMatchObject({ applied: false, outcome: "rejected", code: 400, reason: "creative_in_review", deleteWith: "linkedin_delete_draft_ad", retrySafe: true });
      expect(x.data.error).toContain("linkedin_delete_draft_ad");
    }
    expect(writes).toHaveLength(2);
  });

  it("keeps a 5xx answer uncertain: never a refusal to retry blindly", async () => {
    linkedin(() => ({ id: 2, account: "urn:li:sponsoredAccount:1", status: "DRAFT" }), () => json({ message: "boom" }, 500));
    const x = await call("linkedin_update_entity", { adAccountId: "1", kind: "adCampaigns", entityId: "2", fields: { status: "ACTIVE" }, confirm: true });
    expect(x.data).toMatchObject({ outcome: "verify_before_retry", retrySafe: false });
    expect(x.data.applied).toBeUndefined();
  });

  it("deletes a DRAFT ad held in review, and refuses any other status with the archive path", async () => {
    let creative: any = { id: "urn:li:sponsoredCreative:9", account: "urn:li:sponsoredAccount:1", intendedStatus: "DRAFT", review: { status: "PENDING" } };
    const writes = linkedin(() => creative);
    const x = await call("linkedin_delete_draft_ad", { adAccountId: "1", creativeId: "9", confirm: true });
    expect(x.data.applied).toBe(true);
    expect(writes.map(w => [w.init.method, w.url, w.init.headers["X-RestLi-Method"]])).toEqual([["DELETE", "https://api.linkedin.com/rest/adAccounts/1/creatives/urn%3Ali%3AsponsoredCreative%3A9", "DELETE"]]);
    creative = { ...creative, intendedStatus: "PAUSED" };
    const refused = await call("linkedin_delete_draft_ad", { adAccountId: "1", creativeId: "9", confirm: true });
    expect(refused.r.isError).toBe(true);
    expect(refused.data.error).toContain("intendedStatus ARCHIVED");
    expect(writes).toHaveLength(1);
  });

  it("is discoverable from the tools the customer read", () => {
    const describe = (n: string) => allTools().find(t => t.name === n)!.description;
    expect(describe("linkedin_update_entity")).toContain("linkedin_delete_draft_ad");
    expect(describe("linkedin_delete_draft_ad")).toMatch(/review/);
    expect(allTools().find(t => t.name === "linkedin_delete_draft_ad")!.write).toBe(true);
    expect(allowedTools("linkedin_ads").map(t => t.name)).not.toContain("linkedin_delete_draft_ad");
  });
});

describe("LinkedIn activation in the Launcher", () => {
  const ref = (id: string, sample = "7") => ({ $ref: `${id}#/result/id`, sample });
  const schedule = { start: 1798761600000 };
  function plan(activation: any[]) {
    return planSchema.parse({ title: "LinkedIn text ad", brief: "Text ad in France, 20 EUR per day.", activate: activation.length > 0, assets: [], targets: [{ id: "li", platform: "linkedin_ads", accountId: "1", currency: "EUR", formats: ["text"], steps: [
      { id: "group", label: "Campaign group", tool: "linkedin_create_campaign_group", arguments: { adAccountId: "1", name: "Group", runSchedule: schedule } },
      { id: "campaign", label: "Campaign", tool: "linkedin_create_campaign", arguments: { adAccountId: "1", name: "Campaign", campaignGroupId: ref("group"), type: "TEXT_AD", objectiveType: "WEBSITE_VISIT",
        dailyBudget: { amount: "20.00", currencyCode: "EUR" }, unitCost: { amount: "2.00", currencyCode: "EUR" }, costType: "CPC", locale: { country: "FR", language: "fr" },
        targetingCriteria: { include: { and: [{ or: { locations: ["urn:li:geo:105015875"] } }] } }, runSchedule: schedule, politicalIntent: "NOT_POLITICAL" } },
      { id: "ad", label: "Text ad", tool: "linkedin_create_text_ad", arguments: { adAccountId: "1", name: "Ad", campaignId: ref("campaign"), image: "urn:li:image:abc", headline: "Get MCP Ads", description: "Ads in your assistant", landingPage: "https://www.example.com" } },
      ...activation,
    ] }] });
  }
  const activation = [
    { id: "on_group", phase: "activate", label: "Activate campaign group", tool: "linkedin_update_entity", arguments: { adAccountId: "1", kind: "adCampaignGroups", entityId: ref("group"), fields: { status: "ACTIVE" } } },
    { id: "on_campaign", phase: "activate", label: "Activate campaign", tool: "linkedin_update_entity", arguments: { adAccountId: "1", kind: "adCampaigns", entityId: ref("campaign"), fields: { status: "ACTIVE" } } },
    { id: "on_ad", phase: "activate", label: "Activate ad", tool: "linkedin_update_entity", arguments: { adAccountId: "1", kind: "creatives", entityId: ref("ad", "urn:li:sponsoredCreative:9"), fields: { intendedStatus: "ACTIVE" } } },
  ];

  it("accepts explicit activation steps and still creates everything DRAFT first", () => {
    expect(() => validatePlan(plan([]))).not.toThrow();
    expect(() => validatePlan(plan(activation))).not.toThrow();
    const options = launcherOptions({}).platforms.find(p => p.platform === "linkedin_ads")!;
    expect(options).toMatchObject({ initialDeliveryState: "DRAFT", activationSupported: true });
    expect(recipes.linkedin_ads.sequence).toContain("intendedStatus ACTIVE");
  });

  it("refuses activation in the build phase, a change beyond the status, or deletion", () => {
    const early = plan([]); (early.targets[0].steps[1].arguments as any).status = "ACTIVE";
    expect(() => validatePlan(early)).toThrow();
    const build = plan([]); build.targets[0].steps.push({ ...activation[1], phase: undefined } as any);
    expect(() => validatePlan(build)).toThrow(/Activation must be an explicit final phase/);
    const more = plan([{ ...activation[1], arguments: { ...activation[1].arguments, fields: { status: "ACTIVE", name: "Renamed" } } }]);
    expect(() => validatePlan(more)).toThrow(/delivery status only/);
    const archive = plan([{ ...activation[2], arguments: { ...activation[2].arguments, fields: { intendedStatus: "ARCHIVED" } } }]);
    expect(() => validatePlan(archive)).toThrow();
  });
});

describe("X deletions", () => {
  const scope = "ads.read ads.write media.write offline.access";
  const tools = collect("x_ads", { accessToken: "private-test-token", allowedAccountIds: ["abc123"], scope });
  const run = (n: string, a: any) => tools.find(t => t.name === n)!.handler(a) as Promise<any>;
  function x(entity: any, del: () => Response = () => json({ data: { ...entity, deleted: true } })) {
    const deletes: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (init.method === "DELETE") { deletes.push(url); return del(); }
      const { params } = JSON.parse(init.body);
      return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(entity ? { data: entity, request: { params: params.arguments } } : { errors: [{ code: "NOT_FOUND", message: "Not found" }] }) }], ...(entity ? {} : { isError: true }) } });
    }));
    return deletes;
  }

  it.each([
    ["x_ads_delete_campaign", "campaign_id", "campaigns"],
    ["x_ads_delete_line_item", "line_item_id", "line_items"],
    ["x_ads_delete_promoted_post", "promoted_tweet_id", "promoted_tweets"],
  ])("%s previews the owned entity, then deletes it on the account-scoped Ads API", async (name, param, path) => {
    const deletes = x({ id: "e1", name: "Fixture", entity_status: "PAUSED" });
    const preview = parse(await run(name, { account_id: "abc123", [param]: "e1" }));
    expect(preview).toMatchObject({ applied: false, permanent: true, deletes: { id: "e1", name: "Fixture" } });
    expect(deletes).toHaveLength(0);
    const done = parse(await run(name, { account_id: "abc123", [param]: "e1", confirm: true }));
    expect(deletes).toEqual([`https://ads-api.x.com/12/accounts/abc123/${path}/e1`]);
    expect(done).toMatchObject({ applied: true, verification: { confirmed: true } });
  });

  it("refuses an entity the selected account does not return, a foreign account and a missing grant", async () => {
    const deletes = x(null);
    const r = await run("x_ads_delete_campaign", { account_id: "abc123", campaign_id: "other", confirm: true });
    expect(r.isError).toBe(true);
    expect(parse(r)).toMatchObject({ applied: false, outcome: "rejected" });
    await expect(run("x_ads_delete_campaign", { account_id: "foreign", campaign_id: "e1", confirm: true })).rejects.toThrow("not selected");
    const readOnly = collect("x_ads", { accessToken: "t", allowedAccountIds: ["abc123"], scope: "ads.read" });
    await expect(readOnly.find(t => t.name === "x_ads_delete_line_item")!.handler({ account_id: "abc123", line_item_id: "e1", confirm: true })).rejects.toThrow("ads.write");
    expect(deletes).toHaveLength(0);
  });

  it("reads a 4xx as conclusive, a 5xx as uncertain and a 429 as a wait", async () => {
    x({ id: "e1" }, () => json({ errors: [{ code: "NOT_FOUND", message: "gone" }] }, 404));
    expect(parse(await run("x_ads_delete_line_item", { account_id: "abc123", line_item_id: "e1", confirm: true }))).toMatchObject({ applied: false, outcome: "rejected", status: 404 });
    x({ id: "e1" }, () => json({}, 503));
    expect(parse(await run("x_ads_delete_line_item", { account_id: "abc123", line_item_id: "e1", confirm: true }))).toMatchObject({ outcome: "verify_before_retry" });
    x({ id: "e1" }, () => new Response("", { status: 429, headers: { "retry-after": "30" } }));
    const limited = await run("x_ads_delete_line_item", { account_id: "abc123", line_item_id: "e1", confirm: true });
    expect(limited._meta).toMatchObject({ providerNotApplied: "rate_limited" });
  });

  it.each([
    ["x_ads_delete_campaign", "campaign_id", "X Ads Manager > Campaigns"],
    ["x_ads_delete_line_item", "line_item_id", "X Ads Manager > Campaigns, in its campaign"],
    ["x_ads_delete_promoted_post", "promoted_tweet_id", "X Ads Manager > Creatives > Posts"],
  ])("%s on a 403 says where to delete it by hand, not a failure", async (name, param, where) => {
    x({ id: "e1", name: "Fixture", entity_status: "PAUSED" }, () => json({ errors: [{ code: "UNAUTHORIZED_ACCESS", message: "The client application making this request does not have access to Twitter Ads API" }] }, 403));
    const r = parse(await run(name, { account_id: "abc123", [param]: "e1", confirm: true }));
    expect(r).toMatchObject({ applied: false, outcome: "rejected", status: 403, manual: { where, entity: { id: "e1", name: "Fixture" } } });
    expect(r.error).toContain(`Delete it in ${where}.`);
    expect(r.error).toContain("nothing else failed");
    expect(r.error).not.toContain("Twitter Ads API");
  });

  it("stays discoverable only, outside the Launcher, and documents the two-launch card pattern", () => {
    for (const n of ["x_ads_delete_campaign", "x_ads_delete_line_item", "x_ads_delete_promoted_post"]) {
      expect(DEFERRED_X_ADS_WRITES.has(n)).toBe(true);
      expect(allTools().find(t => t.name === n)!.write).toBe(true);
      expect(allowedTools("x_ads").map(t => t.name)).not.toContain(n);
    }
    expect(allTools().find(t => t.name === "x_ads_create_card")!.description).toContain("two launches");
  });
});

describe("Reddit deletions and bounded targeting lists", () => {
  const tools = collect("reddit_ads", { accessToken: "private-token", jobSigningKey: "k".repeat(64) });
  const run = async (n: string, a: any) => { const r: any = await tools.find(t => t.name === n)!.handler(a); return { r, data: parse(r) }; };

  it.each([
    ["reddit_delete_campaign", "campaignId", "campaigns"],
    ["reddit_delete_ad_group", "adGroupId", "ad_groups"],
    ["reddit_delete_ad", "adId", "ads"],
  ])("%s sets configured_status DELETED after the ownership read, only when confirmed", async (name, param, plural) => {
    const writes: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (init.method === "PATCH") { writes.push({ url: String(url), body: JSON.parse(init.body) }); return json({ data: { id: "e1", configured_status: "DELETED" } }); }
      return json({ data: { id: "e1", name: "Fixture", ad_account_id: "a2_1", configured_status: "ARCHIVED" } });
    }));
    const preview = await run(name, { adAccountId: "a2_1", [param]: "e1" });
    expect(preview.data).toMatchObject({ preview: true, permanent: true, deletes: { id: "e1" } });
    expect(writes).toHaveLength(0);
    const done = await run(name, { adAccountId: "a2_1", [param]: "e1", confirm: true });
    expect(writes).toEqual([{ url: `https://ads-api.reddit.com/api/v3/${plural}/e1`, body: { data: { configured_status: "DELETED" } } }]);
    expect(done.data).toMatchObject({ applied: true, verification: { confirmed: true } });
  });

  it("deletes a campaign only once archived, and lets an update archive it", async () => {
    const writes: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (init.method === "PATCH") { writes.push(JSON.parse(init.body)); return json({ data: { id: "e1", configured_status: "ARCHIVED" } }); }
      return json({ data: { id: "e1", name: "Fixture", ad_account_id: "a2_1", configured_status: "PAUSED" } });
    }));
    const refused = await run("reddit_delete_campaign", { adAccountId: "a2_1", campaignId: "e1", confirm: true });
    expect(refused.r.isError).toBe(true);
    expect(refused.data.error).toContain("ARCHIVED for three hours");
    expect(writes).toHaveLength(0);
    const archived = await run("reddit_update_campaign", { adAccountId: "a2_1", id: "e1", data: { configured_status: "ARCHIVED" }, confirm: true });
    expect(archived.r.isError).toBeFalsy();
    expect(writes).toEqual([{ data: { configured_status: "ARCHIVED" } }]);
  });

  it("refuses an entity of another account before any write", async () => {
    const f = vi.fn(async (_url: string, init: any) => { if (init.method === "PATCH") throw new Error("must not write"); return json({ data: { id: "e1", ad_account_id: "a2_other" } }); });
    vi.stubGlobal("fetch", f);
    const x = await run("reddit_delete_ad", { adAccountId: "a2_1", adId: "e1", confirm: true });
    expect(x.r.isError).toBe(true);
    expect(f.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("points status updates that try to delete to the explicit tools", async () => {
    const x = await run("reddit_update_campaign", { adAccountId: "a2_1", id: "e1", data: { configured_status: "DELETED" } });
    expect(x.r.isError).toBe(true);
    expect(x.data.error).toContain("reddit_delete_campaign");
  });

  it("filters Portugal's geolocations by name and serves bounded pages", async () => {
    const all = [{ id: "PT", name: "Portugal", type: "COUNTRY" }, ...Array.from({ length: 3000 }, (_, i) => ({ id: `PT-${i}`, name: i === 7 ? "Lisboa" : `Município ${i}`, country: "PT", type: "CITY" }))];
    const f = vi.fn(async () => json({ data: all }));
    vi.stubGlobal("fetch", f);
    const lisbon = await run("reddit_get_targeting_options", { adAccountId: "a2_1", kind: "geolocations", country: "PT", query: "LISBOA" });
    expect(String((f.mock.calls[0] as any)[0])).toBe("https://ads-api.reddit.com/api/v3/targeting/geolocations?country=PT");
    expect(lisbon.data).toMatchObject({ data: [{ id: "PT-7", name: "Lisboa" }], total_matching: 1, total_listed: 3001, next_cursor: null });
    const accents = await run("reddit_get_targeting_options", { adAccountId: "a2_1", kind: "geolocations", country: "PT", query: "municipio 12", limit: 5 });
    expect(accents.data.data.map((g: any) => g.name)).toEqual(["Município 12", "Município 120", "Município 121", "Município 122", "Município 123"]);
    const first = await run("reddit_get_targeting_options", { adAccountId: "a2_1", kind: "geolocations", country: "PT", limit: 100 });
    expect(first.data.data).toHaveLength(100);
    expect(first.data).toMatchObject({ next_cursor: "100", truncated: true, total_matching: 3001 });
    const second = await run("reddit_get_targeting_options", { adAccountId: "a2_1", kind: "geolocations", country: "PT", limit: 100, cursor: first.data.next_cursor });
    expect(second.data.data[0].id).toBe("PT-99");
    expect(JSON.stringify(first.data).length).toBeLessThan(20_000);
  });

  it("rejects a forged cursor", () => {
    expect(() => targetingPage({ data: [] }, { limit: 10, cursor: "../1" })).toThrow("Invalid cursor");
  });
});

describe("TikTok deletions", () => {
  const config = { accessToken: "secret-fixture", tiktokEnvironment: "sandbox", sandboxAdvertiserId: "123" };
  const run = async (n: string, a: any) => { const r: any = await collect("tiktok_ads", config).find(t => t.name === n)!.handler({ advertiserId: "123", ...a }); return { ...parse(r), isError: r.isError }; };
  function tiktok(rows: () => any[]) {
    const posts: { path: string; body: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any, init: any) => {
      const url = new URL(String(input));
      if (init.method === "POST") { posts.push({ path: url.pathname, body: JSON.parse(init.body) }); return json({ code: 0, data: {}, request_id: "r" }); }
      if (url.pathname.endsWith("/advertiser/info/")) return json({ code: 0, data: { list: [{ advertiser_id: "123", currency: "USD" }] } });
      return json({ code: 0, data: { list: rows() } });
    }));
    return posts;
  }

  it.each([
    ["tiktok_delete_campaign", "campaign", "campaign_ids", false],
    ["tiktok_delete_adgroup", "adgroup", "adgroup_ids", false],
    ["tiktok_delete_ad", "ad", "ad_ids", false],
    ["tiktok_delete_ad", "smart_plus/ad", "smart_plus_ad_ids", true],
  ] as const)("%s sends operation_status DELETE to %s/status/update/", async (name, path, key, smartPlus) => {
    const field = key.replace(/s$/, "");
    let deleted = false;
    const posts = tiktok(() => deleted ? [] : [{ advertiser_id: "123", [field]: "500", operation_status: "DISABLE" }]);
    expect((await run(name, { entityId: "500", smartPlus })).applied).toBe(false);
    expect(posts).toHaveLength(0);
    const original = (globalThis.fetch as any).getMockImplementation();
    (globalThis.fetch as any).mockImplementation(async (input: any, init: any) => { const r = await original(input, init); if (init.method === "POST") deleted = true; return r; });
    const done = await run(name, { entityId: "500", smartPlus, confirm: true });
    expect(posts).toEqual([{ path: `/open_api/v1.3/${path}/status/update/`, body: { advertiser_id: "123", [key]: ["500"], operation_status: "DELETE" } }]);
    expect(done).toMatchObject({ applied: true, verification: { confirmed: true, listed: false } });
  });

  it("refuses an object the advertiser does not return, before any POST", async () => {
    const posts = tiktok(() => []);
    const r = await run("tiktok_delete_campaign", { entityId: "999", confirm: true });
    expect(r.isError).toBe(true);
    expect(r).toMatchObject({ applied: false, outcome: "rejected" });
    expect(posts).toHaveLength(0);
  });

  it("stays out of the Launcher and the starter list", () => {
    for (const n of ["tiktok_delete_campaign", "tiktok_delete_adgroup", "tiktok_delete_ad"]) {
      expect(TIKTOK_EXTENDED_WRITES).toContain(n);
      expect(allowedTools("tiktok_ads").map(t => t.name)).not.toContain(n);
    }
  });
});
