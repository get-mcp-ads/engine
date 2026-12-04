BEGIN;
ALTER TABLE mcp_auth_codes ADD COLUMN IF NOT EXISTS all_workspaces boolean NOT NULL DEFAULT false;
ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS all_workspaces boolean NOT NULL DEFAULT false;
COMMIT;
