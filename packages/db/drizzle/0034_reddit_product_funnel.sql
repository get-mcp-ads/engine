ALTER TABLE reddit_visitors ADD COLUMN IF NOT EXISTS attribution jsonb NOT NULL DEFAULT '{}';
