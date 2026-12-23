import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { reader } from "./firestore-read.mjs";
import { adaptLegacy, instance } from "./legacy.mjs";
import { localPostgres } from "./local.mjs";
import { importSnapshot } from "./import.mjs";
import { branch, deploy, transact } from "./branch.mjs";
import { StrKey } from "@stellar/stellar-sdk";

const invoiceFields =
  "merchantOwner companySlug amount currency reference paymentMethod domain feeMinor paid_at createdAt metadata.skip_payment metadata.cash_payment metadata.selectedItems metadata.original_amount metadata.original_currency metadata.paystack_transaction_id metadata.paystack_reference transactionId".split(
    " ",
  );
const pin = (x) =>
  createHash("sha256")
    .update(x.id + "|" + x.created)
    .digest("hex");
async function project() {
  const db = await reader();
  const [
    brands,
    companyOwnership,
    merchantProfiles,
    companyInvoices,
    mobileMoneyInvoices,
    wallets,
  ] = await Promise.all([
    db.read("brands", [
      "name",
      "slug",
      "registrationId",
      "createdAt",
      "inventory.items",
    ]),
    db.read("companyOwnership", ["owner", "instance", "verifiedAt"]),
    db.read("merchantProfiles", ["name", "slug"]),
    db.read("companyInvoices", invoiceFields),
    db.read("mobileMoneyInvoices", invoiceFields),
    db.read("stellarTestnetMerchantWallets", ["receiver"]),
  ]);
  const docs = {
    brands,
    companyOwnership,
    merchantProfiles,
    companyInvoices,
    mobileMoneyInvoices,
  };
  const { snapshot, exceptions } = adaptLegacy(docs);
  console.log(
    "Read time",
    db.readTime,
    "initial holds",
    Object.fromEntries(
      Object.entries(Object.groupBy(exceptions, (x) => x.reason)).map(
        ([k, v]) => [k, v.length],
      ),
    ),
  );
  const paint = brands.find((x) => x.slug === "paintbus");
  const profile = merchantProfiles.find((x) => x.slug === "rices");
  assert.equal(
    pin(paint),
    "7a906ec464ba8d7110777b5114d2597587b5dd560671b139a5967c9e0e07e983",
  );
  assert.equal(
    pin(profile),
    "e61fed34d686a28c5f50ef06a507b36648784e3019b3f2535a3bc0e8cc5b8ba8",
  );
  const base = snapshot.documents;
  assert.equal(base["companyOwnership/rices"].owner, profile.id);
  assert(!companyOwnership.some((x) => x.id === paint.slug));
  assert.equal(brands.filter((x) => x.slug === paint.slug).length, 1);
  // Operator attribution only. Re-run adapter in isolation, retaining all receipt
  // references for collision checks. Never replace the original profile.
  const provisional = {
    id: paint.slug,
    owner: profile.id,
    instance: instance(paint),
    verifiedAt: db.readTime,
  };
  const extra = adaptLegacy({
    ...docs,
    brands: [paint],
    companyOwnership: [provisional],
    merchantProfiles: [{ ...profile, slug: paint.slug }],
  });
  console.log(
    "Paint review",
    extra.exceptions.find((x) => x.source === "brands/" + paint.id)?.reason ??
      "passed",
  );
  assert(extra.snapshot);
  for (const [path, row] of Object.entries(extra.snapshot.documents)) {
    if (path.startsWith("merchantProfiles/")) continue;
    assert(!Object.hasOwn(base, path));
    base[path] = row;
  }
  assert.equal(
    Object.keys(base).filter((x) => x.startsWith("brands/")).length,
    3,
  );
  assert(
    Object.keys(base).every((path) =>
      /^(brands|merchantProfiles|companyOwnership|companyInvoices)\//.test(
        path,
      ),
    ),
  );
  const receipts = Object.entries(base).filter(([k]) =>
    k.startsWith("companyInvoices/"),
  );
  assert.equal(receipts.length, 26);
  assert(
    receipts.every(
      ([, row]) => row.paymentMethod === "cash" && row.slug === "paintbus",
    ),
  );
  const eligible = wallets.filter((w) => {
    const [owner, slug, ...rest] = w.id.split(":");
    return (
      !rest.length &&
      slug &&
      slug !== "paintbus" &&
      base["companyOwnership/" + slug]?.owner === owner &&
      StrKey.isValidEd25519PublicKey(w.receiver)
    );
  });
  assert.equal(eligible.length, 2);
  console.log(
    "Wallet receivers",
    eligible.length,
    "held",
    wallets.length - eligible.length,
  );
  return { snapshot, eligible };
}
async function main() {
  const { snapshot, eligible } = await project();
  const local = await localPostgres();
  try {
    const result = await importSnapshot(local.pool, snapshot, {
      fiatOnly: true,
    });
    assert.equal(result.products, 24);
    assert.deepEqual(result.gross, { GHS: "333650" });
    console.log("Disposable PostgreSQL", result);
    await finish(local.pool, eligible);
  } finally {
    await local.close();
  }
}
main().catch((e) => {
  console.error(
    "Stopped",
    e.code,
    e.stack
      ?.split("\n")
      .filter((l) => l.includes("at ") && l.includes("/scripts/migration/"))
      .slice(0, 3),
  );
  process.exitCode = 1;
});
const tables =
  "merchants identities businesses books assets branches inventory_locations products stock_movements wallets invoices invoice_items payments ledger_accounts journals postings import_map".split(
    " ",
  );
const checks = [
  ...tables,
  "sales",
  "inventory_balances",
  "invoice_balances",
  "merchant_balances",
  "ledger_balances",
];
function fingerprint(table) {
  const row = ["sales", "stock_movements"].includes(table)
    ? "to_jsonb(t)-'id'"
    : "to_jsonb(t)";
  return `select encode(sha256(convert_to(coalesce(string_agg(r,'|' order by r collate "C"),''),'UTF8')),'hex') from (select (${row})::text r from zyra.${table} t) rows_to_check`;
}
async function finish(pool, eligible) {
  const q = (s, p) => pool.query(s, p);
  // Keep the review visible on both the entity and its provenance row.
  await q(
    `update zyra.businesses set settings='{"ownershipReview":"provisional-test-only"}' where slug='paintbus'`,
  );
  await q(
    `update zyra.import_map set source_path='@operator-review/paintbus' where source_path='companyOwnership/paintbus'`,
  );
  await q(`delete from zyra.import_map where source_path='@rehearsal/v1'`);
  for (const w of eligible) {
    const [owner, slug] = w.id.split(":");
    const result = await q(
      `with added as (
 insert into zyra.wallets(book_id,network,provider,address,created_at)
 select b.id,'stellar:testnet','legacy',$3,$4 from zyra.books b join zyra.businesses c on c.id=b.business_id
 join zyra.identities i on i.merchant_id=c.owner_id where i.subject=$1 and c.slug=$2 and b.environment='test' returning id)
 insert into zyra.import_map(source_path,target_table,target_key,source_digest)
 select $5,'wallets',id::text,$6 from added`,
      [
        owner,
        slug,
        w.receiver,
        w.created,
        "stellarTestnetMerchantWallets/" + w.id,
        createHash("sha256").update(w.receiver).digest("hex"),
      ],
    );
    assert.equal(result.rowCount, 1);
  }
  const payload = [];
  for (const t of tables) {
    const where =
      t === "stock_movements" ? "where reason='Reconstructed opening'" : "";
    const {
      rows: [{ data }],
    } = await q(
      `select jsonb_agg(to_jsonb(t))::text data from zyra.${t} t ${where}`,
    );
    assert(data);
    payload.push([t, data]);
  }
  const hashes = await Promise.all(
    checks.map(async (t) => (await q(fingerprint(t))).rows[0].encode),
  );
  if (process.argv[2] !== "--apply") return console.log("Local only");
  const target = await branch();
  await deploy(target);
  const { sql } = target;
  const verify = checks.map((t, i) =>
    sql.query(`select 1/(((${fingerprint(t)})=$1)::int)`, [hashes[i]]),
  );
  const queries = [
    sql`lock table zyra.merchants in exclusive mode`,
    sql`select 1/((not exists(select from zyra.merchants) and not exists(select from zyra.import_map))::int)`,
  ];
  for (const [t, data] of payload)
    queries.push(
      sql.query(
        `insert into zyra.${t} select * from jsonb_populate_recordset(null::zyra.${t},$1::jsonb)`,
        [data],
      ),
    );
  await transact(target, [
    ...queries,
    sql`set constraints all immediate`,
    ...verify,
  ]);
  console.log("Committed, matched", verify.length, "tables and views");
}
