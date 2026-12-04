BEGIN;
ALTER TABLE launcher_connections DROP CONSTRAINT IF EXISTS launcher_connections_provider_check;
ALTER TABLE launcher_connections ADD CONSTRAINT launcher_connections_provider_check
  CHECK (provider IN ('google_drive','dropbox','figma'));

CREATE TABLE launcher_figma_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL,
  provider_account_id text NOT NULL,
  encrypted_credentials text NOT NULL,
  refresh_lease uuid,
  refresh_until timestamptz,
  refresh_required boolean NOT NULL DEFAULT false,
  revision bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(client_id,provider_account_id)
);
ALTER TABLE launcher_connections ADD COLUMN figma_grant_id uuid
  REFERENCES launcher_figma_grants(id) ON DELETE SET NULL;
CREATE INDEX launcher_connections_figma_grant ON launcher_connections(figma_grant_id)
  WHERE figma_grant_id IS NOT NULL;

CREATE OR REPLACE FUNCTION launcher_detach_figma_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN NEW.figma_grant_id:=NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER launcher_detach_figma_grant
  BEFORE UPDATE OF revoked_at ON launcher_connections
  FOR EACH ROW EXECUTE FUNCTION launcher_detach_figma_grant();

CREATE OR REPLACE FUNCTION launcher_connect_figma_account(
  p_org uuid,p_workspace uuid,p_client text,p_account text,p_label text,
  p_credentials text,p_scopes jsonb,p_user text
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE grant_id uuid; connection_id uuid;
BEGIN
  IF p_client IS NULL OR length(p_client)=0 OR p_account IS NULL OR length(p_account)=0
    THEN RAISE EXCEPTION 'FIGMA_IDENTITY_REQUIRED'; END IF;
  connection_id:=launcher_connect_account(p_org,p_workspace,'figma',p_account,p_label,'',p_scopes,p_user);
  INSERT INTO launcher_figma_grants(client_id,provider_account_id,encrypted_credentials)
  VALUES(p_client,p_account,p_credentials)
  ON CONFLICT(client_id,provider_account_id) DO UPDATE
    SET encrypted_credentials=EXCLUDED.encrypted_credentials,
      refresh_required=true,revision=launcher_figma_grants.revision+1,updated_at=now()
  RETURNING id INTO grant_id;
  UPDATE launcher_connections SET figma_grant_id=grant_id WHERE id=connection_id;
  RETURN connection_id;
END $$;

CREATE OR REPLACE FUNCTION launcher_cleanup_figma_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.figma_grant_id IS NOT NULL THEN
    PERFORM id FROM launcher_figma_grants WHERE id=OLD.figma_grant_id FOR UPDATE;
    IF NOT EXISTS(
      SELECT 1 FROM launcher_connections WHERE figma_grant_id=OLD.figma_grant_id
        AND revoked_at IS NULL AND canonical_connection_id IS NULL
    ) THEN
      DELETE FROM launcher_figma_grants WHERE id=OLD.figma_grant_id;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER launcher_cleanup_figma_grant
  AFTER DELETE OR UPDATE OF revoked_at,figma_grant_id ON launcher_connections
  FOR EACH ROW EXECUTE FUNCTION launcher_cleanup_figma_grant();
COMMIT;
