import { afterEach, describe, expect, it, vi } from "vitest";
import * as memoryDb from "@get-mcp-ads/db/client-memory";
import { prefetchReportMemory, REPORT_MEMORY_WAIT_MS, withReportMemory } from "../src/client-memory-tools";
import { ensureChatgptSchema, resetChatgptSchemaCache } from "../src/chatgpt-schema";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const account: BoundAccount = { orgId: "o", clerkUserId: "u", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: false, workspaces: [{ id: "w1", name: "A", permission: "write" }, { id: "w2", name: "B", permission: "write" }] };
const objective = (workspace: string) => [{ workspace_id: workspace, id: workspace, platform: null, account_id: null, section: "objective" as const, text: `Objective of ${workspace}`, rule: null, target: null, source: "assistant" as const, client_label: null, author: "a", created_at: "2026-12-01 00:00:00+00", updated_at: "2026-12-01 00:00:00+00", plan_link_id: null }];
const args = { adAccountId: "act_1", level: "campaign", metrics: ["spend"], datePreset: "last_7d", workspace_id: "w1" };
const answer = (workspace: string) => ({ content: [{ type: "text", text: "{}" }], structuredContent: { result: {} }, _meta: { "getmcpads/workspace": { id: workspace } } });

describe("report memory read during the provider call", () => {
  afterEach(() => vi.restoreAllMocks());
  it("is used when the answer's scope is the one read", async () => {
    vi.spyOn(memoryDb, "ensureClientMemorySchema").mockResolvedValue(true);
    const list = vi.spyOn(memoryDb, "listEntries").mockImplementation(async (_sql, scope) => objective(scope.workspaceId));
    vi.spyOn(memoryDb, "readJournal").mockResolvedValue([]);
    const prefetch = prefetchReportMemory({} as Sql, account, "meta_get_insights", args)!;
    expect(prefetch).toBeDefined();
    const out = await withReportMemory({} as Sql, account, "meta_get_insights", args, answer("w1"), prefetch);
    expect((out.structuredContent as { clientMemory: { objective: string[] } }).clientMemory.objective).toEqual(["Objective of w1"]);
    expect(list).toHaveBeenCalledTimes(1);
  });
  it("is ignored when the call resolved another workspace, which is read instead", async () => {
    vi.spyOn(memoryDb, "ensureClientMemorySchema").mockResolvedValue(true);
    const list = vi.spyOn(memoryDb, "listEntries").mockImplementation(async (_sql, scope) => objective(scope.workspaceId));
    vi.spyOn(memoryDb, "readJournal").mockResolvedValue([]);
    const prefetch = prefetchReportMemory({} as Sql, account, "meta_get_insights", args)!;
    const out = await withReportMemory({} as Sql, account, "meta_get_insights", args, answer("w2"), prefetch);
    expect((out.structuredContent as { clientMemory: { objective: string[] } }).clientMemory.objective).toEqual(["Objective of w2"]);
    expect(list).toHaveBeenCalledTimes(2);
  });
  it("is never started for a workspace outside the grant, a write or a call without a period", () => {
    expect(prefetchReportMemory({} as Sql, account, "meta_get_insights", { ...args, workspace_id: "w9" })).toBeUndefined();
    expect(prefetchReportMemory({} as Sql, account, "meta_update_campaign_status", { adAccountId: "act_1", workspace_id: "w1" })).toBeUndefined();
    expect(prefetchReportMemory({} as Sql, account, "meta_get_insights", { adAccountId: "act_1", workspace_id: "w1" })).toBeUndefined();
  });
});

describe("report memory wait", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  it("returns the report without memory when the read hangs past the limit", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(memoryDb, "ensureClientMemorySchema").mockReturnValue(new Promise(() => {}));
    const prefetch = prefetchReportMemory({} as Sql, account, "meta_get_insights", args)!;
    const report = answer("w1");
    const pending = withReportMemory({} as Sql, account, "meta_get_insights", args, report, prefetch);
    await vi.advanceTimersByTimeAsync(REPORT_MEMORY_WAIT_MS - 1);
    let done = false;
    void pending.then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const out = await pending;
    expect(out).toBe(report);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("no answer within"));
  });
  it("still joins a memory that answers just before the limit", async () => {
    vi.useFakeTimers();
    vi.spyOn(memoryDb, "ensureClientMemorySchema").mockImplementation(() => new Promise((r) => setTimeout(() => r(true), REPORT_MEMORY_WAIT_MS - 100)));
    vi.spyOn(memoryDb, "listEntries").mockImplementation(async (_sql, scope) => objective(scope.workspaceId));
    vi.spyOn(memoryDb, "readJournal").mockResolvedValue([]);
    const pending = withReportMemory({} as Sql, account, "meta_get_insights", args, answer("w1"));
    await vi.advanceTimersByTimeAsync(REPORT_MEMORY_WAIT_MS);
    const out = await pending;
    expect((out.structuredContent as { clientMemory: { objective: string[] } }).clientMemory.objective).toEqual(["Objective of w1"]);
  });
  it("does not leave a rejected read unhandled after the limit", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    vi.spyOn(memoryDb, "ensureClientMemorySchema").mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject(new Error("HTTP status 520")), REPORT_MEMORY_WAIT_MS * 10)));
    const pending = withReportMemory({} as Sql, account, "meta_get_insights", args, answer("w1"));
    await vi.advanceTimersByTimeAsync(REPORT_MEMORY_WAIT_MS * 10);
    await pending;
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 20));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("extension schema", () => {
  it("is applied once per isolate, whatever the request's database client", async () => {
    resetChatgptSchemaCache();
    const runs: number[] = [];
    const client = (n: number) => Object.assign(vi.fn(async () => []), { query: (t: string) => t, transaction: async () => { runs.push(n); return []; } }) as unknown as Sql;
    expect(await ensureChatgptSchema(client(1))).toBe(true);
    expect(await ensureChatgptSchema(client(2))).toBe(true);
    expect(await ensureChatgptSchema(client(3))).toBe(true);
    expect(runs).toEqual([1]);
    resetChatgptSchemaCache();
  });
  it("is retried by the next request after a failure", async () => {
    resetChatgptSchemaCache();
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail = true;
    const client = Object.assign(vi.fn(async () => []), { query: (t: string) => t, transaction: async () => { if (fail) { fail = false; throw new Error("down"); } return []; } }) as unknown as Sql;
    expect(await ensureChatgptSchema(client)).toBe(false);
    expect(await ensureChatgptSchema(client)).toBe(true);
    resetChatgptSchemaCache();
    vi.restoreAllMocks();
  });
});
