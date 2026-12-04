CREATE TABLE IF NOT EXISTS billing_checkout_attempts (
  org_id uuid PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  params jsonb NOT NULL,
  session_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS trial_used_at timestamptz;
CREATE TABLE IF NOT EXISTS billing_locks (
  org_id uuid PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  owner uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
