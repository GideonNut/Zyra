import { reader } from "./firestore-read.mjs";
const fields = {
  brands:
    "name createdAt slug registrationId inventory.enabled inventory.items payment.cashEnabled payment.skipPayments payment.receiver",
  companyOwnership: "instance owner verifiedAt",
  merchantProfiles: "name slug createdAt additionalLogin",
  merchantSignIns: "owner",
  stellarTestnetMerchantWallets: "receiver publicKey",
  companyInvoices:
    "merchantOwner companySlug amount currency reference paymentMethod domain feeMinor paid_at createdAt metadata.skip_payment metadata.cash_payment metadata.selectedItems metadata.original_amount metadata.paystack_transaction_id transactionId",
  mobileMoneyInvoices:
    "merchantOwner companySlug amount currency reference paymentMethod domain feeMinor paid_at createdAt metadata.skip_payment metadata.selectedItems metadata.original_amount metadata.paystack_transaction_id transactionId",
  cryptoInvoices: "companySlug amount receiver status paymentLinkId",
  paystackAttempts:
    "companySlug merchantOwner amount currency domain status method",
  thirdwebPaymentLinks:
    "companySlug merchantOwner receiver amount amountAtomic status paidAt destinationToken.chainId destinationToken.decimals destinationToken.symbol transactionHash",
  stellarPaymentLinks:
    "companySlug merchantOwner receiver amount status paidAt stellarNetwork stellarTxHash",
  cctpTestnet: "state pending amount receiver hash mint",
  cctpPublic: "state pending amount receiver hash mint",
  zyraTestnetInvoiceRegistry: "state attempts due",
  paymentLinkFees: "companySlug baseAmountWei feeAmountWei",
  paymentLinkBreakdown: "companySlug baseAmountWei feeAmountWei",
  companyAddresses: "companySlug type isPrimary",
  stellarRegistry: "status amount network",
};
const countOnly = [
  "merchantSessions",
  "paymentWorkerLeases",
  "contact-interests",
  "globalSettings",
];
const workflow = process.env.DIDIT_WORKFLOW_ID;
const kycFields = /^[a-f0-9-]{36}$/i.test(workflow)
  ? ["sandbox", "live"].map((mode) => "didit_" + mode + "_" + workflow)
  : [];
if (kycFields.length)
  fields.merchantProfiles +=
    " " + kycFields.map((k) => "`" + k + "`").join(" ");
export async function inventory() {
  const db = await reader();
  const counts = {},
    docs = {};
  const names = [
    ...new Set([...db.names, ...Object.keys(fields), ...countOnly, "days"]),
  ];
  await Promise.all(
    names.map(async (n) => {
      const count = await db.count(n, n === "days");
      if (!Object.hasOwn(fields, n) && !countOnly.includes(n) && n !== "days") {
        counts.other = (counts.other ?? 0) + count;
        return;
      }
      counts[n] = count;
      if (Object.hasOwn(fields, n)) {
        if (count > 5000) throw Error("Size exceeds review limit");
        docs[n] = count ? await db.read(n, fields[n].split(" ")) : [];
        if (docs[n].length !== count) throw Error("Incomplete read");
      }
    }),
  );
  return { readTime: db.readTime, collections: db.names.length, counts, docs };
}

const unique = (values) => new Set(values.filter(Boolean)).size;
const duplicates = (values) => values.filter(Boolean).length - unique(values);
const validOwner = (value) =>
  /^0x[a-f0-9]{40}$/.test(value) && !/^0x0+$/.test(value);
const lower = (value) => value?.toLowerCase();
const matches = (b, binding) => {
  if (!binding || !b.slug || !b.created) return false;
  const ts = Date.parse(b.created);
  const nanos = Number((b.created.match(/\.(\d+)/)?.[1] ?? "").padEnd(9, "0"));
  return (
    binding?.instance ===
      (b.registrationId ?? [b.id, Math.floor(ts / 1000), nanos].join(":")) &&
    validOwner(binding?.owner)
  );
};
function scaled(value, places) {
  const match = String(value).match(/^(\d+)(?:\.(\d+))?$/);
  if (!match || (match[2]?.length ?? 0) > places) return null;
  return BigInt(match[1] + (match[2] ?? "").padEnd(places, "0"));
}
function group(rows, field, known) {
  const totals = {};
  for (const row of rows) {
    const v = field(row);
    const k = known.includes(v) ? v : "other";
    totals[k] = (totals[k] ?? 0) + 1;
  }
  return totals;
}
export function summarize(
  { docs: d, counts, collections, readTime },
  registryId,
) {
  const {
    brands,
    merchantProfiles: profiles,
    companyOwnership: bindings,
    stellarTestnetMerchantWallets: wallets,
  } = d;
  const bySlug = (slug) => brands.filter((b) => b.slug === slug);
  const verified = new Map();
  for (const b of brands) {
    const binding = bindings.find((x) => x.id === b.slug);
    if (bySlug(b.slug).length === 1 && matches(b, binding))
      verified.set(b.slug, binding.owner);
  }
  const hasProfile = (id) => profiles.some((p) => p.id === id);
  const company = d.companyInvoices;
  const fiat = [...company, ...d.mobileMoneyInvoices];
  const items = brands.flatMap((b) => b.inventory?.items ?? []);
  const manual = (x) => x.paymentMethod === "cash" || x.metadata?.skip_payment;
  const ghs = fiat.filter((x) => x.currency === "GHS");
  const amount = (x) => scaled(x.amount, manual(x) ? 2 : 0);
  const sum = (rows) =>
    rows.reduce((s, x) => s + (amount(x) ?? 0n), 0n).toString();
  const lines = company.flatMap((x) =>
    (x.metadata?.selectedItems ?? []).map((item) => ({
      item,
      slug: x.companySlug,
    })),
  );
  const itemized = company.filter((x) => x.metadata?.selectedItems?.length);
  const references = fiat.map((x) => x.reference);
  const links = [...d.thirdwebPaymentLinks, ...d.stellarPaymentLinks];
  const jobs = [...d.cctpTestnet, ...d.cctpPublic];
  const registryRefs = registryId
    ? new Set(
        [...references, ...links.map((x) => x.id), ...jobs.map((x) => x.id)]
          .filter(Boolean)
          .map(registryId),
      )
    : null;
  const mapsToLink = (r) => links.some((x) => x.id === r.id);
  const checkWallet = (w) => {
    const [owner, slug] = w.id.split(":");
    return slug ? verified.get(slug) === owner : hasProfile(owner);
  };
  return {
    readTime,
    collections,
    counts: Object.fromEntries(Object.entries(counts).sort()),
    ownership: {
      duplicateSlugs: duplicates(brands.map((b) => b.slug)),
      verifiedBusinesses: verified.size,
      unverifiedBusinesses: brands.length - verified.size,
      bindingsWithoutMatchingBrand: bindings.filter((b) => !verified.has(b.id))
        .length,
      profilesWithoutSlug: profiles.filter((p) => !p.slug).length,
      profilesWithMismatchedBinding: profiles.filter(
        (p) => p.slug && verified.get(p.slug) !== p.id,
      ).length,
      linkedProfileFields: profiles.filter((p) => p.additionalLogin).length,
      currentWorkflowSessionFields: kycFields.length
        ? {
            sandbox: profiles.filter((p) => p[kycFields[0]]).length,
            live: profiles.filter((p) => p[kycFields[1]]).length,
          }
        : null,
      companyWallets: wallets.filter((w) => !w.id.endsWith(":")).length,
      personalWallets: wallets.filter((w) => w.id.endsWith(":")).length,
      walletsWithoutProfileOrBinding: wallets.filter((w) => !checkWallet(w))
        .length,
      distinctReceivers: unique(wallets.map((w) => w.receiver)),
      publishedReceivers: wallets.filter((w) =>
        /^G[A-Z2-7]{55}$/.test(w.receiver),
      ).length,
      reservedKeys: wallets.filter((w) => w.publicKey).length,
    },
    fiat: {
      methods: group(fiat, (x) => x.paymentMethod, [
        "cash",
        "mobile_money",
        "card",
        "crypto",
      ]),
      duplicateReferences: duplicates(references),
      missingReferences: fiat.filter((x) => !x.reference).length,
      invalidAmounts: ghs.filter((x) => amount(x) === null || amount(x) <= 0n)
        .length,
      originalAmountDifferences: ghs.filter(
        (x) =>
          x.metadata?.original_amount != null &&
          scaled(x.metadata.original_amount, 2) !== amount(x),
      ).length,
      onlineOriginalEqualsRaw: ghs.filter(
        (x) =>
          !manual(x) &&
          String(x.metadata?.original_amount) === String(x.amount),
      ).length,
      manualGhsMinor: sum(ghs.filter(manual)),
      onlineGhsMinor: sum(ghs.filter((x) => !manual(x))),
      onlineWithProviderId: ghs.filter(
        (x) =>
          !manual(x) &&
          (x.metadata?.paystack_transaction_id || x.transactionId),
      ).length,
      onlineWithoutEnvironment: ghs.filter((x) => !manual(x) && !x.domain)
        .length,
      cashScopesWithInventory: unique(
        company
          .filter(
            (c) =>
              c.paymentMethod === "cash" &&
              bySlug(c.companySlug)[0]?.inventory?.items?.length,
          )
          .map((c) => c.companySlug),
      ),
      companyScopes: unique(company.map((x) => x.companySlug)),
      missingBusiness: company.filter((x) => !bySlug(x.companySlug).length)
        .length,
      companyInvoicesWithoutVerifiedBinding: company.filter(
        (x) => !verified.has(x.companySlug),
      ).length,
      personalWithoutOwner: d.mobileMoneyInvoices.filter(
        (x) => !validOwner(x.merchantOwner),
      ).length,
    },
    inventory: {
      enabledBusinesses: brands.filter((b) => b.inventory?.enabled).length,
      items: items.length,
      missingSku: items.filter((x) => !x.sku).length,
      unverifiedItems: brands
        .filter((b) => !verified.has(b.slug))
        .reduce((a, b) => a + (b.inventory?.items?.length ?? 0), 0),
      duplicateSku: brands.reduce(
        (a, b) => a + duplicates((b.inventory?.items ?? []).map((x) => x.sku)),
        0,
      ),
      duplicateItemIds: brands.reduce(
        (a, b) => a + duplicates((b.inventory?.items ?? []).map((x) => x.id)),
        0,
      ),
      invalidQuantity: items.filter((x) => scaled(x.quantity, 6) === null)
        .length,
      invalidPrice: items.filter((x) => scaled(x.price, 2) === null).length,
      missingCost: items.filter((x) => x.costPrice == null).length,
      itemizedSales: itemized.length,
      lines: lines.length,
      unmatchedLines: lines.filter(
        ({ item, slug }) =>
          !bySlug(slug)[0]?.inventory?.items?.some((x) => x.id === item.id),
      ).length,
      lineDifferences: itemized.filter((x) => {
        const total = x.metadata.selectedItems.reduce(
          (a, i) =>
            a + (scaled(i.price, 2) ?? -1n) * (scaled(i.quantity, 6) ?? 0n),
          0n,
        );
        return total !== (amount(x) ?? -1n) * 1000000n;
      }).length,
    },
    crypto: {
      status: group(links, (x) => x.status, ["paid", "unpaid"]),
      chains: group(
        d.thirdwebPaymentLinks,
        (x) => String(x.destinationToken?.chainId),
        ["1", "10", "8453", "42161", "84532"],
      ),
      tokens: group(links, (x) => x.destinationToken?.symbol, [
        "ETH",
        "USDC",
        "XLM",
        "CELO",
      ]),
      missingExplicitOwner: links.filter(
        (x) => !x.merchantOwner && !x.companySlug,
      ).length,
      receiverMatchesProfile: links.filter((x) => hasProfile(lower(x.receiver)))
        .length,
      distinctReceivers: unique(links.map((x) => lower(x.receiver))),
      atomicMismatch: d.thirdwebPaymentLinks.filter(
        (x) => x.amount !== x.amountAtomic,
      ).length,
      feeRecordsWithoutLink: [
        ...d.paymentLinkFees,
        ...d.paymentLinkBreakdown,
      ].filter((x) => !mapsToLink(x)).length,
      cctpStates: group(jobs, (x) => x.state, [
        "review",
        "settled",
        "confirming",
        "minting",
        "attesting",
        "expired",
        "reverted",
      ]),
      demoJobs: jobs.filter((x) => x.id.startsWith("demo_")).length,
      nonDemoMissingLink: jobs.filter(
        (x) => !x.id.startsWith("demo_") && !mapsToLink(x),
      ).length,
      pendingJobs: jobs.filter((x) => x.pending).length,
      mintRecorded: jobs.filter((x) => x.mint).length,
      registryStates: group(d.zyraTestnetInvoiceRegistry, (x) => x.state, [
        "issued",
        "settled",
        "pending",
        "review",
      ]),
      registryUnmatchedByState: registryRefs
        ? group(
            d.zyraTestnetInvoiceRegistry.filter((r) => !registryRefs.has(r.id)),
            (r) => r.state,
            ["issued", "settled", "pending", "review"],
          )
        : null,
      registryKnownReferenceMatches: registryRefs
        ? d.zyraTestnetInvoiceRegistry.filter((x) => registryRefs.has(x.id))
            .length
        : null,
    },
  };
}
