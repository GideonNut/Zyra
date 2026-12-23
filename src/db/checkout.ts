import type { Pool, PoolClient } from "pg";
import { transaction } from "./merchant-session";
import { getPostgres } from "./runtime-pool";
import { JobTransaction } from "./payment-jobs";
import { stage } from "../lib/invoice-registry/queue";
import { live, USDC } from "../lib/cctp/protocol";
import { getUsdcIssuer } from "../lib/stellar";

export const onlineId = /^(?:zyra|tw|stl)_[a-f0-9]{32}$/;
export type Provider = "paystack:test" | "base:84532" | "cctp:test";
type Order = {
  discountMinor?: string;
  taxMinor?: string;
  title: string;
  dueDate?: string;
  accent?: string;
  note?: string;
  business: string;
  method: string;
  amount: string;
  asset: string;
  decimals: number;
  provider: Provider;
  receiver?: string;
  paid: boolean;
  available: boolean;
  started: boolean;
  confirming?: boolean;
};
function providerFor(asset: string): Provider {
  if (asset === "GHS") return "paystack:test";
  if (asset === "USDC-Stellar") return "cctp:test";
  if (asset === "USDC-Base") return "base:84532";
  throw Error("Unsupported currency");
}
async function enqueue(
  db: PoolClient,
  reference: string,
  provider: string,
  merchant: string,
  currency: string,
  amount: string,
  evidence?: string,
) {
  const tx = new JobTransaction(db);
  stage(tx, { reference, provider, merchant, currency, amount }, evidence);
  await tx.flush();
}

// Bind once, from verified business data. Browser values never select a
// recipient. A subsequent suspension blocks new starts, not reconciliation.
export async function checkout(
  id: string,
  start = false,
  pool: Pool = getPostgres(),
): Promise<Order | null> {
  if (!onlineId.test(id)) return null;
  return transaction(pool, async (db) => {
    const { rows: orders } = await db.query(
      `select i.id,i.title,i.discount::text,i.tax::text,i.due_date::text,i.method,i.asset,i.amount::text,i.book_id,b.name,b.branding->>'checkoutAccent' accent,b.branding->>'receiptNote' note,b.id business,a.decimals,a.token,
 (b.owner_verified_at<=now() and not b.settings ? 'ownershipReview' and b.settings->>'writeSandbox'='true'
 and zyra.unrestricted(b.id,'payments') and exists(select from zyra.business_profiles where business_id=b.id)
 and (select decision='approved' from zyra.kyc_events where merchant_id=b.owner_id
 and workflow=b.settings->>'kycWorkflow' and environment='test'
 order by observed_at desc,(decision='approved') asc limit 1)) eligible,
 w.address,
 (select payload->>'hash' from zyra.payment_jobs where queue='onlineReceipts' and key=i.reference) candidate
 from zyra.invoices i join zyra.books k on k.id=i.book_id and k.environment='test'
 join zyra.businesses b on b.id=k.business_id join zyra.assets a on a.book_id=k.id and a.code=i.asset
 left join zyra.staging_wallets w on w.business_id=b.id and w.chain=case when i.asset='USDC-Stellar' then 'stellar' else 'evm' end
 where i.reference=$1 and i.method in ('mobile_money','card','crypto') and i.stage='issued' and i.cancelled_at is null
 for update of i`,
      [id],
    );
    if (orders.length !== 1) return null;
    const i = orders[0];
    const provider = providerFor(i.asset);
    const fiat = provider === "paystack:test";
    const stellar = provider === "cctp:test";
    if (
      fiat
        ? i.decimals !== 2
        : stellar
          ? i.decimals !== 7 || i.token !== getUsdcIssuer("testnet")
          : i.decimals !== 6 || i.token.toLowerCase() !== USDC.toLowerCase()
    )
      throw Error("Currency mismatch");
    const recipient = fiat ? i.business : i.address;
    const {
      rows: [payment],
    } = await db.query(
      `select l.receiver,l.disabled_at,p.state from zyra.payment_links l join zyra.payments p on p.link_id=l.id
 where l.id=$1 and l.invoice_id=$2 and l.provider=$3`,
      [id, i.id, provider],
    );
    const paid = payment?.state === "confirmed";
    const confirming = provider === "base:84532" && !!i.candidate && !paid;
    const available = !!(
      !confirming &&
      i.eligible &&
      recipient &&
      !paid &&
      (!payment ||
        (!payment.disabled_at &&
          payment.state === "pending" &&
          payment.receiver === recipient)) &&
      (fiat
        ? process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_test_")
        : !live && (!stellar || process.env.CCTP_ENABLED === "true"))
    );
    if (start && available && !payment) {
      await db.query(
        `insert into zyra.payment_links(id,book_id,asset,invoice_id,provider,receiver,base_amount,fee_amount,checkout_path)
 values($1,$2,$3,$4,$5,$6,$7,0,$8)`,
        [
          id,
          i.book_id,
          i.asset,
          i.id,
          provider,
          recipient,
          i.amount,
          "/checkout/" + id,
        ],
      );
      const {
        rows: [p],
      } = await db.query(
        `insert into zyra.payments(book_id,asset,invoice_id,provider,provider_reference,tender,link_id,amount)
 values($1,$2,$3,$4,$5,$6,$5,$7) returning id`,
        [i.book_id, i.asset, i.id, provider, id, i.method, i.amount],
      );
      if (stellar)
        await db.query(
          `insert into zyra.settlements(book_id,asset,payment_id,state,link_id,source_chain,receiver,pending)
 values($1,$2,$3,'open',$4,'eip155:84532',$5,false)`,
          [i.book_id, i.asset, p.id, id, recipient],
        );
      await enqueue(db, id, provider, recipient, i.asset, i.amount);
    }
    return {
      ...(i.discount!=="0"?{discountMinor:i.discount}:{}),
      ...(i.tax!=="0"?{taxMinor:i.tax}:{}),
      title: i.title,
      dueDate: i.due_date ?? undefined,
      accent: i.accent ?? undefined,
      note: i.note ?? undefined,
      business: i.name,
      method: i.method,
      amount: i.amount,
      asset: i.asset,
      decimals: i.decimals,
      provider,
      receiver: fiat
        ? undefined
        : (payment?.receiver ?? (available ? recipient : undefined)),
      paid,
      available,
      confirming,
      started: !!payment || (start && available),
    };
  });
}

// Call only after provider verification. For CCTP the successful Stellar
// transaction and the paired settlement transition share this transaction.
export async function confirm(
  db: PoolClient,
  id: string,
  provider: Provider,
  evidence: string,
  fee: number,
  expected: { amount: string; receiver?: string; hash?: string },
) {
  const {
    rows: [p],
  } = await db.query(
    `select p.*,l.receiver,k.business_id from zyra.payments p
 join zyra.payment_links l on l.id=p.link_id join zyra.books k on k.id=p.book_id and k.environment='test'
 where p.provider=$1 and p.provider_reference=$2 and l.id=$2 for update of p`,
    [provider, id],
  );
  if (
    !p ||
    p.amount !== expected.amount ||
    providerFor(p.asset) !== provider ||
    !evidence ||
    (provider !== "paystack:test" && p.receiver !== expected.receiver) ||
    !Number.isSafeInteger(fee) ||
    fee < 0 ||
    BigInt(fee) > BigInt(p.amount)
  )
    throw Error("Payment mismatch");
  if (p.state === "confirmed") {
    if (p.provider_tx !== evidence || p.fee !== String(fee))
      throw Error("Conflicting receipt");
    return;
  }
  if (p.state !== "pending") throw Error("Invalid transition");
  if (provider === "cctp:test") {
    const res = await db.query(
      "select 1 from zyra.settlements where payment_id=$1 and pending and mint_hash=$2 and burn_hash=$3 and state='minting'",
      [p.id, evidence, expected.hash?.toLowerCase()],
    );
    if (!res.rowCount) throw Error("Mint mismatch");
  }
  const args = [p.book_id, p.asset, provider];
  await db.query("select pg_advisory_xact_lock_shared(3102,hashtext($1))", [
    p.book_id,
  ]);
  await db.query(
    "update zyra.payments set provider_tx=$2,fee=$3,state='confirmed',confirmed_at=clock_timestamp() where id=$1",
    [p.id, evidence, fee],
  );
  await db.query(
    `insert into zyra.ledger_accounts(book_id,asset,code,kind)
 values($1,$2,$3,'asset'),($1,$2,'sales','income'),($1,$2,'provider_fees','expense') on conflict(book_id,asset,code) do nothing`,
    args,
  );
  const {
    rows: [j],
  } = await db.query(
    `insert into zyra.journals(book_id,asset,event_key,description,payment_id,line_count)
 values($1,$2,$3,'Online receipt',$4,$5) returning id`,
    [
      p.book_id,
      p.asset,
      "receipt:" + id,
      p.id,
      fee && BigInt(fee) < BigInt(p.amount) ? 3 : 2,
    ],
  );
  await db.query(
    `insert into zyra.postings(book_id,asset,journal_id,account_id,delta)
 select a.book_id,a.asset,$4,a.id,t.delta from zyra.ledger_accounts a
 join (values ($3::text,'asset',$5::numeric-$6::numeric),('sales','income',-$5::numeric),('provider_fees','expense',$6::numeric))
 t(code,kind,delta) on a.code=t.code and a.kind::text=t.kind
 where a.book_id=$1 and a.asset=$2 and a.bucket is null and t.delta<>0`,
    [...args, j.id, p.amount, fee],
  );
  await db.query(
    "insert into zyra.audit_events(business_id,actor,action,subject) values($1,$2,'payment.confirmed',$3)",
    [p.business_id, provider, p.id],
  );
  await enqueue(db, id, provider, p.receiver, p.asset, p.amount, evidence);
}
