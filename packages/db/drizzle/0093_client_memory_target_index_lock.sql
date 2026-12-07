BEGIN;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'client_memory_entries_target_idx' AND indexdef NOT LIKE '%group%') THEN DROP INDEX client_memory_entries_target_idx; END IF; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS client_memory_entries_target_idx ON client_memory_entries (org_id, workspace_id, coalesce(platform,''), coalesce(account_id,''), coalesce(target->>'platform',''), (target->>'metric'), (target->>'direction'), coalesce(target->'group'->>'field',''), lower(coalesce(target->'group'->>'value',''))) WHERE deleted_at IS NULL AND target IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS client_memory_entries_target_group_idx ON client_memory_entries (org_id, workspace_id, coalesce(platform,''), coalesce(account_id,''), coalesce(target->>'platform',''), (target->>'metric'), (target->>'direction'), coalesce(target->'group'->>'field',''), lower(coalesce(target->'group'->>'value',''))) WHERE deleted_at IS NULL AND target IS NOT NULL;
COMMIT;
