CREATE TABLE IF NOT EXISTS reddit_visitors (
  id uuid PRIMARY KEY,
  consent_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  org_id uuid REFERENCES orgs(id) ON DELETE CASCADE,
  match_data jsonb NOT NULL DEFAULT '{}',
  click_id text,
  click_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reddit_visitors_user ON reddit_visitors(user_id);
CREATE TABLE IF NOT EXISTS reddit_conversions (
  id text PRIMARY KEY,
  visitor_id uuid NOT NULL REFERENCES reddit_visitors(id) ON DELETE CASCADE,
  event jsonb NOT NULL,
  event_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  discarded_at timestamptz,
  last_status integer
);
CREATE INDEX IF NOT EXISTS reddit_conversions_pending ON reddit_conversions(next_attempt_at)
  WHERE delivered_at IS NULL AND discarded_at IS NULL;
CREATE INDEX IF NOT EXISTS reddit_conversions_visitor ON reddit_conversions(visitor_id, created_at);
