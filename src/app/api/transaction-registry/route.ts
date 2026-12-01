import { NextRequest, NextResponse } from "next/server";
import { getMerchantTransactions, getTransaction } from "@/lib/transaction-registry";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const transactionId = searchParams.get("id");
    const merchantAddress = searchParams.get("merchant");

    if (transactionId) {
      const tx = await getTransaction(transactionId);
      if (!tx) {
        return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
      }
      return NextResponse.json(tx);
    }

    if (merchantAddress) {
      const txs = await getMerchantTransactions(merchantAddress);
      return NextResponse.json({ transactions: txs });
    }

    return NextResponse.json(
      { error: "Please provide either id or merchant parameter" },
      { status: 400 }
    );
  } catch (error) {
    console.error("Error fetching transaction data:", error);
    return NextResponse.json(
      { error: "Failed to fetch transaction data" },
      { status: 500 }
    );
  }
}
