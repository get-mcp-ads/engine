BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS client_memory_entries_target_group_idx ON client_memory_entries (org_id, workspace_id, coalesce(platform,''), coalesce(account_id,''), coalesce(target->>'platform',''), (target->>'metric'), (target->>'direction'), coalesce(target->'group'->>'field',''), lower(coalesce(target->'group'->>'value',''))) WHERE deleted_at IS NULL AND target IS NOT NULL;
DROP INDEX IF EXISTS client_memory_entries_target_idx;
COMMIT;
