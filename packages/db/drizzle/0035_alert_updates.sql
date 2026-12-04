CREATE TABLE IF NOT EXISTS alert_rule_updates (
  request_id uuid PRIMARY KEY,
  rule_id uuid NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  expected_revision integer NOT NULL,
  revision integer NOT NULL,
  previous_config jsonb NOT NULL,
  config jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alert_rule_updates_history ON alert_rule_updates(rule_id,revision DESC);

CREATE OR REPLACE FUNCTION update_alert_rule(
  actor uuid, organization uuid, workspace uuid, target uuid,
  expected_revision integer, request_key uuid, proposed jsonb, observation jsonb
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE rule alert_rules; receipt alert_rule_updates; previous jsonb; semantic_change boolean;
BEGIN
  PERFORM 1 FROM alert_beta_access WHERE user_id=actor AND enabled FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ALERTS_UNAVAILABLE'; END IF;
  SELECT * INTO rule FROM alert_rules WHERE id=target AND user_id=actor AND org_id=organization AND workspace_id=workspace FOR UPDATE;
  IF rule.id IS NULL THEN RAISE EXCEPTION 'ALERT_NOT_FOUND'; END IF;
  IF NOT EXISTS(SELECT 1 FROM memberships WHERE user_id=actor AND org_id=organization AND role IN ('owner','admin')) THEN
    RAISE EXCEPTION 'ALERTS_UNAVAILABLE';
  END IF;
  SELECT * INTO receipt FROM alert_rule_updates WHERE request_id=request_key;
  IF receipt.request_id IS NOT NULL THEN
    IF receipt.rule_id<>target OR receipt.expected_revision<>expected_revision OR receipt.config<>proposed THEN
      RAISE EXCEPTION 'REQUEST_CONFLICT';
    END IF;
    RETURN jsonb_build_object('rule',to_jsonb(rule),'receipt',to_jsonb(receipt),'replayed',true);
  END IF;
  IF rule.state='archived' THEN RAISE EXCEPTION 'ALERT_ARCHIVED'; END IF;
  IF rule.revision<>expected_revision THEN RAISE EXCEPTION 'ALERT_REVISION_CONFLICT'; END IF;
  previous := rule.config;
  semantic_change := (previous-'name')<>(proposed-'name');
  IF previous<>proposed THEN
    UPDATE alert_rules SET config=proposed,revision=revision+1,updated_at=now(),
      last_result=CASE WHEN semantic_change THEN observation ELSE last_result END,
      last_checked_at=CASE WHEN semantic_change THEN NULL ELSE last_checked_at END,
      incident_open=CASE WHEN semantic_change THEN false ELSE incident_open END,
      next_run_at=CASE WHEN state='active' THEN now() ELSE NULL END
      WHERE id=target RETURNING * INTO rule;
    UPDATE alert_runs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now()
      WHERE rule_id=target AND state IN ('queued','running');
    IF semantic_change THEN
      UPDATE alert_incidents SET email_state='cancelled',email_lease_token=NULL,email_lease_until=NULL,
        email_error='Alert conditions changed before sending.'
        WHERE rule_id=target AND email_state IN ('pending','sending');
    END IF;
    INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,after_state,outcome)
    VALUES(organization,workspace,actor,actor::text,'alert.update',target::text,'meta_ads',rule.config->>'account_id',
      jsonb_build_object('revision',expected_revision,'config',previous),
      jsonb_build_object('revision',rule.revision,'config',proposed,'request_id',request_key,'condition_changed',semantic_change),
      'succeeded');
  END IF;
  INSERT INTO alert_rule_updates(request_id,rule_id,expected_revision,revision,previous_config,config)
    VALUES(request_key,target,expected_revision,rule.revision,previous,proposed) RETURNING * INTO receipt;
  RETURN jsonb_build_object('rule',to_jsonb(rule),'receipt',to_jsonb(receipt),'replayed',false);
END $$;
