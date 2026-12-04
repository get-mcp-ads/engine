import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ grant: vi.fn() }));
vi.mock("@get-mcp-ads/db/linkedin-tokens", () => ({ linkedinConnection: mocks.grant }));
import { configFor } from "../src/credentials";
const connection = { id: "connection", platform: "linkedin_ads", account_ids: ["1"], encrypted_access_token: "ciphertext", encrypted_refresh_token: "ciphertext", metadata: null };
afterEach(() => vi.clearAllMocks());
it("never broadens the gateway's workspace selection during renewal", async () => {
  mocks.grant.mockResolvedValue({ accessToken: "fresh", allowedAccountIds: ["1", "2"], scope: "rw_ads" });
  const config = await configFor("linkedin_ads", connection, { TOKEN_ENCRYPTION_KEY: "key" }, {}, "org", vi.fn() as any);
  expect(config).toMatchObject({ accessToken: "fresh", allowedAccountIds: ["1"], jobSigningKey: "key", scope: "rw_ads" });
  expect(mocks.grant).toHaveBeenCalledWith(expect.anything(), "org", expect.objectContaining({ connectionId: "connection", delegate: expect.any(Function) }));
});
it("refuses a LinkedIn connection without tenant or exact connection identity", async () => {
  await expect(configFor("linkedin_ads", connection, { TOKEN_ENCRYPTION_KEY: "key" })).rejects.toThrow("workspace connection");
  await expect(configFor("linkedin_ads", { ...connection, id: undefined }, { TOKEN_ENCRYPTION_KEY: "key" }, {}, "org", vi.fn() as any)).rejects.toThrow("workspace connection");
  expect(mocks.grant).not.toHaveBeenCalled();
});
