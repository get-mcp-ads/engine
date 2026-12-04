DROP TRIGGER IF EXISTS reconcile_alert_plan_after_update ON orgs;
--> statement-breakpoint
DROP FUNCTION IF EXISTS reconcile_alert_plan();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION alert_active_limit(subscription_plan text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$ SELECT NULL::integer $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION alert_user_entitled(actor uuid, organization uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM memberships WHERE org_id=organization AND user_id=actor AND role IN ('owner','admin'))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION create_client_workspace(p_org uuid, p_user uuid, p_name text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE result uuid;
BEGIN
 PERFORM 1 FROM orgs WHERE id=p_org FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM memberships WHERE org_id=p_org AND user_id=p_user AND role IN ('owner','admin')) THEN RAISE EXCEPTION 'WORKSPACE_FORBIDDEN'; END IF;
 INSERT INTO workspaces(org_id,name) VALUES(p_org,trim(p_name)) RETURNING id INTO result;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,after_state)
 VALUES(p_org,result,p_user,p_user::text,'workspace.create',result::text,jsonb_build_object('name',trim(p_name)));
 RETURN result;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ad_select_accounts(p_org uuid, p_platform platform, p_ids jsonb, p_limit integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE wanted integer;
BEGIN
 PERFORM 1 FROM orgs WHERE id=p_org FOR UPDATE;
 IF jsonb_typeof(p_ids)<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_ids) s(id) WHERE NOT EXISTS(
  SELECT 1 FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements(coalesce(c.metadata->'available','[]')) a
  WHERE c.org_id=p_org AND c.platform=p_platform AND c.status='active' AND a->>'id'=s.id AND coalesce(a->>'manager','false')<>'true')) THEN RAISE EXCEPTION 'Accounts changed. Refresh the source and select available advertising accounts.'; END IF;
 SELECT count(*) INTO wanted FROM (SELECT DISTINCT c.platform,a.id FROM ad_connections c CROSS JOIN LATERAL jsonb_array_elements_text(c.account_ids) a(id)
  WHERE c.org_id=p_org AND c.platform<>p_platform AND c.status='active' UNION SELECT p_platform,s.id FROM jsonb_array_elements_text(p_ids) s(id)) selected;
 IF p_limit IS NOT NULL AND wanted>p_limit THEN RAISE EXCEPTION 'Account limit exceeded. Refresh and try again.'; END IF;
 WITH routes AS (SELECT s.id account_id,(SELECT c.id FROM ad_connections c WHERE c.org_id=p_org AND c.platform=p_platform AND c.status='active'
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(c.metadata->'available','[]')) a WHERE a->>'id'=s.id)
   ORDER BY (c.account_ids ? s.id) DESC,c.created_at,c.id LIMIT 1) connection_id FROM jsonb_array_elements_text(p_ids) s(id))
 UPDATE ad_connections c SET account_ids=(SELECT coalesce(jsonb_agg(DISTINCT r.account_id),'[]') FROM routes r WHERE r.connection_id=c.id),updated_at=now()
 WHERE c.org_id=p_org AND c.platform=p_platform;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION team_create_invitation(p_org uuid, p_actor uuid, p_email text, p_role text, p_hash text, p_expires timestamptz, p_grants jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE acting text; ident uuid;
BEGIN
 PERFORM 1 FROM orgs WHERE id=p_org FOR UPDATE;
 SELECT role::text INTO acting FROM memberships WHERE org_id=p_org AND user_id=p_actor;
 IF acting IS NULL OR acting NOT IN ('owner','admin') OR p_role NOT IN ('admin','member') OR (acting='admin' AND p_role<>'member') THEN RAISE EXCEPTION 'Invitation permission denied.'; END IF;
 IF acting<>'owner' AND EXISTS(SELECT 1 FROM invitations WHERE org_id=p_org AND email=p_email AND role='admin' AND accepted_at IS NULL AND revoked_at IS NULL) THEN RAISE EXCEPTION 'Only the owner can manage administrator invitations.'; END IF;
 IF EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=p_org AND lower(u.email)=lower(p_email)) THEN RAISE EXCEPTION 'Already a member.'; END IF;
 IF jsonb_typeof(p_grants)<>'array' OR (p_role='member' AND jsonb_array_length(p_grants)=0) OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_grants) g LEFT JOIN workspaces w ON w.id=(g->>'workspaceId')::uuid AND w.org_id=p_org AND w.archived_at IS NULL WHERE w.id IS NULL OR coalesce(g->>'permission','') NOT IN ('read','write')) THEN RAISE EXCEPTION 'Invalid workspace selection.'; END IF;
 INSERT INTO invitations(org_id,email,role,token_hash,invited_by_user_id,expires_at,workspace_grants) VALUES(p_org,p_email,p_role::membership_role,p_hash,p_actor,p_expires,p_grants)
 ON CONFLICT(org_id,email) WHERE accepted_at IS NULL AND revoked_at IS NULL DO UPDATE SET role=EXCLUDED.role,token_hash=EXCLUDED.token_hash,invited_by_user_id=EXCLUDED.invited_by_user_id,expires_at=EXCLUDED.expires_at,workspace_grants=EXCLUDED.workspace_grants RETURNING id INTO ident;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,after_state) VALUES(p_org,p_org,p_actor,p_actor::text,'member.invited',ident::text,jsonb_build_object('role',p_role,'workspaces',p_grants));
 RETURN ident;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION team_accept_invitation(p_hash text, p_user uuid, p_email text, p_ceiling integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE invitation invitations%ROWTYPE; organization uuid; grants jsonb;
BEGIN
 SELECT org_id INTO organization FROM invitations WHERE token_hash=p_hash;
 PERFORM 1 FROM orgs WHERE id=organization FOR UPDATE;
 SELECT * INTO invitation FROM invitations WHERE token_hash=p_hash AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE;
 IF invitation.id IS NULL OR lower(invitation.email)<>lower(p_email) THEN RAISE EXCEPTION 'This invitation is no longer valid.'; END IF;
 IF EXISTS(SELECT 1 FROM memberships WHERE org_id=organization AND user_id=p_user) THEN RAISE EXCEPTION 'You already belong to this organization.'; END IF;
 grants:=coalesce(invitation.workspace_grants,jsonb_build_array(jsonb_build_object('workspaceId',organization,'permission','read')));
 IF invitation.role='member' AND EXISTS(SELECT 1 FROM jsonb_array_elements(grants) g LEFT JOIN workspaces w ON w.id=(g->>'workspaceId')::uuid AND w.org_id=organization AND w.archived_at IS NULL WHERE w.id IS NULL) THEN RAISE EXCEPTION 'An invited workspace is unavailable. Ask for a new invitation.'; END IF;
 INSERT INTO memberships(org_id,user_id,role) VALUES(organization,p_user,invitation.role);
 IF invitation.role='member' THEN
 INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) SELECT organization,(g->>'workspaceId')::uuid,p_user,g->>'permission' FROM jsonb_array_elements(grants) g;
 END IF;
 UPDATE invitations SET accepted_at=now() WHERE id=invitation.id;
 INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,after_state) VALUES(organization,organization,p_user,p_user::text,'member.joined',p_user::text,jsonb_build_object('role',invitation.role,'workspaces',grants));
 RETURN organization;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION team_change_member(p_org uuid, p_actor uuid, p_target uuid, p_role text, p_expected text, p_grants jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE acting text; previous text; previous_grants jsonb;
BEGIN
 PERFORM 1 FROM orgs WHERE id=p_org FOR UPDATE;
 SELECT role::text INTO acting FROM memberships WHERE org_id=p_org AND user_id=p_actor FOR UPDATE;
 SELECT role::text INTO previous FROM memberships WHERE org_id=p_org AND user_id=p_target FOR UPDATE;
 IF acting IS NULL OR acting NOT IN ('owner','admin') OR p_target=p_actor OR previous IS NULL OR previous='owner' OR (acting='admin' AND previous<>'member') THEN RAISE EXCEPTION 'You cannot change access for this person.'; END IF;
 IF previous IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'This role changed. Refresh the page and try again.'; END IF;
 IF p_role IS NULL OR p_role NOT IN ('owner','admin','member') OR (acting<>'owner' AND p_role<>'member') THEN RAISE EXCEPTION 'Only the owner can grant this role.'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('workspaceId',workspace_id,'permission',permission) ORDER BY workspace_id),'[]') INTO previous_grants FROM workspace_memberships WHERE org_id=p_org AND user_id=p_target;
 IF p_grants IS NOT NULL AND p_role='member' THEN
  IF jsonb_typeof(p_grants)<>'array' OR jsonb_array_length(p_grants)>1000 THEN RAISE EXCEPTION 'Invalid workspace selection.'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_grants) g LEFT JOIN workspaces w ON w.id=(g->>'workspaceId')::uuid AND w.org_id=p_org AND w.archived_at IS NULL WHERE w.id IS NULL OR coalesce(g->>'permission','') NOT IN ('read','write')) THEN RAISE EXCEPTION 'Select active workspaces from this organization.'; END IF;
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
