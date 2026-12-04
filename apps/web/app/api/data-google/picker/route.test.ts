import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  workspace: vi.fn(),
  origin: vi.fn(),
  sql: vi.fn(),
  token: vi.fn(),
  google: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: m.workspace }));
vi.mock("@/lib/data-api", () => ({
  dataSql: m.sql,
  sameOrigin: m.origin,
  dataAuthorization: async () => "Bearer workspace",
  dataOrigin: () => "https://api.example.test",
}));
vi.mock("@get-mcp-ads/data/google", () => ({
  GOOGLE_SCOPES: { sheets: ["https://www.googleapis.com/auth/drive.file"] },
  googleAccessToken: m.token,
  googleRequest: m.google,
}));
import { POST } from "./route";
const id = crypto.randomUUID(),
  connection_id = crypto.randomUUID();
const request = (body: object) =>
  new Request("https://app.example.test/api/data-google/picker", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id,
      connection_id,
      revision: 1,
      action: "token",
      ...body,
    }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ userId: "user" });
  m.workspace.mockResolvedValue({ orgId: crypto.randomUUID(), role: "owner",permission:"write",workspaceId:"11111111-1111-4111-8111-111111111111" });
  m.origin.mockReturnValue(true);
  m.sql.mockResolvedValue([
    { scopes: ["https://www.googleapis.com/auth/drive.file"] },
  ]);
  m.token.mockResolvedValue("short-lived-test-token");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        export: {
          revision: 1,
          state: "draft",
          config: { name: "Test", target: { type: "existing" } },
        },
      }),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());
describe("Google Picker handoff", () => {
  it("checks sign-in, origin and admin before accessing export or token", async () => {
    m.auth.mockResolvedValue({});
    expect((await POST(request({}))).status).toBe(401);
    m.auth.mockResolvedValue({ userId: "user" });
    m.origin.mockReturnValue(false);
    expect((await POST(request({}))).status).toBe(403);
    m.origin.mockReturnValue(true);
    m.workspace.mockResolvedValue({ role: "member",permission:"read",workspaceId:"11111111-1111-4111-8111-111111111111" });
    expect((await POST(request({}))).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    expect(m.token).not.toHaveBeenCalled();
  });
  it("rejects stale export revisions and broad Google Cloud grants before issuing a browser token", async () => {
    expect((await POST(request({ revision: 2 }))).status).toBe(409);
    m.sql.mockResolvedValue([
      {
        scopes: [
          "https://www.googleapis.com/auth/drive.file",
          "https://www.googleapis.com/auth/bigquery",
        ],
      },
    ]);
    expect((await POST(request({}))).status).toBe(403);
    expect(m.token).not.toHaveBeenCalled();
  });
  it("issues only a file-scoped access token with no-store headers", async () => {
    const r = await POST(request({}));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(await r.json()).toEqual({ accessToken: "short-lived-test-token" });
  });
  it("validates the selected file and edit access on the server", async () => {
    m.google.mockResolvedValue({
      mimeType: "application/vnd.google-apps.spreadsheet",
      capabilities: { canEdit: false },
    });
    const r = await POST(
      request({ action: "select", file_id: "test_spreadsheet_123" }),
    );
    expect(r.status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
