ALTER TABLE orgs ADD COLUMN IF NOT EXISTS extra_accounts integer NOT NULL DEFAULT 0;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS extra_seats integer NOT NULL DEFAULT 0;

ALTER TABLE orgs ADD COLUMN IF NOT EXISTS billing_status text;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS current_period_end timestamptz;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS billing_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  org_id uuid REFERENCES orgs(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE orgs ADD COLUMN IF NOT EXISTS stripe_schedule_id text;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS pending_plan plan;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS pending_plan_at timestamptz;

ALTER TABLE orgs ADD COLUMN IF NOT EXISTS pending_cadence text;
