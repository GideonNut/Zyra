"use client";
import { PaymentCheck, Loading } from "@/design-system/feedback";
import {
  CreditCard,
  LockKeyhole,
  Smartphone,
  Wallet,
  ArrowUpRight,
} from "@/design-system/icons";
import { money } from "@/lib/merchant/analytics";
import { BrandLine, Profile } from "@/components/workspace";
import { useEffect, useRef, useState } from "react";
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
import { loadPaystack, openPaystack } from "@/lib/paystack-popup";

type Order = {
  note?: string;
  accent?: string;
  business: string;
  title: string;
  dueDate?: string;
  discountMinor?: string;
  taxMinor?: string;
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
function OrderTitle({title}: {title:string}) {
  const [expanded,setExpanded] = useState(false);
  const [clipped,setClipped] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    const node=ref.current;
    if(!node || expanded) return;
    const measure=()=>setClipped(node.scrollHeight > node.clientHeight + 1);
    const observer=new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return ()=>observer.disconnect();
  },[title,expanded]);
  return <div className="order-title">
    <p ref={ref} id="order-title" data-expanded={expanded}>{title}</p>
    {(clipped || expanded) && <button type="button" aria-controls="order-title" aria-expanded={expanded}
      onClick={()=>setExpanded(!expanded)}>{expanded?"Show less":"Show more"}</button>}
  </div>;
}

function Checkout({ id }: { id: string }) {
  const account = useActiveAccount(),
    wallet = useActiveWallet();
  const [order, setOrder] = useState<Order>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [hash, setHash] = useState("");
  const [verifying, setVerifying] = useState(false);
  const path = "/api/checkout/" + encodeURIComponent(id);
  const key = "zyra:payment:" + id;
  useEffect(() => {
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const saved = hash || localStorage.getItem(key);
        if (saved && !hash) setHash(saved);
        const reference = verifying
          ? id.replace("_", "-")
          : new URLSearchParams(location.search).get("reference");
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
        setError((current) =>
          current.startsWith("Could not refresh") ? "" : current,
        );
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
  }, [hash, id, path, key, verifying]);
  async function pay(email?: string) {
    if (busy || hash || verifying) return;
    setBusy(true);
    setError("");
    try {
      if (email) {
        const popup = await loadPaystack();
        const { accessCode } = await post("/api/paystack/initialize", {
          id,
          email,
        });
        if (await openPaystack(popup, accessCode)) setVerifying(true);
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
    <main className="work work-checkout">
      <BrandLine label="Test checkout" />
      <section
        className="work-card space-y-5 customer-checkout"
        data-accent={order?.accent || "blue"}
        data-paid={order?.paid}
      >
        {order ? (
          <>
            <header className="work-identity"><Profile name={order.business} /><h1>{order.business}</h1></header>
            <div className="work-bill">
              <span>{order.paid ? "Amount paid" : "Invoice total"}</span>
              <p>{money(BigInt(order.amount), order.asset)}</p>
            </div>
            <OrderTitle title={order.title}/>
            <div className="receipt-details">
              {(order.discountMinor||order.taxMinor)&&<div><span>Subtotal</span><strong>{money(BigInt(order.amount)+BigInt(order.discountMinor||0)-BigInt(order.taxMinor||0),order.asset)}</strong></div>}
              {order.discountMinor&&<div><span>Discount</span><strong>−{money(BigInt(order.discountMinor),order.asset)}</strong></div>}
              {order.taxMinor&&<div><span>Tax</span><strong>{money(BigInt(order.taxMinor),order.asset)}</strong></div>}
              <div>
                <span>Payment method</span>
                <strong>
                  {order.asset !== "GHS" ? (
                    <>
                      <Wallet />
                      USDC
                    </>
                  ) : order.method === "card" ? (
                    <>
                      <CreditCard />
                      Card
                    </>
                  ) : (
                    <>
                      <Smartphone />
                      Mobile money
                    </>
                  )}
                </strong>
              </div>
              {order.asset !== "GHS" && (
                <div>
                  <span>Merchant receives on</span>
                  <strong>
                    {order.asset === "USDC-Stellar"
                      ? "Stellar testnet"
                      : "Base Sepolia"}
                  </strong>
                </div>
              )}
              {order.dueDate && !order.paid && <div><span>Payment due</span><strong>{order.dueDate}</strong></div>}
              <div>
                <span>Invoice reference</span>
                <strong title={id}>{id.slice(-10)}</strong>
              </div>
            </div>
            {order.paid ? (
              <>
                <p role="status" className="flex items-center gap-2">
                  <PaymentCheck />
                  Payment received
                </p>
                {order.note && <p className="text-center">{order.note}</p>}
                <Button
                  variant="outline"
                  className="print-receipt"
                  onClick={() => window.print()}
                >
                  Print receipt
                </Button>
              </>
            ) : verifying ? (
              <p role="status">
                Confirming your payment with Paystack. Please don’t pay again.
              </p>
            ) : order.confirming ? (
              <p>Waiting for Base Sepolia confirmation. Do not pay again.</p>
            ) : !order.available ? (
              <p role="status">
                Online payments are paused for this business. Contact the
                merchant for help.
              </p>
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
                    placeholder="you@example.com"
                    autoComplete="email"
                  />
                </label>
                <Button disabled={busy}>
                  <LockKeyhole size={17} />
                  {busy
                    ? "Opening Paystack…"
                    : "Pay " + money(BigInt(order.amount), order.asset)}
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
                  className="zy-button"
                  data-kind="secondary"
                  href={"https://sepolia.basescan.org/tx/" + hash}
                >
                  View transaction <ArrowUpRight size={15} />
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
            {!order.paid && order.available && (
              <p className="sub text-center">
                {order.asset === "GHS"
                  ? "Use test payment details only."
                  : "Use test funds only"}
              </p>
            )}
            {order.started && <InvoiceProof reference={id} paid={order.paid} />}
          </>
        ) : (
          !error && <Loading>Opening invoice…</Loading>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
