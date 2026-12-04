CREATE TABLE IF NOT EXISTS business_clients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 clerk_user_id text NOT NULL,
 request_id uuid NOT NULL,
 profile jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 UNIQUE(org_id,clerk_user_id,request_id)
);
CREATE TABLE IF NOT EXISTS business_reviews (
 id uuid PRIMARY KEY,
 org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 clerk_user_id text NOT NULL,
 client_id uuid NOT NULL REFERENCES business_clients(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 request_config jsonb NOT NULL,
 report jsonb NOT NULL,
 lock_token uuid,
 lock_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz,
 UNIQUE(org_id,clerk_user_id,request_id)
);
CREATE INDEX IF NOT EXISTS business_reviews_owner_idx ON business_reviews(org_id,clerk_user_id,client_id,created_at DESC);
CREATE TABLE IF NOT EXISTS business_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 clerk_user_id text NOT NULL,
 client_id uuid NOT NULL REFERENCES business_clients(id) ON DELETE CASCADE,
 review_id uuid NOT NULL REFERENCES business_reviews(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 body jsonb NOT NULL,
 baseline jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org_id,clerk_user_id,request_id)
);
CREATE INDEX IF NOT EXISTS business_decisions_owner_idx ON business_decisions(org_id,clerk_user_id,client_id,updated_at DESC);
