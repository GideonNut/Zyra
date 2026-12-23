import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as s from "../../src/db/schema.ts";
import { postJournal } from "../../src/db/ledger.ts";
import { assertLocal } from "./local.mjs";
import { digest, ensure, key, plan, units } from "./normalize.mjs";

const assets = {
  GHS: [2, "fiat", "GHS"],
  USDC_STELLAR: [7, "stellar:testnet", "fixture-usdc"],
  USDC_BASE: [6, "base:84532", "fixture-usdc"],
};
const date = (value) => (value ? new Date(value) : undefined);
const money = (value) => (value == null ? undefined : String(units(value, 2)));
const stockText = (n) =>
  String(n / 1000000n) + "." + String(n % 1000000n).padStart(6, "0");
const manifest = "@rehearsal/v1";

// Small isolated rehearsal only. Detect target drift before skipping a replay.
// Hash PostgreSQL text so large numeric values never pass through JS floats.
async function fingerprint(tx) {
  const hashes = [];
  const { rows } = await tx.execute(
    sql`select tablename from pg_tables where schemaname='zyra' order by tablename`,
  );
  for (const { tablename } of rows) {
    const data =
      await tx.execute(sql`select to_jsonb(r)::text as value from zyra.${sql.identifier(tablename)} r
 ${tablename === "import_map" ? sql`where source_path<>${manifest}` : sql``} order by 1`);
    hashes.push([tablename, digest(data.rows)]);
  }
  return digest(hashes);
}

export async function importSnapshot(
  pool,
  input,
  { dryRun = false, fiatOnly = false } = {},
) {
  assertLocal(pool);
  const snapshot = structuredClone(input);
  const batch = plan(snapshot);
  const source = digest(snapshot);
  const rollback = new Error("Preview complete");
  let result;
  try {
    return await drizzle(pool).transaction(async (tx) => {
      await tx.execute(sql`set local time zone 'UTC'`);
      await tx.execute(sql`select pg_advisory_xact_lock(393001,3)`);
      const existing = await tx.select().from(s.imports);
      const previous = existing.find((x) => x.path === manifest);
      if (previous) {
        ensure(previous.digest === source, "Changed snapshot requires review");
        ensure(
          previous.targetKey === (await fingerprint(tx)),
          "Imported target drift",
        );
        return {
          mode: "unchanged",
          documents: existing.length - 1,
          inserted: 0,
        };
      }
      ensure(
        !existing.length &&
          !(await tx.select().from(s.merchants).limit(1)).length,
        "Expected fresh rehearsal database",
      );
      const mapped = new Map();
      function mark(row, table, target) {
        const path = row.sourceId ? "brands/" + row.sourceId : row.path;
        ensure(!mapped.has(path) && target, "Ambiguous source mapping");
        mapped.set(path, {
          path,
          targetTable: table,
          targetKey: target,
          digest: digest(snapshot.documents[row.path]),
        });
      }
      const insert = async (table, values) =>
        (await tx.insert(table).values(values).returning({ id: table.id }))[0]
          .id;
      const owners = new Map();
      for (const row of batch.all("merchantProfiles")) {
        const createdAt = date(row.verifiedAt);
        const merchantId = await insert(s.merchants, { createdAt });
        owners.set(row.ref, merchantId);
        mark(row, "merchants", merchantId);
        await tx.insert(s.identities).values({
          provider: "thirdweb",
          subject: row.ref,
          merchantId,
          verifiedAt: createdAt,
        });
        if (row.kyc) {
          const { session, workflow, decision } = row.kyc;
          const binding = {
            session,
            merchantId,
            workflow,
            environment: "test",
          };
          await tx.insert(s.kycSessions).values({ ...binding, createdAt });
          await tx.insert(s.verifications).values({
            ...binding,
            decision,
            eventKey: "fixture:" + session,
            observedAt: createdAt,
          });
        }
      }
      for (const row of batch.all("merchantSignIns")) {
        const merchantId = owners.get(row.owner);
        ensure(merchantId, "Unknown alias owner");
        await tx.insert(s.identities).values({
          provider: "thirdweb",
          subject: row.ref,
          merchantId,
          verifiedAt: date(row.verifiedAt),
        });
        mark(row, "identities", "thirdweb:" + row.ref);
      }
      for (const scope of batch.scopes.values()) {
        const { profile, brand, binding } = scope;
        const createdAt = date(
          brand?.createdAt ?? binding?.verifiedAt ?? profile.verifiedAt,
        );
        const businessId = await insert(s.businesses, {
          name: brand?.name ?? profile.name,
          slug: brand?.ref,
          personal: !brand,
          registrationId: brand?.registrationId,
          ownerId: owners.get(profile.ref),
          ownerVerifiedAt: date(binding?.verifiedAt ?? profile.verifiedAt),
          createdAt,
        });
        if (brand) {
          mark(brand, "businesses", businessId);
          mark(binding, "businesses", businessId);
        }
        const bookId = await insert(s.books, {
          businessId,
          environment: "test",
        });
        Object.assign(scope, { businessId, bookId, accounts: new Map() });
        for (const [code, [decimals, network, token]] of Object.entries(
          fiatOnly ? { GHS: assets.GHS } : assets,
        ))
          await tx
            .insert(s.assets)
            .values({ bookId, code, decimals, network, token });
        if (!scope.products.size) continue;
        const branchId = await insert(s.branches, {
          bookId,
          name: "Main",
          createdAt,
        });
        const locationId = await insert(s.locations, {
          bookId,
          branchId,
          name: "Shop",
          createdAt,
        });
        scope.locationId = locationId;
        for (const item of scope.products.values()) {
          item.target = await insert(s.products, {
            bookId,
            asset: "GHS",
            sku: item.sku,
            details: { legacyItemId: item.id },
            name: item.name,
            price: money(item.price),
            cost: money(item.costPrice),
            halfPrice: money(item.halfPrice),
            quarterPrice: money(item.quarterPrice),
          });
          // Reconstruct a balancing opening quantity. Normal sale triggers then leave
          // exactly the physical count in the supplied end-of-period snapshot.
          if (item.ending + item.sold > 0n)
            await tx.insert(s.stock).values({
              bookId,
              locationId,
              asset: "GHS",
              product: item.target,
              quantity: stockText(item.ending + item.sold),
              reason: "Reconstructed opening",
              eventKey: "opening:" + item.id,
              createdAt,
            });
        }
      }
      for (const row of batch.all("companyAddresses")) {
        const { businessId } = batch.scopes.get(key(row));
        mark(
          row,
          "business_addresses",
          await insert(s.addresses, {
            businessId,
            address: row.address,
            type: row.type,
            primary: row.isPrimary,
          }),
        );
      }
      for (const row of batch.all("stellarTestnetMerchantWallets")) {
        const { bookId } = batch.scopes.get(key(row));
        mark(
          row,
          "wallets",
          await insert(s.wallets, {
            bookId,
            network: "stellar:testnet",
            provider: "legacy",
            address: row.receiver,
            custodyRef: row.custodyRef,
          }),
        );
      }
      for (const sale of batch.payments.values()) {
        const {
          scope,
          row,
          reference,
          asset,
          provider,
          method,
          lines,
          job,
          registry,
          amount,
          fee,
          state,
        } = sale;
        const denom = { bookId: scope.bookId, asset };
        const createdAt = date(row.createdAt),
          confirmedAt = date(sale.paidAt);
        const invoiceId = await insert(s.invoices, {
          ...denom,
          method,
          createdAt,
          reference,
          title: reference,
          amount: String(amount),
          locationId: lines.length ? scope.locationId : undefined,
        });
        const invoice = { ...denom, invoiceId };
        for (const [position, line] of lines.entries())
          await tx.insert(s.lines).values({
            ...invoice,
            position,
            product: line.product.target,
            name: line.name,
            quantity: line.quantity,
            unitCost: line.cost?.toString(),
            unitPrice: String(line.price),
            lineTotal: String(line.total),
          });
        const linkId = method === "crypto" ? reference : undefined;
        if (linkId)
          await tx.insert(s.links).values({
            ...invoice,
            id: linkId,
            provider,
            receiver: row.receiver,
            base: String(amount),
            memo: row.memo,
            createdAt,
          });
        const paymentId = await insert(s.payments, {
          ...invoice,
          provider,
          reference,
          providerTx: sale.tx,
          linkId,
          tender: method,
          state,
          amount: String(amount),
          fee: fee?.toString(),
          createdAt,
          confirmedAt,
        });
        sale.paymentId = paymentId;
        for (const source of sale.sources) {
          if (source.table === "paystackAttempts")
            mark(source, "payments", paymentId);
          else if (source.table.endsWith("PaymentLinks"))
            mark(source, "payment_links", linkId);
          else mark(source, "invoices", invoiceId);
        }
        if (job) {
          const { startBlock, cursor, attempt } = job;
          await tx.insert(s.settlements).values({
            ...denom,
            paymentId,
            linkId,
            state: job.state,
            fromChain: "base:84532",
            receiver: job.receiver,
            payer: job.payer,
            burn: job.hash,
            mint: job.mint,
            cursor: { startBlock, cursor, attempt },
            pending: !["settled", "review"].includes(job.state),
            createdAt: date(job.created),
            settledAt: confirmedAt,
          });
          mark(job, "settlements", paymentId);
        }
        if (registry) {
          await tx.insert(s.registry).values({
            ...invoice,
            id: registry.ref,
            contract: registry.contract,
            state: registry.state,
            registrationTx: registry.registrationTx,
            paidTx: registry.paidTx,
            terms: {
              reference,
              amount: String(amount),
              receiver: row.receiver,
            },
          });
          mark(registry, "invoice_registry", registry.ref);
        }
        if (!confirmedAt) continue;
        async function account(code, kind) {
          const k = asset + ":" + code;
          if (!scope.accounts.has(k))
            scope.accounts.set(
              k,
              await insert(s.accounts, { ...denom, code, kind }),
            );
          return scope.accounts.get(k);
        }
        const debit =
          method === "crypto"
            ? "external_wallet"
            : provider === "paystack:test"
              ? "processor_clearing"
              : method;
        const net = amount - (fee ?? 0n);
        const entries = [
          { accountId: await account("sales", "income"), delta: -amount },
        ];
        if (net)
          entries.push({
            accountId: await account(debit, "asset"),
            delta: net,
          });
        if (fee)
          entries.push({
            accountId: await account("fees", "expense"),
            delta: fee,
          });
        await postJournal(
          tx,
          {
            ...denom,
            paymentId,
            eventKey: "import:" + reference,
            description: "Historical receipt",
          },
          entries,
        );
      }
      await closeDays(tx, batch, mark);
      ensure(mapped.size === batch.records.length, "Unmapped source document");
      await tx.insert(s.imports).values([...mapped.values()]);
      await tx.execute(sql`set constraints all immediate`);
      result = {
        mode: dryRun ? "preview" : "committed",
        documents: mapped.size,
        ...(await reconcile(tx, batch)),
      };
      await tx.insert(s.imports).values({
        path: manifest,
        targetTable: "rehearsal",
        targetKey: await fingerprint(tx),
        digest: source,
      });
      if (dryRun) throw rollback;
      return result;
    });
  } catch (error) {
    if (error === rollback) return result;
    throw error;
  }
}

async function closeDays(tx, batch, mark) {
  for (const row of batch.all("merchantReports")) {
    const { bookId } = batch.scopes.get(key(row));
    const gross = {},
      members = [];
    ensure(row.day <= row.closedAt.slice(0, 10), "Future close date");
    // Records from earlier closed days can arrive late. Keep the supplied
    // membership, but never silently drop a same-day receipt known at close.
    for (const sale of batch.payments.values()) {
      if (
        sale.scope.bookId === bookId &&
        sale.paidAt?.slice(0, 10) === row.day &&
        Date.parse(sale.paidAt) <= Date.parse(row.closedAt)
      ) {
        ensure(row.references.includes(sale.reference), "Missing daily member");
      }
    }
    ensure(
      new Set(row.references).size === row.references.length,
      "Duplicate daily member",
    );
    for (const ref of row.references) {
      const sale = batch.payments.get(ref);
      ensure(
        sale?.scope.bookId === bookId &&
          sale.paidAt &&
          Date.parse(sale.paidAt) <= Date.parse(row.closedAt) &&
          date(sale.paidAt).toISOString().slice(0, 10) <= row.day,
        "Invalid closure member",
      );
      gross[sale.asset] = String(BigInt(gross[sale.asset] ?? 0) + sale.amount);
      members.push({
        bookId,
        day: row.day,
        asset: sale.asset,
        paymentId: sale.paymentId,
      });
    }
    ensure(digest(gross) === digest(row.gross), "Closed totals mismatch");
    await tx.insert(s.closures).values({
      bookId,
      day: row.day,
      closedAt: date(row.closedAt),
      snapshot: { references: row.references, gross },
      paymentCount: members.length,
    });
    if (members.length) await tx.insert(s.closedPayments).values(members);
    mark(row, "daily_closures", bookId + ":" + row.day);
  }
}

async function reconcile(tx, batch) {
  const rows = async (query) => (await tx.execute(query)).rows;
  const receipts = await rows(sql`
 select p.id,p.book_id,p.asset,p.amount,p.fee,p.state,p.provider_reference,
   sa.created_at as sold,j.id as journal,sum(o.delta) as net,
   sum(o.delta) filter(where a.code='sales') as income,
   sum(o.delta) filter(where a.code='fees') as expense
 from zyra.payments p left join zyra.sales sa on sa.invoice_id=p.invoice_id
 left join zyra.journals j on j.payment_id=p.id
 left join zyra.postings o on o.journal_id=j.id
 left join zyra.ledger_accounts a on a.id=o.account_id
 group by p.id,sa.id,j.id`);
  ensure(receipts.length === batch.payments.size, "Attempt count mismatch");
  let confirmed = 0;
  const gross = {};
  for (const row of receipts) {
    const sale = batch.payments.get(row.provider_reference);
    ensure(
      sale?.paymentId === row.id &&
        sale.scope.bookId === row.book_id &&
        sale.asset === row.asset &&
        sale.state === row.state &&
        sale.amount === BigInt(row.amount) &&
        (sale.fee?.toString() ?? null) === row.fee,
      "Receipt mismatch",
    );
    if (!sale.paidAt) {
      ensure(!row.sold && !row.journal, "Unconfirmed receipt posted");
      continue;
    }
    ensure(
      Date.parse(row.sold) === Date.parse(sale.paidAt) &&
        row.journal &&
        row.net === "0" &&
        BigInt(row.income ?? 0) === -sale.amount &&
        BigInt(row.expense ?? 0) === (sale.fee ?? 0n),
      "Ledger or date mismatch",
    );
    confirmed++;
    gross[row.asset] = String(BigInt(gross[row.asset] ?? 0) + sale.amount);
  }
  const inventory = await rows(
    sql`select product_id,on_hand from zyra.inventory_balances`,
  );
  const expected = new Map(
    [...batch.scopes.values()].flatMap((scope) =>
      [...scope.products.values()].map((p) => [p.target, p.ending]),
    ),
  );
  ensure(
    expected.size === inventory.length &&
      inventory.every(
        (r) => units(r.on_hand, 6) === expected.get(r.product_id),
      ),
    "Stock mismatch",
  );
  ensure(
    !(
      await rows(
        sql`select 1 from zyra.merchant_balances where available<>0 or pending<>0 or reserved<>0`,
      )
    ).length,
    "Unexpected withdrawable balance",
  );
  return {
    books: batch.scopes.size,
    attempts: receipts.length,
    confirmed,
    unconfirmed: receipts.length - confirmed,
    gross,
    products: inventory.length,
    closedDays: batch.all("merchantReports").length,
  };
}
