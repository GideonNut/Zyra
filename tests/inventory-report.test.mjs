import test from "node:test";
import assert from "node:assert/strict";
import { summarize } from "../scripts/migration/inventory.mjs";
function sample() {
  const owner = "0x" + "a".repeat(40);
  const docs = {
    brands: [
      {
        id: "demo",
        slug: "demo",
        created: "2026-01-01T00:00:00Z",
        registrationId: "demo-1",
        inventory: {
          items: [
            { id: "rice", quantity: "0.25", price: "25", name: "private-item" },
          ],
        },
      },
    ],
    merchantProfiles: [{ id: owner, slug: "demo" }],
    companyOwnership: [{ id: "demo", owner, instance: "demo-1" }],
    stellarTestnetMerchantWallets: [
      { id: owner + ":demo", receiver: "G" + "A".repeat(55) },
    ],
    companyInvoices: [
      {
        paymentMethod: "cash",
        currency: "GHS",
        reference: "private-reference",
        companySlug: "demo",
        amount: "12.50",
        metadata: {
          original_amount: "12.5",
          selectedItems: [{ id: "rice", price: 25, quantity: 0.5 }],
        },
      },
    ],
    mobileMoneyInvoices: [
      {
        paymentMethod: "mobile_money",
        amount: "200",
        currency: "GHS",
        reference: "momo",
        metadata: { original_amount: 2 },
      },
    ],
    thirdwebPaymentLinks: [],
    stellarPaymentLinks: [],
    cctpTestnet: [],
    cctpPublic: [],
    paymentLinkFees: [],
    paymentLinkBreakdown: [],
    zyraTestnetInvoiceRegistry: [],
  };
  return { docs, counts: {}, collections: 0 };
}
test("counts scoped ownership and major versus minor units without publishing record values", () => {
  const result = summarize(sample());
  assert.equal(result.ownership.verifiedBusinesses, 1);
  assert.equal(result.fiat.manualGhsMinor, "1250");
  assert.equal(result.fiat.onlineGhsMinor, "200");
  assert.equal(result.fiat.originalAmountDifferences, 0);
  assert.equal(result.inventory.lineDifferences, 0);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private-item|private-reference|0xaaaa|GAAAA/,
  );
});
test("stale ownership, old MoMo units and unmatched item rows stay flagged", () => {
  const data = sample();
  data.docs.companyOwnership[0].instance = "expired";
  data.docs.mobileMoneyInvoices[0].metadata.original_amount = 200;
  data.docs.companyInvoices[0].metadata.selectedItems[0].id = "missing";
  const result = summarize(data);
  assert.equal(result.ownership.unverifiedBusinesses, 1);
  assert.equal(result.inventory.unmatchedLines, 1);
  assert.equal(result.fiat.companyInvoicesWithoutVerifiedBinding, 1);
  assert.equal(result.fiat.originalAmountDifferences, 1);
  assert.equal(result.fiat.onlineOriginalEqualsRaw, 1);
});
