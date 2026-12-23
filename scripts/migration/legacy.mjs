// Pure adapter for projected legacy rows. No Firebase or destination client.
import { z } from "zod";
import { ensure, plan, units } from "./normalize.mjs";

const safeId = /^[a-zA-Z0-9_.:-]{1,160}$/;
const ownerId = /^0x(?!0{40}$)[a-f0-9]{40}$/;
const iso = z.iso.datetime();
const missing = (v) => v == null || v === "";
function numberText(v, precision) {
  if (typeof v === "number")
    ensure(
      Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER,
      "Unsafe number",
    );
  else ensure(typeof v === "string", "Expected decimal");
  const text = String(v);
  units(text, precision);
  return text;
}
function item(row, catalog) {
  const out = {
    id: String(row.id ?? ""),
    quantity: numberText(row.quantity, 6),
    price: numberText(row.price, 2),
  };
  if (!missing(row.costPrice)) out.costPrice = numberText(row.costPrice, 2);
  if (!catalog && typeof row.name === "string" && row.name.trim())
    out.name = row.name;
  if (catalog) {
    out.name = row.name;
    if (typeof row.sku === "string" && row.sku.trim()) out.sku = row.sku.trim();
    else ensure(missing(row.sku) || typeof row.sku === "string", "Invalid SKU");
    for (const field of ["halfPrice", "quarterPrice"])
      if (!missing(row[field])) out[field] = numberText(row[field], 2);
  }
  return out;
}

// Same document lifetime as src/lib/company-ownership.ts. Milliseconds alone
// cannot distinguish two Firestore creation times in the same millisecond.
export function instance(brand) {
  if (brand.registrationId != null) return brand.registrationId;
  const ts = iso.parse(brand.created);
  const nanos = (ts.match(/\.(\d+)Z$/)?.[1] ?? "").padEnd(9, "0");
  ensure(nanos.length === 9, "Invalid creation time");
  return [brand.id, Math.floor(Date.parse(ts) / 1000), Number(nanos)].join(":");
}
const path = (table, row) => table + "/" + row.id;
const packet = (documents) => ({ version: 1, environment: "test", documents });

function invoice(row, owner, slug) {
  const meta = row.metadata ?? {};
  const cash = row.paymentMethod === "cash";
  const manual = cash || meta.skip_payment === true;
  ensure(!row.merchantOwner || row.merchantOwner === owner, "Owner mismatch");
  ensure(
    row.currency === "GHS" &&
      (!meta.original_currency || meta.original_currency === "GHS"),
    "Currency mismatch",
  );
  ensure(
    meta.skip_payment === undefined || typeof meta.skip_payment === "boolean",
    "Invalid skip flag",
  );
  ensure(
    !meta.skip_payment || row.paymentMethod === "mobile_money",
    "Incorrect manual method",
  );
  ensure(!manual || slug, "Personal manual sale");
  const amount = numberText(row.amount, manual ? 2 : 0);
  const gross = units(amount, manual ? 2 : 0);
  if (!missing(meta.original_amount))
    ensure(
      units(numberText(meta.original_amount, 2), 2) === gross,
      "Amount conflict",
    );
  const paid_at = iso.parse(row.paid_at);
  const recorded = iso.parse(row.createdAt);
  // Legacy cash receipts are persisted just after the actual sale.
  const createdAt =
    Date.parse(recorded) > Date.parse(paid_at) ? paid_at : recorded;
  const output = {
    owner,
    slug,
    currency: row.currency,
    paymentMethod: row.paymentMethod,
    reference: row.reference,
    amount,
    createdAt,
    paid_at,
    selectedItems: (meta.selectedItems ?? []).map((i) => item(i, false)),
  };
  if (meta.skip_payment) output.skip_payment = true;
  if (row.feeMinor != null) output.feeMinor = numberText(row.feeMinor, 0);
  if (!manual) {
    ensure(
      row.domain === "test" && !missing(meta.original_amount),
      "Provider reconciliation required",
    );
    const providerTx = meta.paystack_transaction_id;
    ensure(
      (typeof providerTx === "string" && safeId.test(providerTx)) ||
        (Number.isSafeInteger(providerTx) && providerTx > 0),
      "No provider ID",
    );
    ensure(
      !meta.paystack_reference || meta.paystack_reference === row.reference,
      "Reference conflict",
    );
    output.providerTx = String(providerTx);
  } else
    ensure(
      !row.domain && !meta.paystack_transaction_id && !row.transactionId,
      "Unexpected manual provider",
    );
  return output;
}

const deferred = {
  paymentLinkFees: "legacy_fee_review",
  paymentLinkBreakdown: "fee_link_review",
  thirdwebPaymentLinks: "network_and_owner_review",
  stellarPaymentLinks: "receiver_review",
  cctpTestnet: "settlement_review",
  cctpPublic: "settlement_review",
  zyraTestnetInvoiceRegistry: "registry_review",
  stellarRegistry: "registry_review",
  stellarTestnetMerchantWallets: "custody_review",
  merchantSessions: "session_excluded",
  paymentWorkerLeases: "lease_excluded",
  paystackAttempts: "attempt_review",
};

export function adaptLegacy(docs) {
  const {
    brands = [],
    companyOwnership = [],
    merchantProfiles = [],
    companyInvoices = [],
    mobileMoneyInvoices = [],
  } = docs;
  const entries = Object.entries(docs).flatMap(([table, rows]) =>
    rows.map((row) => ({ table, row, source: path(table, row) })),
  );
  const sources = new Set();
  for (const { row, source } of entries) {
    ensure(
      typeof row.id === "string" && safeId.test(row.id) && !sources.has(source),
      "Invalid or duplicate source path",
    );
    sources.add(source);
  }
  const decisions = new Map();
  const documents = {};
  const decide = (table, row, reason) =>
    decisions.set(path(table, row), reason);
  const profileOf = (owner) => merchantProfiles.find((x) => x.id === owner);
  const invoiceRows = [...companyInvoices, ...mobileMoneyInvoices];
  const refCount = new Map();
  for (const row of invoiceRows)
    refCount.set(row.reference, (refCount.get(row.reference) ?? 0) + 1);
  const providerIds = new Map();
  for (const row of invoiceRows) {
    const id = row.metadata?.paystack_transaction_id;
    if (id != null)
      providerIds.set(String(id), (providerIds.get(String(id)) ?? 0) + 1);
  }
  const checkUnique = (row) => {
    ensure(refCount.get(row.reference) === 1, "Duplicate payment reference");
    const id = row.metadata?.paystack_transaction_id;
    if (id != null)
      ensure(providerIds.get(String(id)) === 1, "Duplicate provider receipt");
  };
  function accept(group, paths) {
    plan(packet(group));
    for (const [k, v] of Object.entries(group)) {
      ensure(
        !Object.hasOwn(documents, k) ||
          JSON.stringify(documents[k]) === JSON.stringify(v),
        "Ambiguous target",
      );
    }
    Object.assign(documents, group);
    for (const p of paths) decisions.set(p, "accepted");
  }
  // Inventory and its sales form a single unit. Never reconstruct a partial
  // opening quantity by silently omitting a bad invoice from a business.
  for (const brand of brands) {
    const slug = brand.slug;
    const binding = companyOwnership.find((x) => x.id === slug);
    const sales = companyInvoices.filter((x) => x.companySlug === slug);
    const paths = [
      path("brands", brand),
      ...sales.map((x) => path("companyInvoices", x)),
    ];
    if (binding) paths.push(path("companyOwnership", binding));
    let reason;
    if (
      !/^[a-zA-Z0-9_-]{1,100}$/.test(slug) ||
      typeof slug !== "string" ||
      brands.filter((x) => x.slug === slug).length !== 1
    )
      reason = "ambiguous_slug";
    else if (!binding) reason = "missing_ownership";
    else if (
      !ownerId.test(binding.owner) ||
      !iso.safeParse(binding.verifiedAt).success
    )
      reason = "invalid_binding";
    else if (profileOf(binding.owner)?.slug !== slug)
      reason = "profile_mismatch";
    if (!reason) {
      try {
        const registrationId = instance(brand);
        if (!registrationId || registrationId !== binding.instance)
          reason = "stale_binding";
        else {
          const { owner, verifiedAt } = binding;
          // Self-service registration writes both documents atomically, with
          // an application timestamp just before the server commit.
          const registeredAt = iso.parse(
            brand.registrationId
              ? (brand.createdAt ?? brand.created)
              : brand.created,
          );
          ensure(
            Date.parse(verifiedAt) >= Date.parse(registeredAt),
            "Verification predates registration",
          );
          const profile = profileOf(owner);
          const profilePath = path("merchantProfiles", profile);
          const items = (brand.inventory?.items ?? []).map((x) =>
            item(x, true),
          );
          ensure(
            new Set(items.map((x) => x.sku).filter(Boolean)).size ===
              items.filter((x) => x.sku).length,
            "Duplicate SKU",
          );
          const group = {
            [profilePath]: { name: profile.name ?? brand.name, verifiedAt },
            [path("companyOwnership", binding)]: {
              owner,
              instance: registrationId,
              verifiedAt,
            },
            ["brands/" + slug]: {
              sourceId: brand.id,
              registrationId,
              name: brand.name,
              createdAt: registeredAt,
              inventory: { items },
            },
          };
          for (const row of sales) {
            checkUnique(row);
            const sale = invoice(row, owner, slug);
            ensure(
              Date.parse(sale.createdAt) >= Date.parse(registeredAt),
              "Sale predates business instance",
            );
            // The legacy form substituted zero when the cost was absent.
            // Keep an explicitly recorded zero only with a known catalogue cost.
            for (const line of sale.selectedItems) {
              const product = items.find((x) => x.id === line.id);
              if (
                product?.costPrice === undefined &&
                line.costPrice !== undefined &&
                units(line.costPrice, 2) === 0n
              )
                delete line.costPrice;
            }
            group[path("companyInvoices", row)] = sale;
          }
          accept(group, [...paths, profilePath]);
        }
      } catch {
        reason = "business_data_conflict";
      }
    }
    if (reason) for (const p of paths) decisions.set(p, reason);
  }
  for (const row of mobileMoneyInvoices) {
    const owner = row.merchantOwner;
    const profile = profileOf(owner);
    const p = path("mobileMoneyInvoices", row);
    // A receiver, email or provider ID alone cannot prove ownership.
    if (
      row.companySlug ||
      !ownerId.test(owner) ||
      !profile ||
      !iso.safeParse(profile.verifiedAt).success
    ) {
      decide("mobileMoneyInvoices", row, "payment_owner_review");
      continue;
    }
    try {
      checkUnique(row);
      const profilePath = path("merchantProfiles", profile);
      accept(
        {
          [profilePath]: documents[profilePath] ?? {
            name: profile.name,
            verifiedAt: profile.verifiedAt,
          },
          [p]: invoice(row, owner, null),
        },
        [profilePath, p],
      );
    } catch {
      decide("mobileMoneyInvoices", row, "provider_reconciliation");
    }
  }
  const exceptions = [];
  for (const { source, table, row } of entries) {
    const reason =
      decisions.get(source) ??
      (table === "cctpTestnet" && row.id.startsWith("demo_")
        ? "demo_excluded"
        : (deferred[table] ?? "unmapped_source"));
    if (reason !== "accepted") exceptions.push({ source, reason });
  }
  const snapshot = Object.keys(documents).length ? packet(documents) : null;
  if (snapshot) plan(snapshot);
  ensure(
    entries.length === exceptions.length + Object.keys(documents).length,
    "Source coverage mismatch",
  );
  return { snapshot, exceptions };
}
