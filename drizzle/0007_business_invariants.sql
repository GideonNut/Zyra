-- 0006 adds required scope columns. Apply the chain before importing any data.
-- Replacing a destination creates a new record, preserving prior requests.
CREATE TRIGGER fixed_beneficiary BEFORE UPDATE OR DELETE OR TRUNCATE ON zyra.beneficiaries
 FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE TRIGGER fixed_kyc_session BEFORE UPDATE OR DELETE OR TRUNCATE ON zyra.kyc_sessions
 FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE TRIGGER fixed_owner BEFORE UPDATE OF personal,owner_id,registration_id ON zyra.businesses
 FOR EACH ROW WHEN ((OLD.personal,OLD.owner_id,OLD.registration_id) IS DISTINCT FROM
                     (NEW.personal,NEW.owner_id,NEW.registration_id)) EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE FUNCTION zyra.check_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM zyra.businesses WHERE id=NEW.business_id AND personal) THEN
   RAISE EXCEPTION 'Personal accounts cannot delegate' USING ERRCODE='23514';
 END IF;
 IF TG_TABLE_NAME='staff_invitations' THEN
   IF NOT zyra.can_staff(NEW.invited_by,NEW.business_id,'staff.manage') THEN
     RAISE insufficient_privilege;
   END IF;
   IF TG_OP='UPDATE' AND (OLD.accepted_at IS NOT NULL OR OLD.revoked_at IS NOT NULL OR
      (to_jsonb(NEW)-ARRAY['accepted_at','revoked_at'])<>(to_jsonb(OLD)-ARRAY['accepted_at','revoked_at'])) THEN
     RAISE EXCEPTION 'Invitation terms are fixed' USING ERRCODE='23514';
   END IF;
   IF NEW.accepted_at IS NOT NULL AND NEW.expires_at<=clock_timestamp() THEN
     RAISE EXCEPTION 'Invitation expired' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER membership_scope BEFORE INSERT OR UPDATE ON zyra.staff
 FOR EACH ROW EXECUTE FUNCTION zyra.check_membership();
--> statement-breakpoint
CREATE TRIGGER invitation_scope BEFORE INSERT OR UPDATE ON zyra.staff_invitations
 FOR EACH ROW EXECUTE FUNCTION zyra.check_membership();
--> statement-breakpoint
CREATE FUNCTION zyra.check_transfer_actor() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF NOT zyra.can_staff(NEW.actor_id,(SELECT business_id FROM zyra.books WHERE id=NEW.book_id),'stock.manage')
 THEN RAISE insufficient_privilege; END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER transfer_actor BEFORE INSERT ON zyra.stock_transfers FOR EACH ROW EXECUTE FUNCTION zyra.check_transfer_actor();
--> statement-breakpoint
-- A second transaction must never append payments to an already saved report.
CREATE FUNCTION zyra.check_close_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF (SELECT payment_count FROM zyra.daily_closures WHERE book_id=NEW.book_id AND day=NEW.day)
    IS DISTINCT FROM
    (SELECT count(*) FROM zyra.closed_payments WHERE book_id=NEW.book_id AND day=NEW.day) THEN
    RAISE EXCEPTION 'Closed day payment count mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER close_count AFTER INSERT ON zyra.daily_closures
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zyra.check_close_membership();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER close_members AFTER INSERT ON zyra.closed_payments
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zyra.check_close_membership();
--> statement-breakpoint
-- Preserve instructions shared with a customer. Disable and reissue to change terms.
CREATE TRIGGER fixed_link BEFORE UPDATE OF id,invoice_id,book_id,asset,provider,receiver,base_amount,fee_amount,memo
 ON zyra.payment_links FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE TRIGGER settled_history BEFORE UPDATE OR DELETE ON zyra.settlements
 FOR EACH ROW WHEN (OLD.state='settled') EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
-- Ensure neither half of a CCTP confirmation is visible on its own at commit.
CREATE FUNCTION zyra.check_settlement() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE target uuid;
BEGIN
 IF TG_TABLE_NAME='payments' THEN target:=NEW.id; ELSE target:=NEW.payment_id; END IF;
 IF EXISTS (
   SELECT 1 FROM zyra.settlements s JOIN zyra.payments p ON p.id=s.payment_id
   JOIN zyra.invoices i ON i.id=p.invoice_id
   WHERE s.payment_id=target AND
   (i.method<>'crypto' OR (s.state='settled')<>(p.state='confirmed'))
 ) THEN RAISE EXCEPTION 'Inconsistent settlement and payment' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER settlement_pair AFTER INSERT OR UPDATE ON zyra.settlements
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zyra.check_settlement();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payment_pair AFTER INSERT OR UPDATE ON zyra.payments
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION zyra.check_settlement();
--> statement-breakpoint
-- Serialize creation of a new job against a simultaneous payment confirmation.
-- Otherwise each transaction could observe the other's old state at commit.
CREATE FUNCTION zyra.lock_settlement_payment() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Use READ COMMITTED'; END IF;
 IF TG_OP='UPDATE' AND (OLD.payment_id,OLD.link_id,OLD.source_chain) IS DISTINCT FROM
    (NEW.payment_id,NEW.link_id,NEW.source_chain) THEN
   RAISE EXCEPTION 'Cannot reassign a settlement' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM zyra.payments WHERE id=NEW.payment_id FOR NO KEY UPDATE;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lock_settlement_payment BEFORE INSERT OR UPDATE ON zyra.settlements
 FOR EACH ROW EXECUTE FUNCTION zyra.lock_settlement_payment();
--> statement-breakpoint
-- A sellable variant has a base product, never another variant as its parent.
CREATE FUNCTION zyra.variant_family() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Use READ COMMITTED'; END IF;
 PERFORM 1 FROM zyra.products WHERE id IN (NEW.parent_id,NEW.product_id) ORDER BY id FOR NO KEY UPDATE;
 IF EXISTS(SELECT 1 FROM zyra.product_variants
           WHERE product_id=NEW.parent_id OR parent_id=NEW.product_id) THEN
   RAISE EXCEPTION 'Variant hierarchy must be one level' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER variant_family AFTER INSERT OR UPDATE ON zyra.product_variants
 FOR EACH ROW EXECUTE FUNCTION zyra.variant_family();
