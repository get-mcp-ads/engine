BEGIN;
CREATE TABLE IF NOT EXISTS ad_rotations (
    id uuid PRIMARY KEY,
    org_id text NOT NULL,
    workspace_id text NOT NULL,
    created_by text NOT NULL,
    request_id text,
    platform text NOT NULL,
    account_id text NOT NULL,
    settings jsonb NOT NULL,
    proposal jsonb NOT NULL,
    state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','applied','partial')),
    results jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    applied_at timestamptz,
    applied_by text
  );
CREATE UNIQUE INDEX IF NOT EXISTS ad_rotations_request_idx ON ad_rotations (org_id, workspace_id, created_by, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ad_rotations_account_idx ON ad_rotations (org_id, workspace_id, account_id, created_at DESC);
CREATE TABLE IF NOT EXISTS ad_rotation_archive (
    org_id text NOT NULL,
    workspace_id text NOT NULL,
    platform text NOT NULL,
    account_id text NOT NULL,
    ad_id text NOT NULL,
    rotation_id uuid NOT NULL,
    adset_id text,
    campaign_id text,
    name text,
    snapshot jsonb NOT NULL,
    metrics jsonb NOT NULL,
    state text NOT NULL DEFAULT 'archiving' CHECK (state IN ('archiving','archived','failed')),
    error text,
    archived_by text NOT NULL,
    archived_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, platform, ad_id)
  );
CREATE INDEX IF NOT EXISTS ad_rotation_archive_account_idx ON ad_rotation_archive (org_id, workspace_id, account_id, archived_at DESC);
CREATE TABLE IF NOT EXISTS ad_rotation_schedules (
    org_id text NOT NULL,
    workspace_id text NOT NULL,
    platform text NOT NULL,
    account_id text NOT NULL,
    settings jsonb NOT NULL,
    weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
    timezone text NOT NULL,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    next_run_at timestamptz NOT NULL,
    last_run_at timestamptz,
    last_rotation_id uuid,
    last_error text,
    PRIMARY KEY (org_id, workspace_id, platform, account_id)
  );
CREATE INDEX IF NOT EXISTS ad_rotation_schedules_due_idx ON ad_rotation_schedules (next_run_at);
COMMIT;
