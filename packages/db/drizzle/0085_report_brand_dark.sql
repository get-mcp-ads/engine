BEGIN;
ALTER TABLE report_brands ADD COLUMN IF NOT EXISTS logo_dark text;
ALTER TABLE report_brands ADD COLUMN IF NOT EXISTS accent_dark_set boolean NOT NULL DEFAULT false;
COMMIT;
