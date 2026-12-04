BEGIN;
ALTER TABLE data_keys ADD COLUMN IF NOT EXISTS account_scope text NOT NULL DEFAULT 'listed';
ALTER TABLE data_keys DROP CONSTRAINT IF EXISTS data_keys_account_scope_check;
ALTER TABLE data_keys ADD CONSTRAINT data_keys_account_scope_check CHECK (account_scope IN ('listed','workspace'));
ALTER TABLE data_jobs ADD COLUMN IF NOT EXISTS error_details jsonb;
CREATE OR REPLACE FUNCTION data_issue_key(p_org uuid,p_user uuid,p_id uuid,p_hash text,p_prefix text,p_input jsonb,p_limit integer,p_previous uuid DEFAULT NULL,p_overlap integer DEFAULT 24)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE identity uuid; previous data_keys%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('data-keys:'||p_org::text,0));
  IF p_previous IS NOT NULL THEN
    SELECT * INTO previous FROM data_keys WHERE org_id=p_org AND id=p_previous AND revoked_at IS NULL AND suspended_at IS NULL AND (expires_at IS NULL OR expires_at>now()) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'DATA_KEY_NOT_FOUND'; END IF;
    identity:=previous.identity_id;
    INSERT INTO data_keys(id,org_id,identity_id,name,token_hash,prefix,accounts,account_scope,scopes,destination_ids,allowed_ips,environment,requests_per_minute,rows_per_month,max_concurrent,expires_at,created_by)
      VALUES(p_id,p_org,identity,previous.name,p_hash,p_prefix,previous.accounts,previous.account_scope,previous.scopes,previous.destination_ids,previous.allowed_ips,previous.environment,previous.requests_per_minute,previous.rows_per_month,previous.max_concurrent,previous.expires_at,p_user);
    UPDATE data_keys SET expires_at=least(coalesce(expires_at,'infinity'::timestamptz),now()+p_overlap*interval '1 hour'),revoked_at=CASE WHEN p_overlap=0 THEN now() ELSE revoked_at END WHERE id=p_previous;
    UPDATE data_jobs SET key_id=p_id WHERE org_id=p_org AND key_id=p_previous AND state IN ('queued','running');
    UPDATE data_syncs SET key_id=p_id WHERE org_id=p_org AND key_id=p_previous AND archived_at IS NULL;
  ELSE
    IF (SELECT count(DISTINCT identity_id) FROM data_keys WHERE org_id=p_org AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now()))>=p_limit THEN RAISE EXCEPTION 'DATA_KEY_LIMIT'; END IF;
    INSERT INTO data_identities(org_id,name) VALUES(p_org,p_input->>'name') RETURNING id INTO identity;
    INSERT INTO data_keys(id,org_id,identity_id,name,token_hash,prefix,accounts,account_scope,scopes,destination_ids,allowed_ips,environment,requests_per_minute,rows_per_month,max_concurrent,expires_at,created_by)
      VALUES(p_id,p_org,identity,p_input->>'name',p_hash,p_prefix,p_input->'accounts',coalesce(p_input->>'account_scope','listed'),p_input->'scopes',p_input->'destination_ids',p_input->'allowed_ips',p_input->>'environment',(p_input->>'requests_per_minute')::integer,(p_input->>'rows_per_month')::bigint,(p_input->>'max_concurrent')::integer,(p_input->>'expires_at')::timestamptz,p_user);
  END IF;
  RETURN identity;
END $$;
COMMIT;
