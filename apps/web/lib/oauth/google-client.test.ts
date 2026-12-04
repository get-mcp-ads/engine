import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { roundTripCookieName, sharedRoundTripCookieName, type RoundTripCookie } from "./round-trip-cookies";

vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: vi.fn(async () => "audit-id") }));
const mocks = vi.hoisted(() => ({ workspace: vi.fn(), save: vi.fn(), accounts: vi.fn(), autoSelect: vi.fn(), sql: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { protect: vi.fn() } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: mocks.workspace }));
vi.mock("@/lib/platform-accounts", () => ({ listAvailableAccounts: mocks.accounts }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.sql }));
vi.mock("@/lib/connections", async (actual) => ({ ...(await actual<typeof import("@/lib/connections")>()), saveConnection: mocks.save, autoSelectSingleAccount: mocks.autoSelect }));
import { GET as start } from "@/app/oauth/[platform]/start/route";
import { GET as callback } from "@/app/oauth/[platform]/callback/route";
import { connectionIntent } from "./connection-intent";

const clientCookie = (platform: string) => roundTripCookieName("googleClient", platform);

const PLATFORMS = ["google_ads", "ga4", "search_console"] as const;
const context = (platform: string) => ({ params: Promise.resolve({ platform }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "0".repeat(64));
  vi.stubEnv("OAUTH_REDIRECT_BASE_URL", "https://app.example.test");
  vi.stubEnv("ADS_GOOGLE_CLIENT_ID", "legacy-client");
  vi.stubEnv("ADS_GOOGLE_CLIENT_SECRET", "legacy-secret");
  mocks.workspace.mockResolvedValue({ orgId: "own", userId: "user", role: "owner" });
  mocks.accounts.mockResolvedValue([]);
  mocks.save.mockResolvedValue("connection-id");
  mocks.autoSelect.mockResolvedValue(null);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const trusted = () => {
  vi.stubEnv("ADS_GOOGLE_TRUSTED_CLIENT_ID", "trusted-client");
  vi.stubEnv("ADS_GOOGLE_TRUSTED_CLIENT_SECRET", "trusted-secret");
};

describe.each(PLATFORMS)("%s round trip", platform => {
  it("is unchanged while the trusted client is not configured", async () => {
    const response = await start(new NextRequest(`https://app.example.test/oauth/${platform}/start`), context(platform));
    const location = new URL(response.headers.get("location")!);
    expect(location.searchParams.get("client_id")).toBe("legacy-client");
    expect(location.searchParams.get("redirect_uri")).toBe(`https://app.example.test/oauth/${platform}/callback`);
    expect(response.cookies.get(clientCookie(platform))).toBeUndefined();
  });

  it("ignores half a trusted pair", async () => {
    vi.stubEnv("ADS_GOOGLE_TRUSTED_CLIENT_ID", "trusted-client");
    const response = await start(new NextRequest(`https://app.example.test/oauth/${platform}/start`), context(platform));
    expect(new URL(response.headers.get("location")!).searchParams.get("client_id")).toBe("legacy-client");
  });

  it("starts with the trusted client and remembers it for the callback", async () => {
    trusted();
    const response = await start(new NextRequest(`https://app.example.test/oauth/${platform}/start`), context(platform));
    expect(new URL(response.headers.get("location")!).searchParams.get("client_id")).toBe("trusted-client");
    expect(response.cookies.get(clientCookie(platform))).toMatchObject({ value: "trusted", httpOnly: true, path: "/oauth" });
  });

  const returning = (client?: string, name = (kind: RoundTripCookie) => roundTripCookieName(kind, platform)) => new NextRequest(`https://app.example.test/oauth/${platform}/callback?code=once&state=valid`, {
    headers: { cookie: [
      `${name("state")}=${platform}:valid`, `${name("verifier")}=verifier`,
      `${name("intent")}=${connectionIntent("own", "user", platform, "valid")}`,
      ...(client ? [`${name("googleClient")}=${client}`] : []),
    ].join("; ") },
  });
  const exchange = () => {
    const requests: URLSearchParams[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(new URLSearchParams(String(init.body)));
      return Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600, scope: "s" });
    }));
    return requests;
  };

  it("exchanges with the client the round trip started with and labels the tokens", async () => {
    trusted();
    const requests = exchange();
    const response = await callback(returning("trusted"), context(platform));
    expect(response.headers.get("location")).toContain("connection=ok");
    expect(requests[0].get("client_id")).toBe("trusted-client");
    expect(requests[0].get("client_secret")).toBe("trusted-secret");
    expect(mocks.save.mock.calls[0][2]).toMatchObject({ oauthClient: "trusted", refreshToken: "refresh" });
    const cleared = response.cookies.get(clientCookie(platform));
    expect(cleared?.value).toBe("");
  });

  it("completes a round trip begun under the shared names, and clears its client cookie", async () => {
    trusted();
    const requests = exchange();
    const response = await callback(returning("trusted", sharedRoundTripCookieName), context(platform));
    expect(response.headers.get("location")).toContain("connection=ok");
    expect(requests[0].get("client_id")).toBe("trusted-client");
    expect(response.cookies.get("gma_oauth_google_client")?.value).toBe("");
    expect(response.cookies.get(clientCookie(platform))).toBeUndefined();
  });

  it("exchanges a round trip that started on the legacy client with the legacy client, even once trusted is configured", async () => {
    trusted();
    const requests = exchange();
    const response = await callback(returning(), context(platform));
    expect(response.headers.get("location")).toContain("connection=ok");
    expect(requests[0].get("client_id")).toBe("legacy-client");
    expect(mocks.save.mock.calls[0][2]).toMatchObject({ oauthClient: "legacy" });
    expect(response.cookies.get(clientCookie(platform))).toBeUndefined();
  });
});

it("never labels a non-Google round trip", async () => {
  vi.stubEnv("ADS_LINKEDIN_CLIENT_ID", "client");
  vi.stubEnv("ADS_LINKEDIN_CLIENT_SECRET", "secret");
  trusted();
  const response = await start(new NextRequest("https://app.example.test/oauth/linkedin_ads/start"), context("linkedin_ads"));
  expect(response.cookies.getAll().map((c) => c.name).filter((name) => name.startsWith("gma_oauth_google_client"))).toEqual([]);
});

describe("saveConnection", () => {
  it("writes the issuing client into the metadata saved with the tokens, Google only", async () => {
    const { saveConnection: realSave } = await vi.importActual<typeof import("@/lib/connections")>("@/lib/connections");
    mocks.sql.mockResolvedValue([{ id: "saved" }]);
    const tokens = { accessToken: "a", refreshToken: "r", expiresIn: 3600, scope: "s", raw: {} };
    const metadataOf = () => {
      const call = mocks.sql.mock.calls.find(c => String(c[0].join("?")).includes("ad_save_connection"))!;
      return JSON.parse(String(call.find((v: unknown) => typeof v === "string" && v.startsWith("{\""))));
    };
    await realSave("11111111-1111-4111-8111-111111111111", "ga4", { ...tokens, oauthClient: "trusted" });
    expect(metadataOf()).toMatchObject({ oauthClient: "trusted" });
    mocks.sql.mockClear();
    await realSave("11111111-1111-4111-8111-111111111111", "search_console", tokens);
    expect(metadataOf()).toMatchObject({ oauthClient: "legacy" });
    mocks.sql.mockClear();
    await realSave("11111111-1111-4111-8111-111111111111", "meta_ads", tokens);
    expect(metadataOf()).not.toHaveProperty("oauthClient");
  });
});

describe("Data Manager permission, opt-in only", () => {
  const ADWORDS = "https://www.googleapis.com/auth/adwords";
  const DATA_MANAGER = "https://www.googleapis.com/auth/datamanager";
  const begin = (platform: string, query = "") => start(new NextRequest(`https://app.example.test/oauth/${platform}/start${query}`), context(platform));
  const scopesOf = (response: Response) => new URL(response.headers.get("location")!).searchParams.get("scope")!.split(" ");

  it.each(PLATFORMS)("leaves the default %s connection unchanged, listed organisation or not", async platform => {
    const before = scopesOf(await begin(platform));
    vi.stubEnv("ADS_GOOGLE_DATA_MANAGER_ORG_IDS", "own");
    const listed = scopesOf(await begin(platform));
    expect(listed).toEqual(before);
    expect(listed).not.toContain(DATA_MANAGER);
    if (platform === "google_ads") expect(before).toEqual([ADWORDS]);
    else expect(scopesOf(await begin(platform, "?dataManager=1"))).toEqual(before);
  });

  it("adds datamanager next to adwords for a listed organisation, on the usual client", async () => {
    vi.stubEnv("ADS_GOOGLE_DATA_MANAGER_ORG_IDS", "other, own");
    const legacy = await begin("google_ads", "?dataManager=1");
    expect(scopesOf(legacy)).toEqual([ADWORDS, DATA_MANAGER]);
    expect(new URL(legacy.headers.get("location")!).searchParams.get("client_id")).toBe("legacy-client");
    expect(legacy.cookies.get(clientCookie("google_ads"))).toBeUndefined();
    trusted();
    const onTrusted = await begin("google_ads", "?dataManager=1");
    expect(scopesOf(onTrusted)).toEqual([ADWORDS, DATA_MANAGER]);
    expect(new URL(onTrusted.headers.get("location")!).searchParams.get("client_id")).toBe("trusted-client");
    expect(onTrusted.cookies.get(clientCookie("google_ads"))?.value).toBe("trusted");
  });

  it("refuses the option to an organisation that is not listed", async () => {
    for (const listed of [undefined, "other"]) {
      if (listed) vi.stubEnv("ADS_GOOGLE_DATA_MANAGER_ORG_IDS", listed);
      const response = await begin("google_ads", "?dataManager=1");
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: "forbidden" });
    }
  });

  it("saves the granted scope with the client that issued the tokens, so they renew with it", async () => {
    vi.stubEnv("ADS_GOOGLE_DATA_MANAGER_ORG_IDS", "own");
    trusted();
    const requests: URLSearchParams[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(new URLSearchParams(String(init.body)));
      return Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600, scope: `${ADWORDS} ${DATA_MANAGER}` });
    }));
    const returning = new NextRequest("https://app.example.test/oauth/google_ads/callback?code=once&state=valid", {
      headers: { cookie: ["gma_oauth_state=google_ads:valid", "gma_oauth_verifier=verifier", `gma_connection_intent=${connectionIntent("own", "user", "google_ads", "valid")}`, "gma_oauth_google_client=trusted"].join("; ") },
    });
    const response = await callback(returning, context("google_ads"));
    expect(response.headers.get("location")).toContain("connection=ok");
    expect(requests[0].get("client_id")).toBe("trusted-client");
    expect(mocks.save.mock.calls[0][2]).toMatchObject({ oauthClient: "trusted", scope: `${ADWORDS} ${DATA_MANAGER}`, refreshToken: "refresh" });
  });
});
