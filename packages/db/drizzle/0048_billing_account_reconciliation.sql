BEGIN;
CREATE TABLE billing_account_reconciliation (
 org_id uuid PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
 revision bigint NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION queue_billing_accounts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
 target:=CASE WHEN TG_OP='DELETE' THEN OLD.org_id ELSE NEW.org_id END;
 IF EXISTS(SELECT 1 FROM orgs WHERE id=target) THEN
 INSERT INTO billing_account_reconciliation(org_id) VALUES(target)
 ON CONFLICT(org_id) DO UPDATE SET revision=billing_account_reconciliation.revision+1,updated_at=now(),next_attempt_at=now();
 END IF;
 IF TG_OP='UPDATE' AND OLD.org_id<>NEW.org_id AND EXISTS(SELECT 1 FROM orgs WHERE id=OLD.org_id) THEN
 INSERT INTO billing_account_reconciliation(org_id) VALUES(OLD.org_id)
 ON CONFLICT(org_id) DO UPDATE SET revision=billing_account_reconciliation.revision+1,updated_at=now(),next_attempt_at=now();
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER billing_accounts_changed AFTER INSERT OR DELETE OR UPDATE OF org_id,account_ids,status ON ad_connections FOR EACH ROW EXECUTE FUNCTION queue_billing_accounts();
COMMIT;
