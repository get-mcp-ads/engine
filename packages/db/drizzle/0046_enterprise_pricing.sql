BEGIN;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS enterprise_seat_limit integer;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS billing_currency text NOT NULL DEFAULT 'usd';
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS billing_cadence text NOT NULL DEFAULT 'monthly';
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='orgs'::regclass AND conname='enterprise_seat_limit_positive') THEN ALTER TABLE orgs ADD CONSTRAINT enterprise_seat_limit_positive CHECK (enterprise_seat_limit IS NULL OR enterprise_seat_limit > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='orgs'::regclass AND conname='billing_currency_supported') THEN ALTER TABLE orgs ADD CONSTRAINT billing_currency_supported CHECK (billing_currency IN ('usd','eur')); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='orgs'::regclass AND conname='billing_cadence_supported') THEN ALTER TABLE orgs ADD CONSTRAINT billing_cadence_supported CHECK (billing_cadence IN ('monthly','yearly')); END IF; END $$;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='plan' AND e.enumlabel='agency') THEN
  UPDATE orgs o SET enterprise_seat_limit=greatest(15+extra_seats,
   (SELECT count(*)::int FROM memberships WHERE org_id=o.id)+(SELECT count(*)::int FROM invitations WHERE org_id=o.id AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now()))
  WHERE plan::text='agency' AND enterprise_seat_limit IS NULL;
  ALTER TYPE plan RENAME VALUE 'agency' TO 'enterprise';
 END IF;
END $$;
UPDATE admin_snapshots SET plans=(plans-'agency') || jsonb_build_object('enterprise',coalesce((plans->>'enterprise')::int,0)+coalesce((plans->>'agency')::int,0)) WHERE plans ? 'agency';
UPDATE admin_usage_events SET plan='enterprise' WHERE plan='agency';

CREATE OR REPLACE FUNCTION team_change_member(p_org uuid,p_actor uuid,p_target uuid,p_role text,p_expected text,p_grants jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE acting text; previous text; previous_grants jsonb; plan_name text;
BEGIN
 SELECT plan::text INTO plan_name FROM orgs WHERE id=p_org FOR UPDATE;
 SELECT role::text INTO acting FROM memberships WHERE org_id=p_org AND user_id=p_actor FOR UPDATE;
 SELECT role::text INTO previous FROM memberships WHERE org_id=p_org AND user_id=p_target FOR UPDATE;
 IF acting IS NULL OR acting NOT IN ('owner','admin') OR p_target=p_actor OR previous IS NULL OR previous='owner' OR (acting='admin' AND previous<>'member') THEN RAISE EXCEPTION 'You cannot change access for this person.'; END IF;
 IF previous IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'This role changed. Refresh the page and try again.'; END IF;
 IF p_role IS NULL OR p_role NOT IN ('owner','admin','member') OR (acting<>'owner' AND p_role<>'member') THEN RAISE EXCEPTION 'Only the owner can grant this role.'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('workspaceId',workspace_id,'permission',permission) ORDER BY workspace_id),'[]') INTO previous_grants FROM workspace_memberships WHERE org_id=p_org AND user_id=p_target;
 IF p_grants IS NOT NULL AND p_role='member' THEN
  IF jsonb_typeof(p_grants)<>'array' OR jsonb_array_length(p_grants)>1000 THEN RAISE EXCEPTION 'Invalid workspace selection.'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_grants) g LEFT JOIN workspaces w ON w.id=(g->>'workspaceId')::uuid AND w.org_id=p_org AND w.archived_at IS NULL WHERE w.id IS NULL OR (plan_name<>'enterprise' AND NOT w.is_default) OR coalesce(g->>'permission','') NOT IN ('read','write')) THEN RAISE EXCEPTION 'Select active workspaces from this organization.'; END IF;
  IF (SELECT count(DISTINCT g->>'workspaceId') FROM jsonb_array_elements(p_grants) g)<>jsonb_array_length(p_grants) THEN RAISE EXCEPTION 'Duplicate workspaces.'; END IF;
  DELETE FROM workspace_memberships WHERE org_id=p_org AND user_id=p_target;
  INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) SELECT p_org,(g->>'workspaceId')::uuid,p_target,g->>'permission' FROM jsonb_array_elements(p_grants) g;
 END IF;
 IF p_role='owner' THEN
  UPDATE memberships SET role='admin' WHERE org_id=p_org AND user_id=p_actor;
 END IF;
 UPDATE memberships SET role=p_role::membership_role WHERE org_id=p_org AND user_id=p_target;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,before_state,after_state)
 VALUES(p_org,p_org,p_actor,p_actor::text,CASE WHEN p_role='owner' THEN 'organization.ownership_transferred' WHEN previous<>p_role THEN 'member.role_changed' ELSE 'member.workspaces_changed' END,p_target::text,
 jsonb_build_object('role',previous,'workspaces',previous_grants),jsonb_build_object('role',p_role,'workspaces',CASE WHEN p_role='member' THEN coalesce(p_grants,previous_grants) ELSE '[]'::jsonb END,'previous_owner',CASE WHEN p_role='owner' THEN p_actor END));
END $$;

CREATE OR REPLACE FUNCTION team_create_invitation(p_org uuid,p_actor uuid,p_email text,p_role text,p_hash text,p_expires timestamptz,p_grants jsonb)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE acting text; organization orgs%ROWTYPE; ceiling integer; ident uuid;
BEGIN
 SELECT * INTO organization FROM orgs WHERE id=p_org FOR UPDATE;
 SELECT role::text INTO acting FROM memberships WHERE org_id=p_org AND user_id=p_actor;
 IF acting IS NULL OR acting NOT IN ('owner','admin') OR p_role NOT IN ('admin','member') OR (acting='admin' AND p_role<>'member') THEN RAISE EXCEPTION 'Invitation permission denied.'; END IF;
 IF organization.plan::text NOT IN ('starter','team','enterprise') THEN RAISE EXCEPTION 'Available on Team.'; END IF;
 IF acting<>'owner' AND EXISTS(SELECT 1 FROM invitations WHERE org_id=p_org AND email=p_email AND role='admin' AND accepted_at IS NULL AND revoked_at IS NULL) THEN RAISE EXCEPTION 'Only the owner can manage administrator invitations.'; END IF;
 IF EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=p_org AND lower(u.email)=lower(p_email)) THEN RAISE EXCEPTION 'Already a member.'; END IF;
 IF jsonb_typeof(p_grants)<>'array' OR (p_role='member' AND jsonb_array_length(p_grants)=0) OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_grants) g LEFT JOIN workspaces w ON w.id=(g->>'workspaceId')::uuid AND w.org_id=p_org AND w.archived_at IS NULL WHERE w.id IS NULL OR (organization.plan::text<>'enterprise' AND NOT w.is_default) OR coalesce(g->>'permission','') NOT IN ('read','write')) THEN RAISE EXCEPTION 'Invalid workspace selection.'; END IF;
 ceiling:=CASE organization.plan::text WHEN 'enterprise' THEN coalesce(organization.enterprise_seat_limit,5) WHEN 'team' THEN 5 WHEN 'starter' THEN 5 ELSE 1 END;
 IF (SELECT count(*) FROM memberships WHERE org_id=p_org)+(SELECT count(*) FROM invitations WHERE org_id=p_org AND email<>p_email AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now())>=ceiling THEN RAISE EXCEPTION 'No seat available.'; END IF;
 INSERT INTO invitations(org_id,email,role,token_hash,invited_by_user_id,expires_at,workspace_grants) VALUES(p_org,p_email,p_role::membership_role,p_hash,p_actor,p_expires,p_grants)
 ON CONFLICT(org_id,email) WHERE accepted_at IS NULL AND revoked_at IS NULL DO UPDATE SET role=EXCLUDED.role,token_hash=EXCLUDED.token_hash,invited_by_user_id=EXCLUDED.invited_by_user_id,expires_at=EXCLUDED.expires_at,workspace_grants=EXCLUDED.workspace_grants RETURNING id INTO ident;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,after_state) VALUES(p_org,p_org,p_actor,p_actor::text,'member.invited',ident::text,jsonb_build_object('role',p_role,'workspaces',p_grants));
 RETURN ident;
END $$;

CREATE OR REPLACE FUNCTION team_accept_invitation(p_hash text,p_user uuid,p_email text,p_ceiling integer)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE invitation invitations%ROWTYPE; organization uuid; grants jsonb; org orgs%ROWTYPE; ceiling integer;
BEGIN
 SELECT org_id INTO organization FROM invitations WHERE token_hash=p_hash;
 SELECT * INTO org FROM orgs WHERE id=organization FOR UPDATE;
 IF org.plan::text NOT IN ('starter','team','enterprise') THEN RAISE EXCEPTION 'Available on Team.'; END IF;
 ceiling:=CASE org.plan::text WHEN 'enterprise' THEN coalesce(org.enterprise_seat_limit,5) WHEN 'team' THEN 5 WHEN 'starter' THEN 5 ELSE 1 END;
 SELECT * INTO invitation FROM invitations WHERE token_hash=p_hash AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE;
 IF invitation.id IS NULL OR lower(invitation.email)<>lower(p_email) THEN RAISE EXCEPTION 'This invitation is no longer valid.'; END IF;
 IF EXISTS(SELECT 1 FROM memberships WHERE org_id=organization AND user_id=p_user) THEN RAISE EXCEPTION 'You already belong to this organization.'; END IF;
 IF (SELECT count(*) FROM memberships WHERE org_id=organization)>=ceiling THEN RAISE EXCEPTION 'No seat is available. Ask the owner to upgrade the plan or contact Enterprise sales.'; END IF;
 grants:=coalesce(invitation.workspace_grants,jsonb_build_array(jsonb_build_object('workspaceId',organization,'permission','read')));
 IF invitation.role='member' AND EXISTS(SELECT 1 FROM jsonb_array_elements(grants) g LEFT JOIN workspaces w ON w.id=(g->>'workspaceId')::uuid AND w.org_id=organization AND w.archived_at IS NULL WHERE w.id IS NULL OR (org.plan::text<>'enterprise' AND NOT w.is_default)) THEN RAISE EXCEPTION 'An invited workspace is unavailable. Ask for a new invitation.'; END IF;
 INSERT INTO memberships(org_id,user_id,role) VALUES(organization,p_user,invitation.role);
 IF invitation.role='member' THEN
 INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) SELECT organization,(g->>'workspaceId')::uuid,p_user,g->>'permission' FROM jsonb_array_elements(grants) g;
 END IF;
 UPDATE invitations SET accepted_at=now() WHERE id=invitation.id;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,after_state) VALUES(organization,organization,p_user,p_user::text,'member.joined',p_user::text,jsonb_build_object('role',invitation.role,'workspaces',grants));
 RETURN organization;
END $$;

CREATE OR REPLACE FUNCTION ad_select_accounts(p_org uuid,p_platform platform,p_ids jsonb,p_limit integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE wanted integer; ceiling integer;
BEGIN
 SELECT CASE plan::text WHEN 'enterprise' THEN NULL WHEN 'team' THEN least(30,12+greatest(0,extra_accounts)) WHEN 'pro' THEN 4+greatest(0,extra_accounts) WHEN 'starter' THEN 5+greatest(0,extra_accounts) ELSE 1 END INTO ceiling FROM orgs WHERE id=p_org FOR UPDATE;
 IF EXISTS(SELECT 1 FROM orgs WHERE id=p_org AND pending_plan IS NOT NULL) AND EXISTS(
  SELECT 1 FROM jsonb_array_elements_text(p_ids) s(id) WHERE NOT EXISTS(
   SELECT 1 FROM ad_connections c WHERE c.org_id=p_org AND c.platform=p_platform AND c.status='active' AND c.account_ids ? s.id))
 THEN RAISE EXCEPTION 'Cancel the scheduled plan change before adding ad accounts.'; END IF;
 IF jsonb_typeof(p_ids)<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_ids) s(id) WHERE NOT EXISTS(
  SELECT 1 FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements(coalesce(c.metadata->'available','[]')) a
  WHERE c.org_id=p_org AND c.platform=p_platform AND c.status='active' AND a->>'id'=s.id AND coalesce(a->>'manager','false')<>'true')) THEN RAISE EXCEPTION 'Accounts changed. Refresh the source and select available advertising accounts.'; END IF;
 SELECT count(*) INTO wanted FROM (SELECT DISTINCT c.platform,a.id FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements_text(c.account_ids) a(id)
  WHERE c.org_id=p_org AND c.platform<>p_platform AND c.status='active' UNION SELECT p_platform,s.id FROM jsonb_array_elements_text(p_ids) s(id)) selected;
 IF wanted>ceiling OR (p_limit IS NOT NULL AND wanted>p_limit) THEN RAISE EXCEPTION 'Account limit exceeded. Refresh and try again.'; END IF;
 WITH routes AS (SELECT s.id account_id,(SELECT c.id FROM ad_connections c WHERE c.org_id=p_org AND c.platform=p_platform AND c.status='active'
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(c.metadata->'available','[]')) a WHERE a->>'id'=s.id)
   ORDER BY (c.account_ids ? s.id) DESC,c.created_at,c.id LIMIT 1) connection_id FROM jsonb_array_elements_text(p_ids) s(id))
 UPDATE ad_connections c SET account_ids=(SELECT coalesce(jsonb_agg(DISTINCT r.account_id),'[]') FROM routes r WHERE r.connection_id=c.id),updated_at=now()
 WHERE c.org_id=p_org AND c.platform=p_platform;
END $$;

CREATE OR REPLACE FUNCTION create_client_workspace(p_org uuid,p_user uuid,p_name text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE organization orgs; result uuid; ceiling integer;
BEGIN
 SELECT * INTO organization FROM orgs WHERE id=p_org FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM memberships WHERE org_id=p_org AND user_id=p_user AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'WORKSPACE_FORBIDDEN'; END IF;
 IF organization.plan<>'enterprise' THEN RAISE EXCEPTION 'Available on Enterprise'; END IF;
 ceiling:=NULL;
 IF (SELECT count(*) FROM workspaces WHERE org_id=p_org AND archived_at IS NULL)>=ceiling THEN RAISE EXCEPTION 'Workspace limit reached. Each additional ad account includes one more workspace.'; END IF;
 INSERT INTO workspaces(org_id,name) VALUES(p_org,trim(p_name)) RETURNING id INTO result;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,after_state)
 VALUES(p_org,result,p_user,p_user::text,'workspace.create',result::text,jsonb_build_object('name',trim(p_name)));
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION alert_active_limit(subscription_plan text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE subscription_plan WHEN 'team' THEN 25 WHEN 'enterprise' THEN NULL ELSE 0 END $$;
DO $$ DECLARE f record; definition text; BEGIN
 FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prokind='f' AND p.prosrc LIKE '%alert_active_limit%' LOOP
  SELECT pg_get_functiondef(f.oid) INTO definition;
  definition:=regexp_replace(definition,'alert_active_limit\(([^)]*)\)>0','(alert_active_limit(\1) IS NULL OR alert_active_limit(\1)>0)','g');
  definition:=replace(definition,'COALESCE(quota,0)=0','quota=0');
  EXECUTE definition;
 END LOOP;
END $$;
DO $$ DECLARE f record; definition text; BEGIN
 FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('data_reserve_request','data_commit_chunk') LOOP
  SELECT pg_get_functiondef(f.oid) INTO definition;
  definition:=replace(definition,'data_usage.requests < item.ceiling','(item.ceiling IS NULL OR data_usage.requests < item.ceiling)');
  definition:=replace(definition,'WHERE p_rows <= ceiling','WHERE (ceiling IS NULL OR p_rows <= ceiling)');
  definition:=replace(definition,'WHERE data_usage.rows+EXCLUDED.rows <= ceiling','WHERE (ceiling IS NULL OR data_usage.rows+EXCLUDED.rows <= ceiling)');
  EXECUTE definition;
 END LOOP;
END $$;
COMMIT;
