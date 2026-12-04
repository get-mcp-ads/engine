CREATE TABLE IF NOT EXISTS launcher_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK(provider IN ('google_drive','dropbox')), label text NOT NULL,
  encrypted_credentials text NOT NULL, scopes jsonb NOT NULL, connected_by text NOT NULL,
  refresh_lease uuid, refresh_until timestamptz, revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS launcher_connections_owner ON launcher_connections(org_id,provider);
CREATE TABLE IF NOT EXISTS launcher_oauth_states (
  token_hash text PRIMARY KEY, org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id text NOT NULL, provider text NOT NULL, verifier text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS launcher_imports (
  id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id text NOT NULL, request_id uuid NOT NULL, input_hash text NOT NULL,
  period_start timestamptz NOT NULL, reserved_bytes bigint NOT NULL CHECK(reserved_bytes>=0),
  consumed_bytes bigint NOT NULL DEFAULT 0 CHECK(consumed_bytes>=0),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','ready','failed','cancelled','expired')),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '48 hours', created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,user_id,request_id)
);
CREATE TABLE IF NOT EXISTS launcher_media (
  id uuid PRIMARY KEY, import_id uuid NOT NULL REFERENCES launcher_imports(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id text NOT NULL,
  name text NOT NULL, mime_type text NOT NULL, byte_length bigint NOT NULL CHECK(byte_length>0),
  source jsonb NOT NULL, state text NOT NULL DEFAULT 'queued',
  object_key text, sha256 text, uploaded_bytes bigint NOT NULL DEFAULT 0,
  multipart_id text, parts jsonb NOT NULL DEFAULT '[]'::jsonb,
  lease_id uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
  error text, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS launcher_media_pending ON launcher_media(state,lease_until);
CREATE INDEX IF NOT EXISTS launcher_media_expiry ON launcher_media(expires_at) WHERE state<>'purged';
CREATE TABLE IF NOT EXISTS launcher_runs (
  launch_id uuid PRIMARY KEY REFERENCES campaign_launches(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id text NOT NULL,
  revision integer NOT NULL, plan_hash text NOT NULL, period_start timestamptz NOT NULL,
  reserved_ads integer NOT NULL CHECK(reserved_ads>=0), state text NOT NULL DEFAULT 'queued',
  lease_id uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(), error text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS launcher_runs_pending ON launcher_runs(state,next_at);
ALTER TABLE launcher_runs ADD COLUMN IF NOT EXISTS confirmed_ads integer NOT NULL DEFAULT 0 CHECK(confirmed_ads>=0);
ALTER TABLE campaign_launches ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
CREATE TABLE IF NOT EXISTS launcher_client_settings (
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, client_key text NOT NULL,
  revision integer NOT NULL DEFAULT 1, settings jsonb NOT NULL, updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,client_key)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['campaign_launches','launcher_connections','launcher_oauth_states','launcher_imports','launcher_media','launcher_runs','launcher_client_settings'] LOOP
  EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS workspace_id uuid',t);
  EXECUTE format('UPDATE %I SET workspace_id=org_id WHERE workspace_id IS NULL',t);
  EXECUTE format('ALTER TABLE %I ALTER COLUMN workspace_id SET NOT NULL',t);
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname=t||'_workspace_fk') THEN
   EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY(org_id,workspace_id) REFERENCES workspaces(org_id,id)',t,t||'_workspace_fk');
  END IF;
  EXECUTE format('DROP TRIGGER IF EXISTS resource_workspace ON %I',t);
  EXECUTE format('CREATE TRIGGER resource_workspace BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION bind_resource_workspace()',t);
 END LOOP;
END $$;
ALTER TABLE launcher_client_settings DROP CONSTRAINT IF EXISTS launcher_client_settings_pkey;
ALTER TABLE launcher_client_settings ADD PRIMARY KEY(org_id,workspace_id,client_key);

DROP FUNCTION IF EXISTS launcher_reserve_import(uuid,uuid,text,uuid,text,timestamptz,bigint,bigint,bigint,jsonb);
DROP FUNCTION IF EXISTS launcher_approve_run(uuid,uuid,text,integer,text,timestamptz,integer,integer);
CREATE OR REPLACE FUNCTION launcher_reserve_import(
  p_id uuid,p_org uuid,p_user text,p_request uuid,p_hash text,p_period timestamptz,
  p_bytes bigint,p_limit bigint,p_storage_limit bigint,p_files jsonb,p_workspace uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE prior launcher_imports; selected bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(72918028);
  SELECT * INTO prior FROM launcher_imports WHERE org_id=p_org AND user_id=p_user AND request_id=p_request;
  IF FOUND THEN
    IF prior.input_hash<>p_hash OR prior.workspace_id<>COALESCE(p_workspace,p_org) THEN RAISE EXCEPTION 'IMPORT_REQUEST_CONFLICT'; END IF;
    RETURN prior.id;
  END IF;
  IF p_bytes<=0 OR jsonb_array_length(p_files)=0 OR jsonb_array_length(p_files)>200 THEN RAISE EXCEPTION 'INVALID_IMPORT'; END IF;
  SELECT sum((f->>'byteLength')::bigint) INTO selected FROM jsonb_array_elements(p_files) f;
  IF selected<>p_bytes THEN RAISE EXCEPTION 'INVALID_IMPORT_SIZE'; END IF;
  IF p_bytes+COALESCE((SELECT sum(reserved_bytes+consumed_bytes) FROM launcher_imports WHERE org_id=p_org AND period_start=p_period),0)>p_limit THEN RAISE EXCEPTION 'MONTHLY_MEDIA_LIMIT'; END IF;
  IF p_bytes+COALESCE((SELECT sum(byte_length) FROM launcher_media WHERE state<>'purged'),0)>p_storage_limit THEN RAISE EXCEPTION 'MEDIA_CAPACITY_PENDING'; END IF;
  IF (SELECT count(*) FROM launcher_imports WHERE org_id=p_org AND state IN ('queued','running'))>=20 THEN RAISE EXCEPTION 'TOO_MANY_IMPORTS'; END IF;
  INSERT INTO launcher_imports(id,org_id,workspace_id,user_id,request_id,input_hash,period_start,reserved_bytes) VALUES(p_id,p_org,COALESCE(p_workspace,p_org),p_user,p_request,p_hash,p_period,p_bytes);
  INSERT INTO launcher_media(id,import_id,org_id,workspace_id,user_id,name,mime_type,byte_length,source,expires_at)
    SELECT (f->>'id')::uuid,p_id,p_org,COALESCE(p_workspace,p_org),p_user,f->>'name',f->>'mimeType',(f->>'byteLength')::bigint,f->'source',now()+interval '48 hours' FROM jsonb_array_elements(p_files) f;
  RETURN p_id;
END $$;
CREATE OR REPLACE FUNCTION launcher_reserve_run(p_id uuid,p_org uuid,p_user text,p_revision integer,p_hash text,p_period timestamptz,p_ads integer,p_limit integer)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE prior launcher_runs;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text,72918029));
  SELECT * INTO prior FROM launcher_runs WHERE launch_id=p_id;
  IF FOUND THEN
    IF prior.org_id<>p_org OR prior.user_id<>p_user OR prior.revision<>p_revision OR prior.plan_hash<>p_hash THEN RAISE EXCEPTION 'LAUNCH_REVISION_CHANGED'; END IF;
    IF prior.state='cancelled' THEN RAISE EXCEPTION 'LAUNCH_CANCELLED'; END IF;
    RETURN prior.launch_id;
  END IF;
  IF p_ads+COALESCE((SELECT sum(reserved_ads+confirmed_ads) FROM launcher_runs WHERE org_id=p_org AND period_start=p_period),0)>p_limit THEN RAISE EXCEPTION 'MONTHLY_AD_LIMIT'; END IF;
  IF (SELECT count(*) FROM launcher_runs WHERE org_id=p_org AND state IN ('queued','running','waiting'))>=20 THEN RAISE EXCEPTION 'TOO_MANY_LAUNCHES'; END IF;
  INSERT INTO launcher_runs(launch_id,org_id,workspace_id,user_id,revision,plan_hash,period_start,reserved_ads) SELECT p_id,p_org,workspace_id,p_user,p_revision,p_hash,p_period,p_ads FROM campaign_launches WHERE id=p_id AND org_id=p_org AND clerk_user_id=p_user;
  RETURN p_id;
END $$;
CREATE OR REPLACE FUNCTION launcher_claim_run(p_id uuid,p_lease uuid,p_concurrency integer)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE selected launcher_runs;
BEGIN
  SELECT * INTO selected FROM launcher_runs WHERE launch_id=p_id;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(selected.org_id::text,72918029));
  IF (SELECT count(*) FROM launcher_runs WHERE org_id=selected.org_id AND lease_until>now())>=p_concurrency THEN RETURN false; END IF;
  UPDATE launcher_runs SET state='running',lease_id=p_lease,lease_until=now()+interval '2 minutes',attempts=attempts+1
    WHERE launch_id=p_id AND state IN ('queued','running','waiting') AND next_at<=now() AND (lease_until IS NULL OR lease_until<now()) AND attempts<720;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION launcher_approve_run(p_id uuid,p_org uuid,p_user text,p_revision integer,p_hash text,p_period timestamptz,p_ads integer,p_limit integer,p_workspace uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE proposal campaign_launches;
BEGIN
  SELECT * INTO proposal FROM campaign_launches WHERE id=p_id AND org_id=p_org AND clerk_user_id=p_user AND workspace_id=COALESCE(p_workspace,p_org) FOR UPDATE;
  IF NOT FOUND OR proposal.revision<>p_revision OR proposal.plan_hash<>p_hash OR proposal.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'LAUNCH_REVISION_CHANGED'; END IF;
  PERFORM launcher_reserve_run(p_id,p_org,p_user,p_revision,p_hash,p_period,p_ads,p_limit);
  UPDATE campaign_launches SET approved_at=COALESCE(approved_at,now()),updated_at=now() WHERE id=p_id;
  RETURN p_id;
END $$;

ALTER TABLE launcher_media ADD COLUMN IF NOT EXISTS replacement_id uuid REFERENCES launcher_media(id) ON DELETE SET NULL;

ALTER TABLE launcher_media ADD COLUMN IF NOT EXISTS received_bytes bigint NOT NULL DEFAULT 0;
ALTER TABLE launcher_media ADD COLUMN IF NOT EXISTS received_parts jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE launcher_media ADD COLUMN IF NOT EXISTS transport_bytes bigint NOT NULL DEFAULT 0;
UPDATE launcher_media SET received_bytes=GREATEST(received_bytes,uploaded_bytes);
CREATE OR REPLACE FUNCTION launcher_note_received(p_id uuid,p_lease uuid,p_bytes bigint,p_part integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE item launcher_media; received_map jsonb;
BEGIN
 SELECT * INTO item FROM launcher_media WHERE id=p_id AND lease_id=p_lease FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_bytes<0 OR p_part IS NOT NULL AND p_part<1 THEN RAISE EXCEPTION 'INVALID_TRANSFER_MEASURE'; END IF;
 IF p_part IS NOT NULL THEN
  received_map=jsonb_set(item.received_parts,ARRAY[p_part::text],to_jsonb(GREATEST(COALESCE((item.received_parts->>p_part::text)::bigint,0),p_bytes)));
  UPDATE launcher_media SET received_parts=received_map,received_bytes=LEAST(byte_length,GREATEST(received_bytes,(SELECT COALESCE(sum(value::bigint),0) FROM jsonb_each_text(received_map)))),transport_bytes=transport_bytes+p_bytes WHERE id=p_id;
 ELSE
  UPDATE launcher_media SET received_bytes=LEAST(byte_length,GREATEST(received_bytes,p_bytes)),transport_bytes=transport_bytes+p_bytes WHERE id=p_id;
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS launcher_cost_windows (
 key text NOT NULL, window_start timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 units bigint NOT NULL CHECK(units>=0), PRIMARY KEY(key,window_start)
);
CREATE INDEX IF NOT EXISTS launcher_cost_expiry ON launcher_cost_windows(expires_at);
CREATE OR REPLACE FUNCTION launcher_admit_cost(p_budgets jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE item jsonb; stamp timestamptz; current_units bigint;
BEGIN
 IF jsonb_typeof(p_budgets)<>'array' OR jsonb_array_length(p_budgets)>8 THEN RAISE EXCEPTION 'INVALID_COST_BUDGET'; END IF;
 PERFORM pg_advisory_xact_lock(72918030);
 FOR item IN SELECT value FROM jsonb_array_elements(p_budgets) LOOP
  IF (item->>'seconds')::integer NOT BETWEEN 1 AND 86400 OR (item->>'units')::bigint<0 OR (item->>'limit')::bigint<0 THEN RAISE EXCEPTION 'INVALID_COST_BUDGET'; END IF;
  stamp=to_timestamp(floor(extract(epoch FROM now())/(item->>'seconds')::integer)*(item->>'seconds')::integer);
  SELECT units INTO current_units FROM launcher_cost_windows WHERE key=item->>'key' AND window_start=stamp;
  IF COALESCE(current_units,0)+(item->>'units')::bigint>(item->>'limit')::bigint THEN RETURN false; END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(p_budgets) LOOP
  stamp=to_timestamp(floor(extract(epoch FROM now())/(item->>'seconds')::integer)*(item->>'seconds')::integer);
  INSERT INTO launcher_cost_windows(key,window_start,expires_at,units) VALUES(item->>'key',stamp,stamp+((item->>'seconds')||' seconds')::interval,(item->>'units')::bigint)
   ON CONFLICT(key,window_start) DO UPDATE SET units=launcher_cost_windows.units+EXCLUDED.units;
 END LOOP;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION launcher_lock_plan_media(p_org uuid,p_workspace uuid,p_user text,p_plan jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE asset jsonb; item launcher_media;
BEGIN
 PERFORM pg_advisory_xact_lock(72918031);
 FOR asset IN SELECT value FROM jsonb_array_elements(p_plan->'assets') WHERE value ? 'mediaId' LOOP
  SELECT * INTO item FROM launcher_media WHERE id::text=asset->>'mediaId' AND org_id=p_org AND workspace_id=p_workspace AND user_id=p_user;
  IF item.replacement_id IS NOT NULL THEN
   SELECT * INTO item FROM launcher_media WHERE id=item.replacement_id AND org_id=p_org AND workspace_id=p_workspace AND user_id=p_user;
  END IF;
  IF item.id IS NULL OR item.state<>'ready' OR item.expires_at<=now() OR item.sha256 IS DISTINCT FROM asset->'frozen'->>'sha256' THEN RAISE EXCEPTION 'MEDIA_EXPIRED: Reimport the original before saving this proposal'; END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION launcher_claim_media_purge(p_id uuid,p_snapshot jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE item launcher_media; actual jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(72918031);
 SELECT * INTO item FROM launcher_media WHERE id=p_id AND state='ready' AND (lease_until IS NULL OR lease_until<now()) FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT jsonb_agg(jsonb_build_object('id',c.id,'stamp',(extract(epoch FROM c.updated_at)*1000)::bigint::text) ORDER BY c.id) INTO actual
  FROM campaign_launches c WHERE c.org_id=item.org_id AND c.workspace_id=item.workspace_id
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(c.plan->'assets') a JOIN launcher_media original ON original.id::text=a->>'mediaId' WHERE original.id=p_id OR original.replacement_id=p_id);
 IF actual IS NULL OR actual<>p_snapshot THEN RETURN false; END IF;
 UPDATE launcher_media SET state='purging',expires_at=LEAST(expires_at,now()) WHERE id=p_id;
 RETURN true;
END $$;
