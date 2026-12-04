import { afterEach, expect, it, vi } from "vitest";
import { beginAuthorization, exchangeCode } from "./flow";
import { PROVIDERS } from "./providers";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function env() { vi.stubEnv("ADS_X_CLIENT_ID", "client"); vi.stubEnv("ADS_X_CLIENT_SECRET", "secret"); vi.stubEnv("OAUTH_REDIRECT_BASE_URL", "https://app.example.test"); }
it("requests precisely Ads scopes with random S256 PKCE and state", () => {
  env(); const a = beginAuthorization("x_ads"), b = beginAuthorization("x_ads"); const u = new URL(a.url);
  expect(u.origin).toBe("https://x.com"); expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  expect(u.searchParams.get("scope")).toBe("ads.read ads.write media.write offline.access"); expect(a.url).not.toBe(b.url);
  expect(u.searchParams.get("redirect_uri")).toBe("https://app.example.test/oauth/x_ads/callback");
  expect(PROVIDERS.x_ads.tokenAuthMethod).toBe("client_secret_basic");
});
it("exchanges using HTTP Basic without leaking the client secret into the form", async () => {
  env(); const fetcher = vi.fn().mockResolvedValue(Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 7200, scope: "ads.read ads.write media.write offline.access" })); vi.stubGlobal("fetch", fetcher);
  expect(await exchangeCode("x_ads", "code", "verifier")).toMatchObject({ accessToken: "access", refreshToken: "refresh" });
  const request = fetcher.mock.calls[0][1]; expect(request.headers.authorization).toBe(`Basic ${btoa("client:secret")}`);
  expect(request.body.get("client_secret")).toBeNull(); expect(request.body.get("code_verifier")).toBe("verifier");
});
it("refuses an authorization missing refresh or Ads scope", async () => {
  env(); vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "access", expires_in: 7200, scope: "users.read" })));
  await expect(exchangeCode("x_ads", "code", "verifier")).rejects.toThrow("renewable Ads");
});
