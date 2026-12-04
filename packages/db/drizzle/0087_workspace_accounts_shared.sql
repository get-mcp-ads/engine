BEGIN;
ALTER TABLE workspace_accounts DROP CONSTRAINT IF EXISTS workspace_accounts_pkey;
ALTER TABLE workspace_accounts ADD CONSTRAINT workspace_accounts_pkey PRIMARY KEY (org_id, workspace_id, platform, account_id);
CREATE INDEX IF NOT EXISTS workspace_accounts_account_idx ON workspace_accounts(org_id, platform, account_id);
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
 SELECT DISTINCT c.org_id,c.org_id,c.platform::text,a.id FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements_text(c.account_ids) a(id)
 WHERE c.org_id=ANY(affected) AND NOT EXISTS(SELECT 1 FROM workspace_accounts w WHERE w.org_id=c.org_id AND w.platform=c.platform::text AND w.account_id=a.id)
 ON CONFLICT DO NOTHING;
 RETURN NULL;
END $$;
COMMIT;
