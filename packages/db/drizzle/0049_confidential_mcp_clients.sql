BEGIN;
ALTER TABLE mcp_clients ADD COLUMN IF NOT EXISTS token_endpoint_auth_method text NOT NULL DEFAULT 'none';
ALTER TABLE mcp_clients ADD COLUMN IF NOT EXISTS client_secret_hash text;
ALTER TABLE mcp_clients ADD CONSTRAINT mcp_client_auth_method CHECK (token_endpoint_auth_method IN ('none','client_secret_basic','client_secret_post'));
ALTER TABLE mcp_clients ADD CONSTRAINT mcp_client_secret_required CHECK ((token_endpoint_auth_method='none' AND client_secret_hash IS NULL) OR (token_endpoint_auth_method<>'none' AND client_secret_hash IS NOT NULL));
COMMIT;
