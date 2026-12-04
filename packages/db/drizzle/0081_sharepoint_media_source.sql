BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE launcher_connections DROP CONSTRAINT IF EXISTS launcher_connections_provider_check;
ALTER TABLE launcher_connections ADD CONSTRAINT launcher_connections_provider_check
  CHECK (provider IN ('google_drive','dropbox','figma','frameio','keepeek','sharepoint'));
COMMIT;
