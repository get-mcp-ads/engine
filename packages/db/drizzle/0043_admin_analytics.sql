BEGIN;
CREATE TABLE admin_usage_events (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 agent text NOT NULL, source text NOT NULL, tool text NOT NULL, plan text NOT NULL,
 ok boolean NOT NULL, meaningful boolean NOT NULL, duration_ms integer,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_usage_time ON admin_usage_events(created_at,org_id);
CREATE INDEX admin_usage_user ON admin_usage_events(user_id,created_at);
CREATE TABLE admin_country_days (
 visitor_id uuid NOT NULL REFERENCES analytics_visitors(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 day date NOT NULL, country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'),
 PRIMARY KEY(visitor_id,day,country)
);
CREATE OR REPLACE FUNCTION admin_forget_country() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.revoked_at IS NOT NULL OR NEW.expires_at<=now() THEN DELETE FROM admin_country_days WHERE visitor_id=NEW.id; END IF; RETURN NEW;
END $$;
CREATE TRIGGER admin_country_withdrawal AFTER UPDATE OF revoked_at,expires_at ON analytics_visitors FOR EACH ROW EXECUTE FUNCTION admin_forget_country();
CREATE TABLE admin_snapshots (
 day date PRIMARY KEY, captured_at timestamptz NOT NULL DEFAULT now(),
 users integer NOT NULL, workspaces integer NOT NULL, organizations integer NOT NULL,
 accounts integer NOT NULL, plans jsonb NOT NULL
);
CREATE TABLE admin_settings (id boolean PRIMARY KEY DEFAULT true CHECK(id), started_at timestamptz NOT NULL DEFAULT now());
INSERT INTO admin_settings DEFAULT VALUES;
CREATE OR REPLACE FUNCTION admin_account_key(source text,account text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT CASE
 WHEN source='meta_ads' THEN regexp_replace(account,'^act_','')
 WHEN source='google_ads' THEN replace(account,'-','') ELSE account END $$;
CREATE VIEW admin_account_grants AS
SELECT wa.org_id,wa.workspace_id,wa.platform source,wa.account_id,
 admin_account_key(wa.platform,wa.account_id) account_key,
 a.info->>'currency' currency,a.info->>'country' country,
 o.plan,o.created_at org_created_at,o.extra_accounts
FROM workspace_accounts wa
JOIN workspaces w ON w.id=wa.workspace_id AND w.org_id=wa.org_id AND w.archived_at IS NULL
JOIN orgs o ON o.id=wa.org_id
JOIN ad_connections c ON c.org_id=wa.org_id AND c.platform::text=wa.platform AND c.status='active' AND c.account_ids ? wa.account_id
LEFT JOIN LATERAL (SELECT value info FROM jsonb_array_elements(coalesce(c.metadata->'available','[]'::jsonb))
 WHERE admin_account_key(wa.platform,value->>'id')=admin_account_key(wa.platform,wa.account_id) LIMIT 1) a ON true
WHERE wa.platform NOT IN ('ga4','search_console') AND coalesce(a.info->>'manager','false')<>'true';
CREATE TABLE admin_spend_ranges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), start_day date NOT NULL,end_day date NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(), CHECK(start_day<=end_day), UNIQUE(start_day,end_day)
);
INSERT INTO admin_spend_ranges(start_day,end_day) VALUES(current_date-90,current_date-1);
CREATE TABLE admin_spend_days (
 source text NOT NULL, account_key text NOT NULL, day date NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','ready','failed','unavailable')),
 amount numeric, currency text, timezone text,
 error_code text, attempts integer NOT NULL DEFAULT 0,
 checkpoint jsonb NOT NULL DEFAULT '{}',lease_id uuid,lease_until timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz,
 PRIMARY KEY(source,account_key,day)
);
CREATE INDEX admin_spend_queue ON admin_spend_days(next_attempt_at,day) WHERE status IN ('queued','running');
CREATE INDEX admin_spend_date ON admin_spend_days(day,source);
CREATE TABLE admin_fx_rates (day date NOT NULL,currency text NOT NULL,units_per_eur numeric NOT NULL CHECK(units_per_eur>0),PRIMARY KEY(day,currency));
CREATE OR REPLACE FUNCTION admin_take_snapshot() RETURNS void LANGUAGE sql AS $$
 INSERT INTO admin_snapshots(day,users,workspaces,organizations,accounts,plans)
 SELECT (now() AT TIME ZONE 'UTC')::date,(SELECT count(*) FROM users),
 (SELECT count(*) FROM workspaces WHERE archived_at IS NULL),(SELECT count(*) FROM orgs),
 (SELECT count(*) FROM (SELECT DISTINCT source,account_key FROM admin_account_grants) a),
 (SELECT coalesce(jsonb_object_agg(plan,n),'{}') FROM (SELECT plan,count(*) n FROM orgs GROUP BY plan) p)
 ON CONFLICT(day) DO UPDATE SET users=excluded.users,workspaces=excluded.workspaces,organizations=excluded.organizations,
 accounts=excluded.accounts,plans=excluded.plans,captured_at=now();
$$;
SELECT admin_take_snapshot();
COMMIT;
