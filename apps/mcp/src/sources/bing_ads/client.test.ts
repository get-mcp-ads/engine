import { afterEach, describe, expect, it, vi } from "vitest";
import { BingClient, bingId, type BingConfig } from "./client";
import { BING_OPERATIONS } from "./operations";
import { bingAuthorizationUrl, exchangeBingCode, refreshBingToken } from "./oauth";

afterEach(() => vi.unstubAllGlobals());
const config: BingConfig = { environment: "sandbox", identityProvider: "Google", accessToken: "test-access-secret" };
const scope = { accountId: "42", customerId: "24" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const credentials = { identityProvider: "Google" as const, clientId: "client-id", clientSecret: "test-client-secret" };
const verifier = "x".repeat(64), state = "s".repeat(43), callback = "https://app.example.com/oauth/bing_ads/callback";

describe("Microsoft Advertising internal REST transport", () => {
  it("pins every endpoint to the correct Microsoft environment", () => {
    for (const spec of Object.values(BING_OPERATIONS)) {
      expect(new URL(spec.sandboxUrl).hostname).toMatch(/^(campaign|clientcenter|reporting)\.api\.sandbox\.bingads\.microsoft\.com$/);
      expect(spec.productionUrl).toBe(spec.sandboxUrl.replace(".sandbox.", "."));
      expect(spec.documentation).toMatch(/^https:\/\/learn.microsoft.com\/en-us\/advertising\//);
    }
  });
  it("requires explicit valid environments and identities at runtime", () => {
    expect(() => new BingClient({ ...config, environment: undefined } as unknown as BingConfig)).toThrow("environment");
    expect(() => new BingClient({ ...config, identityProvider: "Other" } as unknown as BingConfig)).toThrow("identity provider");
    expect(() => new BingClient({ ...config, environment: "production", developerToken: "BBD37VB98" })).toThrow("own");
  });
  it("sends Google identity headers with scoped sandbox requests", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ Campaigns: [] })); vi.stubGlobal("fetch", fetcher);
    await new BingClient(config).request("getcampaignsbyaccountid", { AccountId: "42" }, scope);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toContain(".sandbox.");
    expect(JSON.parse(init.body).ReturnAdditionalFields.split(", ")).toEqual(expect.arrayContaining(["CpvCpmBiddingScheme", "LifetimeBudgetFields", "MaxConversionValueBiddingScheme", "TargetImpressionShareBiddingScheme"]));
    expect(init).toMatchObject({ method: "POST", redirect: "manual", headers: { Authorization: "Bearer test-access-secret", DeveloperToken: "BBD37VB98", IdentityProvider: "Google", CustomerAccountId: "42", CustomerId: "24" } });
  });
  it("does not let a caller mutate the environment after construction", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({})); vi.stubGlobal("fetch", fetcher);
    const mutable = { ...config }; const client = new BingClient(mutable); mutable.environment = "production";
    await client.request("getuser", {}); expect(fetcher.mock.calls[0][0]).toContain(".sandbox.");
  });
  it("refuses account mismatches and arbitrary operations before network access", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); const client = new BingClient(config);
    await expect(client.request("getcampaignsbyaccountid", { AccountId: "43" }, scope)).rejects.toThrow("mismatch");
    await expect(client.request("getcampaignsbyaccountid", {})).rejects.toThrow("scope required");
    await expect(client.request("constructor" as never, {})).rejects.toThrow("Unsupported");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("keeps production mutations disabled pending gateway integration", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(new BingClient({ ...config, environment: "production", developerToken: "own-token" }).request("addcampaigns", {}, scope)).rejects.toThrow("not enabled");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("permits production mutations only with the immutable server flag and own token", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ CampaignIds: ["99"] })); vi.stubGlobal("fetch", fetcher);
    await new BingClient({ ...config, environment: "production", developerToken: "own-token", allowProductionWrites: true }).request("addcampaigns", { AccountId: "42" }, scope);
    expect(fetcher.mock.calls[0][0]).not.toContain(".sandbox.");
    expect(fetcher.mock.calls[0][1].headers.DeveloperToken).toBe("own-token");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("preserves partial failures and successful IDs together", async () => {
    const mixed = { CampaignIds: ["123", null], PartialErrors: [{ Index: 1, Code: 1234 }] };
    const fetcher = vi.fn().mockResolvedValue(json(mixed)); vi.stubGlobal("fetch", fetcher);
    expect(await new BingClient(config).request("addcampaigns", {}, scope)).toEqual(mixed);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("does not replay uncertain mutations or expose error bodies", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ Errors: [{ Code: 105, Message: "test-access-secret" }] }, 401)); vi.stubGlobal("fetch", fetcher);
    await expect(new BingClient(config).request("addcampaigns", {}, scope)).rejects.toThrow("API 401 (105)");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("names Microsoft's code, symbol and field without its free-form message", async () => {
    const body = { OperationErrors: [], BatchErrors: [{ Code: 100, ErrorCode: "InvalidValue", FieldPath: "Campaigns[0].BiddingScheme", Message: "echo test-access-secret" }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(body, 400)));
    const error = await new BingClient(config).request("addcampaigns", {}, scope).catch(e => e);
    expect(error.message).toContain("API 400 (100 InvalidValue at Campaigns[0].BiddingScheme)");
    expect(error.message).not.toContain("secret"); expect(error.refused).toBe(true);
  });
  it("rejects malformed success responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not-json")));
    await expect(new BingClient(config).request("getuser", {})).rejects.toThrow("invalid_response");
  });
  it("preserves 64-bit IDs as strings and rejects rounded numeric IDs", () => {
    expect(bingId("9223372036854775807")).toBe("9223372036854775807");
    expect(() => bingId(9223372036854775807)).toThrow();
    expect(() => bingId("9223372036854775808")).toThrow();
    expect(() => bingId("X123ABCD")).toThrow();
  });
  it("discovers all pages with owning customer IDs and no user personal data", async () => {
    const accounts = Array.from({ length: 100 }, (_, i) => ({ Id: String(i + 1), ParentCustomerId: "999", Name: `Account ${i}`, CurrencyCode: "EUR" }));
    const fetcher = vi.fn().mockResolvedValueOnce(json({ User: { Id: "8", AuthenticationToken: "never-return" } })).mockResolvedValueOnce(json({ Accounts: accounts })).mockResolvedValueOnce(json({ Accounts: [{ Id: "101", ParentCustomerId: "1000", Name: "Last" }] })); vi.stubGlobal("fetch", fetcher);
    const results = await new BingClient(config).accounts();
    expect(results).toHaveLength(101); expect(results.at(-1)).toEqual({ id: "101", customerId: "1000", name: "Last" });
    expect(JSON.stringify(results)).not.toContain("never-return");
    expect(JSON.parse(fetcher.mock.calls[2][1].body).PageInfo.Index).toBe(1);
  });
  it("rejects repeated pages rather than declaring discovery complete", async () => {
    const page = { Accounts: Array.from({ length: 100 }, (_, i) => ({ Id: String(i + 1), ParentCustomerId: "9" })) };
    const fetcher = vi.fn().mockResolvedValueOnce(json({ User: { Id: "8" } })).mockImplementation(async () => json(page)); vi.stubGlobal("fetch", fetcher);
    await expect(new BingClient(config).accounts()).rejects.toThrow("pagination repeated");
  });
});

describe("Microsoft Advertising OAuth identities", () => {
  it("uses the Microsoft common tenant, Ads scope, and S256", async () => {
    const url = new URL(await bingAuthorizationUrl({ ...credentials, identityProvider: "Microsoft" }, callback, state, verifier));
    expect(url.pathname).toBe("/common/oauth2/v2.0/authorize");
    expect(url.searchParams.get("scope")).toBe("https://ads.microsoft.com/msads.manage offline_access");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.href).not.toContain("test-client-secret");
    expect(url.searchParams.get("code_challenge")).not.toBe(verifier);
  });
  it("uses Google's basic identity scopes for Google-authenticated Ads accounts", async () => {
    const url = new URL(await bingAuthorizationUrl(credentials, callback, state, verifier));
    expect(url.hostname).toBe("accounts.google.com");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
  });
  it("requires a safe callback and strong session values", async () => {
    await expect(bingAuthorizationUrl(credentials, "https://app.example.com/callback#secret", state, verifier)).rejects.toThrow("callback");
    await expect(bingAuthorizationUrl(credentials, callback, "weak", verifier)).rejects.toThrow("Strong");
  });
  it("includes Microsoft scope when exchanging the authorization code", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 })); vi.stubGlobal("fetch", fetcher);
    await exchangeBingCode({ ...credentials, identityProvider: "Microsoft" }, "code", callback, verifier);
    expect(fetcher.mock.calls[0][1].body.get("scope")).toContain("msads.manage");
    expect(fetcher.mock.calls[0][1].redirect).toBe("manual");
  });
  it("requires a refresh token on first authorization", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ access_token: "access", expires_in: 3600 })));
    await expect(exchangeBingCode(credentials, "code", callback, verifier)).rejects.toThrow("no refresh token");
  });
  it("retains Google refresh tokens and accepts Microsoft rotation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ access_token: "access", expires_in: 3600 })).mockResolvedValueOnce(json({ access_token: "new-access", refresh_token: "rotated", expires_in: 3600 })));
    expect((await refreshBingToken(credentials, "old")).refreshToken).toBe("old");
    expect((await refreshBingToken({ ...credentials, identityProvider: "Microsoft" }, "old")).refreshToken).toBe("rotated");
  });
  it("never leaks OAuth provider errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error_description: "test-client-secret" }, 400)));
    await expect(refreshBingToken(credentials, "old")).rejects.toThrow("OAuth failed (HTTP 400)");
  });
});
