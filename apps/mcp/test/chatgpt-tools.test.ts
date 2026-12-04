import { describe, expect, it } from "vitest";
import Ajv from "ajv";
import { callChatgptTool, CHATGPT_TOOL_DEFINITIONS, chatgptTools, profileId, type ChatgptDeps } from "../src/chatgpt-tools";
import { openRequestState, sealRequestState } from "../src/mrtr";
import { cockpitAppUri } from "../src/cockpit-app";
import { reachability } from "../src/cockpit";
import { settingsReadResult, DEFAULT_SETTINGS, resolvePeriod } from "../src/plugin-settings";
import type { BoundAccount } from "../src/types";

const env = { TOKEN_ENCRYPTION_KEY: "b".repeat(64), APP_BASE_URL: "https://app.example.com" };
const account: BoundAccount = {
  orgId: "org-1", userId: "user-1", clerkUserId: "clerk-1", clientId: "chatgpt", plan: "team", orgCreatedAt: "2026-01-01", dev: false,
  workspaces: [{ id: "ws-a", name: "Acme", permission: "write" }, { id: "ws-b", name: "Beta", permission: "read" }],
};
const inventory = [
  { id: "ws-a", name: "Acme", permission: "write" as const, connections: [
    { platform: "meta_ads", allowedAccounts: ["act_1"], accounts: [{ id: "act_1", name: "Acme FR", currency: "EUR" }] },
    { platform: "tiktok_ads", allowedAccounts: ["tt_9"], accounts: [{ id: "tt_9", name: "Acme TikTok" }] },
  ] },
  { id: "ws-b", name: "Beta", permission: "read" as const, connections: [
    { platform: "meta_ads", allowedAccounts: ["act_2"], accounts: [{ id: "act_2", name: "Beta Shop" }] },
  ] },
];
const openaiCapabilities = { elicitation: { form: {} }, extensions: { "openai/elicitation": { form: {} }, "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } };

function deps(overrides: Partial<ChatgptDeps> = {}, modern?: Record<string, unknown>): ChatgptDeps {
  return {
    sql: null, account, env,
    client: { ui: true, ...(modern ? { modern: { capabilities: openaiCapabilities, ...modern } } : {}) },
    inventory: async () => inventory,
    call: () => async (tool) => {
      expect(tool).toBe("list_launcher_account_media");
      return { files: [
        { name: "Hero 1", native: { platform: "meta_ads", accountId: "act_1", kind: "image", id: "hash1" }, previewUrl: "https://scontent.xx.fbcdn.net/hero1.jpg" },
        { name: "Hero 2", native: { platform: "meta_ads", accountId: "act_1", kind: "image", id: "hash2" }, previewUrl: "http://insecure.example/hero2.jpg" },
        { name: "Hero 3", native: { platform: "meta_ads", accountId: "act_1", kind: "image", id: "hash3" } },
      ] };
    },
    ...overrides,
  };
}

describe("native forms through multi round-trip requests", () => {
  it("asks for an account with logos, then returns the exact choice", async () => {
    const first = await callChatgptTool("choose_ad_account", { platform: "meta_ads" }, deps({}, {})) as Record<string, any>;
    expect(first.resultType).toBe("input_required");
    const request = first.inputRequests.account;
    expect(request.method).toBe("openai/elicitation/create");
    expect(request.params.mode).toBe("form");
    const options = request.params.requestedSchema.properties.account.oneOf;
    expect(options.map((o: any) => o.const)).toEqual(["ws-a|meta_ads|act_1", "ws-b|meta_ads|act_2"]);
    expect(options[0]).toMatchObject({ title: "Acme FR", description: "Meta · act_1 · Acme", "x-openai-thumbnail": { src: "https://app.example.com/home/assets/meta.svg" } });
    const retry = await callChatgptTool("choose_ad_account", { platform: "meta_ads" }, deps({}, {
      inputResponses: { account: { action: "accept", content: { account: "ws-b|meta_ads|act_2" } } },
      requestState: first.requestState,
    })) as Record<string, any>;
    expect(retry.structuredContent.choice).toMatchObject({ workspace_id: "ws-b", platform: "meta_ads", account_id: "act_2", account_name: "Beta Shop" });
  });

  it("rejects a state replayed on other arguments or by another person", async () => {
    const first = await callChatgptTool("choose_ad_account", { platform: "meta_ads" }, deps({}, {})) as Record<string, any>;
    const answers = { account: { action: "accept", content: { account: "ws-a|meta_ads|act_1" } } };
    const otherArgs = await callChatgptTool("choose_ad_account", {}, deps({}, { inputResponses: answers, requestState: first.requestState })) as Record<string, any>;
    expect(otherArgs.isError).toBe(true);
    const otherPerson = await callChatgptTool("choose_ad_account", { platform: "meta_ads" }, deps({ account: { ...account, userId: "user-2" } }, { inputResponses: answers, requestState: first.requestState })) as Record<string, any>;
    expect(otherPerson.isError).toBe(true);
    expect(await openRequestState(env, account, "choose_ad_account", { platform: "meta_ads" }, `${first.requestState}x`)).toBeNull();
    const expired = await sealRequestState(env, account, "choose_ad_account", { platform: "meta_ads" }, {}, Date.now() - 3_600_000);
    expect(await openRequestState(env, account, "choose_ad_account", { platform: "meta_ads" }, expired)).toBeNull();
  });

  it("answers without a form when one account matches or the host has no forms", async () => {
    const only = await callChatgptTool("choose_ad_account", { platform: "tiktok_ads" }, deps({}, {})) as Record<string, any>;
    expect(only.structuredContent).toMatchObject({ chosenBy: "only_match", choice: { account_id: "tt_9" } });
    const legacy = await callChatgptTool("choose_ad_account", {}, deps()) as Record<string, any>;
    expect(legacy.resultType).toBeUndefined();
    expect(legacy.structuredContent.choices).toHaveLength(3);
  });

  it("offers library creatives as an image picker and returns native IDs for a launch", async () => {
    const args = { platform: "meta_ads", account_id: "act_1", kind: "image", max_select: 2 };
    const first = await callChatgptTool("choose_creatives", args, deps({}, {})) as Record<string, any>;
    const field = first.inputRequests.creatives.params.requestedSchema.properties.creatives;
    expect(field).toMatchObject({ type: "array", maxItems: 2 });
    expect(field.items.anyOf[0]).toMatchObject({ const: "hash1", title: "Hero 1", "x-openai-thumbnail": { src: "https://scontent.xx.fbcdn.net/hero1.jpg" } });
    expect(field.items.anyOf[1]["x-openai-thumbnail"]).toBeUndefined();
    expect(first.requestState.length).toBeLessThan(4000);
    const retry = await callChatgptTool("choose_creatives", args, deps({}, {
      inputResponses: { creatives: { action: "accept", content: { creatives: ["hash3", "hash1", "forged"] } } },
      requestState: first.requestState,
    })) as Record<string, any>;
    expect(retry.structuredContent.selected).toEqual([
      { name: "Hero 1", nativeId: { platform: "meta_ads", accountId: "act_1", kind: "image", id: "hash1" } },
      { name: "Hero 3", nativeId: { platform: "meta_ads", accountId: "act_1", kind: "image", id: "hash3" } },
    ]);
  });

  it("keeps thumbnails out of forms for hosts with standard elicitation only", async () => {
    const standard = await callChatgptTool("choose_creatives", { platform: "meta_ads", account_id: "act_1", max_select: 1 },
      { ...deps(), client: { ui: false, modern: { capabilities: { elicitation: {} } } } }) as Record<string, any>;
    expect(standard.inputRequests.creatives.method).toBe("elicitation/create");
    const field = standard.inputRequests.creatives.params.requestedSchema.properties.creatives;
    expect(field.oneOf.every((o: any) => !("x-openai-thumbnail" in o))).toBe(true);
  });

});

describe("cockpit, settings, profile and mentions contracts", () => {
  const ajv = new Ajv({ strict: false });
  const schemaOf = (name: string) => CHATGPT_TOOL_DEFINITIONS.find((t) => t.name === name)!.outputSchema;

  it("declares the cockpit entry points with the current UI address", () => {
    const tools = chatgptTools();
    const cockpit = tools.find((t) => t.name === "open_ads_cockpit")!;
    expect((cockpit._meta as any).ui.resourceUri).toBe(cockpitAppUri());
    expect((cockpit._meta as any)["openai/ui"].entrypoints[0]).toEqual({ type: "global" });
    expect(cockpit.icons![0].src.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(cockpit.icons![0].src)).toContain("currentColor");
    for (const tool of tools) {
      expect(tool.annotations.readOnlyHint, tool.name).toEqual(expect.any(Boolean));
      const writes = tool.name === "change_campaigns";
      expect(tool.annotations.destructiveHint, tool.name).toBe(writes || ["manage_clients", "invite_teammate", "disconnect_source"].includes(tool.name));
      expect(tool.annotations.openWorldHint, tool.name).toBe(writes || tool.name === "invite_teammate");
      if (tool.name === "invite_teammate") expect(tool.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: false });
      if (tool.name === "disconnect_source") expect(tool.annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true });
      for (const [key, value] of Object.entries((tool.inputSchema as any).properties ?? {})) expect((value as any).description, `${tool.name}.${key}`).toBeTruthy();
    }
  });

  it("returns settings that satisfy the declared schema and the OpenAI settings contract", async () => {
    const read = await callChatgptTool("get_plugin_settings", {}, deps()) as Record<string, any>;
    expect(ajv.validate(schemaOf("get_plugin_settings"), read.structuredContent)).toBe(true);
    for (const key of Object.keys(read.structuredContent.schema.properties)) expect(read.structuredContent.values).toHaveProperty(key);
    expect(read.structuredContent.layout[0].items.map((i: any) => i.property)).toEqual(["default_workspace", "default_period", "kpi_focus", "compare_previous"]);
    const direct = settingsReadResult(DEFAULT_SETTINGS, account.workspaces!);
    expect(direct.schema.properties.default_period.enum).toContain("Last 7 days");
    const refused = await callChatgptTool("update_plugin_settings", { set: { default_period: "Last 7 days" } }, deps({ account: { ...account, dev: true } })) as Record<string, any>;
    expect(refused.isError).toBe(true);
  });

  it("gives a stable, opaque profile per organization and person", async () => {
    const a = await profileId(account);
    expect(a).toMatch(/^prf_[0-9a-f]{32}$/);
    expect(await profileId({ ...account, clientId: "claude" })).toBe(a);
    expect(await profileId({ ...account, orgId: "org-2" })).not.toBe(a);
    const result = await callChatgptTool("get_profile", {}, deps()) as Record<string, any>;
    expect(ajv.validate(schemaOf("get_profile"), result.structuredContent)).toBe(true);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    expect(JSON.stringify(result.structuredContent)).not.toContain("org-1");
  });

  it("searches mentions across authorized workspaces", async () => {
    const result = await callChatgptTool("search_mentions", { query: "beta" }, deps()) as Record<string, any>;
    expect(ajv.validate(schemaOf("search_mentions"), result.structuredContent)).toBe(true);
    expect(result.structuredContent.items[0]).toMatchObject({ type: "resource", title: "Beta Shop", icons: [{ src: "https://app.example.com/home/assets/meta.svg" }] });
    const everything = await callChatgptTool("search_mentions", { query: "" }, deps()) as Record<string, any>;
    expect(everything.structuredContent.items.map((i: any) => i.title)).toEqual(expect.arrayContaining(["Acme FR", "Acme TikTok", "Beta Shop", "Acme", "Beta"]));
  });

  it("opens the cockpit from the database only and focuses the panel", async () => {
    const cockpit = await callChatgptTool("open_ads_cockpit", {}, deps()) as Record<string, any>;
    expect(cockpit.structuredContent).toMatchObject({ kind: "getmcpads_cockpit", mode: "cockpit", route: "overview", selectedWorkspaceId: null });
    expect(cockpit.structuredContent.workspaces).toHaveLength(2);
    expect(cockpit._meta.ui.resourceUri).toBe(cockpitAppUri());
    expect(cockpit.content[0].text).toContain("2 client workspaces and 3 selected accounts");
    const panel = await callChatgptTool("open_ads_panel", { platform: "meta_ads", account_id: "act_2", workspace_id: "ws-b" }, deps()) as Record<string, any>;
    expect(panel.structuredContent).toMatchObject({ mode: "panel", focus: { platform: "meta_ads", accountId: "act_2" }, selectedWorkspaceId: "ws-b" });
    const refused = await callChatgptTool("open_ads_cockpit", { workspace_id: "foreign" }, deps()) as Record<string, any>;
    expect(refused.isError).toBe(true);
  });

  it("only offers in the cockpit what this connection can open", () => {
    const reach = reachability([{ ...inventory[0], connections: [inventory[0].connections[0]] }] as never);
    expect(reach([{ platform: "meta_ads", accountId: "act_1" }])).toBe(true);
    expect(reach([{ platform: "meta_ads", accountId: null }])).toBe(true);
    expect(reach([{ platform: "meta_ads", accountId: "act_1" }, { platform: "ga4", accountId: "p1" }])).toBe(false);
    expect(reach([{ platform: "reddit_ads", accountId: null }])).toBe(false);
    expect(reach([{ platform: "meta_ads", accountId: "act_999" }])).toBe(false);
  });

  it("resolves periods as complete days with an equal previous period", () => {
    const now = new Date("2026-09-29T10:00:00Z");
    expect(resolvePeriod("last_7_days", now)).toMatchObject({ since: "2026-09-22", until: "2026-09-28", previous: { since: "2026-09-15", until: "2026-09-21" } });
    expect(resolvePeriod("month_to_date", now)).toMatchObject({ since: "2026-09-01", until: "2026-09-29" });
    expect(resolvePeriod("last_month", now)).toMatchObject({ since: "2026-08-01", until: "2026-08-31", previous: { since: "2026-07-01", until: "2026-07-31" } });
  });
});

describe("several campaign changes in one call", () => {
  const changes = [
    { platform: "meta_ads", account_id: "act_1", level: "campaign", ids: ["c1"], action: "pause" },
    { platform: "tiktok_ads", account_id: "tt_9", level: "campaign", ids: ["t1"], action: "pause" },
  ];
  const writes: string[] = [];
  const reads = () => async (tool: string) => { if (/update/.test(tool)) writes.push(tool); return { data: [] }; };

  it("previews changes of two accounts of one workspace in one result", async () => {
    const result = await callChatgptTool("change_campaigns", { workspace_id: "ws-a", changes }, deps({ call: reads })) as Record<string, any>;
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ preview: true, batch: true, count: 2 });
    expect(result.content[0].text).toContain("2 changes on 2 items (Meta, TikTok)");
    expect(writes).toEqual([]);
  });

  it("refuses an account outside the workspace and a read-only workspace", async () => {
    const outside = await callChatgptTool("change_campaigns", { workspace_id: "ws-a", changes: [changes[0], { ...changes[1], account_id: "act_2", platform: "meta_ads" }] }, deps({ call: reads })) as Record<string, any>;
    expect(outside.content[0].text).toContain("must be selected in one authorized workspace");
    const readOnly = await callChatgptTool("change_campaigns", { workspace_id: "ws-b", changes: [{ ...changes[0], account_id: "act_2" }] }, deps({ call: reads })) as Record<string, any>;
    expect(readOnly.content[0].text).toContain("cannot change campaigns");
    expect(writes).toEqual([]);
  });

  it("keeps the one-change schema for Codex", async () => {
    const { oneChangeTool, ONE_CHANGE_DESCRIPTION } = await import("../src/campaign-actions");
    const tool = chatgptTools().find((t: any) => t.name === "change_campaigns") as any;
    expect(Object.keys(tool.inputSchema.properties)).toEqual(expect.arrayContaining(["changes", "reason"]));
    const one = oneChangeTool(tool) as any;
    expect(one.description).toBe(ONE_CHANGE_DESCRIPTION);
    expect(Object.keys(one.inputSchema.properties)).not.toContain("changes");
    expect(one.inputSchema.required).toEqual(["platform", "account_id", "level", "ids", "action"]);
  });
});
