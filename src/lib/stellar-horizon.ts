import { Horizon } from "@stellar/stellar-sdk";
import { getHorizonUrl, getStellarAsset, StellarAssetCode, STELLAR_DECIMALS } from "./stellar";

type HorizonPayment = {
  type: string;
  to?: string;
  from?: string;
  amount?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
};

function server() {
  return new Horizon.Server(getHorizonUrl());
}

function amountMatches(received: string, expectedStroops: string): boolean {
  if (!/^\d+(\.\d{1,7})?$/.test(received) || !/^[1-9]\d*$/.test(expectedStroops)) return false;
  const [whole, fraction = ""] = received.split(".");
  return BigInt(whole + fraction.padEnd(STELLAR_DECIMALS, "0")) === BigInt(expectedStroops);
}

function assetMatches(payment: HorizonPayment, asset: StellarAssetCode): boolean {
  const expected = getStellarAsset(asset);
  if (asset === "XLM") {
    return payment.asset_type === "native";
  }
  return (
    payment.asset_code === expected.code &&
    payment.asset_issuer === expected.issuer
  );
}

export async function findMatchingStellarPayment(params: {
  destination: string;
  memo: string;
  amountStroops: string;
  asset: StellarAssetCode;
}): Promise<{ hash: string; from: string; amount: string } | null> {
  const horizon = server();
  const page = await horizon
    .transactions()
    .forAccount(params.destination)
    .order("desc")
    .limit(50)
    .call();

  for (const tx of page.records) {
    if (tx.memo_type !== "text" || tx.memo !== params.memo) continue;
    if (tx.successful === false) continue;

    const ops = await horizon.operations().forTransaction(tx.hash).call();
    for (const op of ops.records) {
      const payment = op as HorizonPayment;
      if (payment.type !== "payment") continue;
      if (payment.to !== params.destination) continue;
      if (!assetMatches(payment, params.asset)) continue;
      if (!payment.amount || !amountMatches(payment.amount, params.amountStroops)) continue;
      return {
        hash: tx.hash,
        from: payment.from || "",
        amount: payment.amount,
      };
    }
  }

  return null;
}
