CREATE TABLE IF NOT EXISTS analytics_visitors (
 id uuid PRIMARY KEY, user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 consent_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 revoked_at timestamptz, swept_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_visitors_user ON analytics_visitors(user_id);
CREATE TABLE IF NOT EXISTS analytics_milestones (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS analytics_events (
 id uuid PRIMARY KEY, visitor_id uuid NOT NULL REFERENCES analytics_visitors(id) ON DELETE CASCADE,
 distinct_id text NOT NULL, name text NOT NULL, properties jsonb NOT NULL DEFAULT '{}',
 event_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz, discarded_at timestamptz,
 attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_events_pending ON analytics_events(next_attempt_at) WHERE delivered_at IS NULL AND discarded_at IS NULL;

CREATE OR REPLACE FUNCTION analytics_event_id(event_name text,event_key text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE b bytea;
BEGIN
 b := substring(sha256(convert_to('gma:analytics:'||lower(regexp_replace(event_name,'([a-z0-9])([A-Z])','\1_\2','g'))||':'||event_key,'UTF8')) from 1 for 16);
 b := set_byte(b,6,(get_byte(b,6) & 15) | 80);
 b := set_byte(b,8,(get_byte(b,8) & 63) | 128);
 RETURN encode(b,'hex')::uuid;
END $$;
