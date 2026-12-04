BEGIN;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS legacy_pro_seats integer NOT NULL DEFAULT 0;
UPDATE orgs SET legacy_pro_seats=CASE WHEN plan='starter' THEN 5+extra_seats ELSE 1+extra_seats END
 WHERE legacy_pro_seats=0 AND (plan='starter' OR (plan='pro' AND extra_seats>0));
CREATE TABLE IF NOT EXISTS workspaces (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100), is_default boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz,
 UNIQUE(org_id,id), CHECK(NOT is_default OR archived_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_default_idx ON workspaces(org_id) WHERE is_default;
CREATE TABLE IF NOT EXISTS workspace_memberships (
 org_id uuid NOT NULL, workspace_id uuid NOT NULL, user_id uuid NOT NULL,
 permission text NOT NULL CHECK(permission IN ('read','write')),
 PRIMARY KEY(workspace_id,user_id), FOREIGN KEY(org_id,workspace_id) REFERENCES workspaces(org_id,id) ON DELETE CASCADE,
 FOREIGN KEY(org_id,user_id) REFERENCES memberships(org_id,user_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS workspace_accounts (
 org_id uuid NOT NULL, workspace_id uuid NOT NULL, platform text NOT NULL, account_id text NOT NULL,
 PRIMARY KEY(org_id,platform,account_id), FOREIGN KEY(org_id,workspace_id) REFERENCES workspaces(org_id,id) ON DELETE CASCADE
);
WITH created AS (INSERT INTO workspaces(id,org_id,name,is_default) SELECT id,id,'Default workspace',true FROM orgs ON CONFLICT DO NOTHING RETURNING id,org_id)
INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) SELECT m.org_id,c.id,m.user_id,'write' FROM memberships m JOIN created c ON c.org_id=m.org_id ON CONFLICT DO NOTHING;
INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id)
 SELECT org_id,org_id,platform::text,jsonb_array_elements_text(account_ids) FROM ad_connections ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION provision_default_workspace() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO workspaces(id,org_id,name,is_default) VALUES(NEW.id,NEW.id,'Default workspace',true) ON CONFLICT DO NOTHING; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS org_default_workspace ON orgs;
CREATE TRIGGER org_default_workspace AFTER INSERT ON orgs FOR EACH ROW EXECUTE FUNCTION provision_default_workspace();
CREATE OR REPLACE FUNCTION sync_workspace_accounts() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN DELETE FROM workspace_accounts WHERE org_id=OLD.org_id AND platform=OLD.platform::text; RETURN OLD; END IF;
 DELETE FROM workspace_accounts WHERE org_id=NEW.org_id AND platform=NEW.platform::text AND NOT (NEW.account_ids ? account_id);
 INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id)
 SELECT NEW.org_id,NEW.org_id,NEW.platform::text,jsonb_array_elements_text(NEW.account_ids) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS connection_workspace_accounts ON ad_connections;
CREATE TRIGGER connection_workspace_accounts AFTER INSERT OR UPDATE OF account_ids OR DELETE ON ad_connections FOR EACH ROW EXECUTE FUNCTION sync_workspace_accounts();
CREATE TABLE IF NOT EXISTS audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 workspace_id uuid NOT NULL, user_id uuid REFERENCES users(id) ON DELETE SET NULL, actor text NOT NULL,
 action text NOT NULL, resource_id text, platform text, account_id text,
 before_state jsonb, after_state jsonb, outcome text NOT NULL DEFAULT 'succeeded', created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(org_id,workspace_id) REFERENCES workspaces(org_id,id)
);
CREATE INDEX IF NOT EXISTS audit_events_org_time_idx ON audit_events(org_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS audit_events_workspace_time_idx ON audit_events(workspace_id,created_at DESC);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mcp_tokens','mcp_auth_codes','data_identities','data_keys','data_google_connections','data_oauth_states','data_destinations','data_reports','data_syncs','data_jobs','data_sheet_exports','creative_views','creative_briefs','creative_reviews','business_clients','business_reviews','business_decisions'] LOOP
  EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS workspace_id uuid',t);
  EXECUTE format('UPDATE %I SET workspace_id=org_id WHERE workspace_id IS NULL',t);
  EXECUTE format('ALTER TABLE %I ALTER COLUMN workspace_id SET NOT NULL',t);
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname=t||'_workspace_fk') THEN
   EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY(org_id,workspace_id) REFERENCES workspaces(org_id,id)',t,t||'_workspace_fk');
  END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION bind_resource_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ident uuid; dest uuid; data jsonb;
BEGIN
 data:=to_jsonb(NEW);
 IF data->>'identity_id' IS NOT NULL THEN
  SELECT workspace_id INTO ident FROM data_identities WHERE org_id=NEW.org_id AND id=(data->>'identity_id')::uuid;
 END IF;
 IF data->>'destination_id' IS NOT NULL THEN
  SELECT workspace_id INTO dest FROM data_destinations WHERE org_id=NEW.org_id AND id=(data->>'destination_id')::uuid;
 END IF;
 NEW.workspace_id:=coalesce(NEW.workspace_id,ident,dest,nullif(current_setting('getmcpads.workspace_id',true),'')::uuid,NEW.org_id);
 IF (ident IS NOT NULL AND ident<>NEW.workspace_id) OR (dest IS NOT NULL AND dest<>NEW.workspace_id) THEN RAISE EXCEPTION 'WORKSPACE_SCOPE_MISMATCH'; END IF;
 IF TG_OP='UPDATE' AND NEW.workspace_id<>OLD.workspace_id THEN RAISE EXCEPTION 'WORKSPACE_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mcp_tokens','mcp_auth_codes','data_identities','data_keys','data_google_connections','data_oauth_states','data_destinations','data_reports','data_syncs','data_jobs','data_sheet_exports','creative_views','creative_briefs','creative_reviews','business_clients','business_reviews','business_decisions'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS resource_workspace ON %I',t);
  EXECUTE format('CREATE TRIGGER resource_workspace BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION bind_resource_workspace()',t);
 END LOOP;
END $$;
ALTER TABLE creative_briefs DROP CONSTRAINT IF EXISTS creative_briefs_account_idx;
ALTER TABLE creative_briefs DROP CONSTRAINT IF EXISTS creative_briefs_org_id_clerk_user_id_platform_account_id_key;
ALTER TABLE creative_briefs ADD CONSTRAINT creative_briefs_account_idx UNIQUE(org_id,workspace_id,clerk_user_id,platform,account_id);
DROP INDEX IF EXISTS creative_views_name_idx;
CREATE UNIQUE INDEX creative_views_name_idx ON creative_views
 (org_id,workspace_id,clerk_user_id,lower(name),lower(coalesce(client_label,'')),(config->>'platform'),(config->>'account_id')) WHERE deleted_at IS NULL;
CREATE OR REPLACE FUNCTION data_issue_workspace_key(p_org uuid,p_workspace uuid,p_user uuid,p_id uuid,p_hash text,p_prefix text,p_input jsonb,p_limit integer,p_previous uuid DEFAULT NULL,p_overlap integer DEFAULT 24)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE result uuid; previous_setting text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM workspaces w JOIN memberships m ON m.org_id=w.org_id WHERE w.id=p_workspace AND w.org_id=p_org AND w.archived_at IS NULL AND m.user_id=p_user AND m.role IN ('owner','admin')) THEN RAISE EXCEPTION 'WORKSPACE_FORBIDDEN'; END IF;
 IF p_previous IS NOT NULL AND NOT EXISTS(SELECT 1 FROM data_keys WHERE id=p_previous AND org_id=p_org AND workspace_id=p_workspace) THEN RAISE EXCEPTION 'DATA_KEY_NOT_FOUND'; END IF;
 previous_setting:=current_setting('getmcpads.workspace_id',true);
 PERFORM set_config('getmcpads.workspace_id',p_workspace::text,true);
 result:=data_issue_key(p_org,p_user,p_id,p_hash,p_prefix,p_input,p_limit,p_previous,p_overlap);
 PERFORM set_config('getmcpads.workspace_id',coalesce(previous_setting,''),true);
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION create_client_workspace(p_org uuid,p_user uuid,p_name text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE organization orgs; result uuid; ceiling integer;
BEGIN
 SELECT * INTO organization FROM orgs WHERE id=p_org FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM memberships WHERE org_id=p_org AND user_id=p_user AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'WORKSPACE_FORBIDDEN'; END IF;
 IF organization.plan<>'agency' THEN RAISE EXCEPTION 'Available on Agency'; END IF;
 ceiling:=30+organization.extra_accounts;
 IF (SELECT count(*) FROM workspaces WHERE org_id=p_org AND archived_at IS NULL)>=ceiling THEN RAISE EXCEPTION 'Workspace limit reached. Each additional ad account includes one more workspace.'; END IF;
 INSERT INTO workspaces(org_id,name) VALUES(p_org,trim(p_name)) RETURNING id INTO result;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,after_state)
 VALUES(p_org,result,p_user,p_user::text,'workspace.create',result::text,jsonb_build_object('name',trim(p_name)));
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION workspace_item_snapshot(data jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN data IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object(
  'id',data->'id','name',coalesce(data->'name',data->'profile'->'name',data->'report'->'title',data->'body'->'title'),
  'revision',data->'revision','deleted_at',data->'deleted_at',
  'platform',coalesce(data->'platform',data->'config'->'platform'),
  'account_id',coalesce(data->'account_id',data->'config'->'account_id'),
  'status',data->'body'->'status','share_expires_at',data->'share_expires_at',
  'shared',CASE WHEN data ? 'share_token_hash' THEN to_jsonb(data->>'share_token_hash' IS NOT NULL) ELSE NULL END
 )) END
$$;
CREATE OR REPLACE FUNCTION audit_workspace_item() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous jsonb; next_state jsonb; actor_id uuid; verb text;
BEGIN
 next_state:=workspace_item_snapshot(to_jsonb(NEW));
 IF TG_OP='UPDATE' THEN previous:=workspace_item_snapshot(to_jsonb(OLD)); END IF;
 IF previous IS NOT DISTINCT FROM next_state THEN RETURN NEW; END IF;
 SELECT id INTO actor_id FROM users WHERE clerk_user_id=NEW.clerk_user_id;
 verb:=CASE WHEN TG_OP='INSERT' THEN 'created' WHEN next_state->>'deleted_at' IS NOT NULL THEN 'deleted' ELSE 'updated' END;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,after_state)
 VALUES(NEW.org_id,NEW.workspace_id,actor_id,NEW.clerk_user_id,TG_TABLE_NAME||'.'||verb,NEW.id::text,next_state->>'platform',next_state->>'account_id',previous,next_state);
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['creative_views','creative_briefs','creative_reviews','business_clients','business_reviews','business_decisions'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS workspace_item_audit ON %I',t);
  EXECUTE format('CREATE TRIGGER workspace_item_audit AFTER INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION audit_workspace_item()',t);
 END LOOP;
END $$;
COMMIT;
