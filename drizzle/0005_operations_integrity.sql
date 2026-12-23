INSERT INTO zyra.permissions VALUES ('sales.read'),('sales.create'),('sales.return'),('shifts.close'),
 ('stock.read'),('stock.manage'),('staff.manage'),('reports.read'),('expenses.record'),
 ('platform.manage'),('compliance.review'),('finance.review');
--> statement-breakpoint
INSERT INTO zyra.role_permissions
SELECT 'owner',code FROM zyra.permissions WHERE code NOT LIKE 'platform.%' AND code NOT LIKE 'compliance.%' AND code NOT LIKE 'finance.%'
UNION ALL SELECT 'manager',code FROM zyra.permissions WHERE code IN
 ('sales.read','sales.create','sales.return','shifts.close','stock.read','stock.manage','reports.read','expenses.record')
UNION ALL VALUES ('viewer','reports.read'),('cashier','sales.read'),('cashier','sales.create'),
 ('cashier','shifts.close'),('cashier','stock.read'),('inventory','stock.read'),('inventory','stock.manage'),
 ('compliance','compliance.review'),('finance','finance.review'),('superadmin','platform.manage'),
 ('superadmin','compliance.review'),('superadmin','finance.review');
--> statement-breakpoint
-- Resolve the verified principal on the server. No platform role inherits merchant powers.
CREATE FUNCTION zyra.can_staff(actor uuid, business uuid, capability text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog,zyra AS $$
 SELECT EXISTS(SELECT 1 FROM zyra.businesses b
 LEFT JOIN zyra.staff s ON s.business_id=b.id AND s.merchant_id=actor AND s.disabled_at IS NULL
 JOIN zyra.role_permissions p ON p.role=CASE WHEN b.owner_id=actor THEN 'owner' ELSE s.role END
 WHERE b.id=business AND p.permission=capability);
$$;
--> statement-breakpoint
CREATE FUNCTION zyra.can_admin(actor uuid, capability text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog,zyra AS $$
 SELECT EXISTS(SELECT 1 FROM zyra.admin_users a JOIN zyra.role_permissions p USING(role)
 WHERE a.id=actor AND a.disabled_at IS NULL AND p.permission=capability);
$$;
--> statement-breakpoint
CREATE FUNCTION zyra.review_restriction() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE actor uuid;
BEGIN
 IF TG_OP='INSERT' THEN
   actor:=NEW.admin_id;
   IF NEW.lifted_at IS NOT NULL THEN RAISE EXCEPTION 'Restriction must start active'; END IF;
 ELSE
   actor:=NEW.lifted_by;
   IF OLD.lifted_at IS NOT NULL OR NEW.lifted_at IS NULL OR NEW.lifted_at<OLD.created_at OR
      (to_jsonb(NEW)-ARRAY['lifted_at','lifted_by'])<>(to_jsonb(OLD)-ARRAY['lifted_at','lifted_by']) THEN
     RAISE EXCEPTION 'Only lifting a restriction is allowed';
   END IF;
 END IF;
 IF NOT zyra.can_admin(actor,'compliance.review') THEN RAISE insufficient_privilege; END IF;
 INSERT INTO zyra.audit_events(business_id,actor,action,subject) VALUES
 (NEW.business_id,actor::text,CASE WHEN TG_OP='INSERT' THEN 'restrict' ELSE 'lift' END,NEW.id::text);
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER restriction_review BEFORE INSERT OR UPDATE ON zyra.merchant_restrictions
 FOR EACH ROW EXECUTE FUNCTION zyra.review_restriction();
--> statement-breakpoint
CREATE TRIGGER keep_restrictions BEFORE DELETE OR TRUNCATE ON zyra.merchant_restrictions
 FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['sales','sale_returns','stock_adjustments','stock_transfers','expenses'] LOOP
   EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON zyra.%I
    FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change()',tab);
 END LOOP;
END;
$$;
--> statement-breakpoint
-- All stock sources share this guard. Lock before summing to see committed
-- movements after a concurrent sale. READ COMMITTED refreshes each statement.
CREATE FUNCTION zyra.lock_stock() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'Use READ COMMITTED'; END IF;
 PERFORM 1 FROM zyra.products WHERE id=NEW.product_id AND archived_at IS NULL FOR NO KEY UPDATE;
 IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM zyra.inventory_locations WHERE id=NEW.location_id AND archived_at IS NULL)
 THEN RAISE EXCEPTION 'Inactive SKU or location' USING ERRCODE='23514'; END IF;
 IF NEW.quantity < 0 AND coalesce((SELECT sum(quantity) FROM zyra.stock_movements
    WHERE book_id=NEW.book_id AND product_id=NEW.product_id AND location_id=NEW.location_id),0)+NEW.quantity<0 THEN
   RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lock_stock BEFORE INSERT ON zyra.stock_movements FOR EACH ROW EXECUTE FUNCTION zyra.lock_stock();
--> statement-breakpoint
CREATE VIEW zyra.inventory_balances AS
 SELECT p.book_id,p.asset,l.id AS location_id,p.id AS product_id,p.sku,p.name,p.unit,
 coalesce(sum(m.quantity),0) AS on_hand,coalesce(sum(m.quantity),0)<=p.minimum_stock AS low_stock
 FROM zyra.products p JOIN zyra.inventory_locations l USING(book_id)
 LEFT JOIN zyra.stock_movements m ON m.location_id=l.id AND m.product_id=p.id
 GROUP BY p.id,l.id;
--> statement-breakpoint
CREATE FUNCTION zyra.record_stock_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF TG_TABLE_NAME='stock_transfers' THEN
   INSERT INTO zyra.stock_movements(book_id,asset,product_id,location_id,quantity,reason,event_key) VALUES
    (NEW.book_id,NEW.asset,NEW.product_id,NEW.location_id,-NEW.quantity,'transfer out','out:'||NEW.id),
    (NEW.book_id,NEW.asset,NEW.product_id,NEW.destination_id,NEW.quantity,'transfer in','in:'||NEW.id);
 ELSE
   IF NOT zyra.can_staff(NEW.actor_id,(SELECT business_id FROM zyra.books WHERE id=NEW.book_id),'stock.manage')
   THEN RAISE insufficient_privilege; END IF;
   INSERT INTO zyra.stock_movements(book_id,asset,product_id,location_id,quantity,reason,event_key) VALUES
    (NEW.book_id,NEW.asset,NEW.product_id,NEW.location_id,NEW.quantity,NEW.reason,'adjust:'||NEW.id);
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER transfer_stock AFTER INSERT ON zyra.stock_transfers FOR EACH ROW EXECUTE FUNCTION zyra.record_stock_change();
--> statement-breakpoint
CREATE TRIGGER adjust_stock AFTER INSERT ON zyra.stock_adjustments FOR EACH ROW EXECUTE FUNCTION zyra.record_stock_change();
--> statement-breakpoint
CREATE VIEW zyra.invoice_balances AS
 SELECT i.book_id,i.asset,i.id AS invoice_id,i.amount,coalesce(sum(p.amount),0) AS paid,
 i.amount-coalesce(sum(p.amount),0) AS outstanding,
 CASE WHEN i.cancelled_at IS NOT NULL THEN 'cancelled' WHEN i.stage<>'issued' THEN i.stage
 WHEN sum(p.amount)=i.amount THEN 'paid' WHEN i.due_date<(now() AT TIME ZONE 'Africa/Accra')::date THEN 'overdue'
 WHEN sum(p.amount)>0 THEN 'partial' ELSE 'unpaid' END AS status
 FROM zyra.invoices i LEFT JOIN zyra.payments p ON p.invoice_id=i.id AND p.state='confirmed'
 GROUP BY i.id;
--> statement-breakpoint
CREATE FUNCTION zyra.freeze_sale_terms() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE target uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Use READ COMMITTED'; END IF;
 IF TG_TABLE_NAME='invoices' THEN target:=OLD.id;
 ELSE
   IF TG_OP='UPDATE' AND NEW.invoice_id<>OLD.invoice_id THEN RAISE EXCEPTION 'Cannot move a line'; END IF;
   target:=CASE WHEN TG_OP='DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END;
   PERFORM 1 FROM zyra.invoices WHERE id=target FOR NO KEY UPDATE;
 END IF;
 IF EXISTS(SELECT 1 FROM zyra.sales WHERE invoice_id=target) OR
    EXISTS(SELECT 1 FROM zyra.payments WHERE invoice_id=target AND state='confirmed') THEN
   RAISE EXCEPTION 'Use a return or credit note' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER freeze_sold_invoice BEFORE UPDATE OR DELETE ON zyra.invoices FOR EACH ROW EXECUTE FUNCTION zyra.freeze_sale_terms();
--> statement-breakpoint
CREATE TRIGGER freeze_sold_lines BEFORE INSERT OR UPDATE OR DELETE ON zyra.invoice_items FOR EACH ROW EXECUTE FUNCTION zyra.freeze_sale_terms();
--> statement-breakpoint
CREATE TRIGGER preserve_items BEFORE TRUNCATE ON zyra.invoice_items FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE FUNCTION zyra.sale_terms(target uuid) RETURNS zyra.invoices
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE i zyra.invoices; subtotal numeric;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Use READ COMMITTED'; END IF;
 SELECT * INTO STRICT i FROM zyra.invoices WHERE id=target FOR NO KEY UPDATE;
 SELECT sum(line_total) INTO subtotal FROM zyra.invoice_items WHERE invoice_id=target;
 IF i.stage<>'issued' OR i.cancelled_at IS NOT NULL OR
    (subtotal IS NOT NULL AND (subtotal<i.discount OR subtotal+i.tax-i.discount<>i.amount)) OR
    (i.location_id IS NULL AND EXISTS(SELECT 1 FROM zyra.invoice_items WHERE invoice_id=target AND product_id IS NOT NULL))
 THEN RAISE EXCEPTION 'Invalid invoice terms' USING ERRCODE='23514'; END IF;
 RETURN i;
END;
$$;
--> statement-breakpoint
-- Replace full-only confirmation. Existing invoices keep full-only semantics.
CREATE OR REPLACE FUNCTION zyra.check_invoice_amount() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE i zyra.invoices; paid numeric;
BEGIN
 i:=zyra.sale_terms(NEW.invoice_id);
 SELECT coalesce(sum(amount),0) INTO paid FROM zyra.payments WHERE invoice_id=i.id AND state='confirmed';
 IF paid=i.amount THEN RAISE EXCEPTION 'Invoice already paid' USING ERRCODE='23505'; END IF;
 IF paid+NEW.amount>i.amount OR (NOT i.allow_partial AND NEW.amount<>i.amount) THEN
   RAISE EXCEPTION 'Payment outside invoice terms' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION zyra.complete_sale() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF (SELECT outstanding FROM zyra.invoice_balances WHERE invoice_id=NEW.invoice_id)=0
 AND NOT EXISTS (SELECT 1 FROM zyra.sales WHERE invoice_id=NEW.invoice_id) THEN
   INSERT INTO zyra.sales(book_id,asset,invoice_id) VALUES(NEW.book_id,NEW.asset,NEW.invoice_id);
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER complete_sale AFTER INSERT OR UPDATE ON zyra.payments FOR EACH ROW
 WHEN (NEW.state='confirmed') EXECUTE FUNCTION zyra.complete_sale();
--> statement-breakpoint
CREATE FUNCTION zyra.fulfil_sale() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE i zyra.invoices;
BEGIN
 i:=zyra.sale_terms(NEW.invoice_id);
 IF NEW.credit THEN
   IF i.customer_id IS NULL OR i.due_date IS NULL THEN RAISE EXCEPTION 'Credit needs customer and due date' USING ERRCODE='23514'; END IF;
 ELSIF (SELECT outstanding FROM zyra.invoice_balances WHERE invoice_id=i.id)<>0 THEN
   RAISE EXCEPTION 'Unpaid invoice' USING ERRCODE='23514';
 END IF;
 INSERT INTO zyra.stock_movements(book_id,asset,product_id,location_id,quantity,reason,event_key)
 SELECT book_id,asset,product_id,i.location_id,-sum(quantity),'sale','sale:'||i.id||':'||product_id
 FROM zyra.invoice_items WHERE invoice_id=i.id AND product_id IS NOT NULL
 GROUP BY book_id,asset,product_id ORDER BY product_id;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fulfil_sale AFTER INSERT ON zyra.sales FOR EACH ROW EXECUTE FUNCTION zyra.fulfil_sale();
--> statement-breakpoint
CREATE FUNCTION zyra.return_item() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE i zyra.invoices; item zyra.invoice_items;
BEGIN
 i:=zyra.sale_terms(NEW.invoice_id);
 SELECT * INTO STRICT item FROM zyra.invoice_items WHERE invoice_id=i.id AND position=NEW.position;
 IF (SELECT sum(quantity)>item.quantity OR sum(amount)>item.line_total FROM zyra.sale_returns
    WHERE invoice_id=i.id AND position=NEW.position) OR
    (SELECT sum(amount)>i.amount FROM zyra.sale_returns WHERE invoice_id=i.id) THEN
   RAISE EXCEPTION 'Return exceeds sale' USING ERRCODE='23514';
 END IF;
 IF NEW.restock AND item.product_id IS NOT NULL THEN
   INSERT INTO zyra.stock_movements(book_id,asset,product_id,location_id,quantity,reason,event_key)
   VALUES(i.book_id,i.asset,item.product_id,i.location_id,NEW.quantity,'return','return:'||NEW.id);
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER record_return AFTER INSERT ON zyra.sale_returns FOR EACH ROW EXECUTE FUNCTION zyra.return_item();
--> statement-breakpoint
-- Check before starting a new operation. Never discard a provider confirmation
-- for money already received because a restriction was imposed later.
CREATE FUNCTION zyra.unrestricted(business uuid, operation text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,zyra AS $$
 SELECT operation IN ('payments','withdrawals') AND EXISTS(SELECT 1 FROM zyra.businesses WHERE id=business)
 AND NOT EXISTS(SELECT 1 FROM zyra.merchant_restrictions WHERE business_id=business
 AND lifted_at IS NULL AND scope IN ('all',operation));
$$;
--> statement-breakpoint
CREATE FUNCTION zyra.check_shift() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NOT zyra.can_staff(NEW.cashier_id,(SELECT business_id FROM zyra.books WHERE id=NEW.book_id),'sales.create')
   THEN RAISE insufficient_privilege; END IF;
 ELSIF OLD.closed_at IS NOT NULL OR NEW.closed_at IS NULL OR
   (to_jsonb(OLD)-ARRAY['closed_at','closing_cash'])<>(to_jsonb(NEW)-ARRAY['closed_at','closing_cash']) THEN
   RAISE EXCEPTION 'Invalid shift close' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER check_shift BEFORE INSERT OR UPDATE ON zyra.cashier_shifts FOR EACH ROW EXECUTE FUNCTION zyra.check_shift();
--> statement-breakpoint
CREATE TRIGGER preserve_shift BEFORE DELETE OR TRUNCATE ON zyra.cashier_shifts FOR EACH STATEMENT EXECUTE FUNCTION zyra.reject_change();
--> statement-breakpoint
CREATE FUNCTION zyra.open_shift_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 PERFORM 1 FROM zyra.cashier_shifts WHERE id=NEW.shift_id AND closed_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Shift closed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER open_shift BEFORE INSERT OR UPDATE OF shift_id ON zyra.invoices
 FOR EACH ROW WHEN (NEW.shift_id IS NOT NULL) EXECUTE FUNCTION zyra.open_shift_only();
--> statement-breakpoint
-- Lock order and freeze its lines as soon as the purchase is placed.
CREATE FUNCTION zyra.guard_purchase_item() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE target uuid;
BEGIN
 IF TG_OP='UPDATE' AND NEW.order_id<>OLD.order_id THEN RAISE EXCEPTION 'Cannot move purchase item'; END IF;
 target:=CASE WHEN TG_OP='DELETE' THEN OLD.order_id ELSE NEW.order_id END;
 PERFORM 1 FROM zyra.purchase_orders WHERE id=target AND state='draft' FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Order locked' USING ERRCODE='23514'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER draft_item BEFORE INSERT OR UPDATE OR DELETE ON zyra.purchase_items
 FOR EACH ROW EXECUTE FUNCTION zyra.guard_purchase_item();
--> statement-breakpoint
CREATE FUNCTION zyra.receive_order() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF TG_OP='INSERT' AND NEW.state='draft' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.state='draft' AND NEW.state IN ('draft','ordered','cancelled') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.state='ordered' AND NEW.state IN ('received','cancelled')
    AND (to_jsonb(OLD)-'state')=(to_jsonb(NEW)-'state') THEN
   IF NEW.state='received' THEN
     INSERT INTO zyra.stock_movements(book_id,asset,product_id,location_id,quantity,reason,event_key)
     SELECT book_id,asset,product_id,NEW.location_id,quantity,'purchase','receive:'||order_id||':'||product_id
     FROM zyra.purchase_items WHERE order_id=NEW.id ORDER BY product_id;
     IF NOT FOUND THEN RAISE EXCEPTION 'Empty order' USING ERRCODE='23514'; END IF;
   END IF;
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Invalid purchase transition' USING ERRCODE='23514';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receive_purchase BEFORE INSERT OR UPDATE ON zyra.purchase_orders
 FOR EACH ROW EXECUTE FUNCTION zyra.receive_order();
