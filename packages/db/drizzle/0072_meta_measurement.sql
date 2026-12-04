CREATE TABLE IF NOT EXISTS meta_ads_visitors (
  visitor_id uuid PRIMARY KEY REFERENCES reddit_visitors(id) ON DELETE CASCADE,
  consent_at timestamptz NOT NULL,
  match_data jsonb NOT NULL DEFAULT '{}',
  click_id text,
  click_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS meta_ads_deliveries (
  id text PRIMARY KEY REFERENCES reddit_conversions(id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  discarded_at timestamptz,
  last_status integer,
  reason text
);
CREATE INDEX IF NOT EXISTS meta_ads_deliveries_pending ON meta_ads_deliveries(next_attempt_at)
  WHERE delivered_at IS NULL AND discarded_at IS NULL;

ALTER TABLE meta_ads_visitors ADD COLUMN IF NOT EXISTS consent_revision integer NOT NULL DEFAULT 1;
