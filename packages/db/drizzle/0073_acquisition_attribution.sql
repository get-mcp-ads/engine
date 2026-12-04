ALTER TABLE users ADD COLUMN IF NOT EXISTS qualified_signup_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_source text NOT NULL DEFAULT 'web';
ALTER TABLE users ADD COLUMN IF NOT EXISTS utm_source text NOT NULL DEFAULT 'unattributed';
ALTER TABLE users ADD COLUMN IF NOT EXISTS utm_medium text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS utm_campaign text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS utm_content text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS utm_term text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referrer text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS landing_page text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_seen_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS fbclid text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS fbp text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS fbc text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS gclid text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS rdt_cid text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS twclid text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS posthog_anon_id uuid;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_session_id uuid;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_ip text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_user_agent text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS attribution_recorded_at timestamptz;
UPDATE users SET signup_source=CASE WHEN clerk_user_id LIKE 'reseller:%' THEN 'reseller' WHEN clerk_user_id LIKE 'integration:%' THEN 'internal' ELSE 'web' END;
CREATE OR REPLACE FUNCTION classify_signup_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.signup_source := CASE WHEN NEW.clerk_user_id LIKE 'reseller:%' THEN 'reseller' WHEN NEW.clerk_user_id LIKE 'integration:%' THEN 'internal' ELSE 'web' END;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS users_signup_source ON users;
CREATE TRIGGER users_signup_source BEFORE INSERT OR UPDATE OF clerk_user_id ON users FOR EACH ROW EXECUTE FUNCTION classify_signup_source();

CREATE TABLE IF NOT EXISTS signup_contexts (
 token_hash text PRIMARY KEY,
 analytics_visitor_id uuid REFERENCES analytics_visitors(id) ON DELETE SET NULL,
 ads_visitor_id uuid REFERENCES reddit_visitors(id) ON DELETE SET NULL,
 attribution jsonb NOT NULL DEFAULT '{}',
 session_id uuid,
 ip text,
 user_agent text,
 claimed_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '1 day'
);
ALTER TABLE analytics_visitors ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}';
ALTER TABLE analytics_visitors ADD COLUMN IF NOT EXISTS session_id uuid;
ALTER TABLE analytics_visitors ADD COLUMN IF NOT EXISTS session_at timestamptz;

CREATE TABLE IF NOT EXISTS subscription_events (
 id uuid PRIMARY KEY,
 stripe_event_id text NOT NULL,
 event_key text NOT NULL,
 user_id uuid REFERENCES users(id) ON DELETE SET NULL,
 org_id uuid REFERENCES orgs(id) ON DELETE SET NULL,
 name text NOT NULL,
 properties jsonb NOT NULL DEFAULT '{}',
 occurred_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscription_events_user_at ON subscription_events(user_id,occurred_at);
CREATE TABLE IF NOT EXISTS acquisition_daily_checks (
 day date PRIMARY KEY,
 checked_at timestamptz NOT NULL DEFAULT now(),
 counts jsonb NOT NULL
);

INSERT INTO analytics_milestones(id,user_id) SELECT e.id,v.user_id FROM analytics_events e JOIN analytics_visitors v ON v.id=e.visitor_id WHERE e.name='sign_up' AND v.user_id IS NOT NULL ON CONFLICT(id) DO NOTHING;
