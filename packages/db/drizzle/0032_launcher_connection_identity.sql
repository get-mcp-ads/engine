ALTER TABLE launcher_connections ADD COLUMN IF NOT EXISTS provider_account_id text;
ALTER TABLE launcher_connections ADD COLUMN IF NOT EXISTS canonical_connection_id uuid REFERENCES launcher_connections(id);

WITH ranked AS (
 SELECT id,first_value(id) OVER (
  PARTITION BY org_id,workspace_id,provider,lower(trim(label))
  ORDER BY (provider='google_drive' AND scopes='["https://www.googleapis.com/auth/drive.file"]'::jsonb) DESC,updated_at DESC,id
 ) AS keeper
 FROM launcher_connections WHERE canonical_connection_id IS NULL AND revoked_at IS NULL AND label ~ '^[^[:space:]@]+@[^[:space:]@]+$'
)
UPDATE launcher_connections c SET canonical_connection_id=r.keeper,encrypted_credentials='',refresh_lease=NULL,refresh_until=NULL
FROM ranked r WHERE c.id=r.id AND r.id<>r.keeper;
CREATE UNIQUE INDEX IF NOT EXISTS launcher_connection_identity ON launcher_connections(org_id,workspace_id,provider,provider_account_id) WHERE canonical_connection_id IS NULL AND provider_account_id IS NOT NULL;

CREATE OR REPLACE FUNCTION launcher_connect_account(p_org uuid,p_workspace uuid,p_provider text,p_account text,p_label text,p_credentials text,p_scopes jsonb,p_user text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE keeper uuid;
BEGIN
 IF p_account IS NULL OR length(p_account)=0 THEN RAISE EXCEPTION 'ACCOUNT_ID_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||p_workspace::text||p_provider,0));
 SELECT id INTO keeper FROM launcher_connections
 WHERE org_id=p_org AND workspace_id=p_workspace AND provider=p_provider AND canonical_connection_id IS NULL
 AND (provider_account_id=p_account OR (provider_account_id IS NULL AND lower(trim(label))=lower(trim(p_label)) AND p_label ~ '^[^[:space:]@]+@[^[:space:]@]+$'))
 ORDER BY (provider_account_id=p_account) DESC NULLS LAST,(revoked_at IS NULL) DESC,created_at,id LIMIT 1 FOR UPDATE;
 IF keeper IS NULL THEN
  INSERT INTO launcher_connections(org_id,workspace_id,provider,provider_account_id,label,encrypted_credentials,scopes,connected_by)
  VALUES(p_org,p_workspace,p_provider,p_account,p_label,p_credentials,p_scopes,p_user) RETURNING id INTO keeper;
 ELSE
  UPDATE launcher_connections SET provider_account_id=p_account,label=p_label,encrypted_credentials=p_credentials,scopes=p_scopes,connected_by=p_user,revoked_at=NULL,refresh_lease=NULL,refresh_until=NULL,updated_at=now() WHERE id=keeper;
 END IF;
 UPDATE launcher_connections SET revoked_at=NULL,updated_at=now() WHERE canonical_connection_id=keeper;
 RETURN keeper;
END $$;
