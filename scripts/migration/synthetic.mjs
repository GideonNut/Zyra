// Deliberately fictitious identifiers. No keys, contact data or provider payloads.
export function synthetic() {
  const owner = "demo-owner",
    slug = "demo-shop",
    receiver = "demo-stellar";
  const time = "2026-01-01T09:00:00Z",
    paidAt = "2026-01-02T11:20:00Z";
  const company = { owner, slug },
    personal = { owner: "demo-person", slug: null };
  const scope = { ...company, createdAt: time };
  const line = { id: "rice", price: "25", costPrice: "12", quantity: "0.5" };
  const fiat = { ...scope, currency: "GHS", paid_at: paidAt };
  const card = {
    ...fiat,
    reference: "card",
    paymentMethod: "card",
    amount: "5000",
    feeMinor: "100",
    providerTx: "ps-1",
  };
  const link = {
    ...scope,
    amount: "12500000",
    asset: "USDC",
    decimals: 7,
    receiver,
  };
  return {
    version: 1,
    environment: "test",
    documents: {
      "merchantProfiles/demo-owner": {
        name: "Demo",
        verifiedAt: time,
        kyc: {
          session: "demo-session",
          workflow: "demo-workflow",
          observedAt: time,
          decision: "approved",
        },
      },
      "merchantProfiles/demo-person": { name: "Personal", verifiedAt: time },
      "merchantSignIns/demo-alias": { owner, verifiedAt: time },
      "companyOwnership/demo-shop": {
        owner,
        instance: "signup:demo",
        verifiedAt: time,
      },
      "brands/demo-shop": {
        name: "Demo Shop",
        registrationId: "signup:demo",
        inventory: {
          items: [
            {
              id: "rice",
              name: "Rice",
              sku: "R1",
              quantity: "3.25",
              price: "25",
              costPrice: "12",
              halfPrice: "25",
              quarterPrice: "25",
            },
          ],
        },
      },
      "companyAddresses/main": {
        ...company,
        address: "Accra",
        type: "physical",
        isPrimary: true,
      },
      "stellarTestnetMerchantWallets/demo-owner:demo-shop": {
        ...company,
        receiver,
        ready: true,
        custodyRef: "fixture:wallet-1",
      },
      "companyInvoices/cash": {
        ...fiat,
        reference: "cash",
        paymentMethod: "cash",
        amount: "12.50",
        selectedItems: [line],
      },
      "companyInvoices/manual": {
        ...fiat,
        reference: "manual",
        paymentMethod: "mobile_money",
        skip_payment: true,
        amount: "25",
        selectedItems: [{ ...line, quantity: "1" }],
      },
      "companyInvoices/card": card,
      "paystackAttempts/card": {
        ...scope,
        amount: "5000",
        currency: "GHS",
        method: "card",
        status: "paid",
      },
      "paystackAttempts/pending": {
        ...scope,
        amount: "800",
        currency: "GHS",
        method: "mobile_money",
        status: "pending",
      },
      "mobileMoneyInvoices/person": {
        ...card,
        ...personal,
        reference: "personal",
        providerTx: "ps-2",
        amount: "725",
        feeMinor: "25",
      },
      "stellarPaymentLinks/stellar-1": {
        ...link,
        status: "paid",
        paidAt,
        transactionHash: "mint-1",
        memo: "sale-1",
      },
      "cryptoInvoices/mirror": {
        ...company,
        paymentLinkId: "stellar-1",
        amount: link.amount,
        receiver,
        status: "paid",
      },
      "cctpTestnet/stellar-1": {
        ...company,
        receiver,
        amount: link.amount,
        state: "settled",
        hash: "burn-1",
        mint: "mint-1",
        created: time,
      },
      "stellarPaymentLinks/stellar-2": { ...link, status: "unpaid" },
      "cctpTestnet/stellar-2": {
        ...company,
        receiver,
        amount: link.amount,
        state: "confirming",
        startBlock: 80,
        cursor: 95,
        attempt: "try-1",
        payer: "demo-payer",
        created: time,
      },
      "thirdwebPaymentLinks/base-1": {
        ...scope,
        receiver: owner,
        amount: "2000000",
        asset: "USDC",
        decimals: 6,
        chainId: 84532,
        status: "paid",
        paidAt,
        transactionHash: "evm-1",
      },
      "zyraTestnetInvoiceRegistry/registry-1": {
        ...company,
        paymentLinkId: "stellar-1",
        contract: "demo-contract",
        state: "paid",
        registrationTx: "registration",
        paidTx: "recorded",
      },
      "merchantReports/demo-owner:demo-shop/days/2026-01-02": {
        ...company,
        closedAt: "2026-01-02T23:00:00Z",
        references: ["cash", "manual", "card", "stellar-1", "base-1"],
        gross: { GHS: "8750", USDC_STELLAR: "12500000", USDC_BASE: "2000000" },
      },
    },
  };
}
