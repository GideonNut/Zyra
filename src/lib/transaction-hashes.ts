import crypto from "crypto";

export const generateReferenceHash = (
  paymentReference: string,
  amount: string,
  customerName: string,
  timestamp: number
): string => {
  const data = `${paymentReference}:${amount}:${customerName}:${timestamp}`;
  return crypto.createHash("sha256").update(data).digest("hex");
};

export const generateCryptoReferenceHash = (
  transactionHash: string,
  receiver: string,
  amount: string,
  token: string,
  timestamp: number
): string => {
  const data = `${transactionHash}:${receiver}:${amount}:${token}:${timestamp}`;
  return crypto.createHash("sha256").update(data).digest("hex");
};
