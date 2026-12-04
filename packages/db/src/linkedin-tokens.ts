import type { XTokenSql } from "./x-ads-tokens";

type Options = {
  connectionId: string;
  clientId?: string;
  clientSecret?: string;
  encrypt: (value: string) => Promise<string>;
  decrypt: (value: string) => Promise<string>;
  delegate?: () => Promise<{ accessToken: string; allowedAccountIds: string[]; scope: string }>;
};

export async function linkedinConnection(sql: XTokenSql, orgId: string, options: Options) {
  const read = async () => (await sql`SELECT id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata
    FROM ad_connections WHERE org_id = ${orgId} AND id = ${options.connectionId}::uuid
      AND platform = 'linkedin_ads' AND status = 'active'`)[0];
  let row = await read();
  if (!row) throw new Error("Connect LinkedIn Ads in Sources.");
  const expires = Date.parse(String(row.metadata?.expiresAt ?? ""));
  if (!Number.isFinite(expires)) throw new Error("Reconnect LinkedIn Ads to restore its authorization expiry.");
  if (expires < Date.now() + 60_000) {
    if (!row.encrypted_refresh_token) {
      if (expires <= Date.now()) throw new Error("LinkedIn authorization expired. Reconnect LinkedIn Ads in Sources.");
    } else {
      if (!options.clientId || !options.clientSecret) {
        if (options.delegate) return options.delegate();
        throw new Error("LinkedIn OAuth renewal configuration is missing.");
      }
      const refreshExpires = Date.parse(String(row.metadata?.linkedinRefreshExpiresAt ?? ""));
      if (Number.isFinite(refreshExpires) && refreshExpires <= Date.now())
        throw new Error("LinkedIn refresh authorization expired. Reconnect LinkedIn Ads in Sources.");
      const lease = crypto.randomUUID();
      const [claimed] = await sql`UPDATE ad_connections SET metadata = COALESCE(metadata, '{}'::jsonb) ||
          jsonb_build_object('linkedinLease', ${lease}::text, 'linkedinLeaseUntil', (now() + interval '1 minute')::text)
        WHERE org_id = ${orgId} AND id = ${row.id}::uuid AND platform = 'linkedin_ads' AND status = 'active'
          AND encrypted_access_token = ${row.encrypted_access_token} AND encrypted_refresh_token = ${row.encrypted_refresh_token}
          AND COALESCE((metadata->>'linkedinLeaseUntil')::timestamptz, '-infinity') < now()
        RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
      if (!claimed) throw new Error("LinkedIn authorization changed or is being renewed. Retry shortly.");
      try {
        const next = await refreshLinkedInToken(options.clientId, options.clientSecret, await options.decrypt(claimed.encrypted_refresh_token!));
        const access = await options.encrypt(next.accessToken);
        const refresh = next.refreshToken ? await options.encrypt(next.refreshToken) : claimed.encrypted_refresh_token;
        const saved = await sql`UPDATE ad_connections SET encrypted_access_token = ${access}, encrypted_refresh_token = ${refresh},
            metadata = (metadata - 'linkedinLease' - 'linkedinLeaseUntil') ||
              jsonb_build_object('expiresAt', ${next.expiresAt}::text, 'scope', ${next.scope ?? String(claimed.metadata?.scope ?? "")}::text,
                'hasRefreshToken', true, 'linkedinRefreshExpiresAt', ${next.refreshExpiresAt ?? claimed.metadata?.linkedinRefreshExpiresAt ?? null}::text),
            updated_at = now()
          WHERE org_id = ${orgId} AND id = ${claimed.id}::uuid AND platform = 'linkedin_ads' AND status = 'active'
            AND encrypted_access_token = ${claimed.encrypted_access_token} AND encrypted_refresh_token = ${claimed.encrypted_refresh_token}
            AND metadata->>'linkedinLease' = ${lease}
          RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
        if (!saved.length) throw new Error("LinkedIn connection changed while renewing.");
      } catch {
        await sql`UPDATE ad_connections SET status = 'expired', metadata = metadata - 'linkedinLease' - 'linkedinLeaseUntil'
          WHERE org_id = ${orgId} AND id = ${claimed.id}::uuid AND platform = 'linkedin_ads' AND status = 'active'
            AND encrypted_access_token = ${claimed.encrypted_access_token} AND encrypted_refresh_token = ${claimed.encrypted_refresh_token}
            AND metadata->>'linkedinLease' = ${lease}`;
        throw new Error("LinkedIn authorization could not be renewed safely. Reconnect LinkedIn Ads in Sources.");
      }
      row = await read();
    }
  }
  if (!row) throw new Error("Reconnect LinkedIn Ads in Sources.");
  return { accessToken: await options.decrypt(row.encrypted_access_token), allowedAccountIds: row.account_ids ?? [], scope: String(row.metadata?.scope ?? "") };
}

export async function refreshLinkedInToken(clientId: string, clientSecret: string, refreshToken: string) {
  const started = Date.now();
  const response = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }),
  });
  if (!response.ok) throw new Error(`LinkedIn token renewal failed (HTTP ${response.status}).`);
  let payload: Record<string, unknown>;
  try { payload = await response.json() as Record<string, unknown>; }
  catch { throw new Error("LinkedIn returned an invalid renewal response."); }
  if (typeof payload.access_token !== "string" || !payload.access_token ||
      typeof payload.expires_in !== "number" || !Number.isFinite(payload.expires_in) || payload.expires_in <= 0 ||
      payload.refresh_token !== undefined && (typeof payload.refresh_token !== "string" || !payload.refresh_token) ||
      payload.refresh_token_expires_in !== undefined && (typeof payload.refresh_token_expires_in !== "number" || !Number.isFinite(payload.refresh_token_expires_in) || payload.refresh_token_expires_in <= 0))
    throw new Error("LinkedIn returned an invalid renewal response.");
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token as string | undefined,
    expiresAt: new Date(started + payload.expires_in * 1000).toISOString(),
    refreshExpiresAt: typeof payload.refresh_token_expires_in === "number" ? new Date(started + payload.refresh_token_expires_in * 1000).toISOString() : undefined,
    scope: typeof payload.scope === "string" ? payload.scope : undefined,
  };
}
