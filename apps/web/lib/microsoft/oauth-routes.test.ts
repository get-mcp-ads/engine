import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ workspace: vi.fn(), getCookie: vi.fn(), setCookie: vi.fn(), save: vi.fn(), verify: vi.fn(), exchange: vi.fn(), authorize: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: vi.fn() } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: mocks.getCookie, set: mocks.setCookie }) }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/microsoft/connection", () => ({
  credentials: (identityProvider: string) => ({ identityProvider, clientId: "client", clientSecret: "secret" }),
  encryptionKey: () => "0".repeat(64), MICROSOFT_CALLBACK: "https://app.example.test/oauth/bing_ads/callback",
  saveMicrosoftConnection: mocks.save, verifyMicrosoftConnection: mocks.verify,
}));
vi.mock("../../../mcp/src/sources/bing_ads/oauth", () => ({ exchangeBingCode: mocks.exchange, bingAuthorizationUrl: mocks.authorize }));
import { createMicrosoftSession } from "./session";
import { GET as start } from "../../app/oauth/bing_ads/start/route";
import { GET as callback } from "../../app/oauth/bing_ads/callback/route";
const workspace = { orgId: "customer", userId: "user", role: "owner" };
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("ADS_BING_MCP_ENABLED", "true"); vi.stubEnv("ADS_BING_ALLOWED_ORG_IDS", "operator");
  mocks.workspace.mockResolvedValue(workspace); mocks.authorize.mockResolvedValue("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  mocks.exchange.mockResolvedValue({ accessToken: "access", refreshToken: "refresh", expiresIn: 3600 });
  mocks.verify.mockResolvedValue([{ id: "42" }, { id: "43" }]);
});
afterEach(() => vi.unstubAllEnvs());
it("starts ordinary customer connections with Microsoft production and refuses testing-only identities", async () => {
  expect((await start(new NextRequest("https://app.example.test/oauth/bing_ads/start"))).status).toBe(307);
  expect(mocks.authorize).toHaveBeenCalledWith(expect.objectContaining({ identityProvider: "Microsoft" }), expect.any(String), expect.any(String), expect.any(String));
  for (const query of ["identity=Google", "environment=sandbox", "identity=invalid"]) expect((await start(new NextRequest(`https://app.example.test/oauth/bing_ads/start?${query}`))).status).toBe(403);
  expect(mocks.authorize).toHaveBeenCalledTimes(1);
});
it("binds callback environment to the encrypted session and displays the actual account count", async () => {
  const session = createMicrosoftSession("customer", "user", "Microsoft", "0".repeat(64), "production"); mocks.getCookie.mockReturnValue({ value: session.cookie });
  const response = await callback(new NextRequest(`https://app.example.test/oauth/bing_ads/callback?code=code&state=${session.state}&environment=sandbox&identity=Google`));
  expect(mocks.verify).toHaveBeenCalledWith(workspace, "production",undefined);
  expect(response.headers.get("location")).toBe("https://app.example.test/dashboard/sources?source=bing_ads&connection=ok&accounts=2");
  expect(mocks.setCookie).toHaveBeenCalledWith(expect.any(String), "", expect.objectContaining({ maxAge: 0 }));
});
it("does not claim a complete connection when discovery fails after token storage", async () => {
  const session = createMicrosoftSession("customer", "user", "Microsoft", "0".repeat(64), "production"); mocks.getCookie.mockReturnValue({ value: session.cookie });
  mocks.verify.mockRejectedValue(new Error("provider failed"));
  const response = await callback(new NextRequest(`https://app.example.test/oauth/bing_ads/callback?code=code&state=${session.state}`));
  expect(mocks.save).toHaveBeenCalledOnce(); expect(response.headers.get("location")).toContain("connection=microsoft_failed");
});
it("rejects a callback for another workspace before exchanging authorization codes", async () => {
  const session = createMicrosoftSession("other", "user", "Microsoft", "0".repeat(64), "production"); mocks.getCookie.mockReturnValue({ value: session.cookie });
  await callback(new NextRequest(`https://app.example.test/oauth/bing_ads/callback?code=code&state=${session.state}`));
  expect(mocks.exchange).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
});
it("ends on the blank page that closes itself when an app opened the tab (return=close), whatever the outcome", async () => {
  const begun = await start(new NextRequest("https://app.example.test/oauth/bing_ads/start?return=close"));
  expect(begun.cookies.get("gma_microsoft_return")?.value).toBe("close");
  const session = createMicrosoftSession("customer", "user", "Microsoft", "0".repeat(64), "production");
  mocks.getCookie.mockImplementation((name: string) => ({ value: name === "gma_microsoft_return" ? "close" : session.cookie }));
  const done = await callback(new NextRequest(`https://app.example.test/oauth/bing_ads/callback?code=code&state=${session.state}`));
  expect(done.headers.get("location")).toBe("https://app.example.test/oauth/done?connection=ok&platform=bing_ads&accounts=2");
  expect(mocks.setCookie).toHaveBeenCalledWith("gma_microsoft_return", "", expect.objectContaining({ maxAge: 0 }));
  mocks.verify.mockRejectedValue(new Error("provider failed"));
  const failed = await callback(new NextRequest(`https://app.example.test/oauth/bing_ads/callback?code=code&state=${session.state}`));
  expect(new URL(failed.headers.get("location")!).pathname).toBe("/oauth/done");
  expect(failed.headers.get("location")).toContain("connection=failed");
  expect((await start(new NextRequest("https://app.example.test/oauth/bing_ads/start"))).cookies.get("gma_microsoft_return")).toBeUndefined();
});
