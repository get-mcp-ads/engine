BEGIN;
DROP INDEX IF EXISTS ad_connections_org_platform_idx;
CREATE INDEX ad_connections_org_platform_idx ON ad_connections(org_id,platform);
ALTER TABLE ad_connections ADD COLUMN label text;
CREATE OR REPLACE FUNCTION sync_workspace_accounts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected uuid[];
BEGIN
 IF TG_OP='INSERT' THEN SELECT array_agg(DISTINCT org_id) INTO affected FROM new_connections;
 ELSIF TG_OP='DELETE' THEN SELECT array_agg(DISTINCT org_id) INTO affected FROM old_connections;
 ELSE SELECT array_agg(DISTINCT n.org_id) INTO affected FROM new_connections n JOIN old_connections o ON o.id=n.id WHERE n.account_ids IS DISTINCT FROM o.account_ids;
 END IF;
 IF affected IS NULL THEN RETURN NULL; END IF;
 DELETE FROM workspace_accounts a WHERE a.org_id=ANY(affected) AND NOT EXISTS(SELECT 1 FROM ad_connections c WHERE c.org_id=a.org_id AND c.platform::text=a.platform AND c.account_ids ? a.account_id);
 INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id)
 SELECT DISTINCT c.org_id,c.org_id,c.platform::text,a.id FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements_text(c.account_ids) a(id) WHERE c.org_id=ANY(affected)
 ON CONFLICT DO NOTHING;
 RETURN NULL;
END $$;
DROP TRIGGER connection_workspace_accounts ON ad_connections;
CREATE TRIGGER connection_workspace_accounts_insert AFTER INSERT ON ad_connections REFERENCING NEW TABLE AS new_connections FOR EACH STATEMENT EXECUTE FUNCTION sync_workspace_accounts();
CREATE TRIGGER connection_workspace_accounts_update AFTER UPDATE ON ad_connections REFERENCING OLD TABLE AS old_connections NEW TABLE AS new_connections FOR EACH STATEMENT EXECUTE FUNCTION sync_workspace_accounts();
CREATE TRIGGER connection_workspace_accounts_delete AFTER DELETE ON ad_connections REFERENCING OLD TABLE AS old_connections FOR EACH STATEMENT EXECUTE FUNCTION sync_workspace_accounts();

CREATE FUNCTION ad_save_connection(p_org uuid,p_platform platform,p_id uuid,p_access text,p_refresh text,p_metadata jsonb,p_status connection_status,p_label text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE ident uuid; old ad_connections%ROWTYPE;
BEGIN
 PERFORM 1 FROM orgs WHERE id=p_org FOR UPDATE;
 IF p_id IS NOT NULL THEN
  SELECT * INTO old FROM ad_connections WHERE id=p_id AND org_id=p_org AND platform=p_platform FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'Connection no longer exists. Start again.'; END IF;
  IF old.metadata ? 'environment' AND p_metadata ? 'environment' AND old.metadata->>'environment' IS DISTINCT FROM p_metadata->>'environment' THEN RAISE EXCEPTION 'Connection environment cannot be changed.'; END IF;
  UPDATE ad_connections SET encrypted_access_token=p_access,encrypted_refresh_token=p_refresh,
   metadata=p_metadata,status=p_status,label=coalesce(nullif(trim(p_label),''),label),updated_at=now(),
   account_ids=(SELECT coalesce(jsonb_agg(s.id),'[]') FROM jsonb_array_elements_text(old.account_ids) s(id)
     WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(p_metadata->'available','[]')) a WHERE a->>'id'=s.id))
   WHERE id=old.id RETURNING id INTO ident;
 ELSE
  INSERT INTO ad_connections(org_id,platform,encrypted_access_token,encrypted_refresh_token,metadata,status,account_ids,label)
  VALUES(p_org,p_platform,p_access,p_refresh,p_metadata,p_status,'[]',nullif(trim(p_label),'')) RETURNING id INTO ident;
 END IF;
 RETURN ident;
END $$;

CREATE FUNCTION ad_select_accounts(p_org uuid,p_platform platform,p_ids jsonb,p_limit integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE wanted integer; ceiling integer;
BEGIN
 SELECT (CASE plan::text WHEN 'agency' THEN 30 WHEN 'team' THEN 12 WHEN 'pro' THEN 4 WHEN 'starter' THEN 5 ELSE 1 END)+greatest(0,extra_accounts) INTO ceiling FROM orgs WHERE id=p_org FOR UPDATE;
 IF jsonb_typeof(p_ids)<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_ids) s(id) WHERE NOT EXISTS(
  SELECT 1 FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements(coalesce(c.metadata->'available','[]')) a
  WHERE c.org_id=p_org AND c.platform=p_platform AND c.status='active' AND a->>'id'=s.id AND coalesce(a->>'manager','false')<>'true')) THEN RAISE EXCEPTION 'Accounts changed. Refresh the source and select available advertising accounts.'; END IF;
 SELECT count(*) INTO wanted FROM (SELECT DISTINCT c.platform,a.id FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements_text(c.account_ids) a(id)
  WHERE c.org_id=p_org AND c.platform<>p_platform AND c.status='active' UNION SELECT p_platform,s.id FROM jsonb_array_elements_text(p_ids) s(id)) selected;
 IF wanted>ceiling OR (p_limit IS NOT NULL AND wanted>p_limit) THEN RAISE EXCEPTION 'Account limit exceeded. Refresh and try again.'; END IF;
 WITH routes AS (SELECT s.id account_id,(SELECT c.id FROM ad_connections c WHERE c.org_id=p_org AND c.platform=p_platform AND c.status='active'
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(c.metadata->'available','[]')) a WHERE a->>'id'=s.id)
   ORDER BY (c.account_ids ? s.id) DESC,c.created_at,c.id LIMIT 1) connection_id FROM jsonb_array_elements_text(p_ids) s(id))
 UPDATE ad_connections c SET account_ids=(SELECT coalesce(jsonb_agg(DISTINCT r.account_id),'[]') FROM routes r WHERE r.connection_id=c.id),updated_at=now()
 WHERE c.org_id=p_org AND c.platform=p_platform;
END $$;
CREATE FUNCTION ad_auto_select_account(p_org uuid,p_platform platform,p_connection uuid,p_account text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
 PERFORM 1 FROM orgs WHERE id=p_org FOR UPDATE;
 IF EXISTS(SELECT 1 FROM ad_connections WHERE org_id=p_org AND jsonb_array_length(account_ids)>0) THEN RETURN NULL; END IF;
 SELECT id INTO target FROM ad_connections WHERE org_id=p_org AND platform=p_platform AND status='active'
  AND (p_connection IS NULL OR id=p_connection) AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(metadata->'available','[]')) a WHERE a->>'id'=p_account AND coalesce(a->>'manager','false')<>'true') ORDER BY created_at,id LIMIT 1;
 IF target IS NULL THEN RETURN NULL; END IF;
 PERFORM ad_select_accounts(p_org,p_platform,jsonb_build_array(p_account),1);
 RETURN target;
END $$;
UPDATE ad_connections c SET account_ids=(SELECT coalesce(jsonb_agg(s.id),'[]') FROM jsonb_array_elements_text(c.account_ids) s(id)
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(c.metadata->'available','[]')) a WHERE a->>'id'=s.id))
WHERE jsonb_typeof(c.metadata->'available')='array' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(c.account_ids) s(id)
 WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c.metadata->'available') a WHERE a->>'id'=s.id));
COMMIT;
