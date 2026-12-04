import { describe, expect, it, vi } from "vitest";
import {
  THUMBNAIL_LINK_TTL_MS, THUMBNAIL_PATH, openThumbnail, sealThumbnail, type ThumbnailGrant,
} from "../src/creative-thumbnails";
import {
  THUMBNAIL_MAX_BYTES, THUMBNAIL_RESPONSE_HEADERS, handleCreativeThumbnail, smallestThumbnail, thumbnailRights,
} from "../src/creative-thumbnails-http";
import { WALL_ADS_PER_GROUP, WALL_MAX_CHARS, WALL_TOOL, adsManagerUrl, creativeOf, creativeWall, wallArgs } from "../src/creative-wall";
import { ALWAYS, gatewayCatalogue } from "../src/gateway";
import { featureFor, toolAllowed } from "../src/tool-access";
import { DIRECTORY_DESCRIPTIONS } from "../src/directory-descriptions";
import type { Sql } from "../src/db";
import type { ConnectionRecord } from "../src/credentials";

const KEY = "b".repeat(64);
const env = { TOKEN_ENCRYPTION_KEY: KEY, MCP_ISSUER: "https://mcp.example.com" };
const ORG = "11111111-1111-4111-8111-111111111111";
const WS = "33333333-3333-4333-8333-333333333333";
const USER = "22222222-2222-4222-8222-222222222222";
const SCOPE = { orgId: ORG, workspaceId: WS, userId: USER, platform: "meta_ads" as const, accountId: "act_9900000000000002", adId: "120200000000000001" };
const NOW = Date.parse("2026-11-12T10:00:00.000Z");

const tokenOf = (link: string) => link.slice(link.indexOf(THUMBNAIL_PATH) + THUMBNAIL_PATH.length);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const image = (bytes: Uint8Array, type: string, extra: Record<string, string> = {}) =>
  new Response(bytes, { status: 200, headers: { "content-type": type, ...extra } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("thumbnail link token", () => {
  it("opens what it sealed, without the act_ prefix, on our own origin", async () => {
    const link = await sealThumbnail(SCOPE, env, NOW);
    expect(link).toMatch(/^https:\/\/mcp\.example\.com\/creatives\/thumbnails\/[A-Za-z0-9_.-]+$/);
    expect(link!.length).toBeLessThan(500);
    const grant = await openThumbnail(tokenOf(link!), env, NOW + 1000);
    expect(grant).toEqual({ ...SCOPE, accountId: "9900000000000002", expires: NOW + THUMBNAIL_LINK_TTL_MS });
  });

  it("carries identifiers, never an address", async () => {
    const link = await sealThumbnail(SCOPE, env, NOW);
    expect(link).not.toContain("fbcdn");
    expect(link).not.toContain(SCOPE.adId);
  });

  it("refuses an expired, tampered, foreign-purpose or foreign-key token", async () => {
    const token = tokenOf((await sealThumbnail(SCOPE, env, NOW))!);
    expect(await openThumbnail(token, env, NOW + THUMBNAIL_LINK_TTL_MS)).toBeNull();
    const [iv, tag, data] = token.split(".");
    expect(await openThumbnail(`${iv}.${tag}.${data.slice(0, -2)}AA`, env, NOW)).toBeNull();
    expect(await openThumbnail(token, { TOKEN_ENCRYPTION_KEY: "c".repeat(64) }, NOW)).toBeNull();
    expect(await openThumbnail("not a token", env, NOW)).toBeNull();
    expect(await openThumbnail("a".repeat(2000), env, NOW)).toBeNull();
  });

  it("is not made without a usable key or with an incomplete scope", async () => {
    expect(await sealThumbnail(SCOPE, {}, NOW)).toBeNull();
    expect(await sealThumbnail(SCOPE, { TOKEN_ENCRYPTION_KEY: "short" }, NOW)).toBeNull();
    expect(await sealThumbnail({ ...SCOPE, userId: "user_clerk" }, env, NOW)).toBeNull();
    expect(await sealThumbnail({ ...SCOPE, adId: "../ads" }, env, NOW)).toBeNull();
    expect(await sealThumbnail({ ...SCOPE, platform: "tiktok_ads" as never }, env, NOW)).toBeNull();
  });
});

const GRANT: ThumbnailGrant = { ...SCOPE, accountId: "9900000000000002", expires: NOW + 1000 };

function meta(options: { account?: string; urls?: Record<string, string>; cdn: (url: string) => Response }) {
  const calls: string[] = [];
  const fetcher = vi.fn(async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    const url = new URL(String(input));
    calls.push(url.href);
    if (url.hostname === "graph.facebook.com") {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer meta-token");
      expect(url.searchParams.has("access_token")).toBe(false);
      if (url.pathname.endsWith(`/${GRANT.adId}`)) return json({ id: GRANT.adId, account_id: options.account ?? GRANT.accountId, creative: { id: "999000111" } });
      if (url.pathname.endsWith("/999000111")) {
        const size = url.searchParams.get("thumbnail_width")!;
        expect(url.searchParams.get("thumbnail_height")).toBe(size);
        const address = options.urls?.[size] ?? `https://scontent-cdg4-1.xx.fbcdn.net/v/t45/${size}.jpg?oh=sig`;
        return json({ id: "999000111", thumbnail_url: address });
      }
      return json({ error: { message: "unknown" } }, 400);
    }
    return options.cdn(url.href);
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}
const io = (fetcher: typeof fetch) => ({ fetcher, deadline: Date.now() + 15_000, now: Date.now });

describe("smallest thumbnail", () => {
  it("asks Meta for 480 px first and serves it when it fits", async () => {
    const m = meta({ cdn: () => image(JPEG, "image/jpeg") });
    const got = await smallestThumbnail(GRANT, { accessToken: "meta-token" }, io(m.fetcher));
    expect(got?.type).toBe("image/jpeg");
    expect(m.calls.filter((c) => c.includes("thumbnail_width")).map((c) => new URL(c).searchParams.get("thumbnail_width"))).toEqual(["480"]);
  });

  it("falls back to 320 px when 480 px is over the cap, and gives up when both are", async () => {
    const big = new Uint8Array(THUMBNAIL_MAX_BYTES + 1); big.set(JPEG);
    const sized = meta({ cdn: (u) => u.includes("/480.") ? image(big, "image/jpeg") : image(PNG, "image/png") });
    expect((await smallestThumbnail(GRANT, { accessToken: "meta-token" }, io(sized.fetcher)))?.type).toBe("image/png");
    const declared = meta({ cdn: () => image(JPEG, "image/jpeg", { "content-length": String(THUMBNAIL_MAX_BYTES + 10) }) });
    expect(await smallestThumbnail(GRANT, { accessToken: "meta-token" }, io(declared.fetcher))).toBeNull();
    const streamed = meta({ cdn: () => image(big, "image/jpeg") });
    expect(await smallestThumbnail(GRANT, { accessToken: "meta-token" }, io(streamed.fetcher))).toBeNull();
  });

  it("never fetches an address off the platform's image hosts", async () => {
    for (const bad of ["https://evil.example/x.jpg", "http://scontent.xx.fbcdn.net/x.jpg", "https://fbcdn.net/x.jpg", "https://scontent.xx.fbcdn.net:8443/x.jpg", "https://u:p@scontent.xx.fbcdn.net/x.jpg"]) {
      const m = meta({ urls: { 480: bad, 320: bad }, cdn: () => image(JPEG, "image/jpeg") });
      expect(await smallestThumbnail(GRANT, { accessToken: "meta-token" }, io(m.fetcher)), bad).toBeNull();
      expect(m.calls.some((c) => !c.startsWith("https://graph.facebook.com/")), bad).toBe(false);
    }
  });

  it("refuses an ad of another account, SVG, a mismatched body, a redirect and a non-200", async () => {
    const other = meta({ account: "777", cdn: () => image(JPEG, "image/jpeg") });
    expect(await smallestThumbnail(GRANT, { accessToken: "meta-token" }, io(other.fetcher))).toBeNull();
    expect(other.calls.length).toBe(1);
    const cases: Response[] = [
      image(new TextEncoder().encode("<svg/>"), "image/svg+xml"),
      image(PNG, "image/jpeg"),
      new Response(null, { status: 302, headers: { location: "https://evil.example/x.jpg" } }),
      new Response("no", { status: 403 }),
      image(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), "image/gif"),
    ];
    for (const response of cases) {
      const m = meta({ cdn: () => response.clone() });
      expect(await smallestThumbnail(GRANT, { accessToken: "meta-token" }, io(m.fetcher))).toBeNull();
    }
  });

  it("asks nothing without a token", async () => {
    const m = meta({ cdn: () => image(JPEG, "image/jpeg") });
    expect(await smallestThumbnail(GRANT, {}, io(m.fetcher))).toBeNull();
    expect(m.calls).toEqual([]);
  });
});

type Handler = [string, (values: unknown[]) => unknown[]];
function fakeSql(handlers: Handler[]): Sql {
  return (async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const text = parts.join("?");
    const found = handlers.find(([fragment]) => text.includes(fragment));
    if (!found) throw new Error(`unexpected query: ${text.slice(0, 80)}`);
    return found[1](values);
  }) as unknown as Sql;
}
const CONNECTION = { id: "c1", platform: "meta_ads", account_ids: ["act_9900000000000002", "act_1"], encrypted_access_token: "x", encrypted_refresh_token: null, metadata: null };
function rightsSql(o: { plan?: string | null; access?: boolean; selected?: string[]; connection?: boolean }) {
  return fakeSql([
    ["FROM orgs o WHERE o.id", () => (o.plan === null ? [] : [{ plan: o.plan ?? "team" }])],
    ["FROM workspaces w", () => (o.access === false ? [] : [{ id: WS, org_id: ORG, name: "Demo", is_default: true, role: "member", user_id: USER, permission: "read" }])],
    ["FROM ad_connections", () => (o.connection === false ? [] : [{ ...CONNECTION }])],
    ["FROM workspace_accounts", () => (o.selected ?? ["act_9900000000000002"]).map((account_id) => ({ platform: "meta_ads", account_id }))],
  ]);
}

describe("thumbnail rights", () => {
  it("hands the connection when the organisation, workspace and selection all still hold", async () => {
    const connection = await thumbnailRights(rightsSql({}), GRANT);
    expect(connection?.account_ids).toEqual(["act_9900000000000002"]);
  });

  it("refuses an unknown organisation, a lost workspace, an unselected account, no connection", async () => {
    expect(await thumbnailRights(rightsSql({ plan: null }), GRANT)).toBeNull();
    expect(await thumbnailRights(rightsSql({ access: false }), GRANT)).toBeNull();
    expect(await thumbnailRights(rightsSql({ selected: ["act_1"] }), GRANT)).toBeNull();
    expect(await thumbnailRights(rightsSql({ connection: false }), GRANT)).toBeNull();
  });
});

describe("GET /creatives/thumbnails/<token>", () => {
  const sql = {} as Sql;
  const rights = async () => CONNECTION as unknown as ConnectionRecord;
  const admit = async () => true;
  const routeEnv = { ...env };
  const get = async (path: string, options: Parameters<typeof handleCreativeThumbnail>[4] = {}, method = "GET", db: Sql | null = sql) => {
    const request = new Request(`https://mcp.example.com${path}`, { method });
    return handleCreativeThumbnail(request, new URL(request.url), db, routeEnv as never, { rights, admit, ...options });
  };
  vi.mock("../src/credentials", async (original) => ({ ...(await original<typeof import("../src/credentials")>()), configFor: async () => ({ accessToken: "meta-token" }) }));

  it("serves the bitmap with our own headers only", async () => {
    const link = (await sealThumbnail(SCOPE, env))!;
    const m = meta({ cdn: () => image(JPEG, "image/jpeg", { "set-cookie": "a=b", "access-control-allow-credentials": "true" }) });
    const response = (await get(new URL(link).pathname, { fetcher: m.fetcher }))!;
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toEqual({ ...THUMBNAIL_RESPONSE_HEADERS, "content-type": "image/jpeg", "content-length": String(JPEG.byteLength) });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(JPEG);
  });

  it("answers a bare 404 for anything wrong", async () => {
    const link = (await sealThumbnail(SCOPE, env))!;
    const path = new URL(link).pathname;
    const ok = meta({ cdn: () => image(JPEG, "image/jpeg") });
    const bare = async (response: Response | null) => {
      expect(response?.status).toBe(404);
      expect(await response!.text()).toBe("");
    };
    await bare(await get(path, { fetcher: ok.fetcher }, "POST"));
    await bare(await get(`${path}?x=1`, { fetcher: ok.fetcher }));
    await bare(await get(`${THUMBNAIL_PATH}garbage`, { fetcher: ok.fetcher }));
    await bare(await get(path, { fetcher: ok.fetcher }, "GET", null));
    await bare(await get(path, { fetcher: ok.fetcher, rights: async () => null }));
    await bare(await get(path, { fetcher: ok.fetcher, rights: async () => { throw new Error("db down"); } }));
    await bare(await get(path, { fetcher: meta({ cdn: () => image(new TextEncoder().encode("<svg/>"), "image/svg+xml") }).fetcher }));
    expect(ok.calls).toEqual([]);
  });

  it("logs which step failed, never the token nor the signed address", async () => {
    const path = new URL((await sealThumbnail(SCOPE, env))!).pathname;
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => { lines.push(String(line)); });
    try {
      await get(path, { fetcher: meta({ cdn: () => new Response("blocked", { status: 403, headers: { "content-type": "text/html" } }) }).fetcher });
      await get(path, { fetcher: meta({ cdn: () => image(JPEG, "image/jpeg") }).fetcher, }).then(() => undefined);
      await get(path, { fetcher: meta({ account: "777", cdn: () => image(JPEG, "image/jpeg") }).fetcher });
      await get(`${THUMBNAIL_PATH}garbage`, { fetcher: meta({ cdn: () => image(JPEG, "image/jpeg") }).fetcher });
    } finally { spy.mockRestore(); }
    const events = lines.map((line) => JSON.parse(line) as { outcome: string; trace?: string[] });
    expect(events[0]).toMatchObject({ outcome: "unavailable", trace: ["image:status:403"] });
    expect(events[1]).toMatchObject({ outcome: "ok" });
    expect(events[2]).toMatchObject({ outcome: "unavailable", trace: ["ad_account_mismatch"] });
    expect(events[3]).toMatchObject({ outcome: "token_refused" });
    expect(lines.join(" ")).not.toMatch(/oh=sig|meta-token|scontent/);
  });

  it("checks the rights at every use, after the admission", async () => {
    const path = new URL((await sealThumbnail(SCOPE, env))!).pathname;
    const seen: string[] = [];
    const m = meta({ cdn: () => image(JPEG, "image/jpeg") });
    await get(path, { fetcher: m.fetcher, admit: async () => { seen.push("admit"); return true; }, rights: async () => { seen.push("rights"); return CONNECTION as never; } });
    await get(path, { fetcher: m.fetcher, admit: async () => { seen.push("admit"); return true; }, rights: async () => { seen.push("rights"); return null; } });
    expect(seen).toEqual(["admit", "rights", "admit", "rights"]);
  });

  it("says busy with a retry-after when the organisation's admission is spent, without reading anything", async () => {
    const path = new URL((await sealThumbnail(SCOPE, env))!).pathname;
    const m = meta({ cdn: () => image(JPEG, "image/jpeg") });
    const response = (await get(path, { fetcher: m.fetcher, admit: async () => false }))!;
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(m.calls).toEqual([]);
  });

  it("leaves other paths alone", async () => {
    expect(await get("/ad-library/logos/x")).toBeNull();
  });
});

const H1 = "a".repeat(32), H2 = "b".repeat(32), H3 = "c".repeat(32);
const action = (purchases: number, value: number) => ({
  actions: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: String(purchases) }],
  action_values: [{ action_type: "offsite_conversion.fb_pixel_purchase", value: String(value) }],
});
const adRow = (id: string, spend: number, purchases = 0, value = 0, extra: Record<string, unknown> = {}) => ({
  ad_id: id, ad_name: `Ad ${id}`, adset_id: "s1", adset_name: "Prospecting", campaign_id: "c1", campaign_name: "ASC",
  spend: String(spend), impressions: String(spend * 100), inline_link_clicks: String(spend), ...action(purchases, value), ...extra,
});
const image1 = (hash: string) => ({ creative_object_story_spec: { page_id: "1", link_data: { image_hash: hash, link: "https://shop.example" } } });
const CONFIGS: Record<string, Record<string, unknown>> = {
  "1": { ad_effective_status: "ACTIVE", ...image1(H1) },
  "2": { ad_effective_status: "PAUSED", ...image1(H1) },
  "3": { ad_effective_status: "ACTIVE", creative_video_id: "555", creative_object_type: "VIDEO", creative_object_story_spec: { page_id: "1", video_data: { video_id: "555", image_hash: H3 } } },
  "4": { ad_effective_status: "ACTIVE", creative_object_story_spec: { page_id: "1", link_data: { child_attachments: [{ image_hash: H2 }, { image_hash: H3 }] } } },
  "5": { ad_effective_status: "ACTIVE", creative_object_story_spec: { page_id: "1", template_data: { link: "https://shop.example" } }, creative_asset_feed_spec: {} },
  "6": { ad_effective_status: "ACTIVE", creative_object_story_spec: { page_id: "1" }, creative_asset_feed_spec: { images: [{ hash: H3 }, { hash: H2 }] } },
  "7": { ad_effective_status: "ACTIVE", creative_object_story_spec: { page_id: "1", link_data: { child_attachments: [{ image_hash: H3 }, { image_hash: H2 }] } } },
};

function fakeCall(rows: Record<string, unknown>[], configs: Record<string, Record<string, unknown>> = CONFIGS, options: { failConfig?: boolean } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const call = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === "meta_get_account_details") return { currency: "EUR" };
    if (name === "meta_get_insights" && args.dimensions) {
      if (options.failConfig) throw new Error("meta refused");
      return { data: (args.adIds as string[]).filter((id) => configs[id]).map((id) => ({ ad_id: id, spend: "1", ...configs[id] })) };
    }
    if (name === "meta_get_insights") return { data: rows, warnings: [] };
    throw new Error(`unexpected ${name}`);
  };
  return { call, calls };
}
const ARGS = wallArgs.parse({ platform: "meta_ads", account_id: "act_9900000000000002", since: "2026-10-01", until: "2026-10-31" });
const seal = async (adId: string) => `https://mcp.example.com/creatives/thumbnails/t-${adId}`;

describe("creative wall", () => {
  it("groups ads sharing the same image, video or set of media, and leaves catalog ads out", async () => {
    const { call, calls } = fakeCall([adRow("1", 100, 4, 400), adRow("2", 50, 1, 60), adRow("3", 80, 2, 100), adRow("4", 30), adRow("5", 20), adRow("6", 10, 1, 30), adRow("7", 5), adRow("8", 0, 0, 0, { impressions: "0" })]);
    const wall = await creativeWall(call, ARGS, seal, NOW);
    expect(calls.map((c) => c.name)).toEqual(["meta_get_insights", "meta_get_account_details", "meta_get_insights"]);
    expect(calls[2].args.adIds).toEqual(["1", "3", "2", "4", "5", "6", "7"]);
    const byId = Object.fromEntries(wall.groups.map((g) => [g.id, g]));
    expect(wall.groups.map((g) => g.id)).toEqual([`image:${H1}`, "video:555", expect.stringMatching(/^set:[0-9a-f]{16}$/)]);
    const shared = byId[`image:${H1}`];
    expect(shared).toMatchObject({ kind: "image", format: "single", ads: 2, spend: 150, results: 5, revenue: 460, cpa: 30, roas: 3.07,
      thumbnailUrl: "https://mcp.example.com/creatives/thumbnails/t-1", adsManagerUrl: adsManagerUrl("act_9900000000000002", "1") });
    expect(shared.adList.map((a) => [a.id, a.status, a.name])).toEqual([["1", "ACTIVE", "Ad 1"], ["2", "PAUSED", "Ad 2"]]);
    expect(byId["video:555"]).toMatchObject({ kind: "video", videoId: "555", ads: 1 });
    const sets = wall.groups.filter((g) => g.id.startsWith("set:"));
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({ ads: 3, media: 2, format: null, kind: "image" });
    expect(wall.coverage).toMatchObject({ adsWithDelivery: 7, adsRead: 7, catalogAdsLeftOut: 1, catalogSpend: 20, leftOutAds: 0 });
    expect(wall.totals).toMatchObject({ ads: 7, spend: 295, results: 8 });
    expect(wall.wall).toMatchObject({ currency: "EUR", resultLabel: expect.any(String), account_id: "act_9900000000000002" });
    expect(wall.warnings.join(" ")).toMatch(/catalog ad is left out/);
  });

  it("reads only the top ads in detail and counts the rest with its spend", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => adRow(String(100 + i), 100 - i));
    const { call, calls } = fakeCall(rows, {});
    const wall = await creativeWall(call, { ...ARGS, limit: 5 }, null, NOW);
    expect((calls[2].args.adIds as string[]).length).toBe(5);
    expect(wall.coverage).toMatchObject({ adsWithDelivery: 12, adsRead: 5, leftOutAds: 7, leftOutSpend: 95 + 94 + 93 + 92 + 91 + 90 + 89 });
    expect(wall.groups.every((g) => g.id.startsWith("ad:") && g.format === null && g.thumbnailUrl === null)).toBe(true);
    expect(wall.thumbnails.note).toMatch(/unavailable/);
  });

  it("keeps the wall when the creatives cannot be read, and says so", async () => {
    const { call } = fakeCall([adRow("1", 10)], CONFIGS, { failConfig: true });
    const wall = await creativeWall(call, ARGS, seal, NOW);
    expect(wall.groups).toHaveLength(1);
    expect(wall.groups[0].id).toBe("ad:1");
    expect(wall.warnings.join(" ")).toMatch(/could not be read/);
  });

  it("filters by campaign or ad set and never invents a missing figure", async () => {
    const rows = [adRow("1", 10, 0, 0, { campaign_id: "c1" }), adRow("2", 10, 0, 0, { campaign_id: "c2" })];
    const { call, calls } = fakeCall(rows);
    const wall = await creativeWall(call, { ...ARGS, campaign_ids: ["c1"] }, seal, NOW);
    expect(calls[0].args.campaignIds).toEqual(["c1"]);
    expect(wall.totals.ads).toBe(1);
    expect(wall.groups[0]).toMatchObject({ results: 0, cpa: null, roas: 0 });
  });

  it("stays under its size bound, trimming listed ads first, then groups, and says so", async () => {
    const long = "x".repeat(200);
    const rows = Array.from({ length: 100 }, (_, i) => adRow(String(1000 + i), 1000 - i, 1, 10, { ad_name: long, campaign_name: long, adset_name: long }));
    const configs = Object.fromEntries(rows.map((r, i) => [r.ad_id, image1((i % 40).toString(16).padStart(32, "0"))]));
    const { call } = fakeCall(rows, configs);
    const wall = await creativeWall(call, { ...ARGS, limit: 100 }, async (id) => `https://mcp.example.com/creatives/thumbnails/${"t".repeat(360)}${id}`, NOW);
    expect(JSON.stringify(wall).length).toBeLessThanOrEqual(WALL_MAX_CHARS);
    expect(wall.coverage.trimmed).toBe(true);
    expect(wall.coverage.groupsShown).toBe(wall.groups.length);
    for (const g of wall.groups) expect(g.adList.length + g.moreAds).toBe(g.ads);
    expect(Math.max(...wall.groups.map((g) => g.adList.length))).toBeLessThan(WALL_ADS_PER_GROUP);
  });

  it("refuses dates in the wrong order and arguments of another shape", async () => {
    const { call } = fakeCall([]);
    await expect(creativeWall(call, { ...ARGS, since: "2026-11-01" }, seal, NOW)).rejects.toThrow(/since/);
    expect(wallArgs.safeParse({ ...ARGS, platform: "tiktok_ads" }).success).toBe(false);
    expect(wallArgs.safeParse({ ...ARGS, account_id: "act_1; drop" }).success).toBe(false);
    expect(wallArgs.safeParse({ ...ARGS, limit: 101 }).success).toBe(false);
  });

  it("reads a creative's media by hash and video id only", () => {
    expect(creativeOf(CONFIGS["3"])).toMatchObject({ key: "video:555", kind: "video", format: "single" });
    expect(creativeOf(CONFIGS["5"])).toMatchObject({ catalog: true });
    expect(creativeOf(undefined)).toMatchObject({ key: null, kind: null });
    expect(creativeOf(CONFIGS["6"]).format).toBe("flexible");
  });
});

describe("get_creative_wall in the catalogues", () => {
  it("is a read-only, titled, discoverable gateway tool, not listed on /mcp", () => {
    const tool = gatewayCatalogue().find((t) => t.name === WALL_TOOL)!;
    expect(tool).toBeDefined();
    expect(tool.write).toBe(false);
    expect(tool.title).toBe("Creative wall");
    expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(ALWAYS.some((t) => t.name === WALL_TOOL)).toBe(false);
  });

  it("follows the creative tools' plans and has its directory description", () => {
    expect(featureFor(WALL_TOOL)).toBe("creatives");
    for (const plan of ["free", "starter", "pro", "team", "enterprise"] as const) expect(toolAllowed(WALL_TOOL, plan)).toBe(true);
    expect(DIRECTORY_DESCRIPTIONS[WALL_TOOL]).toMatch(/^Returns the data of a creative wall/);
  });
});

describe("get_creative_wall through the gateway", () => {
  const account = (plan: "pro" | "team") => ({ orgId: ORG, clerkUserId: "user_x", plan, orgCreatedAt: "2026-01-01T00:00:00.000Z", dev: true });
  it("checks its arguments, then reads through the platform tools", async () => {
    const { callTool } = await import("../src/gateway");
    const bad = await callTool(WALL_TOOL, { ...ARGS, platform: "tiktok_ads" }, account("team"), null, env as never);
    expect(JSON.stringify(bad.content)).toContain("Invalid creative wall request");
    const unread = await callTool(WALL_TOOL, ARGS, account("team"), null, env as never);
    expect(unread.isError).toBe(true);
    expect(JSON.stringify(unread.content)).not.toContain("Unknown tool");
  });
});
