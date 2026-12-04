CREATE TABLE IF NOT EXISTS launcher_media_pickers (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  user_id text NOT NULL,
  request_id uuid NOT NULL,
  input_hash text NOT NULL,
  folders jsonb NOT NULL,
  import_request_id uuid NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '48 hours',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,workspace_id,user_id,request_id)
);
CREATE INDEX IF NOT EXISTS launcher_media_pickers_expiry ON launcher_media_pickers(expires_at);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='launcher_media_pickers_workspace_fk') THEN
  ALTER TABLE launcher_media_pickers ADD CONSTRAINT launcher_media_pickers_workspace_fk
   FOREIGN KEY(org_id,workspace_id) REFERENCES workspaces(org_id,id);
 END IF;
END $$;
DROP TRIGGER IF EXISTS resource_workspace ON launcher_media_pickers;
CREATE TRIGGER resource_workspace BEFORE INSERT OR UPDATE ON launcher_media_pickers
 FOR EACH ROW EXECUTE FUNCTION bind_resource_workspace();
