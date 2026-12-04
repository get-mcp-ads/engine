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
const context = { params: Promise.resolve({ platform: "amazon_ads" }) };
const path = "https://app.example.test/oauth/amazon_ads/";
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("TOKEN_ENCRYPTION_KEY","0".repeat(64)); vi.stubEnv("ADS_AMAZON_MCP_ENABLED", "true");
  vi.stubEnv("ADS_AMAZON_CLIENT_ID", "client"); vi.stubEnv("ADS_AMAZON_CLIENT_SECRET", "secret");
  mocks.workspace.mockResolvedValue({ orgId: "own", role: "owner" }); mocks.accounts.mockResolvedValue([{ id: "EU:123", label: "Own" }]);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function returning(workspace = "own", state = "valid") {
  return new NextRequest(path + `callback?code=once&state=${state}`, { headers: { cookie: `gma_connection_intent=${connectionIntent(workspace,undefined as unknown as string,"amazon_ads","valid")}; gma_oauth_state=amazon_ads:valid; gma_amazon_workspace=${workspace}` } });
}
it("binds start to workspace and blocks members", async () => {
  const result = await start(new NextRequest(path + "start"), context);
  expect(result.cookies.get("gma_amazon_workspace")).toMatchObject({ value: "own", httpOnly: true, path: "/oauth" });
  mocks.workspace.mockResolvedValue({ orgId: "own", role: "member" });
  expect((await start(new NextRequest(path + "start"), context)).status).toBe(403);
});
it("blocks switched workspaces, forged state and changed roles before token exchange", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  for (const request of [returning("other"), returning("own", "forged")]) expect((await callback(request, context)).headers.get("location")).toContain("connection=failed");
  mocks.workspace.mockResolvedValue({ orgId: "own", role: "member" });
  expect((await callback(returning(), context)).headers.get("location")).toContain("forbidden");
  expect(fetcher).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
});
it("stores the authorized connection and clears cookies", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 })));
  const result = await callback(returning(), context);
  expect(mocks.save).toHaveBeenCalledWith("own", "amazon_ads", expect.objectContaining({ refreshToken: "refresh" }), [{ id: "EU:123", label: "Own" }], undefined, undefined, expect.objectContaining({ scoped: false }));
  expect(result.cookies.get("gma_amazon_workspace")?.value).toBe("");
  expect(result.headers.get("location")).toContain("connection=ok");
});
