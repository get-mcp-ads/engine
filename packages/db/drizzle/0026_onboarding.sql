ALTER TABLE orgs ADD COLUMN IF NOT EXISTS onboarding_dismissed_at timestamptz;

CREATE TABLE IF NOT EXISTS lifecycle_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, kind)
);
CREATE INDEX IF NOT EXISTS lifecycle_emails_org_idx ON lifecycle_emails(org_id, sent_at DESC);
