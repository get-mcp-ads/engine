import { refreshXAdsToken } from "./x-ads";
export type XTokenSql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<XTokenRow[]>;
export type XTokenRow = { id: string; encrypted_access_token: string; encrypted_refresh_token: string | null; account_ids: string[]; metadata: Record<string, unknown> | null };
type Options = { connectionId?: string; clientId: string; clientSecret: string; encrypt: (s: string) => Promise<string>; decrypt: (s: string) => Promise<string> };

export async function xAdsConnection(sql: XTokenSql, orgId: string, options: Options) {
  const read = async () => (await sql`SELECT id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata FROM ad_connections WHERE org_id = ${orgId} AND platform = 'x_ads' AND status = 'active' AND (${options.connectionId ?? null}::uuid IS NULL OR id=${options.connectionId ?? null}::uuid) ORDER BY created_at,id`)[0];
  let row = await read();
  if (!row) throw new Error("Connect X Ads in Sources.");
  const expires = Date.parse(String(row.metadata?.expiresAt ?? ""));
  if (!Number.isFinite(expires) || expires < Date.now() + 60_000) {
    if (!options.clientId || !options.clientSecret || !row.encrypted_refresh_token) throw new Error("X Ads authorization is not renewable. Reconnect X Ads.");
    const lease = crypto.randomUUID();
    const [claimed] = await sql`UPDATE ad_connections SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('xLease', ${lease}::text, 'xLeaseUntil', (now() + interval '1 minute')::text)
      WHERE id = ${row.id} AND status = 'active' AND encrypted_refresh_token = ${row.encrypted_refresh_token}
      AND COALESCE((metadata->>'xLeaseUntil')::timestamptz, '-infinity') < now()
      RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
    if (!claimed) throw new Error("X authorization changed or is being renewed. Retry shortly.");
    try {
      const next = await refreshXAdsToken(options.clientId, options.clientSecret, await options.decrypt(claimed.encrypted_refresh_token!));
      const encryptedAccess = await options.encrypt(next.accessToken);
      const encryptedRefresh = await options.encrypt(next.refreshToken);
      const saved = await sql`UPDATE ad_connections SET encrypted_access_token = ${encryptedAccess}, encrypted_refresh_token = ${encryptedRefresh},
        metadata = (metadata - 'xLease' - 'xLeaseUntil') || jsonb_build_object('expiresAt', ${next.expiresAt}::text, 'scope', ${next.scope ?? String(claimed.metadata?.scope ?? "")}::text), updated_at = now()
        WHERE id = ${claimed.id} AND status = 'active' AND encrypted_refresh_token = ${claimed.encrypted_refresh_token} AND metadata->>'xLease' = ${lease}
        RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
      if (!saved.length) throw new Error("X connection changed while renewing.");
    } catch {
      await sql`UPDATE ad_connections SET status = 'expired', metadata = metadata - 'xLease' - 'xLeaseUntil'
        WHERE id = ${claimed.id} AND encrypted_refresh_token = ${claimed.encrypted_refresh_token} AND metadata->>'xLease' = ${lease}`;
      throw new Error("X authorization could not be renewed safely. Reconnect X Ads in Sources.");
    }
    row = await read();
  }
  if (!row) throw new Error("Reconnect X Ads in Sources.");
  return { accessToken: await options.decrypt(row.encrypted_access_token), allowedAccountIds: row.account_ids, scope: String(row.metadata?.scope ?? "") };
}
