BEGIN;
CREATE TABLE enterprise_leads (
 id uuid PRIMARY KEY,
 token_hash text NOT NULL,
 email text NOT NULL,
 ip_hash text NOT NULL,
 attribution jsonb NOT NULL DEFAULT '{}',
 context jsonb NOT NULL DEFAULT '{}',
 details jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 notified_at timestamptz,
 notification_attempts integer NOT NULL DEFAULT 0,
 next_notification_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX enterprise_leads_rate_idx ON enterprise_leads(ip_hash,created_at);
CREATE INDEX enterprise_leads_pending_idx ON enterprise_leads(next_notification_at) WHERE completed_at IS NOT NULL AND notified_at IS NULL;
CREATE FUNCTION enterprise_capture_lead(p_id uuid,p_token text,p_email text,p_ip text,p_attribution jsonb,p_context jsonb)
RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('enterprise-lead:'||p_ip,0));
 IF (SELECT count(*) FROM enterprise_leads WHERE ip_hash=p_ip AND created_at>now()-interval '1 hour')>=10 THEN
  RAISE EXCEPTION 'Too many submissions. Please try again later.';
 END IF;
 INSERT INTO enterprise_leads(id,token_hash,email,ip_hash,attribution,context) VALUES(p_id,p_token,p_email,p_ip,p_attribution,p_context);
END $$;
COMMIT;
