-- Preserve the effective date of imported sales and stock movements.
CREATE OR REPLACE FUNCTION zyra.complete_sale() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
BEGIN
 IF (SELECT outstanding FROM zyra.invoice_balances WHERE invoice_id=NEW.invoice_id)=0
 AND NOT EXISTS (SELECT 1 FROM zyra.sales WHERE invoice_id=NEW.invoice_id) THEN
   INSERT INTO zyra.sales(book_id,asset,invoice_id,created_at)
   SELECT NEW.book_id,NEW.asset,NEW.invoice_id,max(confirmed_at)
   FROM zyra.payments WHERE invoice_id=NEW.invoice_id AND state='confirmed';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION zyra.fulfil_sale() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,zyra AS $$
DECLARE i zyra.invoices;
BEGIN
 i:=zyra.sale_terms(NEW.invoice_id);
 IF NEW.credit THEN
   IF i.customer_id IS NULL OR i.due_date IS NULL THEN RAISE EXCEPTION 'Credit needs customer and due date' USING ERRCODE='23514'; END IF;
 ELSIF (SELECT outstanding FROM zyra.invoice_balances WHERE invoice_id=i.id)<>0 THEN
   RAISE EXCEPTION 'Unpaid invoice' USING ERRCODE='23514';
 END IF;
 INSERT INTO zyra.stock_movements(book_id,asset,product_id,location_id,quantity,reason,event_key,created_at)
 SELECT book_id,asset,product_id,i.location_id,-sum(quantity),'sale','sale:'||i.id||':'||product_id,NEW.created_at
 FROM zyra.invoice_items WHERE invoice_id=i.id AND product_id IS NOT NULL
 GROUP BY book_id,asset,product_id ORDER BY product_id;
 RETURN NULL;
END;
$$;
