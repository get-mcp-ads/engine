import { describe, expect, it } from "vitest";
import { callTool } from "../src/gateway";
import { chatgptTools } from "../src/chatgpt-tools";
import { decryptToken } from "../src/crypto";
import type { Sql } from "../src/db";
import { connectLink } from "../src/plugin-account";
import type { BoundAccount, Env } from "../src/types";

const KEY = "d".repeat(64);
const ORG = "11111111-1111-4111-8111-111111111111", USER = "22222222-2222-4222-8222-222222222222";
const env: Env = { TOKEN_ENCRYPTION_KEY: KEY, APP_BASE_URL: "https://app.example.com" } as Env;
const own: BoundAccount = {
  orgId: ORG, userId: USER, clerkUserId: "user_2abc", plan: "team", orgCreatedAt: "2026-10-09", dev: false,
  workspaces: [{ id: ORG, name: "Demo", permission: "write" }], workspaceId: ORG, permission: "write", clientId: "hermes-client",
} as BoundAccount;
const ownerSql = (async (parts: TemplateStringsArray) => {
  const text = parts.join("?");
  if (text.includes("SELECT role FROM memberships")) return [{ role: "owner" }];
  if (text.includes("FROM workspaces WHERE org_id")) return [{ id: ORG }];
  if (text.includes("SELECT extra_accounts, extra_seats FROM orgs")) return [{ extra_accounts: 0, extra_seats: 0 }];
  if (text.includes("FROM ad_connections")) return [];
  throw new Error(`unexpected query: ${text.slice(0, 80)}`);
}) as unknown as Sql;
const claimOf = async (url: string) => JSON.parse(await decryptToken(new URL(url).searchParams.get("t")!, KEY));

describe("connect_source finish close", () => {
  it("seals finish close in the link, says it in clear, and drops the notice", async () => {
    const now = Date.parse("2026-11-02T12:00:00Z");
    const link = await connectLink(env, own, "adjust", undefined, now, { finish: "close" });
    const url = new URL(link.url);
    expect(url.origin + url.pathname).toBe("https://app.example.com/chatgpt/go");
    expect(url.searchParams.get("finish")).toBe("close");
    expect(url.searchParams.get("via")).toBeNull();
    expect(link).toMatchObject({ finish: "close", platform: "adjust" });
    expect(link).not.toHaveProperty("notice");
    expect(await claimOf(link.url)).toEqual({ v: 1, purpose: "handoff", to: "connect", orgId: ORG, userId: USER, platform: "adjust", finish: "close", exp: now + 10 * 60_000 });
  });

  it("leaves every other link exactly as before", async () => {
    const now = Date.parse("2026-11-02T12:00:00Z");
    const link = await connectLink(env, own, "meta_ads", undefined, now);
    expect(new URL(link.url).searchParams.has("finish")).toBe(false);
    expect(link).not.toHaveProperty("finish");
    expect(await claimOf(link.url)).not.toHaveProperty("finish");
  });

  it("is offered on connect_source, as a closed choice, and reaches the link from a tool call", async () => {
    const tool = chatgptTools().find((t) => t.name === "connect_source")! as { inputSchema: { properties: Record<string, { enum?: string[] }>; required: string[] } };
    expect(tool.inputSchema.properties.finish.enum).toEqual(["close"]);
    expect(tool.inputSchema.required).toEqual(["platform"]);
    const closed = await callTool("connect_source", { platform: "tiktok_ads", finish: "close" }, own, ownerSql, env) as { content: { text: string }[]; structuredContent?: { url: string; finish?: string } };
    const link = closed.structuredContent ?? JSON.parse(closed.content[1]?.text ?? closed.content[0].text);
    expect(new URL(link.url).searchParams.get("finish")).toBe("close");
    expect(closed.content[0].text).toContain("The tab closes itself once done");
    const other = await callTool("connect_source", { platform: "tiktok_ads", finish: "https://evil.example" }, own, ownerSql, env) as { content: { text: string }[]; structuredContent?: { url: string } };
    const plain = other.structuredContent ?? JSON.parse(other.content[1]?.text ?? other.content[0].text);
    expect(new URL(plain.url).searchParams.has("finish")).toBe(false);
    expect(plain.url).not.toContain("evil");
  });
});
