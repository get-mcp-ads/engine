import { encryptToken, decryptToken } from "@get-mcp-ads/db/crypto";
import { workspaceSql } from "../workspace-db";
import { OAuthError } from "./flow";
export const CONNECTION_INTENT_COOKIE = "gma_connection_intent";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function validateConnectionTarget(orgId: string, platform: string, id?: string | null, owner?: string) {
  if (!id) return undefined;
  if (!uuid.test(id)) throw new Error("Invalid connection.");
  const rows = await workspaceSql<{ id: string; metadata: Record<string, unknown> | null }>`SELECT id, metadata FROM ad_connections WHERE org_id=${orgId}::uuid AND platform::text=${platform} AND id=${id}::uuid AND (${owner ?? null}::uuid IS NULL OR created_by=${owner ?? null}::uuid)`;
  if (!rows.length) throw new Error("Connection no longer exists.");
  if (platform === "tiktok_ads") {
    const environment = rows[0].metadata?.tiktokEnvironment ?? rows[0].metadata?.environment ?? "production";
    if (environment !== "production") throw new OAuthError("tiktok_environment_unsupported", "TikTok sandbox connections cannot be reconnected through production OAuth.", 409);
  }
  return id;
}
function key() { if (!process.env.TOKEN_ENCRYPTION_KEY) throw new Error("Connection encryption unavailable."); return process.env.TOKEN_ENCRYPTION_KEY; }
export function connectionIntent(orgId: string, userId: string, platform: string, state: string, connectionId?: string) {
  return encryptToken(JSON.stringify({ orgId, userId, platform, state, connectionId, expires: Date.now()+600000 }), key());
}
export function readConnectionIntent(cookie: string | undefined, orgId: string, userId: string, platform: string, state: string | null): string | undefined {
  if (!cookie) throw new Error("Restart authorization from Sources.");
  const v = JSON.parse(decryptToken(cookie, key()));
  if(v.orgId!==orgId || v.userId!==userId || v.platform!==platform || !state || v.state!==state || !Number.isFinite(v.expires) || v.expires<Date.now() || v.expires>Date.now()+600000 || (v.connectionId && !uuid.test(v.connectionId))) throw new Error("Authorization context changed. Start again.");
  return v.connectionId;
}
