import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { callTool } from "../src/gateway";
import * as registry from "../src/registry";
import * as credentials from "../src/credentials";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const owner: BoundAccount = { orgId: "org-a", clerkUserId: "user-a", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true, tokenId: "test-token" };
afterEach(() => vi.restoreAllMocks());

describe("a routed platform call is checked against the tool's own parameters", () => {
  it("names the missing parameter instead of running the tool (Copilot, 25/11/2026: a TypeError from inside the handler)", async () => {
    const sql = vi.fn(async (strings: TemplateStringsArray) => strings.join("?").includes("FROM ad_connections") ? [{ platform: "pinterest_ads", account_ids: ["549"] }] : []) as unknown as Sql;
    vi.spyOn(credentials, "configFor").mockResolvedValue({} as never);
    const handler = vi.fn(async () => ({ content: [{ type: "text", text: "{}" }] }));
    vi.spyOn(registry, "collect").mockReturnValue([{ name: "pinterest_get_account_entities", shape: { adAccountId: z.string(), entity: z.enum(["CAMPAIGN", "AD"]), entityId: z.string().optional() }, handler }] as never);
    const result = await callTool("run_tool", { name: "pinterest_get_account_entities", arguments: { adAccountId: "549", entityId: "1" } }, owner, sql, {});
    expect(result.isError).toBe(true);
    const text = JSON.stringify(result.content);
    expect(text).toContain("pinterest_get_account_entities was not run: entity: Required");
    expect(text).toContain("Required parameters: adAccountId, entity");
    expect(handler).not.toHaveBeenCalled();
  });
});
