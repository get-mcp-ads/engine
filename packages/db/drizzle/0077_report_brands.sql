BEGIN;
CREATE TABLE IF NOT EXISTS report_brands (
  org_id uuid PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL,
  logo text,
  accent text,
  accent_dark text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
