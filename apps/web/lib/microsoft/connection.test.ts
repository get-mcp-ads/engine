import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encryptToken } from "@get-mcp-ads/db/crypto";
const mocks = vi.hoisted(() => ({ store:vi.fn(), row: {} as Record<string, unknown>, set: vi.fn(), where: vi.fn(), returning: vi.fn(), refresh: vi.fn(), client: vi.fn(), accounts: vi.fn() }));
vi.mock("../workspace-db",()=>({workspaceSql:mocks.store}));
vi.mock("@/lib/db", () => ({ db: () => ({
  select: () => ({ from: () => ({ where: () => Object.assign(Promise.resolve([mocks.row]),{ limit: async () => [mocks.row] }) }) }),
  update: () => ({ set: (value: unknown) => { mocks.set(value); return { where: (condition: unknown) => { mocks.where(condition); return { returning: mocks.returning }; } }; } }),
}) }));
vi.mock("../../../mcp/src/sources/bing_ads/client", () => ({ BingClient: class { constructor(config: unknown) { mocks.client(config); } accounts = mocks.accounts; } }));
vi.mock("../../../mcp/src/sources/bing_ads/oauth", () => ({ refreshBingToken: mocks.refresh }));
import { saveMicrosoftConnection, verifyMicrosoftConnection, verifyMicrosoftSelectedConnection } from "./connection";
import type { Workspace } from "../workspace";
const workspace = { orgId: "org", role: "owner" } as Workspace;
const tokens = { accessToken: "new-access", refreshToken: "new-refresh", expiresIn: 3600, scope: "msads.manage" };
beforeEach(() => {
  vi.stubEnv("ADS_BING_ALLOWED_ORG_IDS", "org"); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "0".repeat(64));
  vi.stubEnv("ADS_BING_CLIENT_ID", "client"); vi.stubEnv("ADS_BING_CLIENT_SECRET", "secret"); vi.stubEnv("ADS_BING_DEVELOPER_TOKEN", "production-token");
  mocks.row = { id: "connection", status:"active", encryptedAccessToken: "old-encrypted-access", encryptedRefreshToken: encryptToken("refresh", "0".repeat(64)), metadata: { environment: "production", identityProvider: "Microsoft", privatePreview: true }, updatedAt: new Date() };
  mocks.returning.mockResolvedValue([{ id: "connection" }]); mocks.store.mockResolvedValue([{id:"new-connection"}]);
  mocks.refresh.mockResolvedValue(tokens); mocks.accounts.mockResolvedValue([{ id: "1", customerId: "2", name: "Owned" }]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("adds a separate Microsoft authorization unless a reconnect target is explicit",async()=>{
  await expect(saveMicrosoftConnection(workspace,"Microsoft",tokens,"production")).resolves.toBe("new-connection");
  expect(mocks.store.mock.calls[0][2]).toBeNull();
  expect(mocks.store.mock.calls[1][0].join("?")).toContain("SET created_by=?::uuid");
  mocks.store.mockClear();
  await saveMicrosoftConnection(workspace,"Microsoft",tokens,"production","connection");
  expect(mocks.store).toHaveBeenCalledTimes(1);
  expect(mocks.store.mock.calls[0][2]).toBe("connection");
  expect(mocks.set).not.toHaveBeenCalled();
});
it("does not save a replacement when provider discovery fails",async()=>{
  mocks.accounts.mockRejectedValueOnce(new Error("provider unavailable"));
  await expect(saveMicrosoftConnection(workspace,"Microsoft",tokens,"production","connection")).rejects.toThrow("provider unavailable");
  expect(mocks.store).not.toHaveBeenCalled();
});
it("does not let sandbox QA refresh a production connection", async () => {
  await expect(verifyMicrosoftConnection(workspace)).rejects.toThrow("reconnect_required");
  expect(mocks.refresh).not.toHaveBeenCalled(); expect(mocks.client).not.toHaveBeenCalled();
});
it("renews production credentials before reading explicitly production accounts", async () => {
  await expect(verifyMicrosoftConnection(workspace, "production")).resolves.toEqual([{ id: "1", customerId: "2", name: "Owned" }]);
  expect(mocks.client).toHaveBeenCalledWith(expect.objectContaining({ environment: "production", identityProvider: "Microsoft", developerToken: "production-token" }));
  expect(mocks.set.mock.invocationCallOrder[0]).toBeLessThan(mocks.client.mock.invocationCallOrder[0]);
  for (const [update] of mocks.set.mock.calls) { expect(update).not.toHaveProperty("accountIds"); expect(update).not.toHaveProperty("status"); }
});

it("selects production accounts using their stored environment without an operator allowlist", async () => {
  vi.stubEnv("ADS_BING_ALLOWED_ORG_IDS", ""); vi.stubEnv("ADS_BING_MCP_ENABLED", "true");
  await expect(verifyMicrosoftSelectedConnection(workspace)).resolves.toEqual([{ id: "1", customerId: "2", name: "Owned" }]);
  expect(mocks.client).toHaveBeenCalledWith(expect.objectContaining({ environment: "production" }));
  expect(mocks.set).toHaveBeenLastCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ available: [{ id: "1", label: "Owned", name: "Owned", customerId: "2" }] }) }));
});
it("cannot refresh sandbox credentials outside the operator allowlist when production is open", async () => {
  vi.stubEnv("ADS_BING_ALLOWED_ORG_IDS", ""); vi.stubEnv("ADS_BING_MCP_ENABLED", "true");
  mocks.row.metadata = { environment: "sandbox", identityProvider: "Google", privatePreview: true };
  await expect(verifyMicrosoftSelectedConnection(workspace)).resolves.toEqual([]);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
