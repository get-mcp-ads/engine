import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FigmaError } from "@get-mcp-ads/db/figma";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), workspace: vi.fn(), origin: vi.fn(), credentials: vi.fn(), sql: vi.fn(), event: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/data-api", () => ({ sameOrigin: mocks.origin, dataSql: mocks.sql }));
vi.mock("@/lib/launcher/source-credentials", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/launcher/source-credentials")>(),
  sourceCredentials: mocks.credentials,
}));
import { POST } from "./route";

const workspaceId = crypto.randomUUID(), connectionId = crypto.randomUUID();
const request = () => new Request("https://app.example.test/api/launcher-sources/figma/picker", {
  method: "POST", body: JSON.stringify({ action: "list", workspaceId, connectionId, location: "https://www.figma.com/design/FigmaFile/QA" }),
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-20T12:00:00.000Z"));
  mocks.auth.mockResolvedValue({ userId: "fixture-user" });
  mocks.workspace.mockResolvedValue({ orgId: crypto.randomUUID(), workspaceId, permission: "write", plan: "enterprise" });
  mocks.origin.mockReturnValue(true);
  mocks.credentials.mockResolvedValue({ access_token: "PRIVATE_TOKEN" });
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("carries a real adapter 429 through the picker as safe structured metadata and Retry-After", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response("PRIVATE_BODY", { status: 429, headers: {
    "retry-after": "392719", "x-figma-upgrade-link": "https://untrusted.example/upgrade?token=PRIVATE_TOKEN",
  } }));
  const response = await POST(request());
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("392719");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const value = await response.json();
  expect(value).toEqual({
    error: "Figma is temporarily unavailable. Retry this saved selection later.",
    code: "SOURCE_RETRY", retryAfterSeconds: 392719,
    retryAt: new Date(Date.now() + 392719000).toISOString(),
  });
  expect(JSON.stringify(value)).not.toMatch(/PRIVATE|upgrade|untrusted/);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(mocks.sql).not.toHaveBeenCalled();
});

it.each([500, 503])("preserves the adapter's normal 30-second wait for HTTP %i", async status => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status }));
  const response = await POST(request());
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("30");
  expect(await response.json()).toMatchObject({ code: "SOURCE_RETRY", retryAfterSeconds: 30, retryAt: new Date(Date.now() + 30000).toISOString() });
});

it("keeps non-retry errors retryable by the user without inventing a deadline", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 403 }));
  const response = await POST(request());
  expect(response.status).toBe(403);
  expect(response.headers.has("retry-after")).toBe(false);
  const value = await response.json();
  expect(value.code).toBe("SOURCE_ACCESS");
  expect(value).not.toHaveProperty("retryAt");
});

it("does not trust foreign error codes, retry metadata or upgrade URLs", async () => {
  mocks.credentials.mockRejectedValueOnce({ code: "SOURCE_RETRY", retryAfterSeconds: 392719, message: "PRIVATE", upgradeUrl: "https://untrusted.example" });
  const response = await POST(request());
  expect(response.status).toBe(400);
  expect(response.headers.has("retry-after")).toBe(false);
  expect(await response.json()).toEqual({ error: "Figma could not complete this selection. Please retry." });
  mocks.credentials.mockRejectedValueOnce(new FigmaError("FOREIGN_CODE", "Fixed message", 400, 392719));
  expect(await (await POST(request())).json()).toEqual({ error: "Fixed message" });
  expect(fetch).not.toHaveBeenCalled();
});

it("retains sign-in and same-origin guards before contacting Figma", async () => {
  mocks.auth.mockResolvedValueOnce({ userId: null });
  expect((await POST(request())).status).toBe(401);
  mocks.origin.mockReturnValueOnce(false);
  expect((await POST(request())).status).toBe(403);
  expect(mocks.credentials).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
