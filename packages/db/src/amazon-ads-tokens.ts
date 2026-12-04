import { amazonAccount, refreshAmazonToken } from "./amazon-ads";
import type { XTokenSql } from "./x-ads-tokens";
type Options = { connectionId?: string; clientId: string; clientSecret: string; encrypt: (s: string) => Promise<string>; decrypt: (s: string) => Promise<string> };

export async function amazonAdsConnection(sql: XTokenSql, orgId: string, options: Options) {
  if (!options.clientId || !options.clientSecret) throw new Error("Amazon Ads OAuth credentials are missing.");
  const read = async () => (await sql`SELECT id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata FROM ad_connections WHERE org_id = ${orgId} AND platform = 'amazon_ads' AND status = 'active' AND (${options.connectionId ?? null}::uuid IS NULL OR id=${options.connectionId ?? null}::uuid) ORDER BY created_at,id`)[0];
  let row = await read();
  if (!row) throw new Error("Connect Amazon Ads in Sources.");
  const expires = Date.parse(String(row.metadata?.expiresAt ?? ""));
  if (!Number.isFinite(expires) || expires < Date.now() + 60_000) {
    if (!row.encrypted_refresh_token) throw new Error("Reconnect Amazon Ads to grant renewable access.");
    const lease = crypto.randomUUID();
    const [claimed] = await sql`UPDATE ad_connections SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('amazonLease', ${lease}::text, 'amazonLeaseUntil', (now() + interval '1 minute')::text)
      WHERE id = ${row.id} AND status = 'active' AND encrypted_refresh_token = ${row.encrypted_refresh_token} AND encrypted_access_token = ${row.encrypted_access_token}
      AND COALESCE((metadata->>'amazonLeaseUntil')::timestamptz, '-infinity') < now()
      RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
    if (!claimed) throw new Error("Amazon authorization changed or is being renewed. Retry shortly.");
    try {
      const next = await refreshAmazonToken(options.clientId, options.clientSecret, await options.decrypt(claimed.encrypted_refresh_token!));
      const access = await options.encrypt(next.accessToken), refresh = await options.encrypt(next.refreshToken);
      const saved = await sql`UPDATE ad_connections SET encrypted_access_token = ${access}, encrypted_refresh_token = ${refresh},
        metadata = (metadata - 'amazonLease' - 'amazonLeaseUntil') || jsonb_build_object('expiresAt', ${next.expiresAt}::text), updated_at = now()
        WHERE id = ${claimed.id} AND status = 'active' AND encrypted_refresh_token = ${claimed.encrypted_refresh_token} AND metadata->>'amazonLease' = ${lease}
        RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
      if (!saved.length) throw new Error("Amazon connection changed while renewing.");
    } catch {
      await sql`UPDATE ad_connections SET status = 'expired', metadata = metadata - 'amazonLease' - 'amazonLeaseUntil'
        WHERE id = ${claimed.id} AND encrypted_refresh_token = ${claimed.encrypted_refresh_token} AND metadata->>'amazonLease' = ${lease}`;
      throw new Error("Amazon authorization could not be renewed safely. Reconnect Amazon Ads.");
    }
    row = await read();
  }
  if (!row) throw new Error("Reconnect Amazon Ads in Sources.");
  const allowedAccountIds = row.account_ids ?? [];
  allowedAccountIds.forEach(amazonAccount);
  const available = Array.isArray(row.metadata?.available) ? row.metadata.available as { id: string; currency?: string; timezone?: string }[] : [];
  const profiles = Object.fromEntries(available.filter(a => allowedAccountIds.includes(a.id)).map(a => [a.id, { currency: a.currency ?? null, timezone: a.timezone ?? null }]));
  return { accessToken: await options.decrypt(row.encrypted_access_token), clientId: options.clientId, allowedAccountIds, profiles };
}
