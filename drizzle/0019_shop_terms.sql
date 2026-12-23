create or replace function zyra.staff_write(
  principal uuid, shop text, request_id uuid, cmd jsonb
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,zyra,pg_temp as $write$
declare
  biz uuid; principal_id uuid; owner uuid; book uuid; loc uuid; branch uuid; product uuid;
  currency text; ref text; inv zyra.invoices%rowtype; pay uuid; journal uuid; debit uuid; income uuid;
  op text:=cmd->>'action'; fingerprint text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex');
  prev jsonb; result jsonb; d date; first_day date; ids uuid[]; n int;
  cat uuid; base_product uuid; subtotal numeric; discount_value numeric; tax_value numeric;
  receipt numeric; remaining numeric; split boolean;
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
    if cmd ? 'parentSku' then
      select p.id,p.category_id into strict base_product,cat from zyra.products p
        where p.book_id=book and p.sku=cmd->>'parentSku' and p.asset='GHS' and p.archived_at is null for share;
    elsif nullif(cmd->>'category','') is not null then
      insert into zyra.product_categories(book_id,name) values(book,cmd->>'category')
        on conflict(book_id,name) do nothing;
      select id into strict cat from zyra.product_categories where book_id=book and name=cmd->>'category' and archived_at is null;
    end if;
    insert into zyra.products(book_id,asset,sku,name,price,cost,category_id,minimum_stock)
    values(book,'GHS',cmd->>'sku',cmd->>'name',(cmd->>'priceMinor')::numeric,(cmd->>'costMinor')::numeric,cat,coalesce((cmd->>'minimum')::numeric,0))
    returning id into product;
    if base_product is not null then
      insert into zyra.product_variants(book_id,asset,product_id,parent_id,attributes)
        values(book,'GHS',product,base_product,jsonb_build_object('label',cmd->>'variant'));
    end if;
    if (cmd->>'opening')::numeric>0 then
      insert into zyra.stock_adjustments(book_id,asset,product_id,location_id,quantity,event_key,reason,actor_id)
        values(book,'GHS',product,loc,(cmd->>'opening')::numeric,request_id::text,'Opening stock',principal_id);
    end if;
    result:=jsonb_build_object('productId',product);
  when 'adjust' then
    select id into strict product from zyra.products where book_id=book and asset='GHS'
      and sku=cmd->>'sku' and archived_at is null;
    insert into zyra.stock_adjustments(book_id,asset,product_id,location_id,quantity,event_key,reason,actor_id)
      values(book,'GHS',product,loc,(cmd->>'delta')::numeric,request_id::text,cmd->>'reason',principal_id);
    select jsonb_build_object('productId',product,'onHand',on_hand::text) into strict result
      from zyra.inventory_balances where product_id=product and location_id=loc;
  when 'invoice' then
    currency:='GHS';
    ref:=request_id::text;
    if cmd->>'method'='crypto' then
      if jsonb_array_length(cmd->'items')<>0 then raise check_violation; end if;
      if cmd->>'network'='stellar' then
        currency:='USDC-Stellar';
        ref:='stl_'||replace(ref,'-','');
        insert into zyra.assets(book_id,code,decimals,network,token)
          values(book,currency,7,'stellar:testnet','GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5')
          on conflict(book_id,code) do nothing;
        if mod((cmd->>'amountMinor')::numeric,10)<>0 then raise check_violation; end if;
      elsif cmd->>'network'='base' then
        currency:='USDC-Base';
        ref:='tw_'||replace(ref,'-','');
        insert into zyra.assets(book_id,code,decimals,network,token)
          values(book,currency,6,'eip155:84532','0x036cbd53842c5426634e7929541ec2318f3dcf7e')
          on conflict(book_id,code) do nothing;
      else raise check_violation; end if;
    elsif cmd->>'method' in ('card','mobile_money') then
      ref:='zyra_'||replace(ref,'-','');
    end if;
    -- amountMinor is the pre-discount subtotal. sale_terms checks it against the locked line snapshots.
    subtotal:=(cmd->>'amountMinor')::numeric;
    discount_value:=coalesce((cmd->>'discountMinor')::numeric,round(subtotal*(cmd->>'discountBps')::numeric/10000),0);
    tax_value:=coalesce(round((subtotal-discount_value)*(cmd->>'taxBps')::numeric/10000),0);
    split:=coalesce((cmd->>'allowPartial')::boolean,false);
    if subtotal-discount_value+tax_value>=1e14 or discount_value>=subtotal or (cmd ? 'discountMinor' and cmd ? 'discountBps')
       or (currency<>'GHS' and (discount_value<>0 or tax_value<>0))
       or (split and cmd->>'method' not in ('cash','manual_mobile_money')) then raise check_violation; end if;
    insert into zyra.invoices(book_id,asset,reference,title,method,amount,location_id,discount,tax,allow_partial)
    values(book,currency,ref,cmd->>'title',(cmd->>'method')::zyra.payment_method,
      subtotal-discount_value+tax_value,loc,discount_value,tax_value,split) returning * into inv;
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
    if not zyra.can_staff(principal_id,biz,'reports.read') and not exists(
      select from zyra.invoice_authors a where a.business_id=biz
        and a.actor=principal_id::text and a.invoice_id=cmd->>'invoiceId'
    ) then raise insufficient_privilege; end if;
    select * into strict inv from zyra.invoices where id=(cmd->>'invoiceId')::uuid
      and book_id=book and asset='GHS' and method in ('cash','manual_mobile_money') for update;
    if not zyra.unrestricted(biz,'payments') or terms->>inv.method::text is distinct from 'true'
    then raise insufficient_privilege; end if;
    select outstanding into strict remaining from zyra.invoice_balances where invoice_id=inv.id;
    if inv.allow_partial then
      if (cmd->>'expectedMinor')::numeric is distinct from remaining or not (cmd ? 'amountMinor')
        then raise check_violation; end if;
      receipt:=(cmd->>'amountMinor')::numeric;
    else
      if cmd ? 'amountMinor' or cmd ? 'expectedMinor' then raise check_violation; end if;
      receipt:=inv.amount;
    end if;
    sale_time:=clock_timestamp();
    insert into zyra.payments(book_id,asset,invoice_id,provider,provider_reference,tender,amount,fee,state,confirmed_at)
      values(book,'GHS',inv.id,'manual:test',case when inv.allow_partial then inv.reference||'/'||request_id::text else inv.reference end,inv.method,receipt,0,'confirmed',sale_time)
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
      values(book,'GHS',journal,debit,receipt),(book,'GHS',journal,income,-receipt);
    result:=jsonb_build_object('paymentId',pay,'invoiceId',inv.id,'amountMinor',receipt::text);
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
        jsonb_build_object('day',d,'count',count(*),'gross',jsonb_build_object('GHS',coalesce(sum(p.amount) filter(where p.asset='GHS'),0)::text,
          'USDC-Stellar',coalesce(sum(p.amount) filter(where p.asset='USDC-Stellar'),0)::text,
          'USDC-Base',coalesce(sum(p.amount) filter(where p.asset='USDC-Base'),0)::text),
        'references',coalesce(jsonb_agg(case when i.allow_partial then p.provider_reference else i.reference end order by p.id),'[]'))
      into ids,n,result from zyra.payments p join zyra.invoices i on i.id=p.invoice_id
      where p.book_id=book and p.state='confirmed'
        and p.confirmed_at >= (first_day::timestamp at time zone 'Africa/Accra')
        and p.confirmed_at < ((d+1)::timestamp at time zone 'Africa/Accra')
        and not exists(select from zyra.closed_payments m where m.payment_id=p.id);
      if exists(select from zyra.payments where id=any(ids) and
        (asset not in ('GHS','USDC-Stellar','USDC-Base') or provider not in ('manual:test','paystack:test','base:84532','cctp:test') or fee is null)) then raise check_violation; end if;
      -- Never seal an incomplete set of receipts.
      if (select count(*) from zyra.payments p join zyra.journals j on j.payment_id=p.id
          join zyra.invoices i on i.id=p.invoice_id where p.id=any(ids) and (i.allow_partial or exists(select from zyra.sales s where s.invoice_id=i.id)))<>n then raise check_violation; end if;
      insert into zyra.daily_closures(book_id,day,closed_at,snapshot,payment_count)
        values(book,d,clock_timestamp(),result,n);
      insert into zyra.closed_payments(book_id,asset,day,payment_id)
        select book,p.asset,d,p.id from zyra.payments p where p.id=any(ids);
    end if;
  else raise check_violation;
  end case;
  if (op='invoice' and cmd ?| array['allowPartial','discountMinor','discountBps','taxBps'])
     or (op='record' and cmd ? 'amountMinor')
     or (op='product' and cmd ?| array['category','opening','minimum','parentSku']) then
    result:=result||jsonb_build_object('termsVersion',1);
  end if;
  insert into zyra.audit_events(id,business_id,actor,action,subject)
    values(request_id,biz,principal_id::text,'sandbox.'||op,jsonb_build_object('digest',fingerprint,'result',result)::text);
  return result;
end $write$;
