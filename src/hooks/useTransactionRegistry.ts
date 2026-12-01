import { useCallback, useState } from "react";
import { TransactionStatus } from "@/lib/transaction-status";

export const useTransactionRegistry = () => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTransaction = useCallback(async (transactionId: string) => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await fetch(`/api/transaction-registry?id=${encodeURIComponent(transactionId)}`);
      if (!res.ok) {
        throw new Error("Failed to fetch transaction");
      }
      return await res.json();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Failed to fetch transaction";
      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchMerchantTransactions = useCallback(async (merchantAddress: string) => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await fetch(
        `/api/transaction-registry?merchant=${encodeURIComponent(merchantAddress)}`
      );
      if (!res.ok) {
        throw new Error("Failed to fetch merchant transactions");
      }
      const data = await res.json();
      return data.transactions;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Failed to fetch merchant transactions";
      setError(errorMessage);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, []);

  return {
    fetchTransaction,
    fetchMerchantTransactions,
    isLoading,
    error,
    TransactionStatus,
  };
};
