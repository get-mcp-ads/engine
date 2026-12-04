CREATE TABLE IF NOT EXISTS campaign_launches (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  clerk_user_id text NOT NULL,
  request_id uuid NOT NULL,
  input_hash text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  plan_hash text NOT NULL,
  plan jsonb NOT NULL,
  steps jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_launches_request_idx
  ON campaign_launches(org_id, clerk_user_id, request_id);
CREATE INDEX IF NOT EXISTS campaign_launches_owner_idx
  ON campaign_launches(org_id, clerk_user_id, created_at DESC);
