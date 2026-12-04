import { afterEach, expect, it, vi } from "vitest";
import { decryptToken } from "@get-mcp-ads/db/crypto";
const capture = vi.hoisted(() => ({ save: vi.fn(async (...args: unknown[]) => ((args[0] as TemplateStringsArray).join("?").includes("ad_save_connection") ? [{ id: "saved" }] : [])) }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: capture.save }));
const savedValue = () => {
  const [, , , connectionId, encryptedAccessToken, encryptedRefreshToken, metadata, status] =
    capture.save.mock.calls.at(-1)! as unknown as [unknown, unknown, unknown, string | null, string, string, string, string];
  return { connectionId, encryptedAccessToken, encryptedRefreshToken, metadata: JSON.parse(metadata), status };
};
import { saveConnection } from "@/lib/connections";
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

it("encrypts Reddit tokens, keeps the connection pending and never exposes account IDs to MCP", async () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "false");
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "ab".repeat(32));
  await saveConnection("own", "reddit_ads", {
    accessToken: "access-secret", refreshToken: "refresh-secret", expiresIn: 3600,
    scope: "adsread adsedit", raw: { access_token: "access-secret", refresh_token: "refresh-secret" },
  }, [{ id: "a2_1", label: "Own account" }]);
  const value = savedValue();
  expect(value.status).toBe("pending"); expect(value.connectionId).toBeNull();
  expect(decryptToken(value.encryptedAccessToken, "ab".repeat(32))).toBe("access-secret");
  expect(decryptToken(value.encryptedRefreshToken, "ab".repeat(32))).toBe("refresh-secret");
  expect(JSON.stringify(value)).not.toContain("access-secret");
  expect(JSON.stringify(value)).not.toContain("refresh-secret");
  expect(value.metadata.available).toEqual([{ id: "a2_1", label: "Own account" }]);
});

it("refuses storage when the encryption key is absent", async () => {
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "");
  await expect(saveConnection("own", "reddit_ads", {
    accessToken: "access", refreshToken: "refresh", expiresIn: 3600, scope: null, raw: {},
  })).rejects.toThrow("TOKEN_ENCRYPTION_KEY");
  expect(capture.save).not.toHaveBeenCalled();
});

it("activates a released Reddit connection without automatically selecting discovered accounts", async () => {
  vi.stubEnv("ADS_REDDIT_MCP_ENABLED", "true");
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "ab".repeat(32));
  await saveConnection("customer", "reddit_ads", {
    accessToken: "access", refreshToken: "refresh", expiresIn: 3600, scope: "adsread adsedit", raw: {},
  }, [{ id: "a2_customer", label: "Customer account" }]);
  const value = savedValue();
  expect(value.status).toBe("active");
  expect(value.connectionId).toBeNull();
  expect(value.metadata.available).toEqual([{ id: "a2_customer", label: "Customer account" }]);
});
