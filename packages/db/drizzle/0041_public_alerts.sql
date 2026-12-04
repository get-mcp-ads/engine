BEGIN;
CREATE OR REPLACE FUNCTION alert_active_limit(subscription_plan text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE subscription_plan WHEN 'team' THEN 25 WHEN 'agency' THEN 100 ELSE 0 END $$;
CREATE OR REPLACE FUNCTION alert_user_entitled(actor uuid, organization uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM orgs o JOIN memberships m ON m.org_id=o.id
WHERE o.id=organization AND m.user_id=actor AND m.role IN ('owner','admin') AND alert_active_limit(o.plan::text)>0) $$;
CREATE OR REPLACE FUNCTION manage_alert_rule(actor uuid, organization uuid, workspace uuid, target uuid, expected_revision integer, operation text)
RETURNS SETOF alert_rules LANGUAGE plpgsql AS $$
DECLARE rule alert_rules; quota integer; previous_state text;
BEGIN
  SELECT alert_active_limit(plan::text) INTO quota FROM orgs WHERE id=organization FOR UPDATE;
  IF COALESCE(quota,0)=0 OR NOT alert_user_entitled(actor,organization) THEN RAISE EXCEPTION 'ALERTS_UNAVAILABLE'; END IF;
  SELECT * INTO rule FROM alert_rules WHERE id=target AND user_id=actor AND org_id=organization AND workspace_id=workspace FOR UPDATE;
  IF rule.id IS NULL THEN RAISE EXCEPTION 'ALERT_NOT_FOUND'; END IF;
  IF (operation IN ('start','resume') AND rule.state='active') OR (operation='pause' AND rule.state='paused') OR (operation='archive' AND rule.state='archived') THEN
    RETURN NEXT rule; RETURN;
  END IF;
  IF rule.revision<>expected_revision THEN RAISE EXCEPTION 'ALERT_REVISION_CONFLICT'; END IF;
  IF rule.state='archived' THEN RAISE EXCEPTION 'ALERT_ARCHIVED'; END IF;
  previous_state := rule.state;
  IF operation IN ('start','resume') THEN
    IF (SELECT count(*) FROM alert_rules WHERE org_id=organization AND state='active') >= quota THEN RAISE EXCEPTION 'ALERT_QUOTA'; END IF;
    UPDATE alert_rules SET state='active',revision=revision+1,next_run_at=now(),updated_at=now() WHERE id=target RETURNING * INTO rule;
  ELSIF operation IN ('pause','archive') THEN
    UPDATE alert_rules SET state=CASE WHEN operation='pause' THEN 'paused' ELSE 'archived' END,revision=revision+1,next_run_at=NULL,updated_at=now() WHERE id=target RETURNING * INTO rule;
  ELSE RAISE EXCEPTION 'INVALID_ALERT_OPERATION';
  END IF;
  UPDATE alert_runs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE rule_id=target AND state IN ('queued','running');
  UPDATE alert_incidents SET email_state='cancelled' WHERE rule_id=target AND email_state IN ('pending','sending');
  INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,after_state,outcome)
  VALUES(organization,workspace,actor,actor::text,'alert.'||operation,target::text,COALESCE(rule.config->>'source','meta_ads'),rule.config->>'account_id',jsonb_build_object('state',previous_state),jsonb_build_object('state',rule.state,'revision',rule.revision),'succeeded');
  RETURN NEXT rule;
END $$;

CREATE OR REPLACE FUNCTION finish_alert_run(target uuid, token uuid, observation jsonb, calls integer, elapsed integer)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE rule alert_rules; run alert_runs; incident_id uuid; event_kind text; prior_keys jsonb; next_keys jsonb; new_keys jsonb;
BEGIN
  SELECT a.* INTO rule FROM alert_rules a JOIN alert_runs r ON r.rule_id=a.id WHERE r.id=target FOR UPDATE OF a;
  SELECT * INTO run FROM alert_runs WHERE id=target FOR UPDATE;
  IF run.id IS NULL OR run.state<>'running' OR run.lease_token IS DISTINCT FROM token OR run.lease_until<=now()
    OR rule.state<>'active' OR rule.revision<>run.revision
    OR NOT alert_user_entitled(rule.user_id,rule.org_id)
    OR NOT EXISTS(SELECT 1 FROM memberships WHERE user_id=rule.user_id AND org_id=rule.org_id AND role IN ('owner','admin')) THEN RETURN false; END IF;
  IF observation->>'state' NOT IN ('ok','breach','insufficient_data') THEN RAISE EXCEPTION 'INVALID_ALERT_RESULT'; END IF;
  IF observation ? 'entities' THEN
    IF jsonb_typeof(observation->'entities')<>'array' THEN RAISE EXCEPTION 'INVALID_ALERT_ENTITIES'; END IF;
    prior_keys := CASE WHEN rule.incident_open THEN COALESCE(rule.last_result->'open_entity_keys','[]'::jsonb) ELSE '[]'::jsonb END;
    SELECT COALESCE(jsonb_agg(key ORDER BY key),'[]'::jsonb) INTO next_keys FROM (
      SELECT DISTINCT e->>'key' AS key FROM jsonb_array_elements(observation->'entities') e
      WHERE e->>'state'='breach' OR (e->>'state'='insufficient_data' AND prior_keys ? (e->>'key'))
    ) keys;
    SELECT COALESCE(jsonb_agg(key ORDER BY key),'[]'::jsonb) INTO new_keys FROM jsonb_array_elements_text(next_keys) key WHERE NOT prior_keys ? key;
    IF jsonb_array_length(new_keys)>0 THEN event_kind:='triggered';
    ELSIF rule.incident_open AND jsonb_array_length(next_keys)=0 THEN event_kind:='resolved'; END IF;
    observation := observation || jsonb_build_object('open_entity_keys',next_keys,'new_entity_keys',new_keys);
  ELSE
    IF observation->>'state'='breach' AND NOT rule.incident_open THEN event_kind:='triggered';
    ELSIF observation->>'state'='ok' AND rule.incident_open THEN event_kind:='resolved'; END IF;
  END IF;
  UPDATE alert_runs SET state='completed',result=observation,source_calls=calls,duration_ms=elapsed,finished_at=now(),lease_token=NULL,lease_until=NULL WHERE id=target;
  UPDATE alert_rules SET last_result=observation,last_checked_at=now(),incident_open=CASE WHEN observation ? 'entities' THEN jsonb_array_length(next_keys)>0 WHEN observation->>'state'='insufficient_data' THEN incident_open ELSE observation->>'state'='breach' END WHERE id=rule.id;
  IF event_kind IS NOT NULL THEN
    INSERT INTO alert_incidents(rule_id,run_id,kind,evidence) VALUES(rule.id,target,event_kind,jsonb_build_object('config',rule.config,'revision',rule.revision,'result',observation)) RETURNING id INTO incident_id;
    INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,after_state,outcome)
    VALUES(rule.org_id,rule.workspace_id,rule.user_id,'alert_scheduler','alert.'||event_kind,rule.id::text,COALESCE(rule.config->>'source','meta_ads'),rule.config->>'account_id',jsonb_build_object('incident_id',incident_id,'run_id',target,'result',observation),'succeeded');
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION update_alert_rule(
  actor uuid, organization uuid, workspace uuid, target uuid,
  expected_revision integer, request_key uuid, proposed jsonb, observation jsonb
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE rule alert_rules; receipt alert_rule_updates; previous jsonb; semantic_change boolean;
BEGIN
  PERFORM 1 FROM orgs WHERE id=organization AND alert_active_limit(plan::text)>0 FOR UPDATE;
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
    VALUES(organization,workspace,actor,actor::text,'alert.update',target::text,COALESCE(rule.config->>'source','meta_ads'),rule.config->>'account_id',
      jsonb_build_object('revision',expected_revision,'config',previous),
      jsonb_build_object('revision',rule.revision,'config',proposed,'request_id',request_key,'condition_changed',semantic_change),
      'succeeded');
  END IF;
  INSERT INTO alert_rule_updates(request_id,rule_id,expected_revision,revision,previous_config,config)
    VALUES(request_key,target,expected_revision,rule.revision,previous,proposed) RETURNING * INTO receipt;
  RETURN jsonb_build_object('rule',to_jsonb(rule),'receipt',to_jsonb(receipt),'replayed',false);
END $$;

CREATE OR REPLACE FUNCTION reconcile_alert_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT count(*) FROM alert_rules WHERE org_id=NEW.id AND state='active')>alert_active_limit(NEW.plan::text) THEN
  WITH paused AS (
   UPDATE alert_rules SET state='paused',revision=revision+1,next_run_at=NULL,updated_at=now()
   WHERE org_id=NEW.id AND state='active' RETURNING *
  ) INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,after_state,outcome)
    SELECT org_id,workspace_id,user_id,'subscription','alert.plan_paused',id::text,COALESCE(config->>'source','meta_ads'),config->>'account_id',
    jsonb_build_object('state','paused','revision',revision,'plan',NEW.plan,'reason','subscription_limit'),'succeeded' FROM paused;
  UPDATE alert_runs r SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now()
    FROM alert_rules a WHERE r.rule_id=a.id AND a.org_id=NEW.id AND r.state IN ('queued','running');
  UPDATE alert_incidents i SET email_state='cancelled',email_lease_token=NULL,email_lease_until=NULL,email_error='Monitoring paused after a subscription change.'
    FROM alert_rules a WHERE i.rule_id=a.id AND a.org_id=NEW.id AND i.email_state IN ('pending','sending');
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER reconcile_alert_plan_after_update AFTER UPDATE OF plan ON orgs
FOR EACH ROW WHEN (OLD.plan IS DISTINCT FROM NEW.plan) EXECUTE FUNCTION reconcile_alert_plan();
COMMIT;
