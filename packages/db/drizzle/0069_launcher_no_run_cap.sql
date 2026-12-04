BEGIN;
CREATE OR REPLACE FUNCTION launcher_reserve_run(p_id uuid,p_org uuid,p_user text,p_revision integer,p_hash text,p_period timestamptz,p_ads integer,p_limit integer)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE prior launcher_runs;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text,72918029));
  SELECT * INTO prior FROM launcher_runs WHERE launch_id=p_id;
  IF FOUND THEN
    IF prior.org_id<>p_org OR prior.user_id<>p_user OR prior.revision<>p_revision OR prior.plan_hash<>p_hash THEN RAISE EXCEPTION 'LAUNCH_REVISION_CHANGED'; END IF;
    IF prior.state='cancelled' THEN RAISE EXCEPTION 'LAUNCH_CANCELLED'; END IF;
    RETURN prior.launch_id;
  END IF;
  IF p_ads+COALESCE((SELECT sum(reserved_ads+confirmed_ads) FROM launcher_runs WHERE org_id=p_org AND period_start=p_period),0)>p_limit THEN RAISE EXCEPTION 'MONTHLY_AD_LIMIT'; END IF;
  INSERT INTO launcher_runs(launch_id,org_id,workspace_id,user_id,revision,plan_hash,period_start,reserved_ads) SELECT p_id,p_org,workspace_id,p_user,p_revision,p_hash,p_period,p_ads FROM campaign_launches WHERE id=p_id AND org_id=p_org AND clerk_user_id=p_user;
  RETURN p_id;
END $$;
COMMIT;
