import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ protect: vi.fn(), workspace: vi.fn(), target: vi.fn(), discover: vi.fn(), save: vi.fn(), audit: vi.fn(), revalidate: vi.fn(), redirect: vi.fn(), nativeConstructor: vi.fn(), nativeVerify: vi.fn(), nativeClose: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: m.protect } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: m.workspace }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: vi.fn(async () => []) }));
vi.mock("@/lib/oauth/connection-intent", () => ({ validateConnectionTarget: m.target }));
vi.mock("@/lib/platform-accounts", () => ({ listAvailableAccounts: m.discover }));
vi.mock("@/lib/connections", () => ({ saveConnection: m.save }));
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: m.audit }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));
vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("@get-mcp-ads/db/appsflyer-mcp", () => ({ AppsFlyerDashboardClient: class {
  constructor(token: string, options: unknown) { m.nativeConstructor(token, options); }
  verify() { return m.nativeVerify(); }
  close() { return m.nativeClose(); }
} }));
import { connectAppsFlyer } from "./actions";
const form = () => { const f = new FormData(); f.set("token", "synthetic-token"); f.set("connectionId", "reconnect-id"); return f; };
beforeEach(() => {
  m.workspace.mockResolvedValue({ role: "owner", orgId: "org", workspaceId: "workspace", userId: "user" }); m.target.mockResolvedValue("reconnect-id");
  m.discover.mockResolvedValue([{ id: "com.qa.app", label: "QA app", currency: "EUR" }]);
  m.nativeVerify.mockResolvedValue(undefined); m.nativeClose.mockResolvedValue(undefined);
});
afterEach(() => { vi.clearAllMocks(); });
describe("AppsFlyer credential setup", () => {
  it("authenticates and checks the role before discovery", async () => {
    m.workspace.mockResolvedValue({ role: "member" }); expect(await connectAppsFlyer(null, form())).toMatchObject({ error: expect.stringContaining("role") }); expect(m.protect).toHaveBeenCalled(); expect(m.discover).not.toHaveBeenCalled();
  });
  it("validates reconnection ownership before sending the token to AppsFlyer", async () => {
    m.target.mockRejectedValueOnce(new Error("Wrong workspace")); const state = await connectAppsFlyer(null, form()); expect(state?.error).not.toContain("synthetic-token"); expect(m.discover).not.toHaveBeenCalled(); expect(m.save).not.toHaveBeenCalled();
  });
  it("refuses malformed tokens before a provider call", async () => {
    const f = form(); f.set("token", "not a token"); expect(await connectAppsFlyer(null, f)).toHaveProperty("error"); expect(m.discover).not.toHaveBeenCalled();
  });
  it("does not save an inaccessible inventory and records the actionable failure", async () => {
    m.discover.mockResolvedValueOnce([]); expect(await connectAppsFlyer(null, form())).toMatchObject({ error: expect.stringContaining("No applications") }); expect(m.save).not.toHaveBeenCalled();
  });
  it("stores the validated credential through the existing encrypted connection path", async () => {
    await connectAppsFlyer(null, form()); expect(m.save).toHaveBeenCalledWith("org", "appsflyer", { accessToken: "synthetic-token", refreshToken: null, expiresIn: null, scope: null, raw: {} }, [{ id: "com.qa.app", label: "QA app", currency: "EUR" }], "reconnect-id", undefined, { userId: "user", scoped: false });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ platform: "appsflyer", after: { connected: true } })); expect(JSON.stringify(m.audit.mock.calls)).not.toContain("synthetic-token"); expect(m.redirect).toHaveBeenCalledWith("/dashboard/sources?source=appsflyer");
  });
  it("validates a separate native MCP grant after workspace ownership and API discovery", async () => {
    const f = form(); f.set("mcpToken", "synthetic-mcp-token"); await connectAppsFlyer(null, f);
    expect(m.nativeConstructor).toHaveBeenCalledWith("synthetic-mcp-token", { allowedAppIds: ["com.qa.app"] });
    expect(m.nativeVerify).toHaveBeenCalledOnce(); expect(m.nativeClose).toHaveBeenCalledOnce();
    expect(m.save).toHaveBeenCalledWith("org", "appsflyer", expect.objectContaining({ raw: { appsflyerMcpToken: "synthetic-mcp-token" } }), expect.any(Array), "reconnect-id", undefined, { userId: "user", scoped: false });
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain("synthetic-mcp-token");
  });
  it("rejects the reporting token reused as MCP and prevents native auth for a foreign reconnect target", async () => {
    const f = form(); f.set("mcpToken", "synthetic-token"); expect(await connectAppsFlyer(null, f)).toHaveProperty("error");
    expect(m.discover).not.toHaveBeenCalled(); expect(m.nativeConstructor).not.toHaveBeenCalled();
    f.set("mcpToken", "synthetic-mcp-token"); m.target.mockRejectedValueOnce(new Error("Wrong workspace")); await connectAppsFlyer(null, f);
    expect(m.nativeConstructor).not.toHaveBeenCalled(); expect(m.save).not.toHaveBeenCalled();
  });
  it("does not save either grant after a rejected native MCP authentication", async () => {
    const f = form(); f.set("mcpToken", "synthetic-mcp-token"); m.nativeVerify.mockRejectedValueOnce(new Error("synthetic-mcp-token"));
    expect((await connectAppsFlyer(null, f))?.error).not.toContain("synthetic-mcp-token"); expect(m.nativeClose).toHaveBeenCalledOnce(); expect(m.save).not.toHaveBeenCalled();
  });
});
