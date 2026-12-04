BEGIN;
CREATE TABLE IF NOT EXISTS client_report_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  created_by text NOT NULL,
  report_key text NOT NULL,
  client text,
  period_since date NOT NULL,
  period_until date NOT NULL,
  snapshot jsonb NOT NULL,
  token_hash text UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS client_report_shares_org_idx ON client_report_shares(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS client_report_shares_key_idx ON client_report_shares(org_id, report_key) WHERE token_hash IS NOT NULL;
COMMIT;
