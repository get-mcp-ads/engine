BEGIN;
CREATE TABLE IF NOT EXISTS billing_addon_purchases (
 id uuid PRIMARY KEY,
 org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 customer_id text NOT NULL,
 subscription_id text NOT NULL,
 plan text NOT NULL CHECK (plan IN ('pro','team')),
 count integer NOT NULL CHECK (count>0),
 before_quantity integer NOT NULL CHECK (before_quantity>=0),
 target_quantity integer NOT NULL CHECK (target_quantity=before_quantity+count),
 amount integer NOT NULL CHECK (amount>0),
 currency text NOT NULL CHECK (currency IN ('usd','eur')),
 cadence text NOT NULL CHECK (cadence IN ('monthly','yearly')),
 selection jsonb,
 invoice_id text UNIQUE,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','completed','canceled')),
 payment_url text,
 payment_status text NOT NULL DEFAULT 'failed' CHECK (payment_status IN ('requires_action','processing','failed')),
 pay_sequence integer NOT NULL DEFAULT 0,
 pay_params jsonb,
 pay_uncertain boolean NOT NULL DEFAULT false,
 pay_started_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_addon_one_pending ON billing_addon_purchases(org_id) WHERE status IN ('pending','paid');
DROP TRIGGER IF EXISTS billing_addon_changed ON billing_addon_purchases;
CREATE TRIGGER billing_addon_changed AFTER INSERT OR UPDATE OF status,invoice_id ON billing_addon_purchases
FOR EACH ROW EXECUTE FUNCTION queue_billing_accounts();
CREATE OR REPLACE FUNCTION billing_complete_addon_purchase(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE purchase billing_addon_purchases%ROWTYPE; workspace orgs%ROWTYPE;
BEGIN
 SELECT * INTO purchase FROM billing_addon_purchases WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown account purchase'; END IF;
 IF purchase.status='completed' THEN RETURN; END IF;
 IF purchase.status<>'paid' THEN RAISE EXCEPTION 'Account purchase is not paid'; END IF;
 SELECT * INTO workspace FROM orgs WHERE id=purchase.org_id FOR UPDATE;
 IF workspace.stripe_customer_id IS DISTINCT FROM purchase.customer_id
 OR workspace.stripe_subscription_id IS DISTINCT FROM purchase.subscription_id
 OR workspace.plan::text<>purchase.plan OR workspace.pending_plan IS NOT NULL
 THEN RAISE EXCEPTION 'Paid purchase needs billing reconciliation'; END IF;
 UPDATE orgs SET extra_accounts=purchase.target_quantity WHERE id=purchase.org_id;
 IF purchase.selection IS NOT NULL THEN
  PERFORM ad_select_accounts(purchase.org_id,(purchase.selection->>'platform')::platform,
   purchase.selection->'accountIds',NULL);
 END IF;
 UPDATE billing_addon_purchases SET status='completed',pay_uncertain=false,updated_at=now() WHERE id=p_id;
END $$;
COMMIT;
