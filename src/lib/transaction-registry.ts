import {
  Asset,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { getFirestoreInstance, COLLECTIONS } from "./firestore";
import {
  explorerTxUrl,
  getHorizonUrl,
  getNetworkPassphrase,
  getStellarNetwork,
  hashToMemoBuffer,
  isStellarPublicKey,
  memoFromReference,
} from "./stellar";
import { TransactionStatus } from "./transaction-status";

export { TransactionStatus };

export interface RegistryTransaction {
  id: string;
  merchant: string;
  payer: string;
  amount: string;
  token: string;
  referenceHash: string;
  paymentReference?: string;
  paymentMethod?: string;
  customerName?: string;
  description?: string;
  timestamp: number;
  status: TransactionStatus;
  stellarTxHash?: string;
  explorerUrl?: string;
  network: string;
}

function horizonServer() {
  return new Horizon.Server(getHorizonUrl());
}

function networkPassphrase(): string {
  const network = getStellarNetwork();
  return network === "public" ? Networks.PUBLIC : Networks.TESTNET;
}

async function persistRecord(record: RegistryTransaction): Promise<void> {
  const db = getFirestoreInstance();
  await db.collection(COLLECTIONS.STELLAR_REGISTRY).doc(record.id).set(record, { merge: true });
}

async function submitOnChain(record: RegistryTransaction): Promise<string | undefined> {
  const secret = process.env.STELLAR_RECORDER_SECRET;
  if (!secret) {
    console.warn("STELLAR_RECORDER_SECRET is not set; storing registry entry off-chain only");
    return undefined;
  }

  const source = Keypair.fromSecret(secret);
  const server = horizonServer();
  const account = await server.loadAccount(source.publicKey());
  const fee = await server.fetchBaseFee();

  const memoHash = hashToMemoBuffer(record.referenceHash);
  const dataName = `zyra:${record.id}`.slice(0, 64);
  const dataValue = Buffer.from(record.referenceHash.replace(/^0x/, "").slice(0, 64), "utf8").subarray(0, 64);

  const builder = new TransactionBuilder(account, {
    fee: fee.toString(),
    networkPassphrase: getNetworkPassphrase() || networkPassphrase(),
  })
    .addMemo(Memo.hash(memoHash))
    .addOperation(
      Operation.manageData({
        name: dataName,
        value: dataValue,
      })
    );

  if (isStellarPublicKey(record.merchant) && record.merchant !== source.publicKey()) {
    builder.addOperation(
      Operation.payment({
        destination: record.merchant,
        asset: Asset.native(),
        amount: "0.0000001",
      })
    );
  }

  const transaction = builder.setTimeout(60).build();
  transaction.sign(source);
  const result = await server.submitTransaction(transaction);
  return result.hash;
}

export const recordTransaction = async (
  _account: unknown,
  merchant: string,
  payer: string,
  amount: bigint,
  token: string,
  referenceHash: string,
  extra?: Partial<RegistryTransaction>
): Promise<string> => {
  const id = extra?.id ?? `reg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const record: RegistryTransaction = {
    id,
    merchant,
    payer,
    amount: amount.toString(),
    token,
    referenceHash,
    paymentReference: extra?.paymentReference,
    paymentMethod: extra?.paymentMethod,
    customerName: extra?.customerName,
    description: extra?.description,
    timestamp: Math.floor(Date.now() / 1000),
    status: TransactionStatus.Recorded,
    network: getStellarNetwork(),
  };

  try {
    const hash = await submitOnChain(record);
    record.stellarTxHash = hash;
    record.explorerUrl = hash ? explorerTxUrl(hash) : undefined;
  } catch (error) {
    console.error("Stellar registry submit failed; keeping Firestore record:", error);
  }

  await persistRecord(record);
  return record.stellarTxHash || record.id;
};

export const updateTransactionStatus = async (
  _account: unknown,
  transactionId: bigint | string,
  status: TransactionStatus
): Promise<{ transactionHash: string }> => {
  const id = transactionId.toString();
  const db = getFirestoreInstance();
  const ref = db.collection(COLLECTIONS.STELLAR_REGISTRY).doc(id);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new Error("Registry transaction not found");
  }
  await ref.update({ status });
  const data = snap.data() as RegistryTransaction;
  return { transactionHash: data.stellarTxHash || id };
};

export const getTransaction = async (transactionId: bigint | string): Promise<RegistryTransaction | null> => {
  const db = getFirestoreInstance();
  const snap = await db.collection(COLLECTIONS.STELLAR_REGISTRY).doc(transactionId.toString()).get();
  if (!snap.exists) return null;
  return snap.data() as RegistryTransaction;
};

export const getMerchantTransactions = async (merchantAddress: string): Promise<RegistryTransaction[]> => {
  const db = getFirestoreInstance();
  const snapshot = await db
    .collection(COLLECTIONS.STELLAR_REGISTRY)
    .where("merchant", "==", merchantAddress)
    .get();
  return snapshot.docs
    .map((doc) => doc.data() as RegistryTransaction)
    .sort((a, b) => b.timestamp - a.timestamp);
};

export { memoFromReference };
