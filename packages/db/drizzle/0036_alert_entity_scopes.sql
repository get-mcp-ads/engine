CREATE OR REPLACE FUNCTION finish_alert_run(target uuid, token uuid, observation jsonb, calls integer, elapsed integer)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE rule alert_rules; run alert_runs; incident_id uuid; event_kind text; prior_keys jsonb; next_keys jsonb; new_keys jsonb;
BEGIN
  SELECT a.* INTO rule FROM alert_rules a JOIN alert_runs r ON r.rule_id=a.id WHERE r.id=target FOR UPDATE OF a;
  SELECT * INTO run FROM alert_runs WHERE id=target FOR UPDATE;
  IF run.id IS NULL OR run.state<>'running' OR run.lease_token IS DISTINCT FROM token OR run.lease_until<=now()
    OR rule.state<>'active' OR rule.revision<>run.revision
    OR NOT EXISTS(SELECT 1 FROM alert_beta_access WHERE user_id=rule.user_id AND enabled)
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
    VALUES(rule.org_id,rule.workspace_id,rule.user_id,'alert_scheduler','alert.'||event_kind,rule.id::text,'meta_ads',rule.config->>'account_id',jsonb_build_object('incident_id',incident_id,'run_id',target,'result',observation),'succeeded');
  END IF;
  RETURN true;
END $$;
