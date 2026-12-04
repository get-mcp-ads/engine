import { appleTokens, appleSigningConfig, AppleAdsError } from "./apple-ads";

export type AppleSql = (strings: TemplateStringsArray, ...values: any[]) => Promise<any[]>;
type Row = { id: string; encrypted_access_token: string; encrypted_refresh_token: string | null; account_ids: string[]; metadata: Record<string, unknown> | null };
type Cipher = { encrypt(value: string): Promise<string>; decrypt(value: string): Promise<string> };
export class AppleConnectionError extends Error {}

export async function appleConnection(sql: AppleSql, env: Record<string, string | undefined>, cipher: Cipher, orgId: string, accountId?: string, connectionId?: string) {
  const read = async () => (await sql`SELECT id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata
    FROM ad_connections WHERE org_id = ${orgId} AND platform = 'apple_ads' AND status = 'active' AND (${connectionId ?? null}::uuid IS NULL OR id=${connectionId ?? null}::uuid)
      AND (${accountId ?? null}::text IS NULL OR account_ids ? ${accountId ?? null}::text) ORDER BY created_at,id` as Row[])[0];
  let row = await read();
  if (!row) throw new AppleConnectionError("Connect Apple Ads in Sources.");
  if (accountId !== undefined && !row.account_ids.includes(accountId)) throw new AppleConnectionError("This Apple ad account is no longer selected in Sources.");
  const expiry = Date.parse(String(row.metadata?.expiresAt ?? ""));
  if (!Number.isFinite(expiry) || expiry <= Date.now() + 120_000) {
    const config = appleSigningConfig(env);
    const lease = crypto.randomUUID();
    const [claimed] = await sql`UPDATE ad_connections SET metadata = COALESCE(metadata, '{}'::jsonb) ||
      jsonb_build_object('appleLease', ${lease}::text, 'appleLeaseUntil', (now() + interval '2 minutes')::text)
      WHERE id = ${row.id} AND status = 'active' AND encrypted_access_token = ${row.encrypted_access_token}
        AND COALESCE((metadata->>'appleLeaseUntil')::timestamptz, '-infinity') < now()
      RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata` as Row[];
    if (!claimed) throw new AppleConnectionError("Apple authorization is being refreshed. Retry shortly.");
    let received = false;
    try {
      if (!claimed.encrypted_refresh_token) throw new AppleConnectionError("Reconnect Apple Ads: no refresh token is available.");
      const tokens = await appleTokens(config, { refreshToken: await cipher.decrypt(claimed.encrypted_refresh_token) });
      received = true;
      const access = await cipher.encrypt(tokens.access_token);
      const refresh = tokens.refresh_token ? await cipher.encrypt(tokens.refresh_token) : claimed.encrypted_refresh_token;
      const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();
      await sql`UPDATE ad_connections SET encrypted_access_token = ${access}, encrypted_refresh_token = ${refresh},
        metadata = (metadata - 'appleLease' - 'appleLeaseUntil') || jsonb_build_object('expiresAt', ${expiresAt}::text), updated_at = now()
        WHERE id = ${claimed.id} AND status = 'active' AND encrypted_access_token = ${claimed.encrypted_access_token}
          AND metadata->>'appleLease' = ${lease}`;
    } catch (error) {
      const invalid = received || error instanceof AppleConnectionError || error instanceof AppleAdsError && error.code === "INVALID_GRANT";
      await sql`UPDATE ad_connections SET status = CASE WHEN ${invalid} THEN 'expired'::connection_status ELSE status END,
        metadata = metadata - 'appleLease' - 'appleLeaseUntil'
        WHERE id = ${claimed.id} AND encrypted_access_token = ${claimed.encrypted_access_token} AND metadata->>'appleLease' = ${lease}`;
      throw new AppleConnectionError(invalid ? "Reconnect Apple Ads in Sources: the authorization could not be renewed." : "Apple token refresh failed. Try again later.");
    }
    row = await read();
  }
  if (!row || accountId !== undefined && !row.account_ids.includes(accountId)) throw new AppleConnectionError("Apple connection or account selection changed. Check Sources.");
  if (Date.parse(String(row.metadata?.appleLeaseUntil ?? "")) > Date.now()) throw new AppleConnectionError("Apple authorization is being refreshed. Retry shortly.");
  const finalExpiry = Date.parse(String(row.metadata?.expiresAt ?? ""));
  if (!Number.isFinite(finalExpiry) || finalExpiry <= Date.now()) throw new AppleConnectionError("Apple authorization expired. Reconnect in Sources.");
  return { accessToken: await cipher.decrypt(row.encrypted_access_token) };
}
