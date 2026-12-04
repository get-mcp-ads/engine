import { afterEach, describe, expect, it, vi } from "vitest";
import { beginAuthorization, exchangeCode } from "./flow";
import { PROVIDERS } from "./providers";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("Pinterest Standard OAuth", () => {
  it("requests ads, creative and catalog scopes and exchanges using Basic authentication", async () => {
    vi.stubEnv("ADS_PINTEREST_CLIENT_ID", "1542902");
    vi.stubEnv("ADS_PINTEREST_CLIENT_SECRET", "test-secret");
    const url = new URL(beginAuthorization("pinterest_ads").url);
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(
      PROVIDERS.pinterest_ads.scopes.map((s) => s.value),
    );
    expect(url.searchParams.get("redirect_uri")).toContain(
      "/oauth/pinterest_ads/callback",
    );
    const fetcher = vi.fn(async () =>
      Response.json({
        access_token: "test-access",
        refresh_token: "test-refresh",
        expires_in: 2592000,
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    const tokens = await exchangeCode("pinterest_ads", "test-code", "");
    const [endpoint, options] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(endpoint).toBe("https://api.pinterest.com/v5/oauth/token");
    expect(options.redirect).toBe("error");
    expect(new Headers(options.headers).get("authorization")).toBe(
      "Basic " + Buffer.from("1542902:test-secret").toString("base64"),
    );
    const body = new URLSearchParams(String(options.body));
    expect(body.has("client_secret")).toBe(false);
    expect(body.has("client_id")).toBe(false);
    expect(body.get("code")).toBe("test-code");
    expect(tokens.refreshToken).toBe("test-refresh");
  });
});
