import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { configFor, type ConnectionRecord } from "../src/credentials";
import * as crypto from "../src/crypto";
import { MetaClient } from "../src/sources/meta_ads/platforms/meta/client";
import type { MetaConfig } from "../src/sources/meta_ads/config/types";

const userToken = "PRIVATE_USER_TOKEN";
const appSecret = "PRIVATE_APP_SECRET";
const config: MetaConfig = { accessToken: userToken, appId: "12345", appSecret };
const allScopes = ["ads_read", "ads_management", "pages_manage_ads", "business_management", "pages_show_list", "pages_read_engagement", "instagram_basic"];
const validMetadata = { is_valid: true, app_id: "12345", user_id: "67890", type: "USER", scopes: allScopes, expires_at: 1900000000 };
const providerError = (message = "You must provide an app access token", code = 100) => Response.json({ error: { code, type: "OAuthException", message, fbtrace_id: "trace-diagnostic" } }, { status: 400 });

async function run(name: string, supplied: MetaConfig = config) {
  const tool = collect("meta_ads", supplied).find(tool => tool.name === name)!;
  const result = await tool.handler({}) as { isError?: boolean; content: { type: string; text: string }[] };
  return { result, body: JSON.parse(result.content[0]!.text) };
}

function mockProvider(overrides: (url: URL, init?: RequestInit) => Response | Promise<Response> | undefined = () => undefined) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const replacement = await overrides(url, init);
    if (replacement) return replacement;
    if (url.pathname.endsWith("/debug_token")) return Response.json({ data: validMetadata });
    if (url.pathname.endsWith("/me/permissions")) return Response.json({ data: allScopes.map(permission => ({ permission, status: "granted" })) });
    if (url.pathname.endsWith("/me/adaccounts")) return Response.json({ data: [{ id: "act_1", account_status: 1 }] });
    if (url.pathname.endsWith("/me")) return Response.json({ id: "67890", name: "Connecting User" });
    throw new Error("Unexpected provider path");
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("managed Meta token inspection", () => {
  it("authenticates only debug_token with the app credential and keeps account reads on the user credential", async () => {
    const requests: { path: string; authorization: string | null }[] = [];
    mockProvider((url, init) => {
      const authorization = new Headers(init?.headers).get("authorization");
      requests.push({ path: url.pathname, authorization });
      expect(url.searchParams.has("access_token")).toBe(false);
      expect(String(url)).not.toContain(appSecret);
      if (url.pathname.endsWith("/debug_token")) {
        expect(url.searchParams.get("input_token")).toBe(userToken);
        expect(authorization).toBe(`Bearer 12345|${appSecret}`);
        return Response.json({ data: { ...validMetadata, access_token: userToken, arbitrary: appSecret } });
      }
      expect(authorization).toBe(`Bearer ${userToken}`);
    });
    const { result, body } = await run("meta_health_check");
    expect(result.isError).not.toBe(true);
    expect(body.status).toBe("ok");
    expect(body.checks.identity).toMatchObject({ app_id: "12345", user_id: "67890", source: "debug_token" });
    expect(body.capabilities.writeSurface).toMatchObject({ adsManagementGranted: true, pagesManageAdsGranted: true, appAccessLevel: "not_checked", accountSecurityCheckpoint: "not_checked" });
    expect(requests.map(request => request.path)).toEqual(["/v26.0/debug_token", "/v26.0/me/adaccounts"]);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|only performs read-only/);
  });

  it("does not self-authenticate token metadata inspection when server credentials are absent", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(new MetaClient(userToken).debugToken()).rejects.toThrow("server app credentials are not configured");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects a valid token response that belongs to a different app", async () => {
    mockProvider(() => Response.json({ data: { ...validMetadata, app_id: "different-app" } }));
    await expect(new MetaClient(userToken, undefined, undefined, config).debugToken()).rejects.toThrow("mismatched app metadata");
  });

  it("preserves independently granted scopes and user identity after a debug-token refusal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockProvider(url => url.pathname.endsWith("/debug_token") ? providerError() : undefined);
    const { body } = await run("meta_health_check");
    expect(body.status).toBe("degraded");
    expect(body.checks.token).toMatchObject({ ok: false, is_valid: null, status: "unavailable" });
    expect(body.checks.identity).toMatchObject({ ok: true, user_id: "67890", name: "Connecting User", app_id: null, source: "me" });
    expect(body.checks.permissions).toMatchObject({ ok: true, source: "me_permissions", scopes: allScopes });
    expect(body.capabilities.writeSurface).toMatchObject({ adsManagementGranted: true, pagesManageAdsGranted: true });
    expect(body.warnings).toContainEqual(expect.objectContaining({ area: "token", code: 100, fbtraceId: "trace-diagnostic" }));
  });

  it("keeps missing permissions unknown when both metadata and permissions checks fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockProvider(url => /debug_token|permissions/.test(url.pathname) ? providerError() : undefined);
    const { body } = await run("meta_health_check");
    expect(body.checks.ad_accounts.ok).toBe(true);
    expect(body.checks.token.is_valid).toBeNull();
    expect(body.checks.permissions.scopes).toBeNull();
    expect(body.capabilities.writeSurface).toMatchObject({ status: "unknown", adsManagementGranted: null, pagesManageAdsGranted: null });
    expect(body.capabilities.insights.missingRequiredScopes).toBeNull();
    expect(body.warnings.some((warning: { message: string }) => warning.message.startsWith("Missing required"))).toBe(false);
  });

  it("reports actually absent grants as false only after a complete successful check", async () => {
    mockProvider(url => url.pathname.endsWith("/debug_token") ? Response.json({ data: { ...validMetadata, scopes: ["ads_read"] } }) : undefined);
    const { body } = await run("meta_health_check");
    expect(body.checks.permissions.ok).toBe(true);
    expect(body.capabilities.writeSurface).toMatchObject({ status: "degraded", adsManagementGranted: false, pagesManageAdsGranted: false });
  });

  it("does not infer missing grants from an invalid-token response without scopes", async () => {
    const fetcher = mockProvider(url => url.pathname.endsWith("/debug_token") ? Response.json({ data: { is_valid: false } }) : undefined);
    const { body } = await run("meta_health_check");
    expect(body.status).toBe("error");
    expect(body.checks.token.is_valid).toBe(false);
    expect(body.capabilities.writeSurface.adsManagementGranted).toBeNull();
    expect(fetcher.mock.calls.some(([url]) => String(url).includes("permissions"))).toBe(false);
  });

  it("uses unprivileged checks when app credentials are not configured and returns partial debug metadata", async () => {
    const fetcher = mockProvider();
    const { result, body } = await run("meta_debug_token", { accessToken: userToken });
    expect(result.isError).not.toBe(true);
    expect(body).toMatchObject({ status: "partial", is_valid: null, app_id: null, expires_at: null, user_id: "67890", user_name: "Connecting User", permissionSource: "me_permissions", scopes: allScopes });
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(["/v26.0/me", "/v26.0/me/permissions"]);
    expect(body.warnings[0].message).toContain("server app credentials");
  });

  it("returns unavailable metadata rather than invalid credentials when all unprivileged checks fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockProvider(() => providerError());
    const { body } = await run("meta_debug_token", { accessToken: userToken });
    expect(body).toMatchObject({ status: "unavailable", is_valid: null, user_id: null, scopes: null });
  });

  it("refuses incomplete or truncated permission evidence", async () => {
    mockProvider(url => url.pathname.endsWith("/me/permissions") ? Response.json({ data: [{ permission: "ads_management", status: "granted" }], paging: { next: "https://unexpected.example/permissions" } }) : undefined);
    await expect(new MetaClient(userToken).getGrantedPermissions()).rejects.toThrow("trusted origin");
    mockProvider(url => url.pathname.endsWith("/me/permissions") ? Response.json({ missing_data: true }) : undefined);
    await expect(new MetaClient(userToken).getGrantedPermissions()).rejects.toThrow("incomplete data");
  });

  it.each([null, { data: [{ permission: "ads_management", status: "granted" }] }])("does not accept permission evidence from an HTTP failure: %j", async data => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockProvider(url => url.pathname.endsWith("/me/permissions") ? Response.json(data, { status: 503 }) : undefined);
    const { body } = await run("meta_health_check", { accessToken: userToken });
    expect(body.checks.permissions.scopes).toBeNull();
    expect(body.capabilities.writeSurface.adsManagementGranted).toBeNull();
  });

  it("finishes permission pagination before deciding which grants are absent", async () => {
    mockProvider((url, init) => {
      if (!url.pathname.endsWith("/me/permissions")) return;
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${userToken}`);
      return Response.json(url.searchParams.has("after")
        ? { data: [{ permission: "ads_management", status: "granted" }, { permission: "pages_manage_ads", status: "declined" }] }
        : { data: [{ permission: "ads_read", status: "granted" }], paging: { next: "https://graph.facebook.com/v26.0/me/permissions?after=page2" } });
    });
    expect(await new MetaClient(userToken).getGrantedPermissions()).toEqual(["ads_read", "ads_management"]);
  });

  it("redacts provider-echoed credentials from diagnostic errors and logs", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    mockProvider(url => url.pathname.endsWith("/debug_token") ? Response.json({ error: { code: 100, message: `Refused 12345|${appSecret} and ${userToken}`, error_user_msg: appSecret, error_user_title: userToken, unknown_field: appSecret } }, { status: 400 }) : undefined);
    const { result } = await run("meta_debug_token");
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_/);
    expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(/PRIVATE_/);
    expect(JSON.stringify(result)).toContain("[redacted]");
  });

  it.each(["transport", "json"])("does not expose credentials from %s failures", async kind => {
    vi.stubGlobal("fetch", kind === "transport"
      ? vi.fn().mockRejectedValue(new Error(`Failed request input_token=${userToken} Authorization=12345|${appSecret}`))
      : vi.fn().mockImplementation(async () => new Response(`Not JSON: ${userToken} ${appSecret}`)));
    const { result } = await run("meta_debug_token");
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_/);
  });
});

describe("managed Meta credential wiring", () => {
  const connection: ConnectionRecord = { platform: "meta_ads", account_ids: ["act_1"], encrypted_access_token: "encrypted", encrypted_refresh_token: null, metadata: { appId: "untrusted", appSecret: "untrusted" } };
  it("uses only server-owned app credentials alongside the decrypted user token", async () => {
    vi.spyOn(crypto, "decryptToken").mockResolvedValue(userToken);
    await expect(configFor("meta_ads", connection, { TOKEN_ENCRYPTION_KEY: "test-key", ADS_META_CLIENT_ID: "12345", ADS_META_CLIENT_SECRET: appSecret })).resolves.toEqual(config);
  });
  it("keeps normal account access available without complete app credentials", async () => {
    vi.spyOn(crypto, "decryptToken").mockResolvedValue(userToken);
    await expect(configFor("meta_ads", connection, { TOKEN_ENCRYPTION_KEY: "test-key", ADS_META_CLIENT_ID: "12345" })).resolves.toEqual({ accessToken: userToken });
  });
});
