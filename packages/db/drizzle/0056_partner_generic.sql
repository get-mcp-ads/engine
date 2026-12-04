BEGIN;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS partner text;
ALTER TABLE orgs ADD COLUMN IF NOT EXISTS partner_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS orgs_partner_ref_idx ON orgs (partner, partner_ref) WHERE partner_ref IS NOT NULL;
CREATE OR REPLACE FUNCTION ad_select_accounts(p_org uuid,p_platform platform,p_ids jsonb,p_limit integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE wanted integer; ceiling integer;
BEGIN
 SELECT CASE plan::text WHEN 'enterprise' THEN NULL WHEN 'team' THEN least(30,12+greatest(0,extra_accounts)) WHEN 'pro' THEN 4+greatest(0,extra_accounts) WHEN 'starter' THEN 5+greatest(0,extra_accounts) WHEN 'free' THEN CASE WHEN partner IN ('reseller','integration') THEN 50 ELSE 1 END ELSE 1 END INTO ceiling FROM orgs WHERE id=p_org FOR UPDATE;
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
CREATE TABLE IF NOT EXISTS partner_connect_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 partner text NOT NULL,
 org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 platform text NOT NULL,
 link_expires_at timestamptz NOT NULL,
 opened_at timestamptz,
 result_code_hash text UNIQUE,
 result_tokens text,
 result_available jsonb,
 result_connection_id uuid,
 result_expires_at timestamptz,
 confirmed_at timestamptz,
 credential_checks integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_connect_attempts_created_idx ON partner_connect_attempts (created_at);
ALTER TABLE partner_connect_attempts ADD COLUMN IF NOT EXISTS credential_checks integer NOT NULL DEFAULT 0;
COMMIT;
