import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { connectionIntent } from "./connection-intent";

const mocks = vi.hoisted(() => ({ query: vi.fn(), save: vi.fn(), accounts: vi.fn(), workspace: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: vi.fn() } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.query }));
vi.mock("@/lib/connections", () => ({ saveConnection: mocks.save, autoSelectSingleAccount: vi.fn() }));
vi.mock("@/lib/platform-accounts", () => ({ listAvailableAccounts: mocks.accounts }));
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: vi.fn() }));
import { GET as start } from "@/app/oauth/[platform]/start/route";
import { GET as callback } from "@/app/oauth/[platform]/callback/route";

const id = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const context = { params: Promise.resolve({ platform: "tiktok_ads" }) };
const path = "https://app.example.test/oauth/tiktok_ads/";
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "ab".repeat(32));
  vi.stubEnv("ADS_TIKTOK_CLIENT_ID", "fixture-client");
  vi.stubEnv("ADS_TIKTOK_CLIENT_SECRET", "fixture-secret");
  mocks.workspace.mockResolvedValue({ orgId: "own", userId: "user", role: "owner" });
  mocks.accounts.mockResolvedValue([{ id: "123", label: "Production fixture" }]);
  mocks.fetch.mockImplementation(async () => Response.json({ code: 0, data: { access_token: "fixture-token" } }));
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function returning(connectionId: string | undefined = id, state = "valid") {
  return new NextRequest(path + `callback?auth_code=fixture-code&state=${state}`, { headers: {
    cookie: `gma_connection_intent_tiktok_ads=${connectionIntent("own", "user", "tiktok_ads", "valid", connectionId)}; gma_oauth_state_tiktok_ads=tiktok_ads:valid`,
  } });
}

it.each([{ tiktokEnvironment: "sandbox" }, { environment: "sandbox" }, { tiktokEnvironment: "unknown" }])("refuses reconnect start for %j before provider authorization", async metadata => {
  mocks.query.mockResolvedValue([{ id, metadata }]);
  vi.stubEnv("ADS_TIKTOK_CLIENT_ID", "");
  const result = await start(new NextRequest(path + `start?connection=${id}`), context);
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({ error: "tiktok_environment_unsupported" });
  expect(mocks.query.mock.calls[0].slice(1)).toEqual(["own", "tiktok_ads", id, null, null]);
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.accounts).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it.each([{ tiktokEnvironment: "sandbox" }, { environment: "sandbox" }, { tiktokEnvironment: "invalid" }])("rechecks %j at callback before token exchange, discovery or persistence", async metadata => {
  mocks.query.mockResolvedValue([{ id, metadata }]);
  const result = await callback(returning(), context);
  expect(result.headers.get("location")).toContain("reason=tiktok_environment_unsupported");
  expect(result.cookies.get("gma_connection_intent_tiktok_ads")?.value).toBe("");
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(mocks.accounts).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("still validates OAuth state before even reading the reconnect target", async () => {
  const result = await callback(returning(id, "forged"), context);
  expect(result.headers.get("location")).toContain("connection=failed");
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it.each([{}, { environment: "production" }, { tiktokEnvironment: "production" }])("preserves production reconnect with metadata %j", async metadata => {
  mocks.query.mockResolvedValue([{ id, metadata }]);
  const begun = await start(new NextRequest(path + `start?connection=${id}`), context);
  expect(begun.status).toBe(302);
  const result = await callback(returning(), context);
  expect(result.headers.get("location")).toContain("connection=ok");
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  expect(new URL(String(mocks.fetch.mock.calls[0][0])).origin).toBe("https://business-api.tiktok.com");
  expect(mocks.accounts).toHaveBeenCalledWith("tiktok_ads", "fixture-token", process.env.ADS_GOOGLE_DEVELOPER_TOKEN);
  expect(mocks.save).toHaveBeenCalledWith("own", "tiktok_ads", expect.objectContaining({ accessToken: "fixture-token" }), [{ id: "123", label: "Production fixture" }], id, undefined, expect.objectContaining({ scoped: false }));
});

it("does not add a database lookup to a new production authorization", async () => {
  const request = new NextRequest(path + "callback?auth_code=fixture-code&state=valid", { headers: {
    cookie: `gma_connection_intent=${connectionIntent("own", "user", "tiktok_ads", "valid")}; gma_oauth_state=tiktok_ads:valid`,
  } });
  expect((await callback(request, context)).headers.get("location")).toContain("connection=ok");
  expect(mocks.query).not.toHaveBeenCalled();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it("ends on the blank page that closes itself when an app opened the tab (return=close)", async () => {
  const begun = await start(new NextRequest(path + "start?return=close"), context);
  expect(begun.status).toBe(302);
  expect(begun.cookies.get("gma_return_tiktok_ads")?.value).toBe("close");
  const request = new NextRequest(path + "callback?auth_code=fixture-code&state=valid", { headers: {
    cookie: `gma_connection_intent_tiktok_ads=${connectionIntent("own", "user", "tiktok_ads", "valid")}; gma_oauth_state_tiktok_ads=tiktok_ads:valid; gma_return_tiktok_ads=close`,
  } });
  const result = await callback(request, context);
  const target = new URL(result.headers.get("location")!);
  expect(target.pathname).toBe("/oauth/done");
  expect(target.searchParams.get("connection")).toBe("ok");
  expect(target.searchParams.get("platform")).toBe("tiktok_ads");
  expect(target.searchParams.get("via")).toBeNull();
  expect(result.cookies.get("gma_return_tiktok_ads")?.value).toBe("");
  const refused = await callback(new NextRequest(path + "callback?error=access_denied&state=valid", { headers: { cookie: "gma_return_tiktok_ads=close" } }), context);
  expect(new URL(refused.headers.get("location")!).pathname).toBe("/oauth/done");
  expect(refused.headers.get("location")).toContain("connection=declined");
});
