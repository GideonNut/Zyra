-- A bucket is an asset account. The ledger remains the only balance store.
CREATE VIEW zyra.merchant_balances AS
SELECT a.book_id, a.code AS asset,
  coalesce(sum(b.balance_units) FILTER (WHERE l.bucket = 'pending'), 0) AS pending,
  coalesce(sum(b.balance_units) FILTER (WHERE l.bucket = 'available'), 0) AS available,
  coalesce(sum(b.balance_units) FILTER (WHERE l.bucket = 'reserved'), 0) AS reserved
FROM zyra.assets a
LEFT JOIN zyra.ledger_accounts l ON (l.book_id,l.asset) = (a.book_id,a.code) AND l.bucket IS NOT NULL
LEFT JOIN zyra.ledger_balances b ON b.account_id = l.id
GROUP BY a.book_id,a.code;
--> statement-breakpoint
-- Separate lock and aggregate statements give a fresh snapshot after waiting.
-- Reject isolation modes that retain an older transaction snapshot.
CREATE FUNCTION zyra.guard_bucket() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, zyra AS $$
BEGIN
  PERFORM 1 FROM zyra.ledger_accounts WHERE id = NEW.account_id AND bucket IS NOT NULL
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Balance changes require READ COMMITTED';
  END IF;
  IF (SELECT sum(delta) FROM zyra.postings WHERE account_id = NEW.account_id) < 0 THEN
    RAISE EXCEPTION 'Insufficient funds' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER guard_bucket AFTER INSERT ON zyra.postings
  FOR EACH ROW WHEN (NEW.delta < 0) EXECUTE FUNCTION zyra.guard_bucket();
--> statement-breakpoint
CREATE FUNCTION zyra.guard_refund() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, zyra AS $$
DECLARE gross numeric;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Refunds require READ COMMITTED';
  END IF;
  SELECT amount INTO gross FROM zyra.payments
    WHERE id = NEW.payment_id AND state = 'confirmed' FOR NO KEY UPDATE;
  IF gross IS NULL OR (SELECT sum(amount) FROM zyra.refunds
    WHERE payment_id = NEW.payment_id AND state NOT IN ('failed','cancelled')) > gross THEN
    RAISE EXCEPTION 'Refund exceeds confirmed payment' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER refund_limit AFTER INSERT OR UPDATE ON zyra.refunds
  FOR EACH ROW EXECUTE FUNCTION zyra.guard_refund();
--> statement-breakpoint
CREATE FUNCTION zyra.request_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state NOT IN ('requested','processing')
    OR (OLD.state = 'processing' AND NEW.state IN ('requested','cancelled'))
    OR (to_jsonb(NEW) - ARRAY['state','provider_ref','approval_ref']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['state','provider_ref','approval_ref'])
    OR (OLD.provider_ref IS NOT NULL AND OLD.provider_ref IS DISTINCT FROM NEW.provider_ref)
    OR (to_jsonb(OLD)->>'approval_ref' IS NOT NULL AND
        to_jsonb(OLD)->>'approval_ref' IS DISTINCT FROM to_jsonb(NEW)->>'approval_ref') THEN
    RAISE EXCEPTION 'Invalid request transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['refunds','payouts'] LOOP
    EXECUTE format('CREATE TRIGGER request_transition BEFORE UPDATE ON zyra.%I
      FOR EACH ROW EXECUTE FUNCTION zyra.request_transition()', tab);
    EXECUTE format('CREATE TRIGGER preserve_request BEFORE DELETE OR TRUNCATE ON zyra.%I
      FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change()', tab);
  END LOOP;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION zyra.check_outflow() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, zyra AS $$
DECLARE gross numeric;
BEGIN
  SELECT sum(delta) INTO gross FROM zyra.postings WHERE journal_id = NEW.id AND delta > 0;
  IF (NEW.refund_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM zyra.refunds WHERE id = NEW.refund_id AND state = 'succeeded' AND amount = gross))
  OR (NEW.payout_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM zyra.payouts WHERE id = NEW.payout_id AND state = 'succeeded' AND amount = gross)) THEN
    RAISE EXCEPTION 'Outflow must match completed request' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER check_outflow AFTER INSERT ON zyra.journals
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.refund_id IS NOT NULL OR NEW.payout_id IS NOT NULL)
  EXECUTE FUNCTION zyra.check_outflow();
--> statement-breakpoint
CREATE VIEW zyra.reconciliation_status AS
SELECT r.*, p.delta AS ledger_delta, r.delta - p.delta AS difference,
  CASE WHEN p.delta IS NULL THEN 'unmatched' WHEN p.delta = r.delta THEN 'matched'
       ELSE 'mismatch' END AS status
FROM zyra.reconciliation_items r LEFT JOIN zyra.postings p
  ON (p.journal_id,p.account_id) = (r.journal_id,r.account_id);
--> statement-breakpoint
-- An issued invoice's face value is fixed. Cancel and reissue for price changes.
CREATE TRIGGER fixed_invoice_terms BEFORE UPDATE OF book_id,asset,amount ON zyra.invoices
  FOR EACH ROW WHEN ((OLD.book_id,OLD.asset,OLD.amount) IS DISTINCT FROM
    (NEW.book_id,NEW.asset,NEW.amount)) EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE FUNCTION zyra.check_invoice_amount() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, zyra AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM zyra.invoices WHERE id = NEW.invoice_id AND amount = NEW.amount) THEN
    RAISE EXCEPTION 'Payment must match invoice amount' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_amount BEFORE INSERT OR UPDATE ON zyra.payments
  FOR EACH ROW WHEN (NEW.state = 'confirmed') EXECUTE FUNCTION zyra.check_invoice_amount();
--> statement-breakpoint
CREATE TRIGGER preserve_statement BEFORE UPDATE OF id,book_id,asset,provider,statement_line_ref,
  delta,occurred_at,created_at OR DELETE OR TRUNCATE ON zyra.reconciliation_items
  FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change();
