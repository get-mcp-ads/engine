BEGIN;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS partner text;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS partner_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS orgs_partner_ref_idx ON orgs (partner, partner_ref) WHERE partner_ref IS NOT NULL;
COMMIT;
