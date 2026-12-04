import { connectionIntent } from "./connection-intent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@get-mcp-ads/db/audit", () => ({recordAudit:vi.fn(async()=>"audit-id")}));
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ workspace: vi.fn(), save: vi.fn(), accounts: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: vi.fn() } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/connections", () => ({ saveConnection: mocks.save }));
vi.mock("@/lib/platform-accounts", () => ({ listAvailableAccounts: mocks.accounts }));
import { GET as start } from "@/app/oauth/[platform]/start/route";
import { GET as callback } from "@/app/oauth/[platform]/callback/route";
const context = { params: Promise.resolve({ platform: "reddit_ads" }) };
const path = "https://app.example.test/oauth/reddit_ads/";
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("TOKEN_ENCRYPTION_KEY","0".repeat(64)); vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "false");
  vi.stubEnv("ADS_REDDIT_CLIENT_ID", "client"); vi.stubEnv("ADS_REDDIT_CLIENT_SECRET", "secret");
  vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "own");
  mocks.workspace.mockResolvedValue({ orgId: "own", role: "owner" });
  mocks.accounts.mockResolvedValue([{ id: "a2_test", label: "Own account" }]);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function returning(workspace = "own", state = "valid") {
  return new NextRequest(path + `callback?code=once&state=${state}`, { headers: {
    cookie: `gma_connection_intent=${connectionIntent(workspace,undefined as unknown as string,"reddit_ads","valid")}; gma_oauth_state=reddit_ads:valid; gma_reddit_workspace=${workspace}`,
  } });
}
it("blocks the start route for a different organization or a member", async () => {
  for (const workspace of [{ orgId: "other", role: "owner" }, { orgId: "own", role: "member" }]) {
    mocks.workspace.mockResolvedValue(workspace);
    expect((await start(new NextRequest(path + "start"), context)).status).toBe(403);
  }
});
it("binds the OAuth start to the current workspace in an HTTP-only cookie", async () => {
  const response = await start(new NextRequest(path + "start"), context);
  expect(response.status).toBe(302);
  expect(response.cookies.get("gma_reddit_workspace")).toMatchObject({ value: "own", httpOnly: true, path: "/oauth" });
});
it("refuses a switched workspace or forged state before exchanging the code", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  for (const request of [returning("different"), returning("own", "forged")]) {
    const response = await callback(request, context);
    expect(response.headers.get("location")).toContain("connection=failed");
  }
  expect(fetcher).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
});
it("checks preview access again on callback", async () => {
  vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "");
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  const response = await callback(returning(), context);
  expect(response.headers.get("location")).toContain("reddit_preview_unavailable");
  expect(fetcher).not.toHaveBeenCalled();
});
it("exchanges, discovers and saves only in the authorized workspace then clears session cookies", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 })));
  const response = await callback(returning(), context);
  expect(mocks.save).toHaveBeenCalledWith("own", "reddit_ads", expect.objectContaining({ accessToken: "access" }), [{ id: "a2_test", label: "Own account" }], undefined, undefined, expect.objectContaining({ scoped: false }));
  expect(response.headers.get("location")).toContain("/dashboard/reddit-preview?connection=ok");
  expect(response.headers.get("location")).not.toContain("access");
  expect(response.cookies.get("gma_reddit_workspace")?.value).toBe("");
});

it("routes customer OAuth to normal Sources after launch, preserving workspace binding", async () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "true");
  mocks.workspace.mockResolvedValue({ orgId: "customer", role: "owner" });
  const response = await start(new NextRequest(path + "start"), context);
  expect(response.status).toBe(302);
  expect(response.cookies.get("gma_reddit_workspace")?.value).toBe("customer");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 })));
  const returned = await callback(returning("customer"), context);
  expect(returned.headers.get("location")).toContain("/dashboard/sources?source=reddit_ads");
  expect(mocks.save).toHaveBeenCalledWith("customer", "reddit_ads", expect.anything(), expect.anything(), undefined, undefined, expect.objectContaining({ scoped: false }));
  mocks.workspace.mockResolvedValue({ orgId: "customer", role: "member" });
  expect((await start(new NextRequest(path + "start"), context)).status).toBe(403);
});
