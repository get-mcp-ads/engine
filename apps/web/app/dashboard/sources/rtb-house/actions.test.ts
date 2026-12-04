import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: vi.fn(async () => "audit-id") }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: vi.fn() }));
const mocks = vi.hoisted(() => ({ protect: vi.fn(), workspace: vi.fn(), save: vi.fn(), redirect: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: mocks.protect } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/connections", () => ({ saveConnection: mocks.save }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { connectRtbHouse } from "./actions";
import { encodeRtbBasicCredentials } from "@get-mcp-ads/db/rtbhouse";

const token = "a".repeat(43);
const form = (value = token) => { const data = new FormData(); data.set("token", value); return data; };
const login = (email = "client@example.com", password = " secret:ñ " ) => { const data = new FormData(); data.set("email", email); data.set("password", password); return data; };
beforeEach(() => { vi.clearAllMocks(); mocks.workspace.mockResolvedValue({ orgId: "org-a", role: "owner" }); mocks.redirect.mockImplementation(() => { throw new Error("REDIRECT"); }); });
afterEach(() => vi.unstubAllGlobals());

describe("RTB House connection action", () => {
  it("connects with email/password, preserving the password, without token maintenance endpoints", async () => {
    const fetcher = vi.fn(async () => Response.json({ status: "ok", data: [{ hash: "advA", name: "Advertiser A", status: "ACTIVE" }] }));
    vi.stubGlobal("fetch", fetcher);
    await expect(connectRtbHouse(null, login(" client@example.com "))).rejects.toThrow("REDIRECT");
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(new URL("https://api.panel.rtbhouse.com/v5/advertisers"), expect.objectContaining({
      method: "GET", headers: expect.objectContaining({ Authorization: `Basic ${Buffer.from("client@example.com: secret:ñ ").toString("base64")}` }),
    }));
    expect(mocks.save).toHaveBeenCalledWith("org-a", "rtb_house", { accessToken: encodeRtbBasicCredentials("client@example.com", " secret:ñ "), refreshToken: null, expiresIn: null, scope: null, raw: {} }, expect.any(Array), undefined, undefined, expect.objectContaining({ scoped: false }));
    expect(mocks.redirect).toHaveBeenCalledWith("/dashboard/sources?source=rtb_house");
  });
  it.each([["invalid", "pass"], ["bad:name@example.com", "pass"], ["client@example.com", ""]])("rejects incomplete or invalid login before HTTP", async (email, password) => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await connectRtbHouse(null, login(email, password))).toHaveProperty("error");
    expect(fetcher).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each([401, 403, 500])("keeps credentials out of errors and preserves the previous connection on HTTP %s", async status => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("client@example.com secret-password", { status })));
    const state = await connectRtbHouse(null, login("client@example.com", "secret-password"));
    expect(state).toHaveProperty("error");
    expect(JSON.stringify(state)).not.toMatch(/client@example.com|secret-password/);
    if (status === 401) expect(state?.error).toContain("two-factor authentication");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("does not return database payloads containing credentials", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "ok", data: [{ hash: "advA", name: "A" }] })));
    mocks.save.mockRejectedValueOnce(new Error("client@example.com secret-password"));
    expect(await connectRtbHouse(null, login())).toEqual({ error: "Connection could not be saved. Try again." });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
  it("requires a workspace before a member contacts RTB House", async () => {
    mocks.workspace.mockResolvedValue({ orgId: "org-a", role: "member" });
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await connectRtbHouse(null, form())).toMatchObject({ error: "Your role cannot connect a source in this workspace." });
    expect(mocks.protect).toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("rejects malformed tokens without a request", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await connectRtbHouse(null, form("invalid"))).toHaveProperty("error"); expect(fetcher).not.toHaveBeenCalled();
  });
  it("discovers accounts, saves only safe metadata and opens account selection", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => Response.json({ status: "ok", data: url.pathname.endsWith("/tokens/current") ? { expiresAt: new Date(Date.now() + 86_400_000).toISOString() } : [{ hash: "advA", name: "Advertiser A", currency: "EUR", status: "PAUSED" }] })));
    await expect(connectRtbHouse(null, form())).rejects.toThrow("REDIRECT");
    expect(mocks.save).toHaveBeenCalledWith("org-a", "rtb_house", expect.objectContaining({ accessToken: token, refreshToken: null, raw: {}, scope: null }), [{ id: "advA", label: "Advertiser A", currency: "EUR", detail: "EUR · PAUSED" }], undefined, undefined, expect.objectContaining({ scoped: false }));
    expect(mocks.redirect).toHaveBeenCalledWith("/dashboard/sources?source=rtb_house");
  });
  it("keeps the existing connection if no accounts are accessible", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => Response.json({ status: "ok", data: url.pathname.endsWith("/tokens/current") ? { expiresAt: new Date(Date.now() + 86_400_000).toISOString() } : [] })));
    expect(await connectRtbHouse(null, form())).toMatchObject({ error: expect.stringContaining("no advertiser") }); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("does not disclose raw provider errors or the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(token, { status: 401 })));
    const state = await connectRtbHouse(null, form());
    expect(state?.error).toContain("invalid, expired or revoked"); expect(JSON.stringify(state)).not.toContain(token); expect(mocks.save).not.toHaveBeenCalled();
  });
});
