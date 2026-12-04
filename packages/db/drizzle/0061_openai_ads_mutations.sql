CREATE TABLE IF NOT EXISTS openai_ads_mutations (
 id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 workspace_id uuid, connection_id uuid NOT NULL REFERENCES ad_connections(id) ON DELETE CASCADE,
 actor text NOT NULL, grant_hash text NOT NULL, request_id uuid NOT NULL, account_id text NOT NULL,
 tool text NOT NULL, fingerprint text NOT NULL, before_state jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('PREVIEW','APPLYING','APPLIED','REJECTED','UNKNOWN')),
 result jsonb, expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org_id,connection_id,actor,grant_hash,request_id)
);
