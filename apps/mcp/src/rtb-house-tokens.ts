import { RtbHouseClient, RtbHouseError, RTB_ROTATION_WINDOW_MS } from "@get-mcp-ads/db/rtbhouse";
import { decryptToken, encryptToken } from "./crypto";
import type { Sql } from "./db";
import type { Env } from "./types";

type Row = { id: string; encrypted_access_token: string; account_ids: string[]; metadata: Record<string, unknown> | null };
export class RtbConnectionError extends Error {}

export async function maintainRtbToken(sql: Sql, env: Env, orgId: string, connectionId?: string): Promise<void> {
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error("Token encryption is not configured.");
  const lease = crypto.randomUUID();
  const [row] = await sql`
    UPDATE ad_connections SET metadata = COALESCE(metadata, '{}'::jsonb) ||
      jsonb_build_object('rtbLease', ${lease}::text, 'rtbLeaseUntil', (now() + interval '2 minutes')::text)
    WHERE org_id = ${orgId} AND platform = 'rtb_house' AND status = 'active'
      AND id = coalesce(${connectionId ?? null}::uuid,(SELECT id FROM ad_connections WHERE org_id=${orgId} AND platform='rtb_house' AND status='active' ORDER BY created_at,id LIMIT 1))
      AND COALESCE(metadata->>'authMethod', 'api_token') = 'api_token'
      AND COALESCE((metadata->>'rtbLeaseUntil')::timestamptz, '-infinity') < now()
    RETURNING id, encrypted_access_token, account_ids, metadata
  ` as Row[];
  if (!row) return;
  let rotated = false;
  try {
    const token = await decryptToken(row.encrypted_access_token, env.TOKEN_ENCRYPTION_KEY);
    const api = new RtbHouseClient(token);
    const details = await api.tokenDetails();
    let encrypted = row.encrypted_access_token;
    let expiry = details.expiresAt;
    if (!Number.isFinite(Date.parse(expiry))) throw new Error("RTB House returned an invalid token expiry.");
    if (Date.parse(expiry) - Date.now() <= RTB_ROTATION_WINDOW_MS) {
      const next = await api.rotate();
      rotated = true;
      if (!next.token || !Number.isFinite(Date.parse(next.expiresAt))) throw new Error("RTB House returned invalid rotation metadata.");
      encrypted = await encryptToken(next.token, env.TOKEN_ENCRYPTION_KEY);
      expiry = next.expiresAt;
    }
    await sql`
      UPDATE ad_connections SET encrypted_access_token = ${encrypted},
        metadata = (metadata - 'rtbLease' - 'rtbLeaseUntil') ||
          jsonb_build_object('expiresAt', ${expiry}::text, 'rtbCheckedAt', now()::text), updated_at = now()
      WHERE id = ${row.id} AND encrypted_access_token = ${row.encrypted_access_token}
        AND metadata->>'rtbLease' = ${lease}
    `;
  } catch (error) {
    const invalid = rotated || error instanceof RtbHouseError && error.status === 401;
    await sql`
      UPDATE ad_connections SET status = CASE WHEN ${invalid} THEN 'expired'::connection_status ELSE status END,
        metadata = (metadata - 'rtbLease' - 'rtbLeaseUntil') || jsonb_build_object('rtbCheckedAt', now()::text)
      WHERE id = ${row.id} AND encrypted_access_token = ${row.encrypted_access_token} AND metadata->>'rtbLease' = ${lease}
    `;
    throw new RtbConnectionError(invalid ? "Reconnect RTB House in Sources: the token could not be renewed." : "RTB House token maintenance failed. Try again later.");
  }
}

export async function rtbConfig(sql: Sql, env: Env, orgId: string, advertiserId: unknown, connectionId?: string) {
  const read = async () => (await sql`
    SELECT id, encrypted_access_token, account_ids, metadata FROM ad_connections
    WHERE org_id = ${orgId} AND platform = 'rtb_house' AND status = 'active'
      AND id = coalesce(${connectionId ?? null}::uuid,(SELECT id FROM ad_connections WHERE org_id=${orgId} AND platform='rtb_house' AND status='active' ORDER BY created_at,id LIMIT 1))
  ` as Row[])[0];
  let row = await read();
  if (!row) throw new RtbConnectionError("Reconnect RTB House in Sources.");
  const expiry = Date.parse(String(row.metadata?.expiresAt ?? ""));
  if (row.metadata?.authMethod !== "basic" && (!Number.isFinite(expiry) || expiry - Date.now() <= RTB_ROTATION_WINDOW_MS)) {
    await maintainRtbToken(sql, env, orgId, row.id);
    row = await read();
  }
  if (!row || !row.account_ids.includes(String(advertiserId))) throw new RtbConnectionError("This RTB House advertiser is no longer selected. Check Sources.");
  if (Date.parse(String(row.metadata?.rtbLeaseUntil ?? "")) > Date.now()) throw new RtbConnectionError("RTB House token renewal is in progress. Retry shortly.");
  return { accessToken: await decryptToken(row.encrypted_access_token, env.TOKEN_ENCRYPTION_KEY!) };
}

export async function maintainRtbConnections(sql: Sql, env: Env): Promise<void> {
  const rows = await sql`
    SELECT id,org_id FROM ad_connections WHERE platform = 'rtb_house' AND status = 'active'
      AND COALESCE(metadata->>'authMethod', 'api_token') = 'api_token'
      AND COALESCE((metadata->>'rtbCheckedAt')::timestamptz, '-infinity') < now() - interval '6 hours'
    ORDER BY COALESCE((metadata->>'rtbCheckedAt')::timestamptz, '-infinity') LIMIT 100
  ` as { id:string; org_id: string }[];
  for (let offset = 0; offset < rows.length; offset += 10) {
    const results = await Promise.allSettled(rows.slice(offset, offset + 10).map(row => maintainRtbToken(sql, env, row.org_id,row.id)));
    const failed = results.filter(r => r.status === "rejected").length;
    if (failed) console.warn("[rtb-house-maintenance] failed connections:", failed);
  }
}
