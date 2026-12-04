import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encryptToken } from "@get-mcp-ads/db/crypto";
const mocks = vi.hoisted(() => ({ row: {} as Record<string, unknown>, set: vi.fn(), refresh: vi.fn(), accounts: vi.fn(), persisted: true }));
vi.mock("@/lib/db", () => ({ db: () => ({
  select: () => ({ from: () => ({ where: () => ({ limit: async () => [mocks.row] }) }) }),
  update: () => ({ set: (value: unknown) => { mocks.set(value); return { where: () => ({ returning: async () => mocks.persisted ? [{ id: "connection" }] : [] }) }; } }),
}) }));
vi.mock("./client", () => ({ refreshRedditToken: mocks.refresh, listRedditAccounts: mocks.accounts }));
import { verifyRedditConnection } from "./connection";
import type { Workspace } from "../workspace";
const workspace = { orgId: "org", role: "owner" } as Workspace;
beforeEach(() => {
  vi.stubEnv("ADS_REDDIT_ALLOWED_ORG_IDS", "org"); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "0".repeat(64)); vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "true");
  mocks.row = { id: "connection", status: "active", accountIds: ["a2_owned"], encryptedRefreshToken: encryptToken("refresh", "0".repeat(64)), metadata: { mcpEnabled: true } };
  mocks.refresh.mockResolvedValue({ accessToken: "new-access", refreshToken: "new-refresh", expiresIn: 3600 });
  mocks.accounts.mockResolvedValue([{ id: "a2_owned", label: "Own" }]); mocks.persisted = true;
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("retains an explicitly selected connection on renewal after enablement", async () => {
  await verifyRedditConnection(workspace);
  expect(mocks.set.mock.calls[0][0]).toMatchObject({ status: "active", accountIds: ["a2_owned"] });
});
it("does not activate a private connection or retain exposure when the gate is closed", async () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "false");
  await verifyRedditConnection(workspace);
  expect(mocks.set.mock.calls[0][0]).toMatchObject({ status: "pending", accountIds: [] });
});
it("stops discovery when concurrent token rotation or disconnect prevents persistence", async () => {
  mocks.persisted = false;
  await expect(verifyRedditConnection(workspace)).rejects.toThrow("connection_changed");
  expect(mocks.accounts).not.toHaveBeenCalled();
});

it("makes a previously pending connection selectable after launch without selecting accounts", async () => {
  mocks.row.status = "pending"; mocks.row.accountIds = [];
  await verifyRedditConnection(workspace);
  expect(mocks.set.mock.calls[0][0]).toMatchObject({ status: "active", accountIds: [] });
});
