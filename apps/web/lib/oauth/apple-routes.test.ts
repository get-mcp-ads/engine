import { connectionIntent } from "./connection-intent";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@get-mcp-ads/db/audit", () => ({recordAudit:vi.fn(async()=>"audit-id")}));
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  save: vi.fn(),
  accounts: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: { protect: vi.fn() } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/connections", () => ({ saveConnection: mocks.save }));
vi.mock("@/lib/platform-accounts", () => ({
  listAvailableAccounts: mocks.accounts,
}));
import { GET as start } from "@/app/oauth/[platform]/start/route";
import { GET as callback } from "@/app/oauth/[platform]/callback/route";
const context = { params: Promise.resolve({ platform: "apple_ads" }) };
const path = "https://app.example.test/oauth/apple_ads/";
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("TOKEN_ENCRYPTION_KEY","0".repeat(64));
  vi.stubEnv("ADS_APPLE_CLIENT_ID", "client");
  vi.stubEnv("ADS_APPLE_TEAM_ID", "team");
  vi.stubEnv("ADS_APPLE_KEY_ID", "key");
  vi.stubEnv("ADS_APPLE_PRIVATE_KEY", generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  mocks.workspace.mockResolvedValue({ orgId: "own", role: "owner" });
  mocks.accounts.mockResolvedValue([{ id: "520000002", label: "Own account" }]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function returning(workspace = "own", state = "valid") {
  return new NextRequest(path + `callback?code=once&state=${state}`, {
    headers: {
      cookie: `gma_connection_intent=${connectionIntent(workspace,undefined as unknown as string,"apple_ads","valid")}; gma_oauth_state=apple_ads:valid; gma_apple_workspace=${workspace}`,
    },
  });
}
it("blocks the start route for a workspace member", async () => {
  for (const workspace of [{ orgId: "own", role: "member" }]) {
    mocks.workspace.mockResolvedValue(workspace);
    expect((await start(new NextRequest(path + "start"), context)).status).toBe(
      403,
    );
  }
});
it("binds the OAuth start to the current workspace in an HTTP-only cookie", async () => {
  const response = await start(new NextRequest(path + "start"), context);
  expect(response.status).toBe(302);
  expect(response.cookies.get("gma_apple_workspace")).toMatchObject({
    value: "own",
    httpOnly: true,
    path: "/oauth",
  });
});
it("refuses a switched workspace or forged state before exchanging the code", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  for (const request of [returning("different"), returning("own", "forged")]) {
    const response = await callback(request, context);
    expect(response.headers.get("location")).toContain("connection=failed");
  }
  expect(fetcher).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it("exchanges, discovers and saves only in the authorized workspace then clears session cookies", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          access_token: "access",
          refresh_token: "refresh",
          expires_in: 3600,
        }),
      ).mockResolvedValueOnce(Response.json({ result: { userId: 1, orgId: 42 } })),
  );
  const response = await callback(returning(), context);
  expect(mocks.save).toHaveBeenCalledWith(
    "own",
    "apple_ads",
    expect.objectContaining({ accessToken: "access" }),
    [{ id: "520000002", label: "Own account" }], undefined, undefined, expect.objectContaining({ scoped: false }),
  );
  expect(response.headers.get("location")).toContain(
    "/dashboard/sources?source=apple_ads&connection=ok",
  );
  expect(response.headers.get("location")).not.toContain("access");
  expect(response.cookies.get("gma_apple_workspace")?.value).toBe("");
});
