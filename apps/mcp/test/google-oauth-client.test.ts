import { resetGoogleTokenCache } from "@get-mcp-ads/db/google-oauth";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  googleOAuthClientOf,
  googleOAuthCredentials,
  preferredGoogleOAuthClient,
  reportGoogleRefreshFailure,
} from "@get-mcp-ads/db/google-oauth";
import { callTool } from "../src/gateway";
import { configFor, CredentialError, type ConnectionRecord } from "../src/credentials";
import * as crypto from "../src/crypto";
import type { Sql } from "../src/db";
import type { BoundAccount, Env } from "../src/types";

const CUSTOMER = "9900000003";
const PROPERTY = "990000459";
const SITE = "https://www.example.com/";
const account: BoundAccount = { orgId: "org-a", workspaceId: undefined, clerkUserId: "user-a", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
const legacyEnv: Env = {
  TOKEN_ENCRYPTION_KEY: "test-key", ADS_GOOGLE_CLIENT_ID: "legacy-client", ADS_GOOGLE_CLIENT_SECRET: "legacy-secret",
  ADS_GOOGLE_DEVELOPER_TOKEN: "developer",
};
const bothEnv: Env = { ...legacyEnv, ADS_GOOGLE_TRUSTED_CLIENT_ID: "trusted-client", ADS_GOOGLE_TRUSTED_CLIENT_SECRET: "trusted-secret" };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); resetGoogleTokenCache(); });

describe("google-oauth labels", () => {
  it("reads an unlabelled connection as legacy and refuses an unknown label", () => {
    expect(googleOAuthClientOf(null)).toBe("legacy");
    expect(googleOAuthClientOf({ available: [] })).toBe("legacy");
    expect(googleOAuthClientOf({ oauthClient: "legacy" })).toBe("legacy");
    expect(googleOAuthClientOf({ oauthClient: "trusted" })).toBe("trusted");
    expect(googleOAuthClientOf({ oauthClient: "other" })).toBeNull();
  });

  it("prefers the trusted client only when both halves are configured", () => {
    expect(preferredGoogleOAuthClient(legacyEnv)).toBe("legacy");
    expect(preferredGoogleOAuthClient({ ...legacyEnv, ADS_GOOGLE_TRUSTED_CLIENT_ID: "trusted-client" })).toBe("legacy");
    expect(preferredGoogleOAuthClient({ ...legacyEnv, ADS_GOOGLE_TRUSTED_CLIENT_SECRET: "trusted-secret" })).toBe("legacy");
    expect(preferredGoogleOAuthClient({ ...legacyEnv, ADS_GOOGLE_TRUSTED_CLIENT_ID: " ", ADS_GOOGLE_TRUSTED_CLIENT_SECRET: "s" })).toBe("legacy");
    expect(preferredGoogleOAuthClient(bothEnv)).toBe("trusted");
    expect(googleOAuthCredentials(bothEnv, "legacy")).toEqual({ clientId: "legacy-client", clientSecret: "legacy-secret" });
    expect(googleOAuthCredentials(bothEnv, "trusted")).toEqual({ clientId: "trusted-client", clientSecret: "trusted-secret" });
  });

  it("hands only reconnect errors to the hook, without ever throwing", async () => {
    const hook = vi.fn();
    await reportGoogleRefreshFailure(hook, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
    await reportGoogleRefreshFailure(hook, { error: "admin_policy_enforced" });
    for (const error of ["invalid_client", "unauthorized_client", "invalid_request", "temporarily_unavailable"]) await reportGoogleRefreshFailure(hook, { error });
    await reportGoogleRefreshFailure(hook, null);
    await reportGoogleRefreshFailure(undefined, { error: "invalid_grant" });
    expect(hook.mock.calls).toEqual([
      [{ error: "invalid_grant", description: "Token has been expired or revoked." }],
      [{ error: "admin_policy_enforced", description: "" }],
    ]);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(reportGoogleRefreshFailure(() => { throw new Error("db down"); }, { error: "invalid_grant" })).resolves.toBeUndefined();
  });
});

describe("configFor picks the client that issued the connection", () => {
  const row = (metadata: Record<string, unknown> | null): ConnectionRecord => ({
    id: "11111111-1111-4111-8111-111111111111", platform: "ga4", account_ids: [PROPERTY],
    encrypted_access_token: null, encrypted_refresh_token: "encrypted-refresh", metadata,
  });

  it("keeps today's client for every existing connection, whatever is configured", async () => {
    vi.spyOn(crypto, "decryptToken").mockResolvedValue("refresh");
    for (const env of [legacyEnv, bothEnv]) {
      expect(await configFor("ga4", row(null), env)).toMatchObject({ clientId: "legacy-client", clientSecret: "legacy-secret" });
      expect(await configFor("ga4", row({ oauthClient: "legacy" }), env)).toMatchObject({ clientId: "legacy-client" });
    }
  });

  it("renews a trusted connection with the trusted client", async () => {
    vi.spyOn(crypto, "decryptToken").mockResolvedValue("refresh");
    expect(await configFor("ga4", row({ oauthClient: "trusted" }), bothEnv)).toMatchObject({ clientId: "trusted-client", clientSecret: "trusted-secret", refreshToken: "refresh" });
    expect(await configFor("google_ads", { ...row({ oauthClient: "trusted" }), platform: "google_ads", account_ids: [CUSTOMER] }, bothEnv))
      .toMatchObject({ clientId: "trusted-client", developerToken: "developer" });
  });

  it("never falls back to another client", async () => {
    vi.spyOn(crypto, "decryptToken").mockResolvedValue("refresh");
    await expect(configFor("ga4", row({ oauthClient: "trusted" }), legacyEnv)).rejects.toThrow(/missing from the worker configuration/);
    await expect(configFor("ga4", row({ oauthClient: "elsewhere" }), bothEnv)).rejects.toBeInstanceOf(CredentialError);
  });
});

type Case = { platform: "google_ads" | "ga4" | "search_console"; tool: string; args: Record<string, unknown>; accountId: string };
const CASES: Case[] = [
  { platform: "google_ads", tool: "google_ads_run_gaql", args: { customerId: CUSTOMER, query: "SELECT customer.id FROM customer LIMIT 1" }, accountId: CUSTOMER },
  { platform: "ga4", tool: "ga4_list_properties", args: {}, accountId: PROPERTY },
  { platform: "search_console", tool: "gsc_list_sites", args: {}, accountId: SITE },
];

function gateway(c: Case, token: { status: number; body: unknown }, metadata: Record<string, unknown> = {}) {
  const connection: ConnectionRecord = {
    id: "22222222-2222-4222-8222-222222222222", platform: c.platform, account_ids: [c.accountId],
    encrypted_access_token: null, encrypted_refresh_token: "encrypted-refresh",
    metadata: { available: [{ id: c.accountId }], ...metadata },
  };
  const updates: { statement: string; values: unknown[] }[] = [];
  const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const statement = strings.join("?");
    if (statement.includes("UPDATE ad_connections")) { updates.push({ statement, values }); return [{ id: connection.id }]; }
    if (statement.includes("FROM ad_connections")) return [connection];
    if (statement.includes("INSERT INTO rate_windows")) return [{ units: 1 }];
    return [];
  }) as unknown as Sql;
  vi.spyOn(crypto, "decryptToken").mockResolvedValue("stored-refresh");
  const tokenRequests: URLSearchParams[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      tokenRequests.push(new URLSearchParams(String(init?.body)));
      return Response.json(token.body, { status: token.status });
    }
    if (url.includes("googleAds:searchStream")) return Response.json([{ results: [{ customer: { id: CUSTOMER } }] }]);
    if (url.includes("accountSummaries")) return Response.json({ accountSummaries: [] });
    if (url.includes("webmasters/v3/sites")) return Response.json({ siteEntry: [{ siteUrl: SITE, permissionLevel: "siteOwner" }] });
    throw new Error(`Unexpected URL ${url}`);
  }));
  return { connection, sql, updates, tokenRequests };
}

const text = (result: { content: { type: string; text?: string }[] }) => result.content.map(c => c.text ?? "").join("\n");

describe.each(CASES)("$platform tool calls", c => {
  it("renew a trusted connection with the trusted client id", async () => {
    const { sql, tokenRequests, updates } = gateway(c, { status: 200, body: { access_token: "access", expires_in: 3600 } }, { oauthClient: "trusted" });
    const result = await callTool(c.tool, c.args, account, sql, bothEnv);
    expect(result.isError, text(result)).not.toBe(true);
    expect(tokenRequests.length).toBeGreaterThan(0);
    expect(tokenRequests.every(r => r.get("client_id") === "trusted-client" && r.get("client_secret") === "trusted-secret")).toBe(true);
    expect(updates).toEqual([]);
  });

  it("renew an existing connection with the legacy client id, even with the trusted client configured", async () => {
    const { sql, tokenRequests } = gateway(c, { status: 200, body: { access_token: "access", expires_in: 3600 } });
    expect((await callTool(c.tool, c.args, account, sql, bothEnv)).isError).not.toBe(true);
    expect(tokenRequests.every(r => r.get("client_id") === "legacy-client")).toBe(true);
  });

  it("expire the connection on invalid_grant and say it must be reconnected", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { sql, updates, connection } = gateway(c, { status: 400, body: { error: "invalid_grant", error_description: "Token has been expired or revoked." } });
    const result = await callTool(c.tool, c.args, account, sql, legacyEnv);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/must be reconnected/);
    expect(text(result)).toContain("dashboard's sources page");
    expect(text(result)).toContain("PLATFORM_NOT_CONNECTED");
    expect(text(result)).not.toContain("stored-refresh");
    const expiry = updates.filter(u => u.statement.includes("status = 'expired'"));
    expect(expiry).toHaveLength(1);
    expect(expiry[0].values).toEqual(expect.arrayContaining(["org-a", connection.id, c.platform, "encrypted-refresh", "invalid_grant", "Token has been expired or revoked."]));
  });

  it("never expire the connection on a configuration error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { sql, updates } = gateway(c, { status: 401, body: { error: "invalid_client", error_description: "The OAuth client was not found." } });
    const result = await callTool(c.tool, c.args, account, sql, legacyEnv);
    expect(result.isError).toBe(true);
    expect(text(result)).not.toMatch(/must be reconnected/);
    expect(updates.filter(u => u.statement.includes("expired"))).toEqual([]);
  });
});

it("asks an in-conversation agent to call connect_source instead of the dashboard", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const { sql } = gateway(CASES[1], { status: 400, body: { error: "invalid_grant" } });
  const result = await callTool("ga4_list_properties", {}, account, sql, legacyEnv, undefined, { ui: false }, { catalog: "complete" });
  expect(text(result)).toMatch(/connect_source with platform "ga4" and reconnect true/);
  expect(text(result)).not.toContain("app.example.com");
});

describe("hand-written Google Ads write paths report a revoked token too", () => {
  const config = (hook: ReturnType<typeof vi.fn>) => ({
    developerToken: "developer", clientId: "trusted-client", clientSecret: "trusted-secret", refreshToken: "refresh",
    allowedAccountIds: [CUSTOMER], onRefreshFailure: hook,
  });
  const revoked = () => vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    if (String(input) === "https://oauth2.googleapis.com/token") return Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 });
    throw new Error(`Unexpected URL ${String(input)}`);
  }));

  it.each([
    ["google_ads_get_video_upload", { customerId: CUSTOMER, currency: "EUR", uploadId: "1" }],
    ["google_ads_update_campaign_status", { customerId: CUSTOMER, campaignId: "1", status: "PAUSED", confirm: true }],
  ])("%s", async (name, args) => {
    const { collect } = await import("../src/registry");
    revoked();
    const hook = vi.fn();
    const tool = collect("google_ads", config(hook), legacyEnv).find(t => t.name === name);
    if (!tool) throw new Error(`${name} missing`);
    await Promise.resolve(tool.handler(args)).catch(() => undefined);
    expect(hook).toHaveBeenCalledWith({ error: "invalid_grant", description: "Token has been expired or revoked." });
  });
});
