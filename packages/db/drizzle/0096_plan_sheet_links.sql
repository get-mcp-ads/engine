BEGIN;
ALTER TABLE client_memory_entries ADD COLUMN IF NOT EXISTS plan_link_id uuid;
CREATE INDEX IF NOT EXISTS client_memory_entries_plan_link_idx ON client_memory_entries (plan_link_id) WHERE plan_link_id IS NOT NULL AND deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS plan_sheet_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    provider text NOT NULL CHECK (provider IN ('google_drive','sharepoint')),
    connection_id uuid NOT NULL,
    url text NOT NULL,
    file_id text NOT NULL,
    namespace text,
    resource_key text,
    file_name text,
    tab text,
    mapping jsonb NOT NULL,
    version text,
    digest text,
    status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','failing')),
    error_code text,
    error_message text,
    warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
    targets integer NOT NULL DEFAULT 0,
    failures integer NOT NULL DEFAULT 0,
    last_checked_at timestamptz,
    last_read_at timestamptz,
    last_changed_at timestamptz,
    next_check_at timestamptz NOT NULL DEFAULT now(),
    lease_until timestamptz,
    created_by_user_id uuid,
    created_by text NOT NULL,
    client_label text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    FOREIGN KEY (org_id, workspace_id) REFERENCES workspaces(org_id, id) ON DELETE CASCADE
  );
CREATE UNIQUE INDEX IF NOT EXISTS plan_sheet_links_file_idx ON plan_sheet_links (org_id, workspace_id, file_id, coalesce(tab,'')) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS plan_sheet_links_due_idx ON plan_sheet_links (next_check_at) WHERE deleted_at IS NULL;
COMMIT;
