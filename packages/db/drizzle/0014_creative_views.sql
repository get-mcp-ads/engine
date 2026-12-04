CREATE TABLE IF NOT EXISTS creative_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  clerk_user_id text NOT NULL,
  name text NOT NULL,
  client_label text,
  config jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS creative_views_owner_idx ON creative_views(org_id,clerk_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS creative_views_name_idx ON creative_views
  (org_id,clerk_user_id,lower(name),lower(coalesce(client_label,'')),(config->>'platform'),(config->>'account_id'))
  WHERE deleted_at IS NULL;
