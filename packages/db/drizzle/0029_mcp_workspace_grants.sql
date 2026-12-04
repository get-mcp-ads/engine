BEGIN;
ALTER TABLE mcp_auth_codes ADD COLUMN IF NOT EXISTS workspace_ids uuid[];
ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS workspace_ids uuid[];
COMMIT;
