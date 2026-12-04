CREATE TABLE IF NOT EXISTS launcher_drive_selections (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  user_id text NOT NULL,
  connection_id uuid NOT NULL REFERENCES launcher_connections(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  input_hash text NOT NULL,
  files jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '48 hours',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(org_id,workspace_id,user_id,request_id),
  FOREIGN KEY(org_id,workspace_id) REFERENCES workspaces(org_id,id)
);
CREATE INDEX IF NOT EXISTS launcher_drive_selections_expiry ON launcher_drive_selections(expires_at);
DROP TRIGGER IF EXISTS resource_workspace ON launcher_drive_selections;
CREATE TRIGGER resource_workspace BEFORE INSERT OR UPDATE ON launcher_drive_selections
 FOR EACH ROW EXECUTE FUNCTION bind_resource_workspace();
