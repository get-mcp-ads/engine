import { OAuthError } from "./flow";

export const META_PAGE_POSTS_SCOPE = "pages_manage_posts";

type Env = Record<string, string | undefined>;
const list = (value: string | undefined) => (value ?? "").split(",").map(v => v.trim()).filter(Boolean);

export function metaPagePostsRequested(platform: string, param: string | null, orgId: string, env: Env = process.env): boolean {
  if (platform !== "meta_ads" || param !== "1") return false;
  if (!list(env.ADS_META_PAGE_POSTS_ORG_IDS).includes(orgId))
    throw new OAuthError("forbidden", "Page photo uploads are not enabled for this organisation. Reconnect Meta without this option.", 403);
  return true;
}

export function withMetaPagePosts(params: URLSearchParams, env: Env = process.env): void {
  if (params.has("config_id")) {
    const configId = env.ADS_META_PAGE_POSTS_CONFIG_ID?.trim();
    if (!configId) throw new OAuthError("credentials_missing", "No Meta login configuration includes pages_manage_posts on this deployment (ADS_META_PAGE_POSTS_CONFIG_ID).", 501);
    params.set("config_id", configId);
    return;
  }
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
  if (!scopes.includes(META_PAGE_POSTS_SCOPE)) params.set("scope", [...scopes, META_PAGE_POSTS_SCOPE].join(" "));
}
