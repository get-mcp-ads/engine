SET lock_timeout = '3s';
ALTER TABLE ad_connections ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ad_connections_org_created_by_idx ON ad_connections(org_id, created_by) WHERE created_by IS NOT NULL;
RESET lock_timeout;
