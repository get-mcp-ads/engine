ALTER TABLE data_identities ADD COLUMN IF NOT EXISTS allowed_accounts jsonb;
ALTER TABLE data_identities ADD COLUMN IF NOT EXISTS require_admin boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS data_sheet_exports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 created_by uuid NOT NULL REFERENCES users(id), request_id uuid NOT NULL, request_hash text NOT NULL,
 revision integer NOT NULL DEFAULT 1, state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','active','paused','archived')),
 config jsonb NOT NULL, destination_id uuid, identity_id uuid, spreadsheet_id text,
 next_run_at timestamptz, last_job_id uuid, committing_until timestamptz, commit_token uuid,
 file_create_attempted_at timestamptz, error_message text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org_id,id), UNIQUE(org_id,created_by,request_id),
 FOREIGN KEY(org_id,destination_id) REFERENCES data_destinations(org_id,id),
 FOREIGN KEY(org_id,identity_id) REFERENCES data_identities(org_id,id)
);
CREATE INDEX IF NOT EXISTS data_sheet_due_idx ON data_sheet_exports(next_run_at) WHERE state='active';
ALTER TABLE data_jobs ADD COLUMN IF NOT EXISTS sheet_export_id uuid;
ALTER TABLE data_jobs ADD COLUMN IF NOT EXISTS sheet_revision integer;
DO $$ BEGIN ALTER TABLE data_jobs ADD CONSTRAINT data_jobs_sheet_export_fk FOREIGN KEY(org_id,sheet_export_id) REFERENCES data_sheet_exports(org_id,id); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS data_jobs_sheet_export_idx ON data_jobs(org_id,sheet_export_id,created_at DESC);
CREATE OR REPLACE FUNCTION data_enqueue_sheet_job(p_org uuid,p_export uuid,p_revision integer,p_spec jsonb,p_capacity integer,p_next timestamptz,p_resume boolean DEFAULT false)
RETURNS SETOF data_jobs LANGUAGE plpgsql AS $$
DECLARE e data_sheet_exports; j data_jobs;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('data_jobs:'||p_org::text,0));
 SELECT * INTO e FROM data_sheet_exports WHERE org_id=p_org AND id=p_export FOR UPDATE;
 IF NOT FOUND OR e.state IN ('draft','archived') OR e.revision<>p_revision THEN RAISE EXCEPTION 'SHEET_EXPORT_CHANGED'; END IF;
 SELECT * INTO j FROM data_jobs WHERE org_id=p_org AND idempotency_key=p_spec->>'idempotency_key';
 IF FOUND THEN RETURN NEXT j; RETURN; END IF;
 SELECT * INTO j FROM data_jobs WHERE org_id=p_org AND sheet_export_id=p_export AND state IN ('queued','running') ORDER BY created_at LIMIT 1;
 IF FOUND THEN RAISE EXCEPTION 'DATA_SYNC_RUNNING'; END IF;
 SELECT * INTO j FROM data_enqueue_job(p_org,p_spec,p_capacity);
 UPDATE data_jobs SET sheet_export_id=e.id,sheet_revision=e.revision WHERE id=j.id RETURNING * INTO j;
 UPDATE data_sheet_exports SET last_job_id=j.id,next_run_at=p_next,state=CASE WHEN p_resume THEN 'active' ELSE state END,error_message=NULL,updated_at=now() WHERE id=e.id;
 RETURN NEXT j;
END $$;

CREATE OR REPLACE FUNCTION data_claim_sheet_export(p_org uuid,p_export uuid,p_revision integer,p_token uuid,p_capacity integer)
RETURNS SETOF data_sheet_exports LANGUAGE plpgsql AS $$
DECLARE e data_sheet_exports; pending integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('data_syncs:'||p_org::text,0));
 SELECT * INTO e FROM data_sheet_exports WHERE org_id=p_org AND id=p_export FOR UPDATE;
 IF NOT FOUND OR e.revision<>p_revision OR e.state NOT IN ('draft','paused') OR e.committing_until>now() THEN RAISE EXCEPTION 'SHEET_EXPORT_BUSY'; END IF;
 IF e.config->'schedule'->>'type'<>'once' THEN
  SELECT (SELECT count(*) FROM data_syncs WHERE org_id=p_org AND archived_at IS NULL) +
   (SELECT count(*) FROM data_sheet_exports WHERE org_id=p_org AND id<>p_export AND state<>'archived' AND config->'schedule'->>'type'<>'once' AND (destination_id IS NOT NULL OR committing_until>now())) INTO pending;
  IF pending>=p_capacity THEN RAISE EXCEPTION 'DATA_SYNC_LIMIT'; END IF;
 END IF;
 UPDATE data_sheet_exports SET committing_until=now()+interval '10 minutes',commit_token=p_token WHERE id=e.id RETURNING * INTO e;
 RETURN NEXT e;
END $$;

CREATE OR REPLACE FUNCTION data_create_sync(p_org uuid,p_spec jsonb,p_capacity integer)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE pending integer; result uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('data_syncs:'||p_org::text,0));
  SELECT (SELECT count(*) FROM data_syncs WHERE org_id=p_org AND archived_at IS NULL) + (SELECT count(*) FROM data_sheet_exports WHERE org_id=p_org AND state<>'archived' AND config->'schedule'->>'type'<>'once' AND (destination_id IS NOT NULL OR committing_until>now())) INTO pending;
  IF pending>=p_capacity THEN RAISE EXCEPTION 'DATA_SYNC_LIMIT'; END IF;
  INSERT INTO data_syncs(org_id,name,identity_id,key_id,destination_id,query,interval_minutes,lookback_days,timezone,paused_at)
    VALUES(p_org,p_spec->>'name',(p_spec->>'identity_id')::uuid,(p_spec->>'key_id')::uuid,(p_spec->>'destination_id')::uuid,p_spec->'query',(p_spec->>'interval_minutes')::integer,(p_spec->>'lookback_days')::integer,p_spec->>'timezone',now()) RETURNING id INTO result;
  RETURN result;
END $$;

ALTER TABLE data_oauth_states ADD COLUMN IF NOT EXISTS sheet_export_id uuid;
ALTER TABLE data_oauth_states ADD COLUMN IF NOT EXISTS sheet_revision integer;
