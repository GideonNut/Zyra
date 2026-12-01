import { NextRequest, NextResponse } from "next/server";
import { base } from "thirdweb/chains";
import { eth_getTransactionReceipt, getRpcClient } from "thirdweb/rpc";
import { client } from "@/lib/constants";
import {
  getThirdwebPaymentLink,
  markThirdwebPaymentLinkPaid,
} from "@/lib/payment-link-storage";

const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function isValidTransactionHash(value: unknown): value is `0x${string}` {
  return typeof value === "string" && /^0x[a-fA-F0-9]{64}$/.test(value);
}

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }

  try {
    const link = await getThirdwebPaymentLink(id);
    if (!link) {
      return NextResponse.json({ error: "Payment link not found" }, { status: 404 });
    }

    return NextResponse.json({
      paid: link.status === "paid",
      transactionHash: link.transactionHash,
    });
  } catch (error) {
    console.error("Error reading Thirdweb payment status:", error);
    return NextResponse.json({ error: "Failed to read payment status" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, transactionHash } = body as {
      id?: string;
      transactionHash?: unknown;
    };

    if (!id || !isValidTransactionHash(transactionHash)) {
      return NextResponse.json(
        { error: "id and a valid transactionHash are required" },
        { status: 400 }
      );
    }

    const link = await getThirdwebPaymentLink(id);
    if (!link) {
      return NextResponse.json({ error: "Payment link not found" }, { status: 404 });
    }

    if (link.status === "paid") {
      return NextResponse.json({
        paid: true,
        transactionHash: link.transactionHash,
      });
    }

    const rpc = getRpcClient({ client, chain: base });
    const receipt = await eth_getTransactionReceipt(rpc, { hash: transactionHash });
    if (receipt.status !== "success") {
      return NextResponse.json({ error: "Transaction did not succeed" }, { status: 400 });
    }

    const expectedRecipient = `0x${link.receiver.slice(2).toLowerCase().padStart(64, "0")}`;
    const receivedAmount = receipt.logs.reduce((total, log) => {
      if (
        log.address.toLowerCase() !== link.destinationToken.address.toLowerCase() ||
        log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC ||
        log.topics[2]?.toLowerCase() !== expectedRecipient
      ) {
        return total;
      }

      return total + BigInt(log.data);
    }, BigInt(0));

    if (receivedAmount < BigInt(link.amountAtomic)) {
      return NextResponse.json(
        { error: "Transaction does not contain the required USDC payment to this invoice" },
        { status: 400 }
      );
    }

    await markThirdwebPaymentLinkPaid(id, transactionHash);
    return NextResponse.json({ paid: true, transactionHash });
  } catch (error) {
    console.error("Error verifying Thirdweb payment:", error);
    return NextResponse.json({ error: "Failed to verify payment" }, { status: 500 });
  }
}
