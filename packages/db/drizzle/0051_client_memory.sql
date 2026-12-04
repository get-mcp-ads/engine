BEGIN;
CREATE TABLE IF NOT EXISTS client_memory_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  platform text,
  account_id text,
  section text NOT NULL CHECK (section IN ('objective','rules','context','learned')),
  text text NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  rule jsonb,
  author_user_id uuid,
  author text NOT NULL,
  source text NOT NULL DEFAULT 'assistant' CHECK (source IN ('assistant','dashboard')),
  client_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK ((platform IS NULL) = (account_id IS NULL)),
  CHECK (rule IS NULL OR section = 'rules'),
  FOREIGN KEY (org_id, workspace_id) REFERENCES workspaces(org_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS client_memory_entries_scope_idx ON client_memory_entries (org_id, workspace_id, platform, account_id) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS client_journal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('change','note','external')),
  platform text,
  account_id text,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  occurred_at timestamptz,
  action text,
  resource_id text,
  resource_name text,
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 300),
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  outcome text,
  actor_user_id uuid,
  actor text,
  client_label text,
  external_id text,
  audit_id uuid,
  via_gateway boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK ((platform IS NULL) = (account_id IS NULL)),
  CHECK (ends_on >= starts_on),
  FOREIGN KEY (org_id, workspace_id) REFERENCES workspaces(org_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS client_journal_workspace_idx ON client_journal (org_id, workspace_id, ends_on DESC) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS client_journal_external_idx ON client_journal (org_id, platform, account_id, external_id) WHERE kind = 'external';
CREATE UNIQUE INDEX IF NOT EXISTS client_journal_audit_idx ON client_journal (audit_id) WHERE audit_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS client_journal_sync (
  org_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  platform text NOT NULL,
  account_id text NOT NULL,
  synced_until timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'queued',
  error_code text,
  lease_id uuid,
  lease_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, platform, account_id)
);
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS reason text;
COMMIT;
