import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptToken } from "@get-mcp-ads/db/crypto";
const m = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("./workspace-db", () => ({ workspaceSql: m.sql }));
import { saveConnection } from "./connections";
const key = "ab".repeat(32), reporting = "synthetic-api-v2-secret", native = "synthetic-native-mcp-secret";
const accounts = [{ id: "com.example.app", label: "Owned QA" }];
beforeEach(() => {
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", key);
  m.sql.mockImplementation(async (strings: TemplateStringsArray) => strings.join("").includes("ad_save_connection") ? [{ id: "owned-connection" }] : []);
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
describe("separate AppsFlyer MCP credential encryption", () => {
  it("encrypts both credentials and never puts plaintext secrets into SQL metadata or measurement", async () => {
    await saveConnection("owned-org", "appsflyer", { accessToken: reporting, refreshToken: null, expiresIn: null, scope: null, raw: { appsflyerMcpToken: native } }, accounts, "owned-connection");
    const call = m.sql.mock.calls.find(([strings]) => (strings as TemplateStringsArray).join("").includes("ad_save_connection"))!;
    const values = call.slice(1), metadata = JSON.parse(values.find(v => typeof v === "string" && v.startsWith("{")));
    expect(decryptToken(metadata.encryptedMcpToken, key)).toBe(native); expect(metadata).not.toHaveProperty("appsflyerMcpToken");
    expect(values.some(v => typeof v === "string" && v.includes(reporting))).toBe(false); expect(JSON.stringify(values)).not.toContain(native);
    expect(metadata.available).toEqual(accounts);
  });
  it("requires a distinct optional MCP token and leaves the API-only connection valid", async () => {
    await expect(saveConnection("owned-org", "appsflyer", { accessToken: reporting, refreshToken: null, expiresIn: null, scope: null, raw: { appsflyerMcpToken: reporting } }, accounts)).rejects.toThrow("separate MCP");
    expect(m.sql).not.toHaveBeenCalled();
    await saveConnection("owned-org", "appsflyer", { accessToken: reporting, refreshToken: null, expiresIn: null, scope: null, raw: {} }, accounts, "owned-connection");
    const values = m.sql.mock.calls[0].slice(1), metadata = JSON.parse(values.find(v => typeof v === "string" && v.startsWith("{")));
    expect(metadata).not.toHaveProperty("encryptedMcpToken");
  });
});
