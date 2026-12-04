import { describe, expect, it } from "vitest";
import { decryptToken } from "../src/crypto";
import { connectLink, isSourcePlatform } from "../src/plugin-account";
import type { BoundAccount, Env } from "../src/types";

const account: BoundAccount = {
  orgId: "11111111-1111-4111-8111-111111111111", userId: "22222222-2222-4222-8222-222222222222",
  clerkUserId: "user_qa", plan: "enterprise", orgCreatedAt: "2026-10-01T00:00:00Z",
};
const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64), APP_BASE_URL: "https://app.example.com" } as Env;

describe("Adjust connection from an assistant", () => {
  it("creates a scoped handoff to token setup and keeps the exact reconnection target", async () => {
    expect(isSourcePlatform("adjust")).toBe(true);
    const connectionId = "33333333-3333-4333-8333-333333333333";
    const result = await connectLink(env, account, "adjust", connectionId, Date.parse("2026-10-12T12:00:00Z"));
    const url = new URL(result.url);
    expect(url.origin + url.pathname).toBe("https://app.example.com/chatgpt/go");
    expect(JSON.parse(await decryptToken(url.searchParams.get("t")!, env.TOKEN_ENCRYPTION_KEY!))).toMatchObject({
      purpose: "handoff", to: "connect", orgId: account.orgId, userId: account.userId, platform: "adjust", connectionId,
    });
    expect(result.notice).toContain("reporting API token");
  });
});
