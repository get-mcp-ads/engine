import { isGoogleOAuthPlatform, type GoogleRefreshFailureHook } from "@get-mcp-ads/db/google-oauth";
import type { ConnectionRecord } from "./credentials";
import type { Sql } from "./db";

const LABEL: Record<string, string> = { google_ads: "Google Ads", ga4: "Google Analytics", search_console: "Search Console" };

export type GoogleRefreshFailure = Parameters<GoogleRefreshFailureHook>[0];

export async function expireGoogleConnection(
  sql: Sql,
  orgId: string,
  platform: string,
  connection: Pick<ConnectionRecord, "id" | "encrypted_refresh_token">,
  failure: GoogleRefreshFailure,
): Promise<boolean> {
  if (!isGoogleOAuthPlatform(platform) || !connection.id || !connection.encrypted_refresh_token) return false;
  const rows = await sql`
    UPDATE ad_connections SET status = 'expired'::connection_status,
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
        'expiredAt', now()::text, 'expiredReason', ${failure.error}::text, 'expiredDetail', ${failure.description}::text),
      updated_at = now()
    WHERE org_id = ${orgId} AND id = ${connection.id}::uuid AND platform = ${platform}
      AND status = 'active' AND encrypted_refresh_token = ${connection.encrypted_refresh_token}
    RETURNING id
  `;
  console.warn(JSON.stringify({
    event: "google_connection_expired", platform, orgId, connectionId: connection.id,
    error: failure.error, detail: failure.description, marked: rows.length > 0, at: new Date().toISOString(),
  }));
  return rows.length > 0;
}

export function googleReconnectMessage(platform: string, failure: GoogleRefreshFailure, connectSource?: string): string {
  const name = LABEL[platform] ?? platform;
  const why = failure.error === "admin_policy_enforced"
    ? "the Google Workspace administrator blocks this authorization"
    : "Google reports it as expired or revoked";
  const head = `The ${name} connection must be reconnected: ${why} (${failure.error}).`;
  return connectSource
    ? `${head} Call ${connectSource} with platform "${platform}" and reconnect true, give the person the link to sign in to Google again, then retry.`
    : `${head} Reconnect ${name} from the dashboard's sources page, then try again.`;
}
