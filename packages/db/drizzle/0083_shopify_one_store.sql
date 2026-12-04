CREATE UNIQUE INDEX IF NOT EXISTS ad_connections_shopify_store
  ON ad_connections ((metadata->>'shop'))
  WHERE platform = 'shopify' AND status = 'active';
