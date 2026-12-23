import { postJournal } from "../src/db/ledger.ts";
import { payments } from "../src/db/schema.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Uses only the disposable cluster provided by postgres-ledger.test.mjs.
export async function testOperations(
  t,
  { q, insert, book, live, biz, owner, db, cash, sales },
) {
  const one = async (...args) => (await q(...args))[0];
  const check = { code: "23514" };
  const denied = { code: "42501" };
  const cashier = await insert("insert into merchants default values");
  await q(
    "insert into staff(business_id,merchant_id,role) values ($1,$2,'staff')",
    biz,
    cashier,
  );
  await t.test(
    "merchant roles stay business scoped and disabled staff lose access",
    async () => {
      const can = async (actor, action, id = biz) =>
        (await one("select can_staff($1,$2,$3) ok", actor, id, action)).ok;
      assert.equal(await can(owner, "staff.manage"), true);
      assert.equal(await can(cashier, "sales.create"), true);
      assert.equal(await can(cashier, "stock.manage"), true);
      assert.equal(await can(cashier, "sales.create", randomUUID()), false);
      await assert.rejects(
        q("update staff set role='superadmin' where merchant_id=$1", cashier),
        check,
      );
      await q(
        "update staff set disabled_at=now() where merchant_id=$1",
        cashier,
      );
      assert.equal(await can(cashier, "sales.create"), false);
      await q(
        "update staff set disabled_at=null where merchant_id=$1",
        cashier,
      );
    },
  );
  await t.test(
    "only compliance can restrict or restore payments and both actions are audited",
    async () => {
      const admin = (role) =>
        insert(
          "insert into admin_users(auth_subject,role) values ($1,$1)",
          role,
        );
      const finance = await admin("finance"),
        review = await admin("compliance");
      const restrict = (id) =>
        insert(
          "insert into merchant_restrictions(business_id,admin_id,scope,reason) values ($1,$2,'payments','review')",
          biz,
          id,
        );
      await assert.rejects(restrict(finance), denied);
      const id = await restrict(review);
      assert.deepEqual(
        await one(
          "select unrestricted($1,'payments') p,unrestricted($1,'withdrawals') w,can_admin($2,'stock.manage') stock",
          biz,
          review,
        ),
        { p: false, w: true, stock: false },
      );
      await q(
        "update merchant_restrictions set lifted_at=now(),lifted_by=$1 where id=$2",
        review,
        id,
      );
      assert.equal(
        (await one("select unrestricted($1,'payments') ok", biz)).ok,
        true,
      );
      assert.equal(
        (await q("select * from audit_events where subject=$1", id)).length,
        2,
      );
    },
  );
  const branch = await insert(
    "insert into branches(book_id,name) values ($1,'Main')",
    book,
  );
  const location = (name) =>
    insert(
      "insert into inventory_locations(book_id,branch_id,name) values ($1,$2,$3)",
      book,
      branch,
      name,
    );
  const shop = await location("shop"),
    store = await location("store");
  const product = await insert(
    "insert into products(book_id,asset,name,price,minimum_stock) values ($1,'GHS','Rice',1000,0.25)",
    book,
  );
  const balance = async (loc = shop) =>
    Number(
      (
        await one(
          "select on_hand from inventory_balances where location_id=$1 and product_id=$2",
          loc,
          product,
        )
      ).on_hand,
    );
  const adjust = (qty, actor = owner) =>
    q(
      "insert into stock_adjustments(book_id,asset,product_id,location_id,quantity,event_key,reason,actor_id) values ($1,'GHS',$2,$3,$4,$5,'count',$6)",
      book,
      product,
      shop,
      qty,
      randomUUID(),
      actor,
    );
  await t.test(
    "stock adjustments require inventory rights and reject foreign locations",
    async () => {
      await assert.rejects(adjust(1, await insert("insert into merchants default values")), denied);
      await assert.rejects(
        q(
          "insert into inventory_locations(book_id,branch_id,name) values ($1,$2,'invalid')",
          live,
          branch,
        ),
        { code: "23503" },
      );
      await assert.rejects(adjust(-1), check);
      assert.equal(await balance(), 0);
    },
  );
  await t.test(
    "receive an order once and transfer fractional stock atomically",
    async () => {
      const supplier = await insert(
        "insert into suppliers(book_id,name) values ($1,'Supplier')",
        book,
      );
      const order = await insert(
        "insert into purchase_orders(book_id,asset,supplier_id,location_id,reference) values ($1,'GHS',$2,$3,'order')",
        book,
        supplier,
        store,
      );
      await q(
        "insert into purchase_items(book_id,asset,order_id,product_id,quantity,unit_cost) values ($1,'GHS',$2,$3,1.25,500)",
        book,
        order,
        product,
      );
      const transition = (state) =>
        q("update purchase_orders set state=$1 where id=$2", state, order);
      await transition("ordered");
      await transition("received");
      await assert.rejects(transition("received"), check);
      const transfer = (qty) =>
        q(
          "insert into stock_transfers(book_id,asset,product_id,location_id,destination_id,quantity,event_key,actor_id) values ($1,'GHS',$2,$3,$4,$5,$6,$7)",
          book,
          product,
          store,
          shop,
          qty,
          randomUUID(),
          owner,
        );
      await transfer(1);
      await assert.rejects(transfer(0.5), check);
      assert.equal(await balance(store), 0.25);
      assert.equal(await balance(), 1);
      assert.equal(
        (
          await one(
            "select low_stock from inventory_balances where product_id=$1 and location_id=$2",
            product,
            store,
          )
        ).low_stock,
        true,
      );
    },
  );
  const invoice = async (qty, partial = false, stage = "issued") => {
    const id = await insert(
      "insert into invoices(book_id,asset,reference,title,method,amount,location_id,allow_partial,stage) values ($1,'GHS',$2,'Invoice','cash',1000,$3,$4,$5)",
      book,
      randomUUID(),
      shop,
      partial,
      stage,
    );
    if (qty)
      await q(
        "insert into invoice_items(book_id,asset,invoice_id,position,product_id,name,quantity,line_total) values ($1,'GHS',$2,1,$3,'Rice',$4,1000)",
        book,
        id,
        product,
        qty,
      );
    return id;
  };
  const pay = (id, amount = 1000, method = "cash") =>
    insert(
      "insert into payments(book_id,asset,invoice_id,provider,provider_reference,amount,state,confirmed_at,tender) values ($1,'GHS',$2,'fixture',$3,$4,'confirmed',now(),$5)",
      book,
      id,
      randomUUID(),
      amount,
      method,
    );
  const summary = (id) =>
    one(
      "select status,outstanding from invoice_balances where invoice_id=$1",
      id,
    );
  await t.test(
    "two checkouts for the last unit commit one sale and roll back the other",
    async () => {
      const ids = await Promise.all([invoice(1), invoice(1)]);
      const results = await Promise.allSettled(ids.map((id) => pay(id)));
      assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
      const loser = results.findIndex((x) => x.status === "rejected");
      assert.match(results[loser].reason.message, /Insufficient stock/);
      assert.equal((await summary(ids[loser])).status, "unpaid");
      assert.equal(await balance(), 0);
    },
  );
  await t.test(
    "drafts and quotes cannot collect, normal invoices still require payment in full",
    async () => {
      for (const stage of ["quotation", "draft"])
        await assert.rejects(pay(await invoice(null, false, stage)), check);
      const id = await invoice(null);
      await assert.rejects(pay(id, 100), check);
      await pay(id);
      assert.equal((await summary(id)).status, "paid");
    },
  );
  await t.test(
    "split tenders, concurrent overpayment, stock and partial returns",
    async () => {
      await adjust(1);
      const id = await invoice(0.5, true);
      await pay(id, 400);
      assert.deepEqual(await summary(id), {
        status: "partial",
        outstanding: "600",
      });
      assert.equal(await balance(), 1);
      await assert.rejects(
        q("update invoice_items set quantity=2 where invoice_id=$1", id),
        check,
      );
      const results = await Promise.allSettled([
        pay(id, 600, "mobile_money"),
        pay(id, 600, "card"),
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(
        results.find((r) => r.status === "rejected").reason.code,
        "23505",
      );
      assert.deepEqual(await summary(id), { status: "paid", outstanding: "0" });
      assert.equal(await balance(), 0.5);
      const giveBack = (qty) =>
        q(
          "insert into sale_returns(book_id,asset,invoice_id,position,quantity,reason,restock,event_key,credit_note,amount) values ($1,'GHS',$2,1,$3,'returned',true,$4,$4,500)",
          book,
          id,
          qty,
          randomUUID(),
        );
      await giveBack(0.25);
      await assert.rejects(giveBack(0.5), check);
      assert.equal(await balance(), 0.75);
      await assert.rejects(
        q("delete from sales where invoice_id=$1", id),
        check,
      );
    },
  );
  await t.test(
    "credit sale consumes stock once and keeps its receivable until paid",
    async () => {
      const id = await invoice(0.25, true);
      const fulfil = () =>
        q(
          "insert into sales(book_id,asset,invoice_id,credit) values ($1,'GHS',$2,true)",
          book,
          id,
        );
      await assert.rejects(fulfil(), check);
      const customer = await insert(
        "insert into customers(book_id,name) values ($1,'Buyer')",
        book,
      );
      await q(
        "update invoices set customer_id=$1,due_date=current_date-2 where id=$2",
        customer,
        id,
      );
      await fulfil();
      assert.equal((await summary(id)).status, "overdue");
      assert.equal(await balance(), 0.5);
      await pay(id);
      assert.equal(await balance(), 0.5);
      assert.equal((await summary(id)).status, "paid");
    },
  );
  await t.test(
    "only one open cashier shift and no new invoice on a closed shift",
    async () => {
      const open = () =>
        insert(
          "insert into cashier_shifts(book_id,asset,location_id,cashier_id,opening_cash) values ($1,'GHS',$2,$3,0)",
          book,
          shop,
          cashier,
        );
      const id = await open();
      await assert.rejects(open(), { code: "23505" });
      await q(
        "update cashier_shifts set closing_cash=500,closed_at=now() where id=$1",
        id,
      );
      await assert.rejects(
        q(
          "update invoices set shift_id=$1 where id=$2",
          id,
          await invoice(null),
        ),
        check,
      );
    },
  );
  await t.test(
    "Drizzle rolls back sale, tender and stock on journal mismatch, then retries once",
    async () => {
      const id = await invoice(0.25);
      const key = randomUUID();
      const before = await balance();
      const confirm = (amount) =>
        db.transaction(async (tx) => {
          const [payment] = await tx
            .insert(payments)
            .values({
              bookId: book,
              asset: "GHS",
              invoiceId: id,
              amount: "1000",
              provider: "cash",
              reference: key,
              state: "confirmed",
              confirmedAt: new Date(),
              tender: "cash",
              cashTendered: "1200",
            })
            .returning({ id: payments.id });
          return postJournal(
            tx,
            {
              bookId: book,
              asset: "GHS",
              paymentId: payment.id,
              eventKey: key,
              description: "cash sale",
            },
            [
              { accountId: cash, delta: amount },
              { accountId: sales, delta: -amount },
            ],
          );
        });
      await assert.rejects(confirm(999n), (error) =>
        error.cause?.message.includes("confirmed payment gross"),
      );
      assert.equal(await balance(), before);
      assert.equal((await summary(id)).status, "unpaid");
      assert.equal(
        (await q("select id from sales where invoice_id=$1", id)).length,
        0,
      );
      await confirm(1000n);
      assert.equal(await balance(), before - 0.25);
      assert.equal((await summary(id)).status, "paid");
      assert.equal(
        (
          await one(
            "select cash_tendered-amount as change from payments where invoice_id=$1",
            id,
          )
        ).change,
        "200",
      );
    },
  );
  await t.test(
    "tax and discount reconcile with invoice lines before any stock or money changes",
    async () => {
      const id = await invoice(0.25);
      await q("update invoices set discount=100,tax=50 where id=$1", id);
      await assert.rejects(pay(id), check);
      await q(
        "update invoice_items set line_total=1050 where invoice_id=$1",
        id,
      );
      await pay(id);
      assert.equal((await summary(id)).status, "paid");
    },
  );
}
