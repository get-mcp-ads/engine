CREATE TABLE IF NOT EXISTS creative_briefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  clerk_user_id text NOT NULL,
  platform text NOT NULL,
  account_id text NOT NULL,
  profile jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT creative_briefs_account_idx UNIQUE(org_id,clerk_user_id,platform,account_id)
);
CREATE TABLE IF NOT EXISTS creative_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  clerk_user_id text NOT NULL,
  platform text NOT NULL,
  account_id text NOT NULL,
  request_id uuid NOT NULL,
  request_config jsonb NOT NULL,
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  share_token_hash text,
  share_expires_at timestamptz,
  CONSTRAINT creative_reviews_request_idx UNIQUE(org_id,clerk_user_id,request_id)
);
CREATE INDEX IF NOT EXISTS creative_reviews_owner_idx ON creative_reviews(org_id,clerk_user_id,platform,account_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS creative_reviews_share_idx ON creative_reviews(share_token_hash) WHERE share_token_hash IS NOT NULL;
