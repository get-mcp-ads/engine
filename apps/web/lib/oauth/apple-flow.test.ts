import { afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { beginAuthorization, consumeState, exchangeCode } from "./flow";
import { listAvailableAccounts } from "../platform-accounts";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function configured() {
  vi.stubEnv("ADS_APPLE_CLIENT_ID", "SEARCHADS.test"); vi.stubEnv("ADS_APPLE_TEAM_ID", "SEARCHADS.team"); vi.stubEnv("ADS_APPLE_KEY_ID", "key");
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  vi.stubEnv("ADS_APPLE_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
}
describe("Apple web OAuth", () => {
  it("requests the third-party searchads scope and validates the platform-bound state", () => {
    configured(); const auth = beginAuthorization("apple_ads"); const url = new URL(auth.url);
    expect(url.origin + url.pathname).toBe("https://appleid.apple.com/auth/oauth2/v2/authorize");
    expect(url.searchParams.get("scope")).toBe("searchads");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.has("code_challenge")).toBe(false);
    expect(auth.cookies[0].options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/oauth", maxAge: 600 });
    expect(consumeState("apple_ads", url.searchParams.get("state"), auth.cookies[0].value, undefined)).toBe("");
    expect(() => consumeState("meta_ads", url.searchParams.get("state"), auth.cookies[0].value, undefined)).toThrow("State");
    expect(() => consumeState("apple_ads", "forged", auth.cookies[0].value, undefined)).toThrow("State");
  });
  it("requires all signing identifiers before starting", () => {
    configured(); vi.stubEnv("ADS_APPLE_KEY_ID", ""); expect(() => beginAuthorization("apple_ads")).toThrow("Identifiants");
  });
  it("stores Apple identity metadata separately from token responses and discovers native ACLs", async () => {
    configured();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/token") ? Response.json({ access_token: "test-access", refresh_token: "test-refresh", expires_in: 3600 }) : url.endsWith("/me") ? Response.json({ result: { userId: 1, orgId: 42 } }) : Response.json({ result: { acls: [{ adAccount: { id: 100, name: "Test", orgId: 42 }, roles: ["API Account Read Only"] }] } })));
    const tokens = await exchangeCode("apple_ads", "single-use-code", "");
    expect(tokens).toMatchObject({ accessToken: "test-access", refreshToken: "test-refresh", scope: "searchads", raw: { appleUserId: "1", appleOrgId: "42" } });
    expect(JSON.stringify(tokens.raw)).not.toContain("test-access");
    expect(await listAvailableAccounts("apple_ads", tokens.accessToken)).toEqual([{ id: "100", label: "Test", detail: "ID 100 · API Account Read Only" }]);
  });
});
