"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  ConnectButton,
  useActiveAccount,
  useActiveWallet,
} from "thirdweb/react";
import { prepareTransaction, sendTransaction } from "thirdweb";
import { baseSepolia } from "thirdweb/chains";
import { client } from "@/lib/constants";
import { CctpCheckout } from "@/components/cctp-checkout";
import { InvoiceProof } from "@/components/invoice-proof";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { decimal } from "@/lib/merchant/report";

type Order = {
  business: string;
  title: string;
  amount: string;
  asset: string;
  decimals: number;
  receiver?: string;
  paid: boolean;
  available: boolean;
  started: boolean;
  confirming?: boolean;
  method: string;
};
async function post(path: string, data: object) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw Error();
  return response.json();
}
export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <Checkout key={id} id={id} />;
}
function Checkout({ id }: { id: string }) {
  const account = useActiveAccount(),
    wallet = useActiveWallet();
  const [order, setOrder] = useState<Order>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [hash, setHash] = useState("");
  const path = "/api/checkout/" + encodeURIComponent(id);
  const key = "zyra:payment:" + id;
  useEffect(() => {
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const saved = hash || localStorage.getItem(key);
        if (saved && !hash) setHash(saved);
        const reference = new URLSearchParams(location.search).get("reference");
        if (
          reference &&
          id.startsWith("zyra_") &&
          reference === id.replace("_", "-")
        )
          await post("/api/paystack/verify", { reference }).catch(() => null);
        if (saved && id.startsWith("tw_")) {
          const check = await post(path, {
            action: "verify",
            hash: saved,
          }).catch(() => null);
          if (check?.reverted) {
            localStorage.removeItem(key);
            setHash("");
            setError("The transfer reverted. You can try again.");
          }
        }
        const res = await fetch(path, { cache: "no-store" });
        if (stopped) return;
        if (res.status === 404) {
          setError("This invoice is unavailable.");
          return;
        }
        if (!res.ok) throw Error();
        const data: Order = await res.json();
        if (stopped) return;
        setOrder(data);
        if (data.paid) {
          localStorage.removeItem(key);
          setError("");
          return;
        }
      } catch {
        if (!stopped) setError("Could not refresh payment status. Retrying…");
      }
      if (!stopped) timer = setTimeout(poll, 10000);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [hash, id, path, key]);
  async function pay(email?: string) {
    if (busy || hash) return;
    setBusy(true);
    setError("");
    try {
      if (email) {
        const { url } = await post("/api/paystack/initialize", { id, email });
        location.assign(url);
        return;
      }
      if (!wallet || !account) return;
      await wallet.switchChain(baseSepolia);
      const quote = await post(path, { action: "start" });
      if (
        !quote.transfer ||
        quote.receiver !== order?.receiver ||
        quote.amount !== order?.amount
      )
        throw Error();
      const { transactionHash } = await sendTransaction({
        account,
        transaction: prepareTransaction({
          client,
          chain: baseSepolia,
          to: quote.transfer.token,
          data: quote.transfer.data,
        }),
      });
      setHash(transactionHash);
      localStorage.setItem(key, transactionHash);
    } catch {
      setError(
        "Payment could not be started. Check your details and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-lg p-5 pt-12">
      <p className="mb-6 font-bold tracking-tight">ZYRA · Test checkout</p>
      <section className="space-y-5 rounded-2xl border p-6">
        {order ? (
          <>
            <header>
              <p className="text-sm text-muted-foreground">{order.business}</p>
              <h1 className="text-xl font-semibold">{order.title}</h1>
            </header>
            <p className="text-3xl font-semibold">
              {order.asset === "GHS" ? "GH₵" : "USDC "}
              {decimal(order.amount, order.decimals)}
            </p>
            {order.paid ? (
              <p role="status">Payment received</p>
            ) : order.confirming ? (
              <p>Waiting for Base Sepolia confirmation. Do not pay again.</p>
            ) : !order.available ? (
              <p>Online payments are paused for this business.</p>
            ) : order.asset === "GHS" ? (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void pay(String(new FormData(e.currentTarget).get("email")));
                }}
              >
                <label>
                  Email for receipt
                  <Input
                    type="email"
                    required
                    name="email"
                    autoComplete="email"
                  />
                </label>
                <Button disabled={busy}>
                  Pay by {order.method === "card" ? "card" : "mobile money"}
                </Button>
              </form>
            ) : order.asset === "USDC-Stellar" && order.receiver ? (
              <CctpCheckout
                id={id}
                amount={order.amount}
                receiver={order.receiver}
              />
            ) : hash ? (
              <p className="break-all">
                Confirming on Base Sepolia. Do not pay again.{" "}
                <a
                  className="underline"
                  href={"https://sepolia.basescan.org/tx/" + hash}
                >
                  View transaction
                </a>
              </p>
            ) : (
              <>
                <ConnectButton client={client} chain={baseSepolia} />
                <Button disabled={busy || !account} onClick={() => pay()}>
                  Pay test USDC on Base Sepolia
                </Button>
              </>
            )}
            {order.started && <InvoiceProof reference={id} paid={order.paid} />}
          </>
        ) : (
          !error && <p>Opening invoice…</p>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
