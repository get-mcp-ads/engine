ALTER TABLE mcp_auth_codes ADD COLUMN IF NOT EXISTS oauth_scope text NOT NULL DEFAULT 'mcp';
ALTER TABLE mcp_auth_codes ADD COLUMN IF NOT EXISTS oidc_nonce text;
ALTER TABLE mcp_auth_codes ADD COLUMN IF NOT EXISTS oidc_identity jsonb;
ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS oauth_scope text NOT NULL DEFAULT 'mcp';
ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS oidc_identity jsonb;
