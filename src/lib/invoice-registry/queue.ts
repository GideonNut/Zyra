import { createHmac } from "node:crypto";
import type {
  DocumentReference,
  DocumentData,
  SetOptions,
} from "firebase-admin/firestore";
import { paymentStore, JobTransaction } from "../../db/payment-jobs";
import type {
  StellarPaymentLink,
  ThirdwebPaymentLink,
} from "../payment-link-storage";
import { getStellarNetwork } from "../stellar";

export const contractId =
  "CAHQIS32RZYQI7ILN5QVPQSQKOQVWSJCLC53CGV7BNHMRMPEZRXNCOA5";
export function enabled() {
  return (
    getStellarNetwork() === "testnet" &&
    !!process.env.ZYRA_TESTNET_REGISTRY_SECRET &&
    !!process.env.ZYRA_TESTNET_REGISTRY_HMAC
  );
}

export type Terms = {
  provider: string;
  reference: string;
  merchant: string;
  currency: string;
  amount: string;
};

export function cryptoTerms(
  link: StellarPaymentLink | ThirdwebPaymentLink,
): Terms {
  const token = link.destinationToken;
  return {
    provider:
      "paymentProvider" in link
        ? "evm:" + token.chainId
        : "stellar:" + getStellarNetwork(),
    reference: link.id,
    merchant: link.receiver,
    currency: [token.symbol, token.address ?? "native", token.decimals].join(
      ":",
    ),
    amount: link.amount,
  };
}

export function digest(...fields: string[]) {
  const key = process.env.ZYRA_TESTNET_REGISTRY_HMAC;
  if (!key || !/^[0-9a-f]{64}$/.test(key))
    throw new Error("Invalid registry commitment key");
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(JSON.stringify([contractId, "v1", ...fields]))
    .digest("hex");
}

export const queue = () =>
  paymentStore().collection("zyraTestnetInvoiceRegistry");
export const registryId = (reference: string) => digest("invoice", reference);
export const commitment = (t: Terms) =>
  digest("terms", t.provider, t.reference, t.merchant, t.currency, t.amount);

// Enqueue with the invoice write. Do not put customer details or raw references in the queue.
type Writer = {
  set(ref: DocumentReference, data: DocumentData, options: SetOptions): unknown;
};

export function stage(
  writer: Writer | JobTransaction,
  terms: Terms,
  verifiedPayment?: string,
) {
  if (!enabled()) return;
  const id = registryId(terms.reference);
  const termsHash = commitment(terms);
  const payment = verifiedPayment
    ? digest("payment", terms.provider, verifiedPayment)
    : "";
  const mac = digest("job", id, termsHash, payment);
  if (!(writer instanceof JobTransaction))
    throw Error("Use the PostgreSQL outbox");
  writer.set(
    queue().doc(id),
    {
      state: "pending",
      termsHash,
      mac,
      ...(payment ? { payment } : {}),
      due: Date.now(),
      attempts: 0,
    },
    { merge: true },
  );
}
