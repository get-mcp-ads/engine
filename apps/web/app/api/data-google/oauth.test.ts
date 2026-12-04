import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@get-mcp-ads/db/audit", () => ({recordAudit:vi.fn(async()=>"audit-id")}));
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  workspace: vi.fn(),
  sql: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  sameOrigin: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mocks.get, set: mocks.set }),
}));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/data-api", () => ({
  dataSql: mocks.sql,
  sameOrigin: mocks.sameOrigin,
}));
import { POST } from "./start/route";
import { GET } from "./callback/route";
import { decryptToken } from "@get-mcp-ads/db/crypto";

describe("Google destination authorization", () => {
  const orgId = crypto.randomUUID(),
    userId = crypto.randomUUID(),
    encryptionKey = "11".repeat(32);
  const request = (query: string) =>
    new Request("https://app.example.test/api/data-google/callback?" + query);
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ userId: "clerk-test" });
    mocks.workspace.mockResolvedValue({ orgId, userId, role: "owner",permission:"write",workspaceId:"11111111-1111-4111-8111-111111111111" });
    mocks.sameOrigin.mockReturnValue(true);
    mocks.sql.mockResolvedValue([]);
    mocks.get.mockReturnValue({ value: "valid-state" });
    vi.stubEnv("APP_BASE_URL", "https://app.example.test");
    vi.stubEnv("DATA_GOOGLE_CLIENT_ID", "test-client");
    vi.stubEnv("DATA_GOOGLE_CLIENT_SECRET", "test-secret");
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", encryptionKey);
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it("uses a single-use state, PKCE, a scoped HTTP-only cookie and offline access", async () => {
    const form = new FormData();
    form.set("kind", "sheets");
    const response = await POST(
      new Request("https://app.example.test/api/data-google/start", {
        method: "POST",
        body: form,
      }),
    );
    const url = new URL(response.headers.get("location")!);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/drive.file",
    );
    expect(mocks.set).toHaveBeenCalledWith(
      "gma_data_oauth",
      url.searchParams.get("state"),
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        maxAge: 600,
        path: "/api/data-google",
      }),
    );
    expect(mocks.sql.mock.calls[0][1]).not.toBe(url.searchParams.get("state"));
  });
  it("rejects cross-origin starts and members before creating OAuth state", async () => {
    mocks.sameOrigin.mockReturnValue(false);
    expect(
      (
        await POST(
          new Request("https://app.example.test/api/data-google/start", {
            method: "POST",
          }),
        )
      ).status,
    ).toBe(403);
    expect(mocks.sql).not.toHaveBeenCalled();
    mocks.sameOrigin.mockReturnValue(true);
    mocks.workspace.mockResolvedValue({ orgId, userId, role: "member",permission:"read",workspaceId:"11111111-1111-4111-8111-111111111111" });
    expect(
      (
        await POST(
          new Request("https://app.example.test/api/data-google/start", {
            method: "POST",
          }),
        )
      ).status,
    ).toBe(403);
  });
  it("rejects mismatched cookies and replayed state before exchanging the code", async () => {
    expect(
      (await GET(request("state=forged&code=code"))).headers.get("location"),
    ).toContain("invalid-state");
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.sql).not.toHaveBeenCalled();
    expect(
      (await GET(request("state=valid-state&code=code"))).headers.get(
        "location",
      ),
    ).toContain("cancelled");
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.sql.mock.calls[0][0].join(" ")).toContain(
      "DELETE FROM data_oauth_states",
    );
    expect(mocks.sql.mock.calls[0]).toContain(orgId);
    expect(mocks.sql.mock.calls[0]).toContain(userId);
  });
  it("stores only encrypted offline credentials after all requested scopes were granted", async () => {
    mocks.sql
      .mockResolvedValueOnce([
        {
          verifier: "verifier",
          scopes: ["https://www.googleapis.com/auth/drive.file"],
        },
      ])
      .mockResolvedValueOnce([{ id: "connection" }])
      .mockResolvedValue([]);
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        access_token: "access",
        refresh_token: "refresh",
        scope: "https://www.googleapis.com/auth/drive.file",
        expires_in: 3600,
      }),
    ).mockResolvedValueOnce(Response.json({
      user: { displayName: "Google account owner", emailAddress: "owner@example.com" },
    }));
    const response = await GET(request("state=valid-state&code=code"));
    expect(response.headers.get("location")).toBe("https://app.example.test/dashboard/exports?google=connected");
    expect(mocks.sql.mock.calls[1][3]).toBe("Google account owner (owner@example.com)");
    const saved = mocks.sql.mock.calls[1][5];
    expect(saved).not.toContain("refresh");
    expect(JSON.parse(decryptToken(saved, encryptionKey)).refresh_token).toBe(
      "refresh",
    );
    expect(mocks.set).toHaveBeenCalledWith(
      "gma_data_oauth",
      "",
      expect.objectContaining({ path: "/api/data-google", maxAge: 0 }),
    );
  });
  it("preserves successful consent when Google identity is temporarily unavailable", async () => {
    mocks.sql.mockResolvedValueOnce([{
      verifier: "verifier", scopes: ["https://www.googleapis.com/auth/drive.file"],
    }]).mockResolvedValueOnce([{ id: "connection" }]).mockResolvedValue([]);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      access_token: "access", refresh_token: "refresh",
      scope: "https://www.googleapis.com/auth/drive.file",
    })).mockResolvedValueOnce(new Response(null, { status: 503 }));
    const response = await GET(request("state=valid-state&code=code"));
    expect(response.headers.get("location")).toContain("google=connected");
    expect(mocks.sql.mock.calls[1][3]).toBe("Google account (identity unavailable)");
  });
  it("refuses partial consent without storing a connection", async () => {
    mocks.sql.mockResolvedValueOnce([
      {
        verifier: "verifier",
        scopes: ["https://www.googleapis.com/auth/bigquery"],
      },
    ]);
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        access_token: "access",
        refresh_token: "refresh",
        scope: "other",
      }),
    );
    expect(
      (await GET(request("state=valid-state&code=code"))).headers.get(
        "location",
      ),
    ).toContain("permissions-required");
    expect(mocks.sql).toHaveBeenCalledTimes(1);
  });
});
