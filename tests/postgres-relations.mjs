import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dailyReport } from "../src/lib/merchant/report.ts";

const meta = (name) =>
  JSON.parse(
    readFileSync(
      new URL("../drizzle/meta/" + name + ".json", import.meta.url),
      "utf8",
    ),
  );
const violation = { code: "23514" },
  fk = { code: "23503" },
  duplicate = { code: "23505" },
  denied = { code: "42501" };

export async function reviewRelations(
  t,
  { q, insert, book, live, biz, owner },
) {
  await t.test(
    "catalog matches every Drizzle column and ordered foreign key",
    async (t) => {
      const last = meta("_journal").entries.at(-1).tag.split("_")[0];
      const tables = Object.values(meta(last + "_snapshot").tables);
      const columns =
        await q(`select c.relname as tab,a.attname as col,format_type(a.atttypid,a.atttypmod) as typ,a.attnotnull as required
 from pg_class c join pg_attribute a on a.attrelid=c.oid where c.relnamespace='zyra'::regnamespace
 and c.relkind='r' and a.attnum>0 and not a.attisdropped`);
      const signature = (rows) => rows.map((r) => JSON.stringify(r)).sort();
      const expected = tables.flatMap((t) =>
        Object.values(t.columns).map((c) => ({
          tab: t.name,
          col: c.name,
          typ: c.type,
          required: c.notNull,
        })),
      );
      assert.deepEqual(signature(columns), signature(expected));
      const relations = await q(`select a.relname as src,b.relname as dest,
 array(select attname::text from unnest(k.conkey) with ordinality u(n,i) join pg_attribute on attrelid=a.oid and attnum=n order by i) as src_cols,
 array(select attname::text from unnest(k.confkey) with ordinality u(n,i) join pg_attribute on attrelid=b.oid and attnum=n order by i) as dest_cols
 from pg_constraint k join pg_class a on a.oid=k.conrelid join pg_class b on b.oid=k.confrelid
 where k.contype='f' and a.relnamespace='zyra'::regnamespace and b.relnamespace='zyra'::regnamespace and k.convalidated`);
      const expectedRelations = tables.flatMap((t) =>
        Object.values(t.foreignKeys).map((f) => ({
          src: f.tableFrom,
          dest: f.tableTo,
          src_cols: f.columnsFrom,
          dest_cols: f.columnsTo,
        })),
      );
      assert.deepEqual(signature(relations), signature(expectedRelations));
      assert.equal(
        (
          await q(
            "select 1 from pg_constraint where connamespace='zyra'::regnamespace and contype='p'",
          )
        ).length,
        tables.length,
      );
      assert.deepEqual(
        await q(
          "select conname from pg_constraint where connamespace='zyra'::regnamespace and not convalidated",
        ),
        [],
      );
      assert.equal(
        (await q("select viewname from pg_views where schemaname='zyra'"))
          .length,
        5,
      );
      t.diagnostic(
        tables.length +
          " tables, " +
          columns.length +
          " columns, " +
          relations.length +
          " validated foreign keys",
      );
    },
  );
  const stranger = await insert("insert into merchants default values");
  const personal = await insert(
    "insert into businesses(personal,name,owner_id,owner_verified_at) values (true,'Personal',$1,now())",
    owner,
  );
  const other = await insert(
    "insert into books(business_id,environment) values ($1,'test')",
    personal,
  );
  await q("insert into assets values ($1,'GHS',2,'fiat','GHS')", other);
  await t.test(
    "personal invoices stay private and cannot acquire a company staff member",
    async () => {
      await assert.rejects(
        q(
          "insert into businesses(personal,name,owner_id,owner_verified_at) values (true,'dup',$1,now())",
          owner,
        ),
        duplicate,
      );
      await assert.rejects(
        q(
          "insert into staff(business_id,merchant_id,role) values ($1,$2,'manager')",
          personal,
          stranger,
        ),
        violation,
      );
      await assert.rejects(
        q("update businesses set owner_id=$1 where id=$2", stranger, biz),
        violation,
      );
      const customer = await insert(
        "insert into customers(book_id,name) values ($1,'Private')",
        other,
      );
      const issue = (b) =>
        insert(
          "insert into invoices(book_id,customer_id,asset,method,reference,title,amount) values ($1,$2,'GHS','card','personal','Private',1250)",
          b,
          customer,
        );
      await assert.rejects(issue(book), fk);
      await issue(other);
    },
  );
  await t.test(
    "KYC decisions require the original session, owner, environment and workflow",
    async () => {
      await q(
        "insert into kyc_sessions(didit_session,merchant_id,environment,workflow) values ('session',$1,'test','workflow')",
        owner,
      );
      const decision = (actor, env, workflow) =>
        q(
          "insert into kyc_events(merchant_id,environment,workflow,didit_session,decision,event_key) values ($1,$2,$3,'session','approved','decision')",
          actor,
          env,
          workflow,
        );
      await assert.rejects(decision(stranger, "test", "workflow"), fk);
      await assert.rejects(decision(owner, "live", "workflow"), fk);
      await assert.rejects(decision(owner, "test", "wrong"), fk);
      await decision(owner, "test", "workflow");
      await assert.rejects(decision(owner, "test", "workflow"), duplicate);
    },
  );
  await t.test(
    "staff invitation authority and transfer permissions follow the business",
    async () => {
      const invite = (actor) =>
        insert(
          "insert into staff_invitations(business_id,email,role,token_digest,invited_by,expires_at) values ($1,'test@example.invalid','cashier','digest',$2,now()+interval '1 day')",
          biz,
          actor,
        );
      await assert.rejects(invite(stranger), denied);
      const id = await invite(owner);
      await q("update staff_invitations set revoked_at=now() where id=$1", id);
      await assert.rejects(
        q(
          "update staff_invitations set accepted_at=now(),revoked_at=null where id=$1",
          id,
        ),
        violation,
      );
      await assert.rejects(
        q(
          "insert into stock_transfers(book_id,asset,product_id,location_id,destination_id,quantity,event_key,actor_id) select book_id,asset,product_id,location_id,destination_id,quantity,'unauthorised',$1 from stock_transfers limit 1",
          stranger,
        ),
        denied,
      );
    },
  );
  await t.test(
    "payout destination stays fixed and a closed report must be complete",
    async () => {
      assert.ok((await q("select id from beneficiaries")).length);
      await assert.rejects(
        q("update beneficiaries set token_ref='changed'"),
        violation,
      );
      await assert.rejects(
        q(
          "insert into daily_closures(book_id,day,closed_at,payment_count) values ($1,'2026-02-01',now(),1)",
          live,
        ),
        violation,
      );
      await q(
        "insert into daily_closures(book_id,day,closed_at,payment_count) values ($1,'2026-02-01',now(),0)",
        live,
      );
    },
  );
  await t.test(
    "mixed cash and Paystack amounts agree with Ghana day close, including late receipts",
    async () => {
      const day = "2026-03-01";
      const entry = {
        currency: "GHS",
        time: day + "T23:59:00Z",
        method: "cash",
        status: "paid",
        amount: "125",
        decimals: 1,
        fee: "0",
        id: "manual",
      };
      const online = {
        ...entry,
        method: "card",
        amount: "1250",
        decimals: 2,
        fee: "20",
        id: "online",
      };
      const closed = dailyReport(day, [entry, online], []);
      const late = dailyReport(
        "2026-03-02",
        [entry, online, { ...online, id: "late", fee: null }],
        [closed],
      );
      assert.equal(late.totals[0].count, 1);
      assert.equal(late.totals[0].net, null);
      for (const row of [entry, online]) {
        const invoice = await insert(
          "insert into invoices(book_id,asset,method,reference,title,amount) values ($1,'GHS',$2,$3,'Sale',1250)",
          other,
          row.method,
          row.id,
        );
        const pay = (ref, tx) =>
          q(
            "insert into payments(book_id,asset,invoice_id,provider,provider_reference,provider_tx,amount,fee,state,confirmed_at) values ($1,'GHS',$2,'fixture:test',$3,$4,1250,$5,'confirmed',$6)",
            other,
            invoice,
            ref,
            tx,
            row.fee,
            row.time,
          );
        if (row === online)
          await assert.rejects(pay("second", "manual"), duplicate);
        await pay(row.id, row.id);
      }
      const [result] = await q(
        "select sum(amount) gross,sum(amount-fee) net from payments where book_id=$1 and (confirmed_at at time zone 'Africa/Accra')::date=$2",
        other,
        day,
      );
      assert.deepEqual(result, { gross: "2500", net: "2480" });
      assert.equal(closed.totals[0].gross, "25");
      assert.equal(closed.totals[0].net, "24.8");
    },
  );
  await t.test(
    "CCTP link, invoice, recipient and confirmation remain consistent",
    async () => {
      const issue = (ref) =>
        insert(
          "insert into invoices(book_id,asset,method,reference,title,amount) values ($1,'USDC','crypto',$2,'Test',10000000)",
          book,
          ref,
        );
      const a = await issue("a"),
        b = await issue("b");
      await q(
        "insert into payment_links(id,book_id,asset,invoice_id,provider,receiver,base_amount) values ('link',$1,'USDC',$2,'stellar:test','receiver',10000000)",
        book,
        a,
      );
      const pay = (id) =>
        insert(
          "insert into payments(book_id,asset,invoice_id,provider,provider_reference,link_id,amount) values ($1,'USDC',$2,'stellar:test','ref','link',10000000)",
          book,
          id,
        );
      await assert.rejects(pay(b), fk);
      const payment = await pay(a);
      const settle = (receiver) =>
        q(
          "insert into settlements(book_id,asset,payment_id,link_id,state,source_chain,receiver,pending) values ($1,'USDC',$2,'link','confirming','base',$3,true)",
          book,
          payment,
          receiver,
        );
      await assert.rejects(settle("other"), fk);
      await settle("receiver");
      await assert.rejects(
        q(
          "update settlements set state='settled',pending=false,settled_at=now() where payment_id=$1",
          payment,
        ),
        violation,
      );
      await assert.rejects(
        q(
          "update payments set state='confirmed',confirmed_at=now() where id=$1",
          payment,
        ),
        violation,
      );
      await q(
        `with mint as (update settlements set state='settled',pending=false,settled_at=now(),burn_hash='burn',mint_hash='mint' where payment_id=$1 returning payment_id)
 update payments set state='confirmed',confirmed_at=now() from mint where id=mint.payment_id`,
        payment,
      );
      await assert.rejects(
        q(
          "update settlements set receiver='other' where payment_id=$1",
          payment,
        ),
        violation,
      );
      assert.equal(
        (await q("select id from sales where invoice_id=$1", a)).length,
        1,
      );
    },
  );
  await t.test(
    "two concurrent product variants cannot become each other's parent",
    async () => {
      const product = (name) =>
        insert(
          "insert into products(book_id,asset,name,price) values ($1,'GHS',$2,500)",
          book,
          name,
        );
      const a = await product("base"),
        b = await product("child");
      const assign = (child, parent) =>
        q(
          "insert into product_variants(book_id,asset,product_id,parent_id) values ($1,'GHS',$2,$3)",
          book,
          child,
          parent,
        );
      const attempts = await Promise.allSettled([assign(a, b), assign(b, a)]);
      assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(
        attempts.find((r) => r.status === "rejected").reason.code,
        "23514",
      );
    },
  );
}
