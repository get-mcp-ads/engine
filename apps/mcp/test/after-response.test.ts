import { describe, expect, it, vi } from "vitest";
import { afterResponse, withAfterResponse } from "../src/after-response";
import * as oauth from "../src/oauth";
import * as db from "../src/db";
import * as gateway from "../src/gateway";
import worker from "../src/index";
import type { Sql } from "../src/db";

describe("work that the answer does not need", () => {
  it("is awaited in place without an execution context", async () => {
    let done = false;
    await afterResponse(new Promise((resolve) => setTimeout(() => { done = true; resolve(null); }, 5)));
    expect(done).toBe(true);
  });
  it("is handed to waitUntil inside a request, and its failure never reaches the caller", async () => {
    const handed: Promise<unknown>[] = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let release!: () => void;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    await withAfterResponse({ waitUntil: (w) => handed.push(w) }, async () => {
      await afterResponse(slow);
      await afterResponse(Promise.reject(new Error("db down")));
    });
    expect(handed).toHaveLength(2);
    release();
    await expect(Promise.all(handed)).resolves.toBeDefined();
    vi.restoreAllMocks();
  });
  it("answers a tool call before its telemetry is written, and still writes it", async () => {
    const writes: string[] = [];
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => { unblock = resolve; });
    const sql = vi.fn(async (strings: TemplateStringsArray) => {
      const statement = strings.join("?");
      if (statement.includes("UPDATE mcp_tokens SET last_used_at")) { await gate; writes.push("touch"); }
      return [];
    }) as unknown as Sql;
    vi.spyOn(db, "sqlFor").mockReturnValue(sql);
    vi.spyOn(oauth, "authenticateBearer").mockResolvedValue({ orgId: "org-a", clerkUserId: "u", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: false, tokenId: "t" });
    vi.spyOn(gateway, "callTool").mockResolvedValue({ content: [{ type: "text", text: '{"ok":true}' }] });
    const handed: Promise<unknown>[] = [];
    const response = await worker.fetch(new Request("https://mcp.test/mcp", { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "get_profile", arguments: {} } }) }), {} as never, { waitUntil: (w: Promise<unknown>) => handed.push(w), passThroughOnException: () => {} } as never);
    expect(response.status).toBe(200);
    expect(writes).toEqual([]);
    unblock();
    await Promise.all(handed);
    expect(writes).toEqual(["touch"]);
    vi.restoreAllMocks();
  });
});
