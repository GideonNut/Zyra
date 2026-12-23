CREATE TABLE "zyra"."merchant_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_digest" text NOT NULL,
	"provider" text NOT NULL,
	"subject" text NOT NULL,
	"merchant_id" uuid NOT NULL,
	"business_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "merchant_sessions_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "session_expiry" CHECK ("zyra"."merchant_sessions"."expires_at" > "zyra"."merchant_sessions"."created_at"),
	CONSTRAINT "session_digest" CHECK ("zyra"."merchant_sessions"."token_digest" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "zyra"."merchant_sessions" ADD CONSTRAINT "merchant_sessions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."merchant_sessions" ADD CONSTRAINT "merchant_sessions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."merchant_sessions" ADD CONSTRAINT "merchant_sessions_provider_subject_identities_provider_subject_fk" FOREIGN KEY ("provider","subject") REFERENCES "zyra"."identities"("provider","subject") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_sessions_actor" ON "zyra"."merchant_sessions" USING btree ("merchant_id","business_id");--> statement-breakpoint
CREATE INDEX "merchant_sessions_expiry" ON "zyra"."merchant_sessions" USING btree ("expires_at");
--> statement-breakpoint
-- Internal command for a session-authenticated merchant. Preserve the existing owner-only entry point.
create function zyra.staff_write(
  principal uuid, shop text, request_id uuid, cmd jsonb
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,zyra,pg_temp as $write$
declare
  biz uuid; principal_id uuid; owner uuid; book uuid; loc uuid; branch uuid; product uuid;
  inv zyra.invoices%rowtype; pay uuid; journal uuid; debit uuid; income uuid;
  op text:=cmd->>'action'; fingerprint text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex');
  prev jsonb; result jsonb; d date; first_day date; ids uuid[]; n int;
  sale_time timestamptz; terms jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Merchant writes require READ COMMITTED';
  end if;
  -- Keep the verified identity and business stable through commit.
  select b.id,c.id,principal,c.settings,c.owner_id into book,biz,principal_id,terms,owner
  from zyra.businesses c join zyra.books b on b.business_id=c.id
  join zyra.assets u on u.book_id=b.id and u.code='GHS' and u.decimals=2 and u.network='fiat'
  where c.slug=shop and not c.personal and b.environment='test'
    and not (c.settings ? 'ownershipReview') and c.settings->>'writeSandbox'='true'
  for share of c,b;
  if principal is distinct from owner then
    perform 1 from zyra.staff where merchant_id=principal and business_id=biz and disabled_at is null for share;
    if not found then raise insufficient_privilege; end if;
  end if;
  if book is null or not zyra.can_staff(principal_id,biz,case
    when op in ('product','adjust') then 'stock.manage'
    when op='close' then 'shifts.close' else 'sales.create' end)
  then raise insufficient_privilege; end if;

  -- Independent transactions share a shop. Only exact retries queue on the
  -- request key. Hash collisions can only add waiting, never authorize a replay.
  perform pg_advisory_xact_lock(3101,hashtext(request_id::text));
  select subject::jsonb into prev from zyra.audit_events
    where id=request_id and business_id=biz and actor=principal_id::text and action='sandbox.'||op;
  if found then
    if prev->>'digest' is distinct from fingerprint then raise unique_violation; end if;
    return prev->'result';
  end if;

  -- Serialize a close against receipts, while allowing independent receipts
  -- to proceed. Existing invoice and stock row locks protect individual items.
  if op='close' then
    perform pg_advisory_xact_lock(3102,hashtext(book::text));
  elsif op='record' then
    perform pg_advisory_xact_lock_shared(3102,hashtext(book::text));
  end if;

  if op in ('product','adjust','invoice') then
    select l.id into loc from zyra.inventory_locations l join zyra.branches h on h.id=l.branch_id
      where l.book_id=book and l.name='Shop' and h.name='Main'
      and l.archived_at is null and h.archived_at is null;
    if loc is null then
      insert into zyra.branches(book_id,name) values(book,'Main') on conflict(book_id,name) do nothing;
      select id into strict branch from zyra.branches where book_id=book and name='Main' and archived_at is null;
      insert into zyra.inventory_locations(book_id,branch_id,name) values(book,branch,'Shop')
        on conflict(branch_id,name) do nothing;
      select id into strict loc from zyra.inventory_locations where branch_id=branch and name='Shop' and archived_at is null;
    end if;
  end if;

  case op
  when 'product' then
    insert into zyra.products(book_id,asset,sku,name,price,cost)
    values(book,'GHS',cmd->>'sku',cmd->>'name',(cmd->>'priceMinor')::numeric,(cmd->>'costMinor')::numeric)
    returning id into product;
    result:=jsonb_build_object('productId',product);
  when 'adjust' then
    select id into strict product from zyra.products where book_id=book and asset='GHS'
      and sku=cmd->>'sku' and archived_at is null;
    insert into zyra.stock_adjustments(book_id,asset,product_id,location_id,quantity,event_key,reason,actor_id)
      values(book,'GHS',product,loc,(cmd->>'delta')::numeric,request_id::text,cmd->>'reason',principal_id);
    select jsonb_build_object('productId',product,'onHand',on_hand::text) into strict result
      from zyra.inventory_balances where product_id=product and location_id=loc;
  when 'invoice' then
    insert into zyra.invoices(book_id,asset,reference,title,method,amount,location_id)
    values(book,'GHS',request_id::text,cmd->>'title',(cmd->>'method')::zyra.payment_method,
      (cmd->>'amountMinor')::numeric,loc) returning * into inv;
    insert into zyra.invoice_items(book_id,asset,invoice_id,position,product_id,name,quantity,unit_price,unit_cost,line_total)
    select book,'GHS',inv.id,x.pos-1,p.id,p.name,q.qty,p.price,p.cost,p.price*q.qty
    from jsonb_array_elements(cmd->'items') with ordinality x(item,pos)
    cross join lateral (select (x.item->>'quantity')::numeric as qty) q
    join zyra.products p on p.book_id=book and p.asset='GHS' and p.sku=x.item->>'sku'
      and p.archived_at is null and p.price*q.qty=trunc(p.price*q.qty);
    get diagnostics n=row_count;
    if n<>jsonb_array_length(cmd->'items') then raise check_violation; end if;
    perform zyra.sale_terms(inv.id);
    result:=jsonb_build_object('invoiceId',inv.id,'amountMinor',inv.amount::text);
  when 'record' then
    select * into strict inv from zyra.invoices where id=(cmd->>'invoiceId')::uuid
      and book_id=book and asset='GHS' and method in ('cash','manual_mobile_money') for update;
    if not zyra.unrestricted(biz,'payments') or terms->>inv.method::text is distinct from 'true'
      or (select decision from zyra.kyc_events where merchant_id=owner and environment='test'
        and workflow=terms->>'kycWorkflow' order by observed_at desc, (decision='approved') asc limit 1)
        is distinct from 'approved'
    then raise insufficient_privilege; end if;
    sale_time:=clock_timestamp();
    insert into zyra.payments(book_id,asset,invoice_id,provider,provider_reference,tender,amount,fee,state,confirmed_at)
      values(book,'GHS',inv.id,'manual:test',inv.reference,inv.method,inv.amount,0,'confirmed',sale_time)
      returning id into pay;
    insert into zyra.ledger_accounts(book_id,asset,code,kind)
      values(book,'GHS',inv.method::text,'asset'),(book,'GHS','sales','income')
      on conflict(book_id,asset,code) do nothing;
    select id into strict debit from zyra.ledger_accounts where book_id=book and asset='GHS'
      and code=inv.method::text and kind='asset' and bucket is null;
    select id into strict income from zyra.ledger_accounts where book_id=book and asset='GHS'
      and code='sales' and kind='income' and bucket is null;
    insert into zyra.journals(book_id,asset,event_key,description,payment_id,line_count)
      values(book,'GHS','receipt:'||request_id,'Manual receipt',pay,2) returning id into journal;
    insert into zyra.postings(book_id,asset,journal_id,account_id,delta)
      values(book,'GHS',journal,debit,inv.amount),(book,'GHS',journal,income,-inv.amount);
    result:=jsonb_build_object('paymentId',pay,'invoiceId',inv.id,'amountMinor',inv.amount::text);
  when 'close' then
    d:=(cmd->>'day')::date;
    if d>(clock_timestamp() at time zone 'Africa/Accra')::date then raise check_violation; end if;
    select snapshot into result from zyra.daily_closures where book_id=book and day=d;
    if not found then
      -- Include late receipts from a previously closed day once. Leave earlier
      -- open days separate, as in the dashboard report.
      -- Compute the first contiguous closed day once, then use a timestamp
      -- range. A gap must never pull an earlier open day's receipts forward.
      first_day:=d;
      while exists(select from zyra.daily_closures where book_id=book and day=first_day-1) loop
        first_day:=first_day-1;
      end loop;
      select array_agg(p.id order by p.id),count(*),
        jsonb_build_object('day',d,'count',count(*),'gross',jsonb_build_object('GHS',coalesce(sum(p.amount),0)::text),
        'references',coalesce(jsonb_agg(p.provider_reference order by p.id),'[]'))
      into ids,n,result from zyra.payments p
      where p.book_id=book and p.state='confirmed'
        and p.confirmed_at >= (first_day::timestamp at time zone 'Africa/Accra')
        and p.confirmed_at < ((d+1)::timestamp at time zone 'Africa/Accra')
        and not exists(select from zyra.closed_payments m where m.payment_id=p.id);
      if exists(select from zyra.payments where id=any(ids) and
        (asset<>'GHS' or provider<>'manual:test' or fee is distinct from 0)) then raise check_violation; end if;
      -- Never seal an incomplete set of manual receipts.
      if (select count(*) from zyra.payments p join zyra.journals j on j.payment_id=p.id
          join zyra.sales s on s.invoice_id=p.invoice_id where p.id=any(ids))<>n then raise check_violation; end if;
      insert into zyra.daily_closures(book_id,day,closed_at,snapshot,payment_count)
        values(book,d,clock_timestamp(),result,n);
      insert into zyra.closed_payments(book_id,asset,day,payment_id)
        select book,'GHS',d,unnest(ids);
    end if;
  else raise check_violation;
  end case;
  insert into zyra.audit_events(id,business_id,actor,action,subject)
    values(request_id,biz,principal_id::text,'sandbox.'||op,jsonb_build_object('digest',fingerprint,'result',result)::text);
  return result;
end $write$;
--> statement-breakpoint
revoke execute on function zyra.staff_write(uuid,text,uuid,jsonb) from public;
--> statement-breakpoint
create or replace function zyra.merchant_write(principal text, shop text, request_id uuid, cmd jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,zyra,pg_temp as $legacy$
declare actor uuid;
begin
  select a.merchant_id into actor from zyra.identities a
    join zyra.businesses b on b.owner_id=a.merchant_id
    where a.provider='thirdweb' and a.subject=principal and a.verified_at is not null
      and a.revoked_at is null and b.slug=shop for share of a,b;
  if actor is null then raise insufficient_privilege; end if;
  return zyra.staff_write(actor,shop,request_id,cmd);
end $legacy$;
--> statement-breakpoint
-- Reinstating an identity or membership must never resurrect an old browser session.
create function zyra.end_merchant_sessions() returns trigger language plpgsql
set search_path=pg_catalog,zyra,pg_temp as $end$
begin
  if tg_table_name='staff' then
    update zyra.merchant_sessions set revoked_at=clock_timestamp()
      where merchant_id=old.merchant_id and business_id=old.business_id and revoked_at is null;
  else
    update zyra.merchant_sessions set revoked_at=clock_timestamp()
      where merchant_id=old.merchant_id and provider=old.provider and subject=old.subject and revoked_at is null;
  end if;
  return null;
end $end$;
--> statement-breakpoint
create trigger end_staff_sessions after delete or update of merchant_id,business_id,disabled_at
on zyra.staff for each row execute function zyra.end_merchant_sessions();
--> statement-breakpoint
create trigger end_identity_sessions after update of revoked_at,merchant_id
on zyra.identities for each row execute function zyra.end_merchant_sessions();
