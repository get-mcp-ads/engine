BEGIN;
ALTER TABLE client_memory_entries ADD COLUMN IF NOT EXISTS target jsonb CHECK (target IS NULL OR section = 'objective');
CREATE UNIQUE INDEX IF NOT EXISTS client_memory_entries_target_idx ON client_memory_entries (org_id, workspace_id, coalesce(platform,''), coalesce(account_id,''), coalesce(target->>'platform',''), (target->>'metric'), (target->>'direction')) WHERE deleted_at IS NULL AND target IS NOT NULL;
COMMIT;
