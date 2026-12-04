export type GoogleOAuthClient = "legacy" | "trusted";

export const GOOGLE_OAUTH_PLATFORMS: readonly string[] = ["google_ads", "ga4", "search_console"];

export const isGoogleOAuthPlatform = (platform: string): boolean => GOOGLE_OAUTH_PLATFORMS.includes(platform);

type EnvLike = Record<string, string | undefined> | { [key: string]: unknown };

const ENV: Record<GoogleOAuthClient, { id: string; secret: string }> = {
  legacy: { id: "ADS_GOOGLE_CLIENT_ID", secret: "ADS_GOOGLE_CLIENT_SECRET" },
  trusted: { id: "ADS_GOOGLE_TRUSTED_CLIENT_ID", secret: "ADS_GOOGLE_TRUSTED_CLIENT_SECRET" },
};

export const googleOAuthEnvNames = (client: GoogleOAuthClient) => ENV[client];

export function googleOAuthCredentials(env: EnvLike, client: GoogleOAuthClient): { clientId: string; clientSecret: string } | null {
  const read = (name: string) => {
    const value = (env as Record<string, unknown>)[name];
    return typeof value === "string" ? value.trim() : "";
  };
  const clientId = read(ENV[client].id);
  const clientSecret = read(ENV[client].secret);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function preferredGoogleOAuthClient(env: EnvLike): GoogleOAuthClient {
  return googleOAuthCredentials(env, "trusted") ? "trusted" : "legacy";
}

export function googleOAuthClientOf(metadata: Record<string, unknown> | null | undefined): GoogleOAuthClient | null {
  const label = metadata?.oauthClient;
  if (label === undefined || label === null || label === "legacy") return "legacy";
  return label === "trusted" ? "trusted" : null;
}

export function parseGoogleOAuthClient(value: unknown): GoogleOAuthClient {
  return value === "trusted" ? "trusted" : "legacy";
}

const RECONNECT_ERRORS = new Set(["invalid_grant", "admin_policy_enforced"]);

export function isGoogleReconnectError(error: unknown): boolean {
  return typeof error === "string" && RECONNECT_ERRORS.has(error);
}

export type GoogleRefreshFailureHook = (failure: { error: string; description: string }) => void | Promise<void>;

export async function reportGoogleRefreshFailure(
  hook: GoogleRefreshFailureHook | undefined,
  body: unknown,
): Promise<void> {
  if (!hook || !body || typeof body !== "object") return;
  const { error, error_description } = body as { error?: unknown; error_description?: unknown };
  if (!isGoogleReconnectError(error)) return;
  try {
    await hook({ error: error as string, description: typeof error_description === "string" ? error_description.slice(0, 200) : "" });
  } catch (cause) {
    console.warn("[google-oauth] reconnect marking failed", cause instanceof Error ? cause.message : String(cause));
  }
}
