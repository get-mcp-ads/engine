import { afterEach, describe, expect, it, vi } from "vitest";
import { AdjustError } from "@get-mcp-ads/db/adjust";

const mocks = vi.hoisted(() => ({ protect: vi.fn(), workspace: vi.fn(), can: vi.fn(), target: vi.fn(), apps: vi.fn(), save: vi.fn(), audit: vi.fn(), event: vi.fn(), redirect: vi.fn(), sql: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: mocks.protect } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/permissions", () => ({ can: mocks.can }));
vi.mock("@/lib/oauth/connection-intent", () => ({ validateConnectionTarget: mocks.target }));
vi.mock("@/lib/platform-accounts", () => ({ listAvailableAccounts: mocks.apps }));
vi.mock("@/lib/connections", () => ({ saveConnection: mocks.save }));
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: mocks.audit }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.sql }));
vi.mock("@/lib/chatgpt-plugin", () => ({ pluginReturn: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
import { connectAdjust } from "./actions";

const setup = () => {
  mocks.workspace.mockResolvedValue({ orgId: "org", workspaceId: "workspace", userId: "user", role: "owner" });
  mocks.can.mockReturnValue(true); mocks.target.mockResolvedValue("connection");
  mocks.sql.mockResolvedValue([{ environment: "sandbox" }]);
  mocks.apps.mockResolvedValue([{ id: "exact-app", label: "App" }]);
  const form = new FormData(); form.set("token", "private-test-token"); form.set("connectionId", "connection");
  return form;
};
afterEach(() => { vi.resetAllMocks(); });
describe("Adjust connection authorization", () => {
  it("requires authorization before any provider read or token persistence", async () => {
    const form = setup(); mocks.can.mockReturnValue(false);
    expect(await connectAdjust(null, form)).toMatchObject({ error: expect.any(String) });
    expect(mocks.protect).toHaveBeenCalled(); expect(mocks.apps).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("rejects a foreign reconnect target before sending credentials to Adjust", async () => {
    const form = setup(); mocks.target.mockRejectedValue(new Error("foreign connection"));
    expect(await connectAdjust(null, form)).toMatchObject({ error: expect.any(String) });
    expect(mocks.apps).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("reconnects with the stored scope, then opens app selection", async () => {
    const form = setup(); await connectAdjust(null, form);
    expect(mocks.apps).toHaveBeenCalledWith("adjust", "private-test-token");
    expect(mocks.save).toHaveBeenCalledWith("org", "adjust", { accessToken: "private-test-token", refreshToken: null, expiresIn: null, scope: null, raw: { environment: "sandbox" } }, [{ id: "exact-app", label: "App" }], "connection", undefined, { userId: "user", scoped: false });
    expect(mocks.redirect).toHaveBeenCalledWith("/dashboard/sources?source=adjust");
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("private-test-token");
  });
  it("ignores submitted environment overrides when reconnecting", async () => {
    const form = setup(); form.set("environment", "production");
    await connectAdjust(null, form);
    expect(mocks.save.mock.calls[0][2].raw.environment).toBe("sandbox");
  });
  it.each([undefined, "sandbox"])("creates production connections without a customer environment choice (%s)", async environment => {
    const form = setup(); form.delete("connectionId"); mocks.target.mockResolvedValue(undefined);
    if (environment) form.set("environment", environment);
    await connectAdjust(null, form);
    expect(mocks.save.mock.calls[0][2].raw.environment).toBe("production");
    expect(mocks.sql).not.toHaveBeenCalled();
  });
  it.each([null, "unknown"])("refuses an invalid stored scope before the provider call (%s)", async environment => {
    const form = setup(); mocks.sql.mockResolvedValue([{ environment }]);
    expect(await connectAdjust(null, form)).toMatchObject({ error: expect.stringContaining("added again") });
    expect(mocks.apps).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("does not persist a rejected token or an empty application inventory", async () => {
    const form = setup(); mocks.apps.mockRejectedValue(new AdjustError(401, "The Adjust API token is invalid or revoked. Reconnect Adjust."));
    expect(await connectAdjust(null, form)).toMatchObject({ error: expect.stringContaining("invalid or revoked") });
    expect(mocks.save).not.toHaveBeenCalled();
    mocks.apps.mockResolvedValue([]); expect(await connectAdjust(null, form)).toMatchObject({ error: expect.stringContaining("No applications") });
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
