import { recordTransaction } from "./transaction-registry";
import { TransactionStatus } from "./transaction-status";

export { TransactionStatus };
export { generateReferenceHash, generateCryptoReferenceHash } from "./transaction-hashes";

export interface TransactionRecordData {
  merchant: string;
  payer: string;
  amount: bigint;
  token: string;
  referenceHash: string;
  paymentMethod: "mobile_money" | "card" | "crypto";
  paymentReference: string;
  customerName: string;
  description?: string;
}

export const recordTransactionToRegistry = async (
  data: TransactionRecordData
): Promise<{ success: boolean; hash?: string; error?: string }> => {
  try {
    const hash = await recordTransaction(
      null,
      data.merchant,
      data.payer,
      data.amount,
      data.token,
      data.referenceHash,
      {
        paymentMethod: data.paymentMethod,
        paymentReference: data.paymentReference,
        customerName: data.customerName,
        description: data.description,
      }
    );

    return { success: true, hash };
  } catch (error) {
    console.error("Error recording transaction:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
};

export interface TransactionStatusUpdateData {
  transactionId: bigint;
  status: TransactionStatus;
  paymentReference: string;
}

export const updateTransactionStatusRegistry = async (
  data: TransactionStatusUpdateData
): Promise<{ success: boolean; hash?: string; error?: string }> => {
  try {
    const { updateTransactionStatus } = await import("./transaction-registry");
    const result = await updateTransactionStatus(null, data.transactionId, data.status);
    return { success: true, hash: result.transactionHash };
  } catch (error) {
    console.error("Error updating transaction status:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
};
