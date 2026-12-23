// Invented records reproduce the observed counts without copying merchant data.
export function legacyFixture({ verified = false } = {}) {
  const slug = "sample-store",
    owner = "0x" + "1".repeat(40);
  const created = "2026-01-01T00:00:00.123456789Z",
    verifiedAt = "2026-04-01T00:00:00Z";
  const items = Array.from({ length: 24 }, (_, n) => ({
    id: "item-" + n,
    name: "Product " + n,
    price: 10,
    quantity: n + 0.25,
    ...(n < 9 ? {} : { costPrice: 5 }),
  }));
  let position = 0;
  const companyInvoices = Array.from({ length: 26 }, (_, n) => {
    const selectedItems = Array.from(
      { length: n >= 13 ? 0 : n < 4 ? 3 : 2 },
      () => {
        const product = items[position++ % 24];
        return {
          id: product.id,
          price: 10,
          quantity: 0.5,
          costPrice: product.costPrice ?? 0,
        };
      },
    );
    const amount = selectedItems.length
      ? selectedItems.length * 5
      : n === 25
        ? 186.5
        : 250;
    return {
      id: "doc-" + n,
      reference: "cash_" + n,
      companySlug: slug,
      paymentMethod: "cash",
      currency: "GHS",
      amount: String(amount),
      paid_at: "2026-03-01T12:00:00Z",
      createdAt: "2026-03-01T12:00:01Z",
      metadata: { original_amount: amount, skip_payment: false, selectedItems },
    };
  });
  return {
    brands: [
      {
        id: "original",
        slug,
        created,
        name: "Example shop",
        inventory: { items },
      },
      ...Array.from({ length: 5 }, (_, n) => ({
        id: "brand" + n,
        slug: "other-" + n,
        name: "Unbound",
        created,
      })),
    ],
    companyOwnership: verified
      ? [
          {
            id: slug,
            owner,
            verifiedAt,
            instance: "original:1767225600:123456789",
          },
        ]
      : [],
    merchantProfiles: verified ? [{ id: owner, name: "Example", slug }] : [],
    companyInvoices,
    mobileMoneyInvoices: [
      {
        id: "momo",
        paymentMethod: "mobile_money",
        amount: "200",
        currency: "GHS",
        reference: "legacy-mo",
        paid_at: "2026-01-02T11:00:00Z",
        createdAt: "2026-01-02T11:00:01Z",
        metadata: { original_amount: 200, paystack_transaction_id: 123 },
      },
    ],
    thirdwebPaymentLinks: Array.from({ length: 6 }, (_, i) => ({
      id: "link" + i,
      status: "unpaid",
    })),
    paymentLinkFees: [{ id: "old" }],
    paymentLinkBreakdown: [{ id: "fee1" }, { id: "fee2" }, { id: "fee3" }],
    cctpTestnet: [{ id: "demo_review", state: "review" }],
    zyraTestnetInvoiceRegistry: [{ id: "unmatched", state: "settled" }],
  };
}
