import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function authorization(configId?: string) {
  vi.stubEnv("ADS_META_CLIENT_ID", "test-app");
  vi.stubEnv("ADS_META_CLIENT_SECRET", "test-secret");
  vi.stubEnv("ADS_META_LOGIN_CONFIG_ID", configId ?? "");
  vi.stubEnv("OAUTH_REDIRECT_BASE_URL", "https://app.example.test");
  vi.resetModules();
  const { beginAuthorization, consumeState } = await import("./flow");
  const result = beginAuthorization("meta_ads");
  return { ...result, url: new URL(result.url), consumeState };
}

describe("Meta Business Login", () => {
  it("requests and describes only Ads read access when the deployment is read-only", async () => {
    vi.stubEnv("ADS_META_READ_ONLY", "true");
    const { url } = await authorization();
    expect(url.searchParams.get("scope")).toBe("ads_read");
    const { PROVIDERS } = await import("./providers");
    expect(PROVIDERS.meta_ads.scopes.map(s => s.value)).toEqual(["ads_read"]);
    expect(PROVIDERS.meta_ads.scopes.some(s => s.write)).toBe(false);
  });
  it("uses the configured business login and preserves the code/state callback", async () => {
    const result = await authorization("test-configuration");
    expect(result.url.hostname).toBe("www.facebook.com");
    expect(result.url.searchParams.get("client_id")).toBe("test-app");
    expect(result.url.searchParams.get("config_id")).toBe("test-configuration");
    expect(result.url.searchParams.has("scope")).toBe(false);
    expect(result.url.searchParams.get("response_type")).toBe("code");
    expect(result.url.searchParams.get("redirect_uri")).toBe("https://app.example.test/oauth/meta_ads/callback");
    expect(result.url.searchParams.has("client_secret")).toBe(false);
    const state = result.url.searchParams.get("state");
    expect(result.consumeState("meta_ads", state, result.cookies[0].value, undefined)).toBe("");
    expect(() => result.consumeState("meta_ads", "forged", result.cookies[0].value, undefined)).toThrow();
  });

  it("keeps the existing scope-based login when no configuration is supplied", async () => {
    const { url } = await authorization();
    expect(url.searchParams.has("config_id")).toBe(false);
    const scopes = url.searchParams.get("scope")!.split(" ");
    expect(scopes.sort()).toEqual(["ads_read", "ads_management", "business_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads", "read_insights", "instagram_basic", "instagram_manage_insights", "catalog_management"].sort());
    expect(scopes).not.toContain("instagram_content_publish");
    expect(scopes).not.toContain("instagram_manage_messages");
  });
});

describe("Meta Page photos permission, opt-in only", () => {
  async function start(configId: string | undefined, pagePosts: boolean, pagePostsConfig?: string) {
    vi.stubEnv("ADS_META_CLIENT_ID", "test-app");
    vi.stubEnv("ADS_META_CLIENT_SECRET", "test-secret");
    vi.stubEnv("ADS_META_LOGIN_CONFIG_ID", configId ?? "");
    vi.stubEnv("ADS_META_PAGE_POSTS_CONFIG_ID", pagePostsConfig ?? "");
    vi.stubEnv("OAUTH_REDIRECT_BASE_URL", "https://app.example.test");
    vi.resetModules();
    const { beginAuthorization } = await import("./flow");
    return new URL(beginAuthorization("meta_ads", { metaPagePosts: pagePosts }).url);
  }
  it("leaves every default connection unchanged", async () => {
    const business = await start("shared-configuration", false, "page-posts-configuration");
    expect(business.searchParams.get("config_id")).toBe("shared-configuration");
    expect(business.searchParams.has("scope")).toBe(false);
    expect((await start(undefined, false)).searchParams.get("scope")).not.toContain("pages_manage_posts");
  });
  it("uses its own Business Login configuration, or adds the scope when none is used", async () => {
    expect((await start("shared-configuration", true, "page-posts-configuration")).searchParams.get("config_id")).toBe("page-posts-configuration");
    expect((await start(undefined, true)).searchParams.get("scope")?.split(" ")).toContain("pages_manage_posts");
    await expect(start("shared-configuration", true)).rejects.toThrow(/ADS_META_PAGE_POSTS_CONFIG_ID/);
  });
  it("is asked for only with ?pagePosts=1 by a listed organisation", async () => {
    const { metaPagePostsRequested } = await import("./meta-page-posts");
    const env = { ADS_META_PAGE_POSTS_ORG_IDS: "org-a, org-b" };
    expect(metaPagePostsRequested("meta_ads", null, "org-a", env)).toBe(false);
    expect(metaPagePostsRequested("tiktok_ads", "1", "org-a", env)).toBe(false);
    expect(metaPagePostsRequested("meta_ads", "1", "org-b", env)).toBe(true);
    expect(() => metaPagePostsRequested("meta_ads", "1", "org-c", env)).toThrow(/not enabled/);
    expect(() => metaPagePostsRequested("meta_ads", "1", "org-a", {})).toThrow(/not enabled/);
  });
});
