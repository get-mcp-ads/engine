ALTER TABLE alert_incidents ADD COLUMN IF NOT EXISTS delivery_state text
  CHECK (delivery_state IN ('delayed','delivered','bounced','failed','suppressed','complained'));
ALTER TABLE alert_incidents ADD COLUMN IF NOT EXISTS delivery_updated_at timestamptz;
ALTER TABLE alert_incidents ADD COLUMN IF NOT EXISTS delivery_error text;
CREATE UNIQUE INDEX IF NOT EXISTS alert_incidents_provider ON alert_incidents(provider_id) WHERE provider_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS alert_email_events (
  event_id text PRIMARY KEY,
  incident_id uuid NOT NULL REFERENCES alert_incidents(id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  state text NOT NULL,
  occurred_at timestamptz NOT NULL,
  reason text,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alert_email_events_incident ON alert_email_events(incident_id,occurred_at);

CREATE OR REPLACE FUNCTION record_alert_email_delivery(
  event_key text, email_id text, tagged_incident uuid, event_state text,
  event_time timestamptz, event_reason text
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE incident alert_incidents; rule alert_rules; inserted integer; previous_rank integer; next_rank integer;
BEGIN
  IF event_state NOT IN ('delayed','delivered','bounced','failed','suppressed','complained')
    OR event_time IS NULL OR email_id IS NULL OR event_key IS NULL THEN
    RAISE EXCEPTION 'INVALID_DELIVERY_EVENT';
  END IF;
  SELECT * INTO incident FROM alert_incidents
    WHERE provider_id=email_id OR (id=tagged_incident AND provider_id IS NULL)
    ORDER BY (provider_id=email_id) DESC NULLS LAST LIMIT 1 FOR UPDATE;
  IF incident.id IS NULL THEN RETURN 'ignored'; END IF;
  IF tagged_incident IS NOT NULL AND tagged_incident<>incident.id THEN RETURN 'ignored'; END IF;
  INSERT INTO alert_email_events(event_id,incident_id,provider_id,state,occurred_at,reason)
    VALUES(event_key,incident.id,email_id,event_state,event_time,left(event_reason,1000))
    ON CONFLICT(event_id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted=0 THEN RETURN 'duplicate'; END IF;
  UPDATE alert_incidents SET provider_id=email_id WHERE id=incident.id AND provider_id IS NULL;

  previous_rank := CASE incident.delivery_state WHEN 'delayed' THEN 1 WHEN 'delivered' THEN 2 WHEN 'complained' THEN 4 ELSE 3 END;
  next_rank := CASE event_state WHEN 'delayed' THEN 1 WHEN 'delivered' THEN 2 WHEN 'complained' THEN 4 ELSE 3 END;
  IF incident.delivery_state IS NOT NULL AND
    (next_rank<previous_rank OR (next_rank=previous_rank AND event_time<=incident.delivery_updated_at)) THEN
    RETURN 'recorded';
  END IF;
  UPDATE alert_incidents SET delivery_state=event_state,delivery_updated_at=event_time,
    delivery_error=left(event_reason,1000) WHERE id=incident.id;
  IF incident.delivery_state IS DISTINCT FROM event_state THEN
    SELECT * INTO rule FROM alert_rules WHERE id=incident.rule_id;
    INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,after_state,outcome)
    VALUES(rule.org_id,rule.workspace_id,rule.user_id,'resend_webhook','alert.email_'||event_state,
      rule.id::text,'meta_ads',rule.config->>'account_id',
      jsonb_build_object('delivery_state',incident.delivery_state),
      jsonb_build_object('incident_id',incident.id,'provider_id',email_id,'delivery_state',event_state,'occurred_at',event_time,'reason',left(event_reason,1000)),
      'succeeded');
  END IF;
  RETURN 'updated';
END $$;
