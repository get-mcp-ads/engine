import { shopifyShopDomain } from "@get-mcp-ads/db/shopify";
import { workspaceSql } from "@/lib/workspace-db";

type Sql = typeof workspaceSql;

export async function handleShopifyWebhook(topic: string, shop: string | null, triggeredAt: string | null, sql: Sql = workspaceSql): Promise<"done" | "ignored"> {
  const store = shopifyShopDomain(shop);
  if (!store) return "ignored";
  if (topic === "app/uninstalled") {
    const at = Number.isFinite(Date.parse(triggeredAt ?? "")) ? new Date(Date.parse(triggeredAt!)).toISOString() : new Date().toISOString();
    await sql`UPDATE ad_connections SET status = 'revoked', encrypted_access_token = NULL, encrypted_refresh_token = NULL, updated_at = now(),
        metadata = (coalesce(metadata, '{}'::jsonb) - 'shopifyLease' - 'shopifyLeaseUntil') || jsonb_build_object('expiredReason', 'app_uninstalled', 'hasRefreshToken', false)
      WHERE platform = 'shopify' AND metadata->>'shop' = ${store} AND status = 'active'
        AND coalesce((metadata->>'connectedAt')::timestamptz, '-infinity') < ${at}::timestamptz`;
    return "done";
  }
  if (topic === "shop/redact") {
    await sql`DELETE FROM ad_connections WHERE platform = 'shopify' AND metadata->>'shop' = ${store} AND status <> 'active'`;
    return "done";
  }
  return topic === "customers/data_request" || topic === "customers/redact" ? "done" : "ignored";
}
