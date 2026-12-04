ALTER TABLE alert_runs ADD COLUMN IF NOT EXISTS report_jobs jsonb NOT NULL DEFAULT '{}'::jsonb;
