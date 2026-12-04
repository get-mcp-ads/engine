SET lock_timeout = '3s';
CREATE TABLE IF NOT EXISTS admin_spend_exports (
 export_id text NOT NULL, org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 source text NOT NULL, account_key text NOT NULL,
 start_day date NOT NULL, end_day date NOT NULL CHECK(end_day >= start_day AND end_day - start_day < 31),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','ready','failed','unavailable')),
 amount numeric, currency text, error_code text, attempts integer NOT NULL DEFAULT 0,
 checkpoint jsonb NOT NULL DEFAULT '{}', lease_id uuid, lease_until timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz,
 PRIMARY KEY(export_id, org_id, source, account_key, start_day)
);
CREATE INDEX IF NOT EXISTS admin_spend_exports_queue ON admin_spend_exports(next_attempt_at) WHERE status IN ('queued','running');
RESET lock_timeout;
