import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginAuthorization, consumeState, exchangeCode } from "./flow";
beforeEach(() => {
  vi.stubEnv("ADS_AMAZON_CLIENT_ID", "client"); vi.stubEnv("ADS_AMAZON_CLIENT_SECRET", "private-secret");
  vi.stubEnv("ADS_AMAZON_MCP_ENABLED", "true"); vi.stubEnv("OAUTH_REDIRECT_BASE_URL", "https://app.example.test");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("requests only Ads scope and binds the callback to random state", () => {
  const a = beginAuthorization("amazon_ads"), b = beginAuthorization("amazon_ads"), url = new URL(a.url);
  expect(url.origin).toBe("https://www.amazon.com"); expect(url.searchParams.get("scope")).toBe("advertising::campaign_management");
  expect(url.searchParams.get("redirect_uri")).toBe("https://app.example.test/oauth/amazon_ads/callback");
  expect(a.url).not.toBe(b.url); expect(a.url).not.toContain("private-secret");
  expect(() => consumeState("amazon_ads", "forged", a.cookies[0].value, "")).toThrow("State");
});
it("fails closed before start or exchange when disabled", async () => {
  vi.stubEnv("ADS_AMAZON_MCP_ENABLED", "false"); const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  expect(() => beginAuthorization("amazon_ads")).toThrow("not enabled");
  await expect(exchangeCode("amazon_ads", "code", "")).rejects.toThrow("not enabled"); expect(fetcher).not.toHaveBeenCalled();
});
it("exchanges a renewable LWA authorization with the registered redirect", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 })); vi.stubGlobal("fetch", fetcher);
  expect(await exchangeCode("amazon_ads", "code", "")).toMatchObject({ accessToken: "access", refreshToken: "refresh" });
  expect(fetcher.mock.calls[0][0]).toBe("https://api.amazon.com/auth/o2/token");
  expect(fetcher.mock.calls[0][1].body.get("redirect_uri")).toBe("https://app.example.test/oauth/amazon_ads/callback");
});
it("rejects nonrenewable grants and sanitizes token errors", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: "access", expires_in: 3600 })));
  await expect(exchangeCode("amazon_ads", "code", "")).rejects.toThrow("renewable");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error_description: "private-secret" }, { status: 401 })));
  await expect(exchangeCode("amazon_ads", "code", "")).rejects.not.toThrow("private-secret");
});
it("rejects malformed numeric token values", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ access_token: 123, refresh_token: 456, expires_in: 3600 })));
  await expect(exchangeCode("amazon_ads", "code", "")).rejects.toThrow("renewable");
});
