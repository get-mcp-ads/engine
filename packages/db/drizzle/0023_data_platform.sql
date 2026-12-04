CREATE TABLE IF NOT EXISTS data_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL, kind text NOT NULL DEFAULT 'service' CHECK (kind IN ('service','personal')),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(org_id,id)
);
CREATE TABLE IF NOT EXISTS data_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  identity_id uuid NOT NULL, name text NOT NULL, token_hash text NOT NULL UNIQUE, prefix text NOT NULL,
  accounts jsonb NOT NULL, scopes jsonb NOT NULL, destination_ids jsonb NOT NULL DEFAULT '[]',
  allowed_ips jsonb NOT NULL DEFAULT '[]', environment text NOT NULL DEFAULT 'live' CHECK(environment IN ('live','test')),
  requests_per_minute integer NOT NULL CHECK(requests_per_minute BETWEEN 1 AND 120),
  rows_per_month bigint NOT NULL CHECK(rows_per_month > 0), max_concurrent integer NOT NULL CHECK(max_concurrent BETWEEN 1 AND 10),
  expires_at timestamptz, suspended_at timestamptz, revoked_at timestamptz, last_used_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,id), FOREIGN KEY(org_id,identity_id) REFERENCES data_identities(org_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS data_google_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  label text NOT NULL, scopes jsonb NOT NULL, encrypted_credentials text NOT NULL,
  auth_type text NOT NULL DEFAULT 'oauth' CHECK(auth_type IN ('oauth','service_account')),
  connected_by uuid REFERENCES users(id) ON DELETE SET NULL,
  revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,id)
);
CREATE TABLE IF NOT EXISTS data_oauth_states (
  token_hash text PRIMARY KEY, org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, verifier text NOT NULL,
  scopes jsonb NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE data_google_connections ADD COLUMN IF NOT EXISTS refresh_lease_id uuid;
ALTER TABLE data_google_connections ADD COLUMN IF NOT EXISTS refresh_lease_until timestamptz;
CREATE TABLE IF NOT EXISTS data_destinations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL, google_connection_id uuid NOT NULL, config jsonb NOT NULL,
  verified_at timestamptz, archived_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,id), FOREIGN KEY(org_id,google_connection_id) REFERENCES data_google_connections(org_id,id)
);
CREATE TABLE IF NOT EXISTS data_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL, query jsonb NOT NULL, version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL, archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(org_id,id)
);
CREATE TABLE IF NOT EXISTS data_syncs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL, identity_id uuid NOT NULL, key_id uuid, destination_id uuid NOT NULL,
  query jsonb NOT NULL, interval_minutes integer NOT NULL CHECK(interval_minutes >= 60),
  lookback_days integer NOT NULL CHECK(lookback_days BETWEEN 1 AND 366),
  timezone text NOT NULL DEFAULT 'UTC', paused_at timestamptz, archived_at timestamptz,
  next_run_at timestamptz NOT NULL DEFAULT now(), last_job_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,id), FOREIGN KEY(org_id,identity_id) REFERENCES data_identities(org_id,id),
  FOREIGN KEY(org_id,key_id) REFERENCES data_keys(org_id,id), FOREIGN KEY(org_id,destination_id) REFERENCES data_destinations(org_id,id)
);
CREATE TABLE IF NOT EXISTS data_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  identity_id uuid NOT NULL, key_id uuid, sync_id uuid, destination_id uuid,
  query jsonb NOT NULL, query_hash text NOT NULL, idempotency_key text,
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','succeeded','failed','cancelled','blocked')),
  checkpoint integer NOT NULL DEFAULT 0, total_steps integer NOT NULL, row_count bigint NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0, warnings jsonb NOT NULL DEFAULT '[]',
  result_key text, error_code text, error_message text, lease_token uuid, lease_until timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(), dispatched_at timestamptz,
  delivery_state text NOT NULL DEFAULT 'pending' CHECK(delivery_state IN ('pending','running','succeeded','none')),
  created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, finished_at timestamptz,
  expires_at timestamptz NOT NULL, UNIQUE(org_id,id), UNIQUE(org_id,idempotency_key),
  FOREIGN KEY(org_id,identity_id) REFERENCES data_identities(org_id,id), FOREIGN KEY(org_id,key_id) REFERENCES data_keys(org_id,id),
  FOREIGN KEY(org_id,sync_id) REFERENCES data_syncs(org_id,id), FOREIGN KEY(org_id,destination_id) REFERENCES data_destinations(org_id,id)
);
CREATE INDEX IF NOT EXISTS data_jobs_dispatch_idx ON data_jobs(next_attempt_at) WHERE state IN ('queued','running');
CREATE INDEX IF NOT EXISTS data_jobs_org_idx ON data_jobs(org_id,created_at DESC);
CREATE INDEX IF NOT EXISTS data_syncs_due_idx ON data_syncs(next_run_at) WHERE paused_at IS NULL AND archived_at IS NULL;
CREATE TABLE IF NOT EXISTS data_chunks (
  org_id uuid NOT NULL, job_id uuid NOT NULL, step integer NOT NULL, object_key text NOT NULL,
  row_count integer NOT NULL CHECK(row_count >= 0), columns jsonb NOT NULL, warnings jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(job_id,step),
  FOREIGN KEY(org_id,job_id) REFERENCES data_jobs(org_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS data_usage (
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, scope text NOT NULL, period text NOT NULL,
  requests bigint NOT NULL DEFAULT 0, rows bigint NOT NULL DEFAULT 0,
  PRIMARY KEY(org_id,scope,period)
);
CREATE TABLE IF NOT EXISTS data_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  actor text NOT NULL, action text NOT NULL, resource_id text, details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_audit_org_idx ON data_audit(org_id,created_at DESC);
ALTER TABLE data_jobs ADD COLUMN IF NOT EXISTS purged_at timestamptz;
CREATE INDEX IF NOT EXISTS data_jobs_expiry_idx ON data_jobs(expires_at) WHERE purged_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS data_destinations_target_idx ON data_destinations(org_id,
  (config->>'type'),
  (CASE config->>'type'
    WHEN 'google_sheets' THEN (config->>'spreadsheet_id')||'/'||(config->>'sheet_name')
    WHEN 'bigquery' THEN (config->>'project_id')||'/'||(config->>'dataset')||'/'||(config->>'table')
    ELSE (config->>'bucket')||'/'||(config->>'prefix') END)
) WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION data_reserve_request(p_org uuid,p_key uuid,p_minute text,p_month text,p_org_rate integer,p_key_rate integer,p_month_limit integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE used bigint; item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES ('org',p_minute,p_org_rate),('org',p_month,p_month_limit),('key:'||p_key::text,p_minute,p_key_rate)) AS v(scope,period,ceiling) LOOP
    IF item.scope IS NULL THEN CONTINUE; END IF;
    INSERT INTO data_usage(org_id,scope,period,requests) VALUES(p_org,item.scope,item.period,1)
      ON CONFLICT(org_id,scope,period) DO UPDATE SET requests=data_usage.requests+1
      WHERE data_usage.requests < item.ceiling RETURNING requests INTO used;
    IF NOT FOUND THEN RAISE EXCEPTION 'DATA_REQUEST_LIMIT' USING ERRCODE='P0001'; END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION data_commit_chunk(p_org uuid,p_job uuid,p_lease uuid,p_step integer,p_object text,p_rows integer,p_columns jsonb,p_warnings jsonb,p_period text,p_org_limit bigint,p_key_limit bigint)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE job data_jobs%ROWTYPE; item text; ceiling bigint; used bigint;
BEGIN
  SELECT * INTO job FROM data_jobs WHERE org_id=p_org AND id=p_job FOR UPDATE;
  IF NOT FOUND OR job.state <> 'running' OR job.lease_token IS DISTINCT FROM p_lease THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM data_chunks WHERE job_id=p_job AND step=p_step) THEN RETURN true; END IF;
  IF job.checkpoint <> p_step OR p_rows < 0 THEN RAISE EXCEPTION 'DATA_CHECKPOINT_CONFLICT'; END IF;
  FOREACH item IN ARRAY ARRAY['org',CASE WHEN job.key_id IS NOT NULL THEN 'key:'||job.identity_id::text ELSE NULL END] LOOP
    IF item IS NULL THEN CONTINUE; END IF;
    ceiling := CASE WHEN item='org' THEN p_org_limit ELSE p_key_limit END;
    INSERT INTO data_usage(org_id,scope,period,rows) SELECT p_org,item,p_period,p_rows WHERE p_rows <= ceiling
      ON CONFLICT(org_id,scope,period) DO UPDATE SET rows=data_usage.rows+EXCLUDED.rows
      WHERE data_usage.rows+EXCLUDED.rows <= ceiling RETURNING rows INTO used;
    IF NOT FOUND THEN RAISE EXCEPTION 'DATA_ROW_LIMIT' USING ERRCODE='P0001'; END IF;
  END LOOP;
  INSERT INTO data_chunks(org_id,job_id,step,object_key,row_count,columns,warnings) VALUES(p_org,p_job,p_step,p_object,p_rows,p_columns,p_warnings);
  UPDATE data_jobs SET checkpoint=p_step+1,row_count=row_count+p_rows,lease_until=now()+interval '3 minutes' WHERE id=p_job;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION data_claim_job(p_job uuid,p_org_limit integer,p_key_limit integer)
RETURNS SETOF data_jobs LANGUAGE plpgsql AS $$
DECLARE job data_jobs%ROWTYPE;
BEGIN
  SELECT * INTO job FROM data_jobs WHERE id=p_job;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('data:'||job.org_id::text,0));
  SELECT * INTO job FROM data_jobs WHERE id=p_job FOR UPDATE;
  IF job.state NOT IN ('queued','running') OR job.next_attempt_at>now() OR job.lease_until>now() THEN RETURN; END IF;
  IF (SELECT count(*) FROM data_jobs WHERE org_id=job.org_id AND state='running' AND lease_until>now()) >= p_org_limit THEN RETURN; END IF;
  IF job.key_id IS NOT NULL AND (SELECT count(*) FROM data_jobs WHERE identity_id=job.identity_id AND state='running' AND lease_until>now()) >= p_key_limit THEN RETURN; END IF;
  IF job.destination_id IS NOT NULL AND EXISTS(
    SELECT 1 FROM data_jobs j WHERE j.org_id=job.org_id AND j.destination_id=job.destination_id
    AND j.id<>job.id AND j.state IN ('queued','running')
    AND (j.created_at,j.id)<(job.created_at,job.id)
  ) THEN RETURN; END IF;
  RETURN QUERY UPDATE data_jobs SET state='running',lease_token=gen_random_uuid(),lease_until=now()+interval '3 minutes',attempts=attempts+1,started_at=coalesce(started_at,now()) WHERE id=p_job RETURNING *;
END $$;

CREATE OR REPLACE FUNCTION data_issue_key(p_org uuid,p_user uuid,p_id uuid,p_hash text,p_prefix text,p_input jsonb,p_limit integer,p_previous uuid DEFAULT NULL,p_overlap integer DEFAULT 24)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE identity uuid; previous data_keys%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('data-keys:'||p_org::text,0));
  IF p_previous IS NOT NULL THEN
    SELECT * INTO previous FROM data_keys WHERE org_id=p_org AND id=p_previous AND revoked_at IS NULL AND suspended_at IS NULL AND (expires_at IS NULL OR expires_at>now()) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DATA_KEY_NOT_FOUND'; END IF;
    identity:=previous.identity_id;
    INSERT INTO data_keys(id,org_id,identity_id,name,token_hash,prefix,accounts,scopes,destination_ids,allowed_ips,environment,requests_per_minute,rows_per_month,max_concurrent,expires_at,created_by)
      VALUES(p_id,p_org,identity,previous.name,p_hash,p_prefix,previous.accounts,previous.scopes,previous.destination_ids,previous.allowed_ips,previous.environment,previous.requests_per_minute,previous.rows_per_month,previous.max_concurrent,previous.expires_at,p_user);
    UPDATE data_keys SET expires_at=least(coalesce(expires_at,'infinity'::timestamptz),now()+p_overlap*interval '1 hour'),revoked_at=CASE WHEN p_overlap=0 THEN now() ELSE revoked_at END WHERE id=p_previous;
    UPDATE data_jobs SET key_id=p_id WHERE org_id=p_org AND key_id=p_previous AND state IN ('queued','running');
    UPDATE data_syncs SET key_id=p_id WHERE org_id=p_org AND key_id=p_previous AND archived_at IS NULL;
  ELSE
    IF (SELECT count(DISTINCT identity_id) FROM data_keys WHERE org_id=p_org AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now()))>=p_limit THEN RAISE EXCEPTION 'DATA_KEY_LIMIT'; END IF;
    INSERT INTO data_identities(org_id,name) VALUES(p_org,p_input->>'name') RETURNING id INTO identity;
    INSERT INTO data_keys(id,org_id,identity_id,name,token_hash,prefix,accounts,scopes,destination_ids,allowed_ips,environment,requests_per_minute,rows_per_month,max_concurrent,expires_at,created_by)
      VALUES(p_id,p_org,identity,p_input->>'name',p_hash,p_prefix,p_input->'accounts',p_input->'scopes',p_input->'destination_ids',p_input->'allowed_ips',p_input->>'environment',(p_input->>'requests_per_minute')::integer,(p_input->>'rows_per_month')::bigint,(p_input->>'max_concurrent')::integer,(p_input->>'expires_at')::timestamptz,p_user);
  END IF;
  RETURN identity;
END $$;

ALTER TABLE data_jobs ADD COLUMN IF NOT EXISTS sync_manual boolean NOT NULL DEFAULT false;
ALTER TABLE data_jobs ADD COLUMN IF NOT EXISTS delivery_checkpoint jsonb NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION data_enqueue_job(p_org uuid,p_spec jsonb,p_capacity integer)
RETURNS SETOF data_jobs LANGUAGE plpgsql AS $$
DECLARE old data_jobs; schedule data_syncs; pending integer; inserted data_jobs;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('data_jobs:'||p_org::text,0));
  IF p_spec->>'idempotency_key' IS NOT NULL THEN
    SELECT * INTO old FROM data_jobs WHERE org_id=p_org AND idempotency_key=p_spec->>'idempotency_key';
    IF FOUND THEN
      IF old.query_hash<>p_spec->>'query_hash' THEN RAISE EXCEPTION 'DATA_IDEMPOTENCY_CONFLICT'; END IF;
      RETURN NEXT old; RETURN;
    END IF;
  END IF;
  SELECT count(*) INTO pending FROM data_jobs WHERE org_id=p_org AND state IN ('queued','running');
  IF pending>=p_capacity THEN RAISE EXCEPTION 'DATA_QUEUE_FULL'; END IF;
  IF p_spec->>'sync_id' IS NOT NULL THEN
    SELECT * INTO schedule FROM data_syncs WHERE org_id=p_org AND id=(p_spec->>'sync_id')::uuid FOR UPDATE;
    IF NOT FOUND OR schedule.archived_at IS NOT NULL THEN RAISE EXCEPTION 'DATA_SYNC_PAUSED'; END IF;
    IF schedule.paused_at IS NOT NULL AND NOT coalesce((p_spec->>'resume')::boolean,false) AND NOT coalesce((p_spec->>'manual')::boolean,false) THEN RAISE EXCEPTION 'DATA_SYNC_PAUSED'; END IF;
    IF EXISTS(SELECT 1 FROM data_jobs WHERE org_id=p_org AND sync_id=schedule.id AND state IN ('queued','running')) THEN RAISE EXCEPTION 'DATA_SYNC_RUNNING'; END IF;
  END IF;
  INSERT INTO data_jobs(org_id,identity_id,key_id,sync_id,sync_manual,destination_id,query,query_hash,idempotency_key,total_steps,expires_at,delivery_state)
    VALUES(p_org,(p_spec->>'identity_id')::uuid,(p_spec->>'key_id')::uuid,(p_spec->>'sync_id')::uuid,coalesce((p_spec->>'manual')::boolean,false),(p_spec->>'destination_id')::uuid,p_spec->'query',p_spec->>'query_hash',p_spec->>'idempotency_key',(p_spec->>'total_steps')::integer,(p_spec->>'expires_at')::timestamptz,CASE WHEN p_spec->>'destination_id' IS NULL THEN 'none' ELSE 'pending' END)
    RETURNING * INTO inserted;
  IF schedule.id IS NOT NULL AND (coalesce((p_spec->>'resume')::boolean,false) OR coalesce((p_spec->>'manual')::boolean,false)) THEN
    UPDATE data_syncs SET paused_at=CASE WHEN coalesce((p_spec->>'resume')::boolean,false) THEN NULL ELSE paused_at END,last_job_id=inserted.id,next_run_at=now()+interval_minutes*interval '1 minute',updated_at=now() WHERE id=schedule.id;
  END IF;
  RETURN NEXT inserted;
END $$;

CREATE OR REPLACE FUNCTION data_create_sync(p_org uuid,p_spec jsonb,p_capacity integer)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE pending integer; result uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('data_syncs:'||p_org::text,0));
  SELECT count(*) INTO pending FROM data_syncs WHERE org_id=p_org AND archived_at IS NULL;
  IF pending>=p_capacity THEN RAISE EXCEPTION 'DATA_SYNC_LIMIT'; END IF;
  INSERT INTO data_syncs(org_id,name,identity_id,key_id,destination_id,query,interval_minutes,lookback_days,timezone,paused_at)
    VALUES(p_org,p_spec->>'name',(p_spec->>'identity_id')::uuid,(p_spec->>'key_id')::uuid,(p_spec->>'destination_id')::uuid,p_spec->'query',(p_spec->>'interval_minutes')::integer,(p_spec->>'lookback_days')::integer,p_spec->>'timezone',now()) RETURNING id INTO result;
  RETURN result;
END $$;
