-- Both header and lines must be inserted in one transaction. The fixed count
-- prevents balanced pairs from being appended to an already posted journal.
CREATE FUNCTION zyra.verify_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, zyra AS $$
DECLARE
  target uuid;
  h zyra.journals%ROWTYPE;
  n bigint;
  net numeric;
  gross numeric;
BEGIN
  IF TG_TABLE_NAME = 'journals' THEN
    target := NEW.id;
  ELSE
    target := NEW.journal_id;
  END IF;
  SELECT * INTO STRICT h FROM zyra.journals WHERE id = target;
  SELECT count(*), sum(delta), sum(delta) FILTER (WHERE delta > 0)
    INTO n, net, gross FROM zyra.postings WHERE journal_id = target;
  IF n <> h.line_count OR net IS DISTINCT FROM 0::numeric THEN
    RAISE EXCEPTION 'Incomplete or unbalanced journal' USING ERRCODE = '23514';
  END IF;
  IF h.payment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM zyra.payments WHERE id = h.payment_id AND state = 'confirmed' AND amount = gross
  ) THEN
    RAISE EXCEPTION 'Journal must match confirmed payment gross' USING ERRCODE = '23514';
  END IF;
  IF h.reversal_of IS NOT NULL AND (
    NOT EXISTS (SELECT 1 FROM zyra.journals
      WHERE id = h.reversal_of AND reversal_of IS NULL AND line_count = n)
    OR EXISTS (
      SELECT account_id, delta FROM zyra.postings WHERE journal_id = target
      EXCEPT
      SELECT account_id, -delta FROM zyra.postings WHERE journal_id = h.reversal_of
    )
  ) THEN
    RAISE EXCEPTION 'Reversal must negate each original line' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER check_header AFTER INSERT ON zyra.journals
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zyra.verify_journal();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER check_lines AFTER INSERT ON zyra.postings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zyra.verify_journal();
--> statement-breakpoint
CREATE FUNCTION zyra.reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Append-only record' USING ERRCODE = '23514';
END;
$$;
--> statement-breakpoint
DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['books','assets','ledger_accounts','journals','postings',
    'daily_closures','closed_payments','stock_movements','audit_events','kyc_events']
  LOOP
    EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON zyra.%I
      FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change()', tab);
  END LOOP;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER confirmed_payment BEFORE UPDATE OR DELETE ON zyra.payments
  FOR EACH ROW WHEN (OLD.state = 'confirmed') EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE VIEW zyra.ledger_balances AS
  SELECT a.book_id, a.asset, a.id AS account_id, a.code, a.kind,
    CASE WHEN a.kind IN ('asset','expense') THEN 1 ELSE -1 END
    * coalesce(sum(p.delta),0) AS balance_units
  FROM zyra.ledger_accounts a LEFT JOIN zyra.postings p ON p.account_id = a.id
  GROUP BY a.id;
--> statement-breakpoint
CREATE FUNCTION zyra.verify_closed_payment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, zyra AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM zyra.payments WHERE id = NEW.payment_id AND state = 'confirmed') THEN
    RAISE EXCEPTION 'Only confirmed payments may be counted' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER check_closed_payment BEFORE INSERT ON zyra.closed_payments
  FOR EACH ROW EXECUTE FUNCTION zyra.verify_closed_payment();
