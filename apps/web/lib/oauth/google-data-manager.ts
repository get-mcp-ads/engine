import { OAuthError } from "./flow";

export const GOOGLE_DATA_MANAGER_SCOPE = "https://www.googleapis.com/auth/datamanager";

type Env = Record<string, string | undefined>;
const list = (value: string | undefined) => (value ?? "").split(",").map(v => v.trim()).filter(Boolean);

export function googleDataManagerRequested(platform: string, param: string | null, orgId: string, env: Env = process.env): boolean {
  if (platform !== "google_ads" || param !== "1") return false;
  if (!list(env.ADS_GOOGLE_DATA_MANAGER_ORG_IDS).includes(orgId))
    throw new OAuthError("forbidden", "Customer Match uploads through the Data Manager API are not enabled for this organisation. Reconnect Google Ads without this option.", 403);
  return true;
}

export function withGoogleDataManager(params: URLSearchParams): void {
  const scopes = (params.get("scope") ?? "").split(" ").filter(Boolean);
  if (!scopes.includes(GOOGLE_DATA_MANAGER_SCOPE)) params.set("scope", [...scopes, GOOGLE_DATA_MANAGER_SCOPE].join(" "));
}
