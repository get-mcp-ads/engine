import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encryptToken } from "@get-mcp-ads/db/crypto";

const mocks = vi.hoisted(() => ({ workspace: vi.fn(), disconnect: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ workspaceFor: mocks.workspace }));
vi.mock("@/lib/disconnect-source", () => ({ disconnectSource: mocks.disconnect }));
import { POST } from "./route";

const KEY = "c".repeat(64);
const org = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";
const login = "33333333-3333-4333-8333-333333333333";
const call = (claim: Record<string, unknown>) => POST(new Request("https://app.example.test/api/internal/plugin/sources", {
  method: "POST", body: JSON.stringify({ token: encryptToken(JSON.stringify({ v: 1, purpose: "disconnect-source", orgId: org, userId: user, platform: "google_ads", exp: Date.now() + 60_000, ...claim }), KEY) }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", KEY);
  mocks.workspace.mockResolvedValue({ orgId: org, userId: user, role: "admin", plan: "team" });
});
afterEach(() => { vi.unstubAllEnvs(); });

it("runs the dashboard's Disconnect for the login named, and says what went", async () => {
  mocks.disconnect.mockResolvedValue([{ connectionId: login, accounts: 2 }]);
  const response = await call({ connectionId: login });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, removed: [{ connectionId: login, accounts: 2 }] });
  expect(mocks.workspace).toHaveBeenCalledWith(user, null, org, undefined, "", true);
  expect(mocks.disconnect).toHaveBeenCalledWith(expect.objectContaining({ orgId: org, userId: user }), "google_ads", login, undefined);
});

it("removes every login of the platform when none is named", async () => {
  mocks.disconnect.mockResolvedValue([]);
  await call({});
  expect(mocks.disconnect).toHaveBeenCalledWith(expect.anything(), "google_ads", undefined, undefined);
});

it("refuses a Member without a workspace, someone who left, and a claim sealed for another purpose, before removing anything", async () => {
  mocks.workspace.mockResolvedValueOnce({ orgId: org, userId: user, role: "member", plan: "team" });
  const member = await call({ connectionId: login });
  expect(member.status).toBe(403);
  expect(await member.json()).toEqual({ ok: false, error: "Your role cannot disconnect a source in this workspace." });
  mocks.workspace.mockResolvedValueOnce(null);
  expect((await call({})).status).toBe(403);
  expect((await call({ purpose: "select-accounts" })).status).toBe(401);
  expect((await call({ exp: Date.now() + 10 * 60_000 })).status).toBe(401);
  expect(mocks.disconnect).not.toHaveBeenCalled();
});

it("lets a Member remove only a login they connected", async () => {
  const workspaceId = "33333333-3333-4333-8333-333333333333";
  mocks.workspace.mockResolvedValue({ orgId: org, userId: user, workspaceId, role: "member", plan: "team" });
  mocks.disconnect.mockResolvedValueOnce([{ connectionId: login, accounts: 1 }]);
  const own = await call({ connectionId: login });
  expect(own.status).toBe(200);
  expect(mocks.disconnect).toHaveBeenLastCalledWith(expect.objectContaining({ userId: user }), "google_ads", login, user);
  mocks.disconnect.mockResolvedValueOnce([]);
  const other = await call({ connectionId: login });
  expect(other.status).toBe(403);
  expect(await other.json()).toEqual({ ok: false, error: "Only the person who connected this login, an owner or an admin can disconnect it." });
});
