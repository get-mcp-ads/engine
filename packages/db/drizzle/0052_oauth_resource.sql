BEGIN;
ALTER TABLE mcp_auth_codes ADD COLUMN IF NOT EXISTS resource text;
ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS resource text;
COMMIT;
