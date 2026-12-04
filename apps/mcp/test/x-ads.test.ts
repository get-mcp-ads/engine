import { afterEach, describe, expect, it, vi } from "vitest";
import { XAdsClient, refreshXAdsToken } from "@get-mcp-ads/db/x-ads";
import { collect, allTools } from "../src/registry";
import { accountCheck, callTool, listTools } from "../src/gateway";
import specs from "../src/sources/x_ads/specs.json";
import type { BoundAccount } from "../src/types";
import type { Sql } from "../src/db";
const config = { accessToken: "private-test-token", allowedAccountIds: ["abc123"], scope: "ads.read ads.write media.write offline.access" };
const tool = (name: string) => collect("x_ads", config).find(t => t.name === `x_ads_${name}`)!;
const data = (result: any) => JSON.parse(result.content[0].text);
const reply = (value: unknown, isError = false) => new Response(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(value) }], isError } })}\r\n\r\n`, { headers: { "content-type": "text/event-stream" } });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("X Ads official MCP adapter", () => {
  it("marks X validation errors on writes as conclusive refusals, and leaves transient or unreadable errors uncertain", async () => {
    const refused = { errors: [{ code: "INVALID", message: "All line items in video views and pre-roll views campaigns must use the same goal.", attribute: "" }], request: { params: { campaign_id: "c" } } };
    const args = { account_id: "abc123", campaign_id: "c", objective: "VIDEO_VIEWS", placements: "ALL_ON_TWITTER", daily_budget_amount_local_micro: 1000000, start_time: "2027-01-01T00:00:00Z", confirm: true };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(refused, true)));
    const result: any = await tool("create_line_item").handler(args);
    expect(result.isError).toBe(true);
    expect(data(result)).toEqual({ applied: false, outcome: "rejected", error: refused.errors[0].message, errors: refused.errors, request: refused.request });
    for (const body of [{ errors: [{ code: "SERVICE_UNAVAILABLE", message: "Try later" }] }, { errors: [{ code: "INVALID" }], data: { id: "x" } }, "not json"]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(body, true)));
      expect(data(await tool("create_line_item").handler(args))).not.toHaveProperty("outcome");
    }
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(refused, true)));
    expect(data(await tool("list_campaigns").handler({ account_id: "abc123" }))).toEqual(refused);
  });
  it("sends a list of media keys as X's comma-separated form", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ data: { id_str: "1" } })); vi.stubGlobal("fetch", fetcher);
    await tool("create_ad_post").handler({ account_id: "abc123", as_user_id: "1", text: "Get MCP Ads", media_keys: ["3_1", "3_2"], confirm: true });
    expect(JSON.parse(fetcher.mock.calls[0][1].body).params.arguments.media_keys).toBe("3_1,3_2");
    await expect(tool("create_ad_post").handler({ account_id: "abc123", as_user_id: "1", media_keys: ["bad"], confirm: true })).rejects.toThrow();
  });
  it("preserves native reports and pagination across SSE frames", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ data: [{ spend_local_micro: 1230000 }], next_cursor: "next" })); vi.stubGlobal("fetch", fetcher);
    expect(data(await new XAdsClient(config.accessToken).call("list_campaigns", { account_id: "abc123" }))).toEqual({ data: [{ spend_local_micro: 1230000 }], next_cursor: "next" });
    expect(fetcher.mock.calls[0][0]).toBe("https://ads-api.x.com/mcp");
    expect(fetcher.mock.calls[0][1].redirect).toBe("manual");
  });
  it("lists only selected accounts, including after a provider returns extra accounts", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ data: [{ id: "abc123", name: "Allowed" }, { id: "foreign", name: "Private" }], next_cursor: null })); vi.stubGlobal("fetch", fetcher);
    const result = data(await tool("list_ads_accounts").handler({}));
    expect(result.data).toEqual([{ id: "abc123", name: "Allowed" }]);
    expect(JSON.parse(fetcher.mock.calls[0][1].body).params.arguments.account_ids).toBe("abc123");
    expect(JSON.stringify(result)).not.toContain("Private");
  });
  it("completes paginated account discovery and rejects repeated cursors", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(reply({ data: [{ id: "a" }], next_cursor: "next" })).mockResolvedValueOnce(reply({ data: [{ id: "b" }], next_cursor: null })); vi.stubGlobal("fetch", fetcher);
    expect(await new XAdsClient(config.accessToken).accounts()).toEqual([{ id: "a" }, { id: "b" }]);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).params.arguments.cursor).toBe("next");
    fetcher.mockImplementation(async () => reply({ data: [], next_cursor: "repeated" }));
    await expect(new XAdsClient(config.accessToken).accounts()).rejects.toThrow("repeated");
  });
  it("rejects foreign accounts and unknown arguments before HTTP", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(tool("list_campaigns").handler({ account_id: "other" })).rejects.toThrow("not selected");
    await expect(tool("list_ads_accounts").handler({ account_ids: "abc123,other" })).rejects.toThrow("selected");
    await expect(tool("create_campaign").handler({ account_id: "abc123", funding_instrument_id: "fund", name: "Test", entity_status: "ACTIVE" })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  for (const spec of specs.filter(s => s.write)) it(`previews ${spec.name} without an upstream mutation`, async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const args = Object.fromEntries((spec.inputSchema.required ?? []).map(key => {
      const field = (spec.inputSchema.properties as any)[key];
      return [key, key === "account_id" ? "abc123" : field.enum?.[0] ?? (field.type === "integer" ? 1 : field.type === "boolean" ? false : "test")];
    }));
    if (spec.name === "create_card") Object.assign(args, { name: "Card", components: [{type:"MEDIA", media_key:"3_123"},{type:"DETAILS", title:"Site", destination:{type:"WEBSITE",url:"https://example.com"}}] });
    if (spec.name === "create_media_library_item") args.media_key="3_123";
    expect(data(await tool(spec.name).handler(args))).toMatchObject({ applied: false, action: `x_ads_${spec.name}` });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("applies an approved write once and removes gateway-only confirmation", async () => {
    const fetcher = vi.fn().mockResolvedValue(reply({ data: { id: "c1", entity_status: "PAUSED" } })); vi.stubGlobal("fetch", fetcher);
    await tool("update_campaign").handler({ account_id: "abc123", campaign_id: "c1", entity_status: "PAUSED", confirm: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetcher.mock.calls[0][1].body).params).toEqual({ name: "update_campaign", arguments: { account_id: "abc123", campaign_id: "c1", entity_status: "PAUSED" } });
  });
  it("never retries uncertain writes or leaks provider error bodies", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error(config.accessToken)); vi.stubGlobal("fetch", fetcher);
    await expect(tool("activate_campaign").handler({ account_id: "abc123", campaign_id: "c1", confirm: true })).rejects.toThrow("outcome is unknown");
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValue(new Response(config.accessToken, { status: 403 }));
    await expect(new XAdsClient(config.accessToken).call("list_campaigns", {})).rejects.not.toThrow(config.accessToken);
  });
  it("uses HTTP Basic and requires rotating refresh credentials", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ access_token: "new", refresh_token: "rotated", expires_in: 7200, scope: "ads.read offline.access" })); vi.stubGlobal("fetch", fetcher);
    expect(await refreshXAdsToken("client", "secret", "old")).toMatchObject({ accessToken: "new", refreshToken: "rotated" });
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe(`Basic ${btoa("client:secret")}`);
    expect(String(fetcher.mock.calls[0][1].body)).not.toContain("secret");
    fetcher.mockResolvedValue(Response.json({ access_token: "new", expires_in: 7200 }));
    await expect(refreshXAdsToken("client", "secret", "old")).rejects.toThrow("invalid");
  });
});
describe("X Ads gateway controls", () => {
  const owner: BoundAccount = { orgId: "org-a", clerkUserId: "user-a", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: false };
  const connection = { platform: "x_ads", account_ids: ["abc123"], encrypted_access_token: "x", encrypted_refresh_token: null, metadata: null };
  const sql = vi.fn(async (strings: TemplateStringsArray) => strings.join("").includes("FROM ad_connections") ? [connection] : []) as unknown as Sql;
  it("registers the reviewed 56 tools, with all twenty-six mutations classified as writes", () => {
    const tools = allTools().filter(t => t.platform === "x_ads"); expect(tools).toHaveLength(56); expect(tools.filter(t => t.write)).toHaveLength(26);
    expect(tools.filter(t => ["x_ads_list_promotable_users", "x_ads_lookup_users"].includes(t.name)).map(t => t.write)).toEqual([false, false]);
  });
  it("compares X account identifiers exactly", () => {
    expect(accountCheck("x_ads", connection, { account_id: "abc123" })).toBeNull();
    expect(accountCheck("x_ads", connection, { account_id: "abc-123" })).toContain("not among");
    expect(accountCheck("x_ads", connection, { account_ids: "abc123,foreign" })).toContain("not among");
  });
  it("hides and refuses writes on Free including indirect calls", async () => {
    const free = { ...owner, plan: "free" as const };
    expect((await listTools(sql, free, "x_ads")).some(t => t.name.startsWith("x_ads_activate"))).toBe(false);
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const result = await callTool("run_tool", { name: "x_ads_activate_campaign", arguments: { account_id: "abc123", campaign_id: "c1", confirm: true } }, free, sql, {});
    expect(result.isError).toBe(true); expect(fetcher).not.toHaveBeenCalled();
  });
  it("refuses foreign accounts and wrong source endpoints before HTTP", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect((await callTool("x_ads_list_campaigns", { account_id: "foreign" }, owner, sql, {})).isError).toBe(true);
    expect((await callTool("x_ads_list_campaigns", { account_id: "abc123" }, owner, sql, {}, "meta_ads")).isError).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
