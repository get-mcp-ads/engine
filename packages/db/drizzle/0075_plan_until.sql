BEGIN;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS plan_until timestamptz;
CREATE INDEX IF NOT EXISTS orgs_plan_until_idx ON orgs(plan_until) WHERE plan_until IS NOT NULL;
COMMIT;
