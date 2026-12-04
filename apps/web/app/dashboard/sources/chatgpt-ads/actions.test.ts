import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ protect: vi.fn(), workspace: vi.fn(), can: vi.fn(), target: vi.fn(), save: vi.fn(), audit: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: mocks.protect } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/permissions", () => ({ can: mocks.can }));
vi.mock("@/lib/oauth/connection-intent", () => ({ validateConnectionTarget: mocks.target }));
vi.mock("@/lib/connections", () => ({ saveConnection: mocks.save }));
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: mocks.audit }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: vi.fn() }));
vi.mock("@/lib/chatgpt-plugin", () => ({ pluginReturn: () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
import { connectOpenAIAds } from "./actions";
import { SOURCES } from "@/lib/site";
import { connectionHref } from "@/lib/platforms";
const account = { id: "adacct_synthetic", name: "Synthetic", currency_code: "EUR", timezone: "Europe/Paris" };
function setup() {
  vi.stubEnv("ADS_OPENAI_ENABLED", "true"); mocks.can.mockReturnValue(true); mocks.target.mockResolvedValue(undefined);
  mocks.workspace.mockResolvedValue({ orgId: "org", workspaceId: "workspace", userId: "user", role: "owner" });
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(account))); vi.stubGlobal("fetch", fetcher);
  const form = new FormData(); form.set("token", "synthetic-private-key"); form.set("adAccountId", "adacct_untrusted");
  return { form, fetcher };
}
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("authenticates and checks role before provider calls or saving", async () => {
  const { form, fetcher } = setup(); mocks.can.mockReturnValue(false);
  expect(await connectOpenAIAds(null, form)).toMatchObject({ error: expect.any(String) });
  expect(mocks.protect).toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
});
it("requires authentication before resolving the workspace or checking a key", async () => {
  const { form, fetcher } = setup(); mocks.protect.mockRejectedValue(new Error("UNAUTHENTICATED"));
  await expect(connectOpenAIAds(null, form)).rejects.toThrow("UNAUTHENTICATED");
  expect(mocks.workspace).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
});
it("gates direct connection attempts when the deployment is disabled", async () => {
  const { form, fetcher } = setup(); vi.stubEnv("ADS_OPENAI_ENABLED", "false");
  expect(await connectOpenAIAds(null, form)).toMatchObject({ error: expect.stringContaining("not enabled") }); expect(fetcher).not.toHaveBeenCalled();
});
it("refuses a foreign reconnect target before sending the key", async () => {
  const { form, fetcher } = setup(); mocks.target.mockRejectedValue(new Error("foreign connection"));
  expect(await connectOpenAIAds(null, form)).toMatchObject({ error: expect.any(String) }); expect(fetcher).not.toHaveBeenCalled();
});
it.each(["", "two words", "key\nwithnewline", "x".repeat(4097)])("refuses malformed pasted credentials before checking or saving them", async token => {
  const { form, fetcher } = setup(); form.set("token", token);
  expect(await connectOpenAIAds(null, form)).toMatchObject({ error: expect.stringContaining("Paste an Ads Management API key") });
  expect(mocks.target).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
});
it("takes account identity from one provider GET and opens explicit account selection", async () => {
  const { form, fetcher } = setup(); await connectOpenAIAds(null, form);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][0]).toBe("https://api.ads.openai.com/v1/ad_account");
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", redirect: "manual" });
  expect(mocks.save.mock.calls[0][2]).toMatchObject({ accessToken: "synthetic-private-key", raw: { openaiAdAccountId: "adacct_synthetic", currency: "EUR", timezone: "Europe/Paris" } });
  expect(mocks.save.mock.calls[0][3][0].id).toBe("adacct_synthetic");
  expect(mocks.redirect).toHaveBeenCalledWith("/dashboard/sources?source=openai_ads");
  expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("synthetic-private-key");
});
it("redacts an unexpected key echo in a diagnostic header and never persists a failed response", async () => {
  const { form, fetcher } = setup();
  fetcher.mockResolvedValue(new Response(JSON.stringify({ detail: "synthetic-private-key" }), { status: 401, headers: { "x-request-id": "synthetic-private-key" } }));
  const result = await connectOpenAIAds(null, form);
  expect(result?.error).toContain("rejected this Ads Management key");
  expect(result?.error).not.toContain("synthetic-private-key");
  expect(mocks.save).not.toHaveBeenCalled(); expect(mocks.audit).not.toHaveBeenCalled();
});
it("does not persist or retry a Cloudflare refusal and returns only safe diagnostics", async () => {
  const { form, fetcher } = setup(); fetcher.mockResolvedValue(new Response(JSON.stringify({ error_code: 1010, detail: "synthetic-private-key" }), { status: 403, headers: { "cf-ray": "synthetic-CDG" } }));
  const result = await connectOpenAIAds(null, form);
  expect(result?.error).toContain("Cloudflare"); expect(result?.error).toContain("synthetic-CDG"); expect(result?.error).not.toContain("synthetic-private-key");
  expect(fetcher).toHaveBeenCalledOnce(); expect(mocks.save).not.toHaveBeenCalled();
});
it("exposes the published source with the credential form route", () => {
  expect(SOURCES.find(s => s.id === "openai_ads")?.writes).toContain("paused");
  expect(connectionHref("openai_ads", { connectionId: "connection" })).toBe("/dashboard/sources/chatgpt-ads?connection=connection");
});
