CREATE TABLE IF NOT EXISTS alert_beta_access (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  max_active integer NOT NULL DEFAULT 25 CHECK (max_active BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS alert_rules (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 1,
  config jsonb NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','active','paused','archived')),
  next_run_at timestamptz,
  last_checked_at timestamptz,
  last_result jsonb,
  incident_open boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alert_rules_due ON alert_rules(next_run_at) WHERE state='active';
CREATE INDEX IF NOT EXISTS alert_rules_workspace ON alert_rules(org_id,workspace_id,user_id);
CREATE TABLE IF NOT EXISTS alert_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  scheduled_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','completed','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  lease_token uuid,
  lease_until timestamptz,
  dispatched_at timestamptz,
  result jsonb,
  error text,
  duration_ms integer,
  source_calls integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE(rule_id,revision,scheduled_at)
);
CREATE INDEX IF NOT EXISTS alert_runs_outbox ON alert_runs(state,dispatched_at);
CREATE INDEX IF NOT EXISTS alert_runs_history ON alert_runs(rule_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS alert_runs_one_pending ON alert_runs(rule_id) WHERE state IN ('queued','running');
CREATE TABLE IF NOT EXISTS alert_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  run_id uuid NOT NULL UNIQUE REFERENCES alert_runs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('triggered','resolved')),
  evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  email_state text NOT NULL DEFAULT 'pending' CHECK(email_state IN ('pending','sending','accepted','failed','cancelled')),
  email_attempts integer NOT NULL DEFAULT 0,
  email_lease_token uuid,
  email_lease_until timestamptz,
  email_retry_at timestamptz NOT NULL DEFAULT now(),
  email_error text,
  provider_id text
);
CREATE INDEX IF NOT EXISTS alert_incidents_delivery ON alert_incidents(email_state,email_retry_at);

CREATE OR REPLACE FUNCTION manage_alert_rule(actor uuid, organization uuid, workspace uuid, target uuid, expected_revision integer, operation text)
RETURNS SETOF alert_rules LANGUAGE plpgsql AS $$
DECLARE rule alert_rules; quota integer; previous_state text;
BEGIN
  SELECT max_active INTO quota FROM alert_beta_access WHERE user_id=actor AND enabled FOR UPDATE;
  IF quota IS NULL THEN RAISE EXCEPTION 'ALERTS_UNAVAILABLE'; END IF;
  SELECT * INTO rule FROM alert_rules WHERE id=target AND user_id=actor AND org_id=organization AND workspace_id=workspace FOR UPDATE;
  IF rule.id IS NULL THEN RAISE EXCEPTION 'ALERT_NOT_FOUND'; END IF;
  IF (operation IN ('start','resume') AND rule.state='active') OR (operation='pause' AND rule.state='paused') OR (operation='archive' AND rule.state='archived') THEN
    RETURN NEXT rule; RETURN;
  END IF;
  IF rule.revision<>expected_revision THEN RAISE EXCEPTION 'ALERT_REVISION_CONFLICT'; END IF;
  IF rule.state='archived' THEN RAISE EXCEPTION 'ALERT_ARCHIVED'; END IF;
  previous_state := rule.state;
  IF operation IN ('start','resume') THEN
    IF (SELECT count(*) FROM alert_rules WHERE user_id=actor AND state='active') >= quota THEN RAISE EXCEPTION 'ALERT_QUOTA'; END IF;
    UPDATE alert_rules SET state='active',revision=revision+1,next_run_at=now(),updated_at=now() WHERE id=target RETURNING * INTO rule;
  ELSIF operation IN ('pause','archive') THEN
    UPDATE alert_rules SET state=CASE WHEN operation='pause' THEN 'paused' ELSE 'archived' END,revision=revision+1,next_run_at=NULL,updated_at=now() WHERE id=target RETURNING * INTO rule;
  ELSE RAISE EXCEPTION 'INVALID_ALERT_OPERATION';
  END IF;
  UPDATE alert_runs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE rule_id=target AND state IN ('queued','running');
  UPDATE alert_incidents SET email_state='cancelled' WHERE rule_id=target AND email_state IN ('pending','sending');
  INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,after_state,outcome)
  VALUES(organization,workspace,actor,actor::text,'alert.'||operation,target::text,'meta_ads',rule.config->>'account_id',jsonb_build_object('state',previous_state),jsonb_build_object('state',rule.state,'revision',rule.revision),'succeeded');
  RETURN NEXT rule;
END $$;

CREATE OR REPLACE FUNCTION finish_alert_run(target uuid, token uuid, observation jsonb, calls integer, elapsed integer)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE rule alert_rules; run alert_runs; incident_id uuid; event_kind text;
BEGIN
  SELECT a.* INTO rule FROM alert_rules a JOIN alert_runs r ON r.rule_id=a.id WHERE r.id=target FOR UPDATE OF a;
  SELECT * INTO run FROM alert_runs WHERE id=target FOR UPDATE;
  IF run.id IS NULL OR run.state<>'running' OR run.lease_token IS DISTINCT FROM token OR run.lease_until<=now()
    OR rule.state<>'active' OR rule.revision<>run.revision
    OR NOT EXISTS(SELECT 1 FROM alert_beta_access WHERE user_id=rule.user_id AND enabled)
    OR NOT EXISTS(SELECT 1 FROM memberships WHERE user_id=rule.user_id AND org_id=rule.org_id AND role IN ('owner','admin')) THEN RETURN false; END IF;
  IF observation->>'state' NOT IN ('ok','breach','insufficient_data') THEN RAISE EXCEPTION 'INVALID_ALERT_RESULT'; END IF;
  IF observation->>'state'='breach' AND NOT rule.incident_open THEN event_kind:='triggered';
  ELSIF observation->>'state'='ok' AND rule.incident_open THEN event_kind:='resolved'; END IF;
  UPDATE alert_runs SET state='completed',result=observation,source_calls=calls,duration_ms=elapsed,finished_at=now(),lease_token=NULL,lease_until=NULL WHERE id=target;
  UPDATE alert_rules SET last_result=observation,last_checked_at=now(),incident_open=CASE WHEN observation->>'state'='insufficient_data' THEN incident_open ELSE observation->>'state'='breach' END WHERE id=rule.id;
  IF event_kind IS NOT NULL THEN
    INSERT INTO alert_incidents(rule_id,run_id,kind,evidence) VALUES(rule.id,target,event_kind,jsonb_build_object('config',rule.config,'revision',rule.revision,'result',observation)) RETURNING id INTO incident_id;
    INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,after_state,outcome)
    VALUES(rule.org_id,rule.workspace_id,rule.user_id,'alert_scheduler','alert.'||event_kind,rule.id::text,'meta_ads',rule.config->>'account_id',jsonb_build_object('incident_id',incident_id,'run_id',target,'result',observation),'succeeded');
  END IF;
  RETURN true;
END $$;
