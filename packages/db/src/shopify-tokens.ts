import { refreshShopifyToken, shopifyShopDomain, ShopifyTokenError, type ShopifyTokens } from "./shopify";

export type ShopifyTokenRow = { id: string; encrypted_access_token: string | null; encrypted_refresh_token: string | null; account_ids: string[] | null; metadata: Record<string, unknown> | null };
export type ShopifyTokenSql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<ShopifyTokenRow[]>;

type Options = {
  connectionId?: string;
  clientId: string;
  clientSecret: string;
  encrypt: (plain: string) => Promise<string> | string;
  decrypt: (sealed: string) => Promise<string> | string;
  refresh?: (shop: string, clientId: string, clientSecret: string, refreshToken: string) => Promise<ShopifyTokens>;
  now?: () => number;
};

export class ShopifyConnectionError extends Error {
  constructor(message: string, readonly reconnect: boolean) {
    super(message);
    this.name = "ShopifyConnectionError";
  }
}

const RECONNECT = "Reconnect Shopify: open Get MCP Ads from the store's Shopify admin (Apps) and approve access again.";

export async function shopifyConnection(sql: ShopifyTokenSql, orgId: string, options: Options): Promise<{ shop: string; accessToken: string; scope: string }> {
  const now = options.now ?? Date.now;
  const read = async () => (await sql`SELECT id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata FROM ad_connections
    WHERE org_id = ${orgId} AND platform = 'shopify' AND status = 'active' AND (${options.connectionId ?? null}::uuid IS NULL OR id = ${options.connectionId ?? null}::uuid)
    ORDER BY created_at, id`)[0];
  let row = await read();
  if (!row) throw new ShopifyConnectionError(RECONNECT, true);
  const shop = shopifyShopDomain(row.metadata?.shop);
  if (!shop) throw new ShopifyConnectionError(RECONNECT, true);

  const expires = Date.parse(String(row.metadata?.expiresAt ?? ""));
  if (!Number.isFinite(expires) || expires < now() + 120_000) {
    if (!options.clientId || !options.clientSecret) throw new ShopifyConnectionError("Shopify is not available on this deployment.", false);
    if (!row.encrypted_refresh_token) throw new ShopifyConnectionError(RECONNECT, true);
    const lease = crypto.randomUUID();
    const [claimed] = await sql`UPDATE ad_connections SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('shopifyLease', ${lease}::text, 'shopifyLeaseUntil', (now() + interval '1 minute')::text)
      WHERE id = ${row.id} AND status = 'active' AND encrypted_refresh_token = ${row.encrypted_refresh_token}
        AND COALESCE((metadata->>'shopifyLeaseUntil')::timestamptz, '-infinity') < now()
      RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
    if (!claimed) {
      row = await read();
      const fresh = Date.parse(String(row?.metadata?.expiresAt ?? ""));
      if (!row?.encrypted_access_token || !Number.isFinite(fresh) || fresh < now() + 5_000)
        throw new ShopifyConnectionError("The Shopify authorization is being renewed. Try again in a few seconds.", false);
    } else {
      let next: ShopifyTokens;
      try {
        next = await (options.refresh ?? refreshShopifyToken)(shop, options.clientId, options.clientSecret, await options.decrypt(claimed.encrypted_refresh_token!));
      } catch (error) {
        if (error instanceof ShopifyTokenError && error.terminal) {
          await sql`UPDATE ad_connections SET status = 'expired', metadata = (metadata - 'shopifyLease' - 'shopifyLeaseUntil') || jsonb_build_object('expiredReason', 'refresh_refused'), updated_at = now()
            WHERE id = ${claimed.id} AND encrypted_refresh_token = ${claimed.encrypted_refresh_token} AND metadata->>'shopifyLease' = ${lease}`;
          throw new ShopifyConnectionError(RECONNECT, true);
        }
        await sql`UPDATE ad_connections SET metadata = metadata - 'shopifyLease' - 'shopifyLeaseUntil'
          WHERE id = ${claimed.id} AND metadata->>'shopifyLease' = ${lease}`;
        throw new ShopifyConnectionError("Shopify did not renew the authorization just now. Try again in a moment.", false);
      }
      const [encryptedAccess, encryptedRefresh] = [await options.encrypt(next.accessToken), await options.encrypt(next.refreshToken)];
      const saved = await sql`UPDATE ad_connections SET encrypted_access_token = ${encryptedAccess}, encrypted_refresh_token = ${encryptedRefresh},
        metadata = (metadata - 'shopifyLease' - 'shopifyLeaseUntil') || jsonb_build_object(
          'expiresAt', ${next.expiresAt}::text, 'refreshExpiresAt', ${next.refreshExpiresAt}::text,
          'scope', ${next.scope || String(claimed.metadata?.scope ?? "")}::text), updated_at = now()
        WHERE id = ${claimed.id} AND status = 'active' AND encrypted_refresh_token = ${claimed.encrypted_refresh_token} AND metadata->>'shopifyLease' = ${lease}
        RETURNING id, encrypted_access_token, encrypted_refresh_token, account_ids, metadata`;
      row = saved[0] ?? await read();
    }
  }
  if (!row?.encrypted_access_token) throw new ShopifyConnectionError(RECONNECT, true);
  const current = shopifyShopDomain(row.metadata?.shop);
  if (current !== shop) throw new ShopifyConnectionError(RECONNECT, true);
  return { shop, accessToken: await options.decrypt(row.encrypted_access_token), scope: String(row.metadata?.scope ?? "") };
}
