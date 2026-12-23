import { createHash } from "node:crypto";
import { z } from "zod";
const id = z.string().regex(/^[a-zA-Z0-9_.:-]{1,160}$/);
const date = z.iso.datetime();
const scope = { owner: id, slug: id.nullable() };
const decimal = z.string().regex(/^(0|[1-9]\d{0,76})(\.\d+)?$/);
const item = {
  id,
  price: decimal,
  costPrice: decimal.optional(),
  quantity: decimal,
};
const fiat = {
  ...scope,
  createdAt: date,
  paid_at: date,
  currency: z.literal("GHS"),
  reference: id,
  paymentMethod: z.enum(["mobile_money", "card", "cash"]),
  amount: decimal,
  skip_payment: z.boolean().optional(),
  selectedItems: z
    .array(z.strictObject({ ...item, name: z.string().optional() }))
    .optional(),
  feeMinor: decimal.optional(),
  providerTx: id.optional(),
};
const crypto = {
  ...scope,
  createdAt: date,
  amount: decimal,
  asset: z.literal("USDC"),
  receiver: id,
  status: z.enum(["paid", "unpaid"]),
  paidAt: date.optional(),
  transactionHash: id.optional(),
};
const shapes = {
  merchantProfiles: {
    name: z.string(),
    verifiedAt: date,
    kyc: z
      .strictObject({
        session: id,
        workflow: id,
        observedAt: date,
        decision: z.enum(["approved", "pending", "declined"]),
      })
      .optional(),
  },
  merchantSignIns: { owner: id, verifiedAt: date },
  companyOwnership: { owner: id, instance: id, verifiedAt: date },
  brands: {
    name: z.string(),
    registrationId: id,
    sourceId: id.optional(),
    createdAt: date.optional(),
    inventory: z.strictObject({
      items: z.array(
        z.strictObject({
          ...item,
          sku: id.optional(),
          name: z.string(),
          halfPrice: decimal.optional(),
          quarterPrice: decimal.optional(),
        }),
      ),
    }),
  },
  companyAddresses: {
    ...scope,
    address: z.string(),
    type: z.enum(["physical", "blockchain"]),
    isPrimary: z.boolean(),
  },
  stellarTestnetMerchantWallets: {
    ...scope,
    receiver: id,
    ready: z.literal(true),
    custodyRef: z.string().regex(/^fixture:[\w-]+$/),
  },
  companyInvoices: fiat,
  mobileMoneyInvoices: fiat,
  paystackAttempts: {
    ...scope,
    createdAt: date,
    currency: z.literal("GHS"),
    amount: decimal,
    method: z.enum(["mobile_money", "card"]),
    status: z.enum(["paid", "pending", "failed"]),
  },
  stellarPaymentLinks: {
    ...crypto,
    decimals: z.literal(7),
    memo: id.optional(),
  },
  thirdwebPaymentLinks: {
    ...crypto,
    decimals: z.literal(6),
    chainId: z.literal(84532),
  },
  cryptoInvoices: {
    ...scope,
    paymentLinkId: id,
    amount: decimal,
    receiver: id,
    status: crypto.status,
  },
  cctpTestnet: {
    ...scope,
    created: date,
    receiver: id,
    amount: decimal,
    state: z.enum(["settled", "confirming", "attesting", "minting", "review"]),
    hash: id.optional(),
    mint: id.optional(),
    cursor: z.int().nonnegative().optional(),
    startBlock: z.int().nonnegative().optional(),
    attempt: id.optional(),
    payer: id.optional(),
  },
  zyraTestnetInvoiceRegistry: {
    ...scope,
    paymentLinkId: id,
    contract: id,
    state: id,
    registrationTx: id.optional(),
    paidTx: id.optional(),
  },
  merchantReports: {
    ...scope,
    closedAt: date,
    references: z.array(id),
    gross: z.partialRecord(
      z.enum(["GHS", "USDC_BASE", "USDC_STELLAR"]),
      decimal,
    ),
  },
};
export function ensure(condition, message) {
  if (!condition) throw new Error(message);
}
export function units(input, precision = 0) {
  const [whole, fraction = ""] = String(input).split(".");
  ensure(
    decimal.safeParse(input).success && fraction.length <= precision,
    "Invalid amount precision",
  );
  const n = BigInt(whole + fraction.padEnd(precision, "0"));
  ensure(n < 10n ** 78n, "Amount overflow");
  return n;
}
function canonical(x) {
  if (Array.isArray(x)) return x.map(canonical);
  if (x && typeof x === "object")
    return Object.fromEntries(
      Object.keys(x)
        .sort()
        .map((k) => [k, canonical(x[k])]),
    );
  return x;
}
export const digest = (x) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(x)))
    .digest("hex");
export const key = (x) => x.owner + ":" + (x.slug ?? "");
export function parse(snapshot) {
  ensure(
    snapshot?.version === 1 &&
      snapshot.environment === "test" &&
      snapshot.documents &&
      Object.keys(snapshot).length === 3,
    "Expected test rehearsal snapshot",
  );
  const records = [];
  for (const [path, raw] of Object.entries(snapshot.documents).sort(
    ([a], [b]) => a.localeCompare(b),
  )) {
    const [table, ref, sub, day, ...extra] = path.split("/");
    ensure(
      Object.hasOwn(shapes, table) &&
        id.safeParse(ref).success &&
        !extra.length &&
        (table === "merchantReports"
          ? sub === "days" && z.iso.date().safeParse(day).success
          : sub === undefined),
      "Unknown source path",
    );
    const result = z.strictObject(shapes[table]).safeParse(raw);
    ensure(
      result.success,
      "Unsupported fields or missing evidence in " + table,
    );
    const row = { ...result.data, ref, table, path, day };
    if (
      table === "merchantReports" ||
      table === "stellarTestnetMerchantWallets"
    )
      ensure(ref === key(row), "Scope mismatch");
    if (
      table === "brands" ||
      table === "companyOwnership" ||
      table === "merchantProfiles" ||
      table === "merchantSignIns"
    )
      ensure(!ref.includes(":"), "Ambiguous identifier");
    if (row.slug !== undefined)
      ensure(
        !row.owner.includes(":") && !row.slug?.includes(":"),
        "Ambiguous scope",
      );
    records.push(row);
  }
  ensure(records.length > 0, "Empty rehearsal");
  return records;
}

// Resolve all aliases, mirrors and attempt references before the first write.
export function plan(snapshot) {
  const records = parse(snapshot);
  const all = (name) => records.filter((x) => x.table === name);
  const find = (table, ref) =>
    records.find((x) => x.table === table && x.ref === ref);
  const scopes = new Map(),
    payments = new Map();
  for (const row of records.filter(
    (x) => x.slug !== undefined || x.table === "brands",
  )) {
    const slug = row.table === "brands" ? row.ref : row.slug;
    const binding = slug ? find("companyOwnership", slug) : null;
    const owner = row.table === "brands" ? binding?.owner : row.owner;
    const profile = find("merchantProfiles", owner);
    const brand = slug ? find("brands", slug) : null;
    ensure(
      profile &&
        (!slug ||
          (brand &&
            binding?.owner === owner &&
            binding.instance === brand.registrationId)),
      "Unverified scope",
    );
    const name = key({ owner, slug });
    if (!scopes.has(name))
      scopes.set(name, { name, profile, brand, binding, products: new Map() });
  }
  for (const scope of scopes.values()) {
    for (const product of scope.brand?.inventory.items ?? []) {
      ensure(!scope.products.has(product.id), "Duplicate product");
      scope.products.set(product.id, {
        ...product,
        ending: units(product.quantity, 6),
        sold: 0n,
      });
    }
  }
  function add(row, p) {
    ensure(
      !payments.has(p.reference) &&
        p.amount > 0n &&
        (!p.fee || p.fee <= p.amount),
      "Invalid or duplicate payment",
    );
    ensure(
      !p.paidAt || Date.parse(p.paidAt) >= Date.parse(row.createdAt),
      "Confirmation predates invoice",
    );
    payments.set(p.reference, {
      row,
      scope: scopes.get(key(row)),
      sources: [row],
      lines: [],
      ...p,
    });
    return payments.get(p.reference);
  }
  for (const row of [
    ...all("companyInvoices"),
    ...all("mobileMoneyInvoices"),
  ]) {
    ensure(
      Boolean(row.slug) === (row.table === "companyInvoices"),
      "Invoice scope mismatch",
    );
    const manual = row.paymentMethod === "cash" || row.skip_payment === true;
    ensure(
      !row.skip_payment || row.paymentMethod === "mobile_money",
      "Invalid manual tender",
    );
    ensure(
      manual
        ? !row.providerTx && (!row.feeMinor || units(row.feeMinor) === 0n)
        : !!row.providerTx,
      "Payment evidence mismatch",
    );
    const sale = add(row, {
      method: row.skip_payment ? "manual_mobile_money" : row.paymentMethod,
      provider: manual ? "manual:test" : "paystack:test",
      reference: row.reference,
      asset: "GHS",
      amount: units(row.amount, manual ? 2 : 0),
      fee: manual
        ? 0n
        : row.feeMinor === undefined
          ? null
          : units(row.feeMinor),
      paidAt: row.paid_at,
      tx: row.providerTx,
      state: "confirmed",
    });
    for (const line of row.selectedItems ?? []) {
      const product = sale.scope.products.get(line.id),
        quantity = units(line.quantity, 6),
        price = units(line.price, 2);
      ensure(
        product && quantity > 0n && (price * quantity) % 1000000n === 0n,
        "Missing product or inexact line",
      );
      product.sold += quantity;
      sale.lines.push({
        product,
        name: line.name ?? product.name,
        quantity: line.quantity,
        price,
        cost:
          line.costPrice === undefined ? undefined : units(line.costPrice, 2),
        total: (price * quantity) / 1000000n,
      });
    }
    ensure(
      !sale.lines.length ||
        sale.lines.reduce((a, x) => a + x.total, 0n) === sale.amount,
      "Line mismatch",
    );
  }
  for (const row of all("paystackAttempts")) {
    const sale = payments.get(row.ref);
    if (row.status === "paid") {
      ensure(
        sale?.provider === "paystack:test" &&
          key(sale.row) === key(row) &&
          sale.amount === units(row.amount) &&
          sale.method === row.method,
        "Unmatched Paystack confirmation",
      );
      sale.sources.push(row);
    } else
      add(row, {
        reference: row.ref,
        asset: "GHS",
        provider: "paystack:test",
        method: row.method,
        amount: units(row.amount),
        state: row.status,
        fee: null,
      });
  }
  for (const row of [
    ...all("stellarPaymentLinks"),
    ...all("thirdwebPaymentLinks"),
  ]) {
    const stellar = row.table === "stellarPaymentLinks",
      paid = row.status === "paid";
    ensure(
      paid === !!row.paidAt && paid === !!row.transactionHash,
      "Missing or contradictory payment evidence",
    );
    ensure(
      row.receiver ===
        (stellar
          ? find("stellarTestnetMerchantWallets", key(row))?.receiver
          : row.owner),
      "Receiver mismatch",
    );
    const job = stellar ? find("cctpTestnet", row.ref) : null;
    if (job) {
      ensure(
        Date.parse(job.created) >= Date.parse(row.createdAt) &&
          (!paid || Date.parse(job.created) <= Date.parse(row.paidAt)),
        "Invalid job timeline",
      );
      ensure(
        key(job) === key(row) &&
          job.amount === row.amount &&
          job.receiver === row.receiver &&
          paid === (job.state === "settled"),
        "Settlement mismatch",
      );
      if (paid)
        ensure(job.hash && job.mint === row.transactionHash, "Mint mismatch");
      if (job.state === "confirming")
        ensure(
          job.attempt && job.payer && job.cursor >= job.startBlock,
          "Missing recovery cursor",
        );
      if (["attesting", "minting"].includes(job.state))
        ensure(
          job.hash && (job.state !== "minting" || job.mint),
          "Missing settlement evidence",
        );
    }
    add(row, {
      reference: row.ref,
      asset: stellar ? "USDC_STELLAR" : "USDC_BASE",
      provider: stellar ? "stellar:test" : "base:84532",
      method: "crypto",
      amount: units(row.amount),
      fee: stellar ? 0n : null,
      paidAt: row.paidAt,
      tx: row.transactionHash?.toLowerCase(),
      state: paid
        ? "confirmed"
        : job?.state === "review"
          ? "review"
          : "pending",
      job,
    });
  }
  for (const row of [
    ...all("cryptoInvoices"),
    ...all("zyraTestnetInvoiceRegistry"),
  ]) {
    const sale = payments.get(row.paymentLinkId);
    ensure(
      sale?.method === "crypto" && key(sale.row) === key(row),
      "Unmatched crypto mirror",
    );
    if (row.table === "cryptoInvoices") {
      ensure(
        row.amount === sale.row.amount &&
          row.receiver === sale.row.receiver &&
          row.status === sale.row.status,
        "Conflicting mirror",
      );
      sale.sources.push(row);
    } else {
      ensure(
        !sale.registry &&
          (!row.paidTx || sale.paidAt) &&
          (row.state !== "paid" || row.paidTx),
        "Registry mismatch",
      );
      sale.registry = row;
    }
  }
  return { records, scopes, payments, all };
}
