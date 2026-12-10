import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { callTool } from "../src/gateway";
import * as credentials from "../src/credentials";
import { chatCardRender, openaiPreviewFrame } from "../src/sources/openai_ads/ad-preview";
import { LAUNCHER_FRAME_HOSTS } from "../src/launcher/app";
import { OPEN_AD_PREVIEW_TOOL } from "../src/launcher/open-ad-preview";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const id = "adacct_preview";
const adId = "ad_00000000000000000000000000000002";
const config = { accessToken: "synthetic-key", verifiedAccountId: id, allowedAccountIds: [id] };
const now = Date.parse("2026-12-09T16:00:00Z");
const image = (name: string, expiry = "2026-12-09T18:00:00Z") => `https://sdmntprcentralus.oaiusercontent.com/files/${name}/raw?se=${encodeURIComponent(expiry)}&sig=x`;
const frameBody = (src: string) => ({ data: [{ body: `<iframe src="${src}" width="390" height="220" scrolling="no" style="border: none;"></iframe>` }] });
const nativeFrame = "https://ads.openai.com/previews/adprev_abc?token=v1.synthetic";
const single = { type: "chat_card", title: "Your campaigns in the conversation", body: "Run Meta, Google, TikTok and your other ad platforms from Claude or ChatGPT.", file_id: "file_1", image_url: image("one"), image_crop: { x: 0.238, y: 0, width: 0.523, height: 1 }, target_url: "https://www.getmcpads.com/?utm_source=chatgpt" };

describe("ChatGPT Ads preview frame", () => {
  it("keeps only an https frame on ads.openai.com with its size and a 24 hour expiry", () => {
    expect(openaiPreviewFrame(frameBody(nativeFrame), now)).toEqual({ format: "CHATGPT_CONVERSATION", label: "ChatGPT conversation", url: nativeFrame, width: 390, height: 220, frameable: true, expiresAt: "2026-12-10T16:00:00.000Z" });
    expect(openaiPreviewFrame(frameBody("https://ads.openai.com.evil.test/previews/x"), now)).toBeNull();
    expect(openaiPreviewFrame(frameBody("http://ads.openai.com/previews/x"), now)).toBeNull();
    expect(openaiPreviewFrame(frameBody("https://ads.openai.com/settings"), now)).toBeNull();
    expect(openaiPreviewFrame({ data: [{ body: "<div>no frame</div>" }] }, now)).toBeNull();
    expect(openaiPreviewFrame({ data: [] }, now)).toBeNull();
  });

  it("is allowed as a frame host of the Launcher card", () => {
    expect(LAUNCHER_FRAME_HOSTS).toContain("https://ads.openai.com");
  });
});

describe("ChatGPT Ads drawing data", () => {
  it("draws a single-image chat card with its crop and the Learn more link", () => {
    expect(chatCardRender({ creative: single }, "Northwind Outdoor", now)).toEqual({
      kind: "chat_card", format: "single_image", advertiser: "Northwind Outdoor", title: single.title, body: single.body,
      link: single.target_url, domain: "getmcpads.com", learnMore: true,
      images: [{ url: single.image_url, fileId: "file_1", crop: single.image_crop }],
    });
  });

  it("draws a multi-image card in order, with Learn more, and drops expired or foreign images", () => {
    const creative = { type: "chat_card", title: "Winter", body: "Four looks", cta_label: "Shop now", target_url: "https://shop.example/w", images: [
      { item_id: "1", file_id: "file_a", image_url: image("a") },
      { item_id: "2", file_id: "file_b", image_url: image("b", "2026-12-09T15:00:00Z") },
      { item_id: "3", file_id: "file_c", image_url: "https://evil.test/c.png" },
      { item_id: "4", file_id: "file_d", image_url: image("d") },
      { item_id: "5", file_id: "file_e", image_url: image("e") },
    ] };
    const render = chatCardRender({ creative }, undefined, now)!;
    expect(render).toMatchObject({ format: "multi_image", learnMore: true, ctaLabel: "Shop now", domain: "shop.example" });
    expect(render.images.map((i) => i.fileId)).toEqual(["file_a", "file_d", "file_e"]);
    expect(render).not.toHaveProperty("advertiser");
  });

  it("draws a product template with its price", () => {
    const render = chatCardRender({ creative: { type: "product_ad_template", title: "Trail shoe", body: "Light and grippy", price: "89.00 EUR", image_url: image("p"), target_url: "https://shop.example/p" } }, "Shop", now)!;
    expect(render).toMatchObject({ format: "product", price: "89.00 EUR", learnMore: false, title: "Trail shoe" });
    expect(render.images).toHaveLength(1);
  });

  it("never draws feed placeholders of a catalogue product ad and flags it as filled from the feed", () => {
    const render = chatCardRender({ creative: { type: "product_ad_template", title: "{{product.title}}", body: "{{product.body}}", price: "{{ product.price }}", target_url: null } }, "Example Store", now)!;
    expect(render).toEqual({ kind: "chat_card", format: "product", advertiser: "Example Store", learnMore: false, fromFeed: true, images: [] });
    expect(JSON.stringify(render)).not.toContain("{{");
    const mixed = chatCardRender({ creative: { type: "product_ad_template", title: "Winter edit", body: "{{product.custom_label_0 | truncate}}", image_url: image("w") } }, undefined, now)!;
    expect(mixed).toEqual({ kind: "chat_card", format: "product", learnMore: false, fromFeed: true, images: [] });
    const card = chatCardRender({ creative: { type: "chat_card", title: "{{product.title}} sale", body: "x", image_url: image("z") } }, undefined, now)!;
    expect(card).toMatchObject({ title: "{{product.title}} sale" });
    expect(card).not.toHaveProperty("fromFeed");
  });

  it("returns nothing for an unknown creative or one with neither title nor image", () => {
    expect(chatCardRender({ creative: { type: "hotel_card", title: "x" } }, undefined, now)).toBeNull();
    expect(chatCardRender({ creative: { type: "chat_card", body: "only body" } }, undefined, now)).toBeNull();
    expect(chatCardRender({}, undefined, now)).toBeNull();
  });
});

function provider(preview: (init?: RequestInit) => Response) {
  const calls: { method: string; path: string }[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname });
    if (url.pathname === `/v1/ads/${adId}/preview`) return preview(init);
    if (url.pathname === `/v1/ads/${adId}`) return new Response(JSON.stringify({ id: adId, name: "STATIC_IMG_191_FR_V1", status: "paused", review_status: "approved", creative: { ...single, image_url: image("one", "2099-01-01T00:00:00Z") } }));
    if (url.pathname === "/v1/ad_account") return new Response(JSON.stringify({ id, name: "Northwind Outdoor", currency_code: "EUR", timezone: "Europe/Paris" }));
    return new Response("{}", { status: 404 });
  });
  return { fetcher, calls };
}

describe("openai_ads_get_ad_preview", () => {
  it("reads the ad, asks ChatGPT Ads for its frame and returns the drawing data, changing nothing", async () => {
    const { fetcher, calls } = provider(() => new Response(JSON.stringify(frameBody(nativeFrame))));
    const tool = collect("openai_ads", { ...config, fetch: fetcher }).find((t) => t.name === "openai_ads_get_ad_preview")!;
    const result = JSON.parse(((await tool.handler({ adAccountId: id, adId })) as { content: { text: string }[] }).content[0].text);
    expect(result).toMatchObject({ readOnly: true, adAccountId: id, count: 1, warnings: [], ad: { id: adId, name: "STATIC_IMG_191_FR_V1", status: "paused", reviewStatus: "approved", creativeType: "chat_card" } });
    expect(result.previews[0]).toMatchObject({ format: "CHATGPT_CONVERSATION", url: nativeFrame, width: 390, height: 220 });
    expect(result.render).toMatchObject({ kind: "chat_card", format: "single_image", advertiser: "Northwind Outdoor", learnMore: true });
    expect(calls.filter((c) => c.method !== "GET")).toEqual([{ method: "POST", path: `/v1/ads/${adId}/preview` }]);
  });

  it("keeps the drawing and explains the refusal when ChatGPT Ads will not preview the ad", async () => {
    const { fetcher } = provider(() => new Response(JSON.stringify({ error: { message: "draft" } }), { status: 400 }));
    const tool = collect("openai_ads", { ...config, fetch: fetcher }).find((t) => t.name === "openai_ads_get_ad_preview")!;
    const result = JSON.parse(((await tool.handler({ adAccountId: id, adId })) as { content: { text: string }[] }).content[0].text);
    expect(result.previews).toEqual([]);
    expect(result.render.format).toBe("single_image");
    expect(result.warnings[0]).toMatchObject({ area: "ad_preview_page", suggestion: expect.stringContaining("draft") });
  });

  it("refuses an account that is not the verified one before any provider call", async () => {
    const { fetcher } = provider(() => new Response("{}"));
    const tool = collect("openai_ads", { ...config, fetch: fetcher }).find((t) => t.name === "openai_ads_get_ad_preview")!;
    const result = await tool.handler({ adAccountId: "adacct_foreign", adId }) as { isError?: boolean };
    expect(result.isError).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("open_ad_preview on ChatGPT Ads", () => {
  const WORKSPACE = { id: "bb55cd7a-9a54-4701-aca5-6822977a3de2", name: "Demo", permission: "write" as const };
  const owner: BoundAccount = { orgId: "6f1f3c1e-2b1a-4c55-9d0e-0a0b0c0d0e0f", clerkUserId: "user_test", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true, workspaces: [WORKSPACE] };
  const sql = vi.fn(async (strings: TemplateStringsArray) => {
    const statement = strings.join("?");
    if (statement.includes("FROM ad_connections")) return [{ id: "conn-0", platform: "openai_ads", account_ids: [id], metadata: { openaiAdAccountId: id } }];
    if (statement.includes("FROM workspace_accounts")) return [{ platform: "openai_ads", account_id: id }];
    return [];
  }) as unknown as Sql;

  it("returns adPreview in the shape the card reads", async () => {
    const { fetcher } = provider(() => new Response(JSON.stringify(frameBody(nativeFrame))));
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(credentials, "configFor").mockImplementation(async () => config as never);
    const result = await callTool(OPEN_AD_PREVIEW_TOOL, { workspace_id: WORKSPACE.id, platform: "openai_ads", accountId: id, adId }, owner, sql, { ADS_OPENAI_ENABLED: "true" }, undefined, { ui: true });
    expect(result.isError).not.toBe(true);
    const adPreview = (result.structuredContent as { adPreview: Record<string, unknown> }).adPreview;
    expect(adPreview).toMatchObject({ platform: "openai_ads", accountId: id, previewTool: { name: "openai_ads_get_ad_preview", arguments: { adAccountId: id, adId } }, ad: { id: adId, kind: "ad", name: "STATIC_IMG_191_FR_V1", status: "paused" } });
    expect((adPreview.preview as { previews: unknown[] }).previews).toHaveLength(1);
    expect(result.content.map((b) => b.type === "text" ? b.text : "").join(" ")).toContain("ChatGPT Ads ad STATIC_IMG_191_FR_V1");
  });
});
