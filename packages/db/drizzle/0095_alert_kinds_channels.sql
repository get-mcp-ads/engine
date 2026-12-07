CREATE TABLE IF NOT EXISTS alert_channels (
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('slack','teams')),
  encrypted_url text NOT NULL,
  masked_url text NOT NULL,
  request_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_test_request_id uuid,
  last_test_at timestamptz,
  last_test_ok boolean,
  last_error text,
  PRIMARY KEY (org_id, workspace_id, kind)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS alert_chat_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL REFERENCES alert_incidents(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('slack','teams')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  retry_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  status_code integer,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS alert_chat_deliveries_incident_kind ON alert_chat_deliveries (incident_id, kind);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS alert_chat_deliveries_due ON alert_chat_deliveries (state, retry_at);
