import { afterEach, describe, expect, it, vi } from "vitest";
import * as credentials from "../src/credentials";
import { callTool, tokenSaver } from "../src/gateway";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const owner: BoundAccount = { orgId: "org-a", clerkUserId: "user-a", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true, tokenId: "test-token" };
const connection = { id: "00000000-0000-4000-8000-000000000001", encrypted_refresh_token: "old-refresh" };
const key = "a".repeat(64);
afterEach(() => vi.restoreAllMocks());

describe("a token two calls refresh at once", () => {
  const sqlWith = (updated: unknown[], status?: string) => {
    const statements: string[] = [];
    const sql = vi.fn(async (strings: TemplateStringsArray) => {
      const text = strings.join("?");
      statements.push(text);
      return text.includes("UPDATE ad_connections") ? updated : status ? [{ status }] : [];
    }) as unknown as Sql;
    return { sql, statements };
  };

  it("saves the rotated pair when this call is the first", async () => {
    const { sql, statements } = sqlWith([{ platform: "bing_ads" }]);
    await tokenSaver(sql, "org-a", "bing_ads", connection, key)({ accessToken: "new", refreshToken: "new-refresh", expiresIn: 3600 });
    expect(statements.filter(s => s.includes("SELECT status"))).toHaveLength(0);
  });

  it("lets the second call go on with its own valid token, leaving the first call's pair stored", async () => {
    const { sql, statements } = sqlWith([], "active");
    await expect(tokenSaver(sql, "org-a", "bing_ads", connection, key)({ accessToken: "also-new", refreshToken: "other-refresh" })).resolves.toBeUndefined();
    expect(statements.filter(s => s.includes("UPDATE ad_connections"))).toHaveLength(1);
  });

  it("stops a call whose connection was disconnected meanwhile", async () => {
    const { sql } = sqlWith([], "revoked");
    await expect(tokenSaver(sql, "org-a", "bing_ads", connection, key)({ accessToken: "new" })).rejects.toThrow("disconnected or replaced");
  });
});

describe("a credential the gateway cannot use", () => {
  it("is answered as sent to no platform, so the Launcher reads a refusal and not an uncertain write", async () => {
    const sql = vi.fn(async (strings: TemplateStringsArray) => strings.join("?").includes("FROM ad_connections") ? [{ platform: "tiktok_ads", account_ids: ["123"] }] : []) as unknown as Sql;
    vi.spyOn(credentials, "configFor").mockRejectedValue(new credentials.CredentialError("TikTok token expired; reconnect."));
    const result = await callTool("tiktok_update_campaign_status", { advertiserId: "123", campaignIds: ["1"], status: "DISABLE", confirm: true }, owner, sql, {});
    expect(result.isError).toBe(true);
    expect(result._meta?.gatewayNotDispatched).toBe(true);
    expect(result._meta?.gatewayRetryAt).toBeUndefined();
  });
});
