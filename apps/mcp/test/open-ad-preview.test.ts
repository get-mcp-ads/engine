import { afterEach, describe, expect, it, vi } from "vitest";
import { callTool, listTools } from "../src/gateway";
import * as credentials from "../src/credentials";
import { launcherAppUri } from "../src/launcher/app";
import { OPEN_AD_PREVIEW_TOOL, openAdPreview, previewCall } from "../src/launcher/open-ad-preview";
import { DIRECTORY_DESCRIPTIONS } from "../src/directory-descriptions";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const WORKSPACE = { id: "bb55cd7a-9a54-4701-aca5-6822977a3de2", name: "Demo", permission: "write" as const };
const ORG = "6f1f3c1e-2b1a-4c55-9d0e-0a0b0c0d0e0f";
const owner: BoundAccount = { orgId: ORG, clerkUserId: "user_test", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true, workspaces: [WORKSPACE] };

type Row = { platform: string; account_ids: string[] };

function database(rows: Row[]) {
  const statements: string[] = [];
  const sql = vi.fn(async (strings: TemplateStringsArray) => {
    const statement = strings.join("?");
    statements.push(statement);
    if (statement.includes("FROM ad_connections")) return rows.map((r, i) => ({ id: `conn-${i}`, ...r, metadata: {} }));
    if (statement.includes("FROM workspace_accounts")) return rows.flatMap((r) => r.account_ids.map((account_id) => ({ platform: r.platform, account_id })));
    return [];
  }) as unknown as Sql;
  return { sql, statements };
}

type Call = { url: URL; method: string; body: Record<string, unknown> | null };

function provider(answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const raw = typeof init?.body === "string" ? init.body : null;
    let body: Record<string, unknown> | null = null;
    if (raw) { try { body = JSON.parse(raw); } catch { body = Object.fromEntries(new URLSearchParams(raw)); } }
    const call = { url, method, body };
    calls.push(call);
    if (url.hostname === "oauth2.googleapis.com") return new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }), { headers: { "content-type": "application/json" } });
    const out = answer(call);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  }));
  return calls;
}

const neverCalled = () => { throw new Error("no call expected"); };

describe("open_ad_preview arguments", () => {
  it.each([
    [{ platform: "google_ads", accountId: "1234567890" }, "exactly one of adId or assetGroupId"],
    [{ platform: "google_ads", accountId: "1234567890", adId: "1", assetGroupId: "2" }, "exactly one of adId or assetGroupId"],
    [{ platform: "meta_ads", accountId: "act_1" }, "Meta needs adId"],
    [{ platform: "tiktok_ads", accountId: "1" }, "TikTok needs adId"],
    [{ platform: "pinterest_ads", accountId: "1", adId: "2", assetGroupId: "3" }, "Performance Max only"],
    [{ platform: "snapchat_ads", accountId: "1", adId: "2" }, "Invalid ad preview request"],
    [{ platform: "meta_ads", accountId: "act_1", adId: "12; DROP" }, "Invalid ad preview request"],
    [{ platform: "openai_ads", accountId: "adacct_1", adId: "120200000000002" }, "ChatGPT Ads needs an ad_ ID"],
    [{ platform: "meta_ads", accountId: "act_1", adId: "ad_00000000000a" }, "Meta needs a numeric adId"],
    [{ platform: "google_ads", accountId: "1234567890", adId: "ad_00000000000a" }, "Google Ads needs a numeric adId"],
  ])("refuses %j before any admission or provider call", async (args, message) => {
    const admit = vi.fn(neverCalled);
    const call = vi.fn(neverCalled);
    const result = await openAdPreview(args, { workspaceId: WORKSPACE.id, admit, call });
    expect(result.isError).toBe(true);
    expect(result.content.map((b) => b.text).join(" ")).toContain(message);
    expect(JSON.parse(String(result.content[1].text)).error.code).toBe("BAD_ARGUMENTS");
    expect(admit).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("maps each platform to its own preview tool and exact arguments", () => {
    expect(previewCall({ platform: "meta_ads", accountId: "act_100000000000003", adId: "120200000000002" })).toEqual({ name: "meta_get_ad_preview", arguments: { adAccountId: "act_100000000000003", adId: "120200000000002" } });
    expect(previewCall({ platform: "tiktok_ads", accountId: "7990000000000000002", adId: "1880000000000004" })).toEqual({ name: "tiktok_get_ad_preview", arguments: { advertiserId: "7990000000000000002", adId: "1880000000000004" } });
    expect(previewCall({ platform: "pinterest_ads", accountId: "549700000000003", adId: "687320851543" })).toEqual({ name: "pinterest_get_ad_preview", arguments: { adAccountId: "549700000000003", adId: "687320851543" } });
    expect(previewCall({ platform: "google_ads", accountId: "1234567890", assetGroupId: "6700000001" })).toEqual({ name: "google_ads_get_ad_preview", arguments: { customerId: "1234567890", assetGroupId: "6700000001" } });
    expect(previewCall({ platform: "google_ads", accountId: "1234567890", adId: "77" })).toEqual({ name: "google_ads_get_ad_preview", arguments: { customerId: "1234567890", adId: "77" } });
    expect(previewCall({ platform: "openai_ads", accountId: "adacct_00000000000000000000000000000001", adId: "ad_00000000000000000000000000000002" })).toEqual({ name: "openai_ads_get_ad_preview", arguments: { adAccountId: "adacct_00000000000000000000000000000001", adId: "ad_00000000000000000000000000000002" } });
  });

  it("keeps a preview that only explains why nothing can be shown, and passes a platform error through", async () => {
    const warnings = [{ area: "ad_preview", message: "This ad does not belong to act_1." }];
    const kept = await openAdPreview({ platform: "meta_ads", accountId: "act_1", adId: "9" }, {
      workspaceId: WORKSPACE.id, admit: async () => null,
      call: async () => ({ content: [{ type: "text", text: JSON.stringify({ previews: [], count: 0, warnings }) }] }),
    });
    expect(kept.isError).toBeUndefined();
    expect(kept.structuredContent?.adPreview).toMatchObject({ ad: { id: "9", kind: "ad" }, preview: { previews: [], warnings } });
    expect(kept.content[0].text).toContain("This ad does not belong to act_1.");
    const failure = { isError: true, content: [{ type: "text", text: "TikTok API error 40002" }] };
    expect(await openAdPreview({ platform: "tiktok_ads", accountId: "1", adId: "2" }, { workspaceId: WORKSPACE.id, admit: async () => null, call: async () => failure })).toBe(failure);
  });
});

describe("open_ad_preview registration", () => {
  it("is a listed read-only card carrier on the Launcher card", async () => {
    const tool = (await listTools(null, owner)).find((t) => t.name === OPEN_AD_PREVIEW_TOOL) as { title?: string; annotations?: Record<string, unknown>; _meta?: { ui?: { resourceUri?: string; visibility?: string[] } }; inputSchema?: { properties?: Record<string, unknown>; required?: string[] } } | undefined;
    expect(tool).toBeDefined();
    expect(tool!._meta?.ui).toEqual({ resourceUri: launcherAppUri(), visibility: ["model", "app"] });
    expect(tool!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, title: "Open ad preview" });
    expect(tool!.title).toBe("Open ad preview");
    expect(Object.keys(tool!.inputSchema!.properties!).sort()).toEqual(["accountId", "adId", "assetGroupId", "platform", "workspace_id"]);
    expect(tool!.inputSchema!.required!.sort()).toEqual(["accountId", "platform"]);
  });

  it("is listed on the ChatGPT catalogue, the Claude directory and Copilot, and deferred out of Codex's budget", async () => {
    const names = async (context: Record<string, unknown>) => (await listTools(null, owner, undefined, {}, context)).map((t) => t.name);
    expect(await names({ catalog: "complete" })).toContain(OPEN_AD_PREVIEW_TOOL);
    const modelVisible = (t: { _meta?: unknown }) => ((t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility ?? ["model"]).includes("model");
    const codex = (await listTools(database([{ platform: "meta_ads", account_ids: ["act_1"] }]).sql, owner, undefined, {}, { catalog: "complete", hostBudget: true })).filter(modelVisible).map((t) => t.name);
    expect(codex).toContain("open_campaign_launch");
    expect(codex).not.toContain(OPEN_AD_PREVIEW_TOOL);
    expect(await names({ copilot: true })).toContain(OPEN_AD_PREVIEW_TOOL);
    const directory = (await listTools(null, owner, undefined, {}, { directory: true })).find((t) => t.name === OPEN_AD_PREVIEW_TOOL);
    expect(directory?.description).toBe(DIRECTORY_DESCRIPTIONS[OPEN_AD_PREVIEW_TOOL]);
  });

  it("is described as read-only for the Claude directory", () => {
    expect(DIRECTORY_DESCRIPTIONS[OPEN_AD_PREVIEW_TOOL]).toMatch(/Read-only/);
  });
});

describe("open_ad_preview through the gateway", () => {
  it("refuses an account that is not selected in the workspace, with no provider call", async () => {
    const { sql } = database([{ platform: "meta_ads", account_ids: ["act_999"] }]);
    const config = vi.spyOn(credentials, "configFor");
    const calls = provider(neverCalled);
    const result = await callTool(OPEN_AD_PREVIEW_TOOL, { workspace_id: WORKSPACE.id, platform: "meta_ads", accountId: "act_100000000000003", adId: "120200000000002" }, { ...owner, dev: false }, sql, {}, undefined, { ui: true });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("ACCOUNT_NOT_ALLOWED");
    expect(result.structuredContent?.adPreview).toBeUndefined();
    expect(calls).toHaveLength(0);
    expect(config).not.toHaveBeenCalled();
  });

  it("refuses a platform that is not connected in the workspace", async () => {
    const { sql } = database([]);
    const calls = provider(neverCalled);
    const result = await callTool(OPEN_AD_PREVIEW_TOOL, { workspace_id: WORKSPACE.id, platform: "pinterest_ads", accountId: "549700000000003", adId: "687320851543" }, owner, sql, {});
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("PLATFORM_NOT_CONNECTED");
    expect(calls).toHaveLength(0);
  });

  const frame = (src: string) => `<iframe src="${src}" width="335" height="450"></iframe>`;
  const cases = [
    {
      platform: "meta_ads", accountId: "act_100000000000003", ids: { adId: "120200000000002" }, config: () => ({ accessToken: "test" }),
      answer: (call: Call) => call.url.pathname.endsWith("/previews")
        ? { data: [{ body: frame(`https://business.facebook.com/ads/api/preview_iframe.php?d=AQJ&amp;f=${call.url.searchParams.get("ad_format")}`) }] }
        : call.url.pathname.endsWith("/120200000000002")
          ? { id: "120200000000002", name: "Holiday FR", account_id: "100000000000003", effective_status: "PAUSED", campaign: { name: "Holiday acquisition", id: "1" } }
          : {},
      tool: "meta_get_ad_preview", args: { adAccountId: "act_100000000000003", adId: "120200000000002" },
      ad: { id: "120200000000002", kind: "ad", name: "Holiday FR", campaignName: "Holiday acquisition", status: "PAUSED" }, previews: 3,
    },
    {
      platform: "tiktok_ads", accountId: "7990000000000000002", ids: { adId: "1880000000000004" }, config: () => ({ accessToken: "x" }),
      answer: (call: Call) => call.url.pathname.endsWith("/creative/ads_preview/create/")
        ? { code: 0, message: "OK", request_id: "r", data: { preview_link: "https://ads.tiktok.com/ad_preview_tool?ad_preview_id=abc" } }
        : call.url.pathname.endsWith("/ad/get/")
          ? { code: 0, message: "OK", request_id: "r", data: { list: [{ ad_id: "1880000000000004", ad_name: "Smart+ Holiday", campaign_name: "Holiday performance", operation_status: "DISABLE" }] } }
          : { code: 0, message: "OK", request_id: "r", data: {} },
      tool: "tiktok_get_ad_preview", args: { advertiserId: "7990000000000000002", adId: "1880000000000004" },
      ad: { id: "1880000000000004", kind: "ad", name: "Smart+ Holiday", campaignName: "Holiday performance", status: "DISABLE" }, previews: 1,
    },
    {
      platform: "pinterest_ads", accountId: "549700000000003", ids: { adId: "687320851543" }, config: () => ({ accessToken: "x" }),
      answer: (call: Call) => call.method === "POST"
        ? { url: "https://ads.pinterest.com/ad-preview/key/" }
        : call.url.pathname.startsWith("/v5/pins/")
          ? { id: "1234", title: "Winter", media: { media_type: "image", images: { "1200x": { width: 1080, height: 1920, url: "https://i.pinimg.com/1200x/x.jpg" } } } }
          : { id: "687320851543", ad_account_id: "549700000000003", pin_id: "1234", creative_type: "REGULAR", name: "Winter FR", status: "PAUSED" },
      tool: "pinterest_get_ad_preview", args: { adAccountId: "549700000000003", adId: "687320851543" },
      ad: { id: "687320851543", kind: "ad", name: "Winter FR", status: "PAUSED" }, previews: 1,
    },
    {
      platform: "google_ads", accountId: "1234567890", ids: { assetGroupId: "6700000001" }, config: () => ({ developerToken: "d", clientId: "c", clientSecret: "s", refreshToken: "r" }),
      answer: (call: Call) => {
        if (call.url.pathname.endsWith(":generateShareablePreviews")) return { result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://ads.google.com/aw_cm/ExternalPreview?pt=abc" }, expirationDateTime: "2026-12-20 11:39:27" }] } };
        const query = String(call.body?.query ?? "");
        if (/FROM asset_group_asset/.test(query)) return [{ results: [] }];
        return [{ results: [{ assetGroup: { id: "6700000001", name: "Black Friday Top", status: "ENABLED", finalUrls: ["https://www.example.com/bf"] }, campaign: { name: "PMax Black Friday" } }] }];
      },
      tool: "google_ads_get_ad_preview", args: { customerId: "1234567890", assetGroupId: "6700000001" },
      ad: { id: "6700000001", kind: "assetGroup", name: "Black Friday Top", campaignName: "PMax Black Friday", status: "ENABLED" }, previews: 1,
    },
  ] as const;

  it.each(cases)("returns adPreview for $platform in the exact shape the card reads", async (c) => {
    const { sql } = database([{ platform: c.platform, account_ids: [c.accountId] }]);
    vi.spyOn(credentials, "configFor").mockImplementation(async () => c.config() as never);
    const calls = provider(c.answer as (call: Call) => unknown);
    const result = await callTool(OPEN_AD_PREVIEW_TOOL, { workspace_id: WORKSPACE.id, platform: c.platform, accountId: c.accountId, ...c.ids }, owner, sql, {}, undefined, { ui: true });
    expect(result.isError).not.toBe(true);
    expect(calls.length).toBeGreaterThan(0);
    const structured = result.structuredContent as { adPreview: Record<string, unknown>; workspace: unknown };
    expect(structured.workspace).toEqual(WORKSPACE);
    expect(Object.keys(structured.adPreview).sort()).toEqual(["accountId", "ad", "platform", "preview", "previewTool", "workspaceId"]);
    expect(structured.adPreview).toMatchObject({ platform: c.platform, accountId: c.accountId, workspaceId: WORKSPACE.id, previewTool: { name: c.tool, arguments: c.args } });
    expect(structured.adPreview.ad).toEqual(c.ad);
    const preview = structured.adPreview.preview as { previews: unknown[]; warnings: unknown[]; limitations: unknown[] };
    expect(preview.previews).toHaveLength(c.previews);
    expect(Array.isArray(preview.warnings)).toBe(true);
    expect(Array.isArray(preview.limitations)).toBe(true);
    expect(result._meta?.ui).toEqual({ resourceUri: launcherAppUri(), visibility: ["model", "app"] });
    expect(result.content.map((b) => b.type === "text" ? b.text : "").join(" ")).toContain("Shown in the card.");
  });

  it("reaches the same preview through run_tool", async () => {
    const c = cases[2];
    const { sql } = database([{ platform: c.platform, account_ids: [c.accountId] }]);
    vi.spyOn(credentials, "configFor").mockImplementation(async () => c.config() as never);
    provider(c.answer as (call: Call) => unknown);
    const result = await callTool("run_tool", { name: OPEN_AD_PREVIEW_TOOL, arguments: { platform: c.platform, accountId: c.accountId, ...c.ids } }, owner, sql, {}, undefined, { ui: true });
    expect(result.isError).not.toBe(true);
    expect((result.structuredContent as { adPreview: { ad: unknown } }).adPreview.ad).toEqual(c.ad);
  });
});
