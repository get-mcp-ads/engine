import { afterEach, it, expect, vi } from "vitest";
import { beginAuthorization, exchangeCode } from "./flow";
import { listAvailableAccounts } from "../platform-accounts";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("Snap OAuth asks the marketing scope and exchanges a code server-side", async () => {
  vi.stubEnv("ADS_SNAPCHAT_CLIENT_ID", "test-client");
  vi.stubEnv("ADS_SNAPCHAT_CLIENT_SECRET", "test-secret");
  const start = beginAuthorization("snapchat_ads");
  const url = new URL(start.url);
  expect(url.hostname).toBe("accounts.snapchat.com");
  expect(url.searchParams.get("scope")).toBe("snapchat-marketing-api");
  expect(url.searchParams.get("redirect_uri")).toContain(
    "/oauth/snapchat_ads/callback",
  );
  expect(start.cookies.length).toBeGreaterThan(0);
  const f = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: "access",
          refresh_token: "refresh",
          expires_in: 3600,
        }),
      ),
    );
  vi.stubGlobal("fetch", f);
  const tokens = await exchangeCode("snapchat_ads", "code", "");
  expect(tokens.refreshToken).toBe("refresh");
  expect(f.mock.calls[0][0]).toBe(
    "https://accounts.snapchat.com/login/oauth2/access_token",
  );
});
it("Snap account discovery preserves hierarchy and sandbox labels", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            organizations: [
              {
                organization: {
                  id: "org",
                  name: "Business",
                  ad_accounts: [
                    {
                      id: "test",
                      name: "Sandbox",
                      currency: "EUR",
                    },
                  ],
                },
              },
            ],
          }),
        ),
      )
      .mockResolvedValueOnce(Response.json({adaccounts: [{adaccount: {id:"test",name:"Sandbox",currency:"EUR",test:true}}]})),
  );
  expect(await listAvailableAccounts("snapchat_ads", "access")).toEqual([
    { id: "org", label: "Business", manager: true },
    {
      id: "test",
      label: "Sandbox",
      currency: "EUR",
      parentId: "org",
      detail: "test · Test account",
    },
  ]);
});
