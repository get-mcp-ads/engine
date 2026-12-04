import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ grant: vi.fn() }));
vi.mock("@get-mcp-ads/db/linkedin-tokens", () => ({ linkedinConnection: mocks.grant }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: vi.fn() }));
import { POST } from "./route";
const key = "af".repeat(32), orgId = "10000000-0000-4000-8000-000000000001", connectionId = "20000000-0000-4000-8000-000000000001";
const request = (input: unknown = { orgId, connectionId }, age = 0, tamper = false) => {
  const timestamp = String(Date.now() - age), body = JSON.stringify(input);
  const signature = createHmac("sha256", Buffer.from(key, "hex")).update(`linkedin-token-refresh:v1:${timestamp}:${body}`).digest("hex");
  return new Request("https://app.example.test/api/internal/linkedin-token", { method: "POST", headers: { "x-gma-timestamp": timestamp, "x-gma-signature": signature }, body: tamper ? body.replace(orgId, connectionId) : body });
};
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("TOKEN_ENCRYPTION_KEY", key); vi.stubEnv("ADS_LINKEDIN_CLIENT_ID", "client"); vi.stubEnv("ADS_LINKEDIN_CLIENT_SECRET", "secret"); });
afterEach(() => vi.unstubAllEnvs());
it("refuses unsigned, tampered and expired requests without touching a tenant", async () => {
  for (const req of [new Request("https://app.example.test/api/internal/linkedin-token", { method: "POST" }), request(undefined, 61_000), request(undefined, 0, true)]) expect((await POST(req)).status).toBe(401);
  expect(mocks.grant).not.toHaveBeenCalled();
});
it("binds renewal to the signed tenant and connection and never returns plaintext credentials", async () => {
  mocks.grant.mockResolvedValue({ accessToken: "private-access-token", allowedAccountIds: ["1"], scope: "r_ads,rw_ads" });
  const response = await POST(request()), text = await response.text();
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
  expect(mocks.grant).toHaveBeenCalledWith(expect.anything(), orgId, expect.objectContaining({ connectionId, clientId: "client", clientSecret: "secret" }));
  expect(JSON.parse(text)).toMatchObject({ encryptedAccessToken: expect.any(String), allowedAccountIds: ["1"] });
  expect(text).not.toContain("private-access-token"); expect(text).not.toContain("secret");
});
it("rejects extra fields or invalid IDs before renewal", async () => {
  expect((await POST(request({ orgId, connectionId, scope: "rw_ads" }))).status).toBe(400);
  expect((await POST(request({ orgId: "foreign", connectionId }))).status).toBe(400);
  expect(mocks.grant).not.toHaveBeenCalled();
});
it("keeps failed renewal responses generic and distinguishes concurrent renewal", async () => {
  mocks.grant.mockRejectedValueOnce(new Error("private-token secret"));
  const denied = await POST(request()); expect(denied.status).toBe(403); expect(await denied.text()).not.toContain("private-token");
  mocks.grant.mockRejectedValueOnce(new Error("LinkedIn authorization is being renewed."));
  expect((await POST(request())).status).toBe(409);
});
