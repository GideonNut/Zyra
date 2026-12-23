"use client";

import Image from "next/image";

import { InvoiceProof } from "@/components/invoice-proof";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { CctpCheckout } from "@/components/cctp-checkout";
import { getUsdcIssuer } from "@/lib/stellar";
import { CheckoutWidget } from "thirdweb/react";
import { client } from "@/lib/constants";
import { getThirdwebNetwork } from "@/lib/thirdweb-payment-options";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Copy, Mail, Phone, Check } from "@/design-system/icons";
import { Spinner } from "@/components/ui/spinner";
import { STELLAR_DECIMALS, explorerAccountUrl, explorerTxUrl } from "@/lib/stellar";

interface InvoiceBreakdown {
  baseAmountWei: string;
  feeAmountWei: string;
  feePercentage?: number;
}

interface PaymentLinkDetails {
  id: string;
  paymentProvider?: "thirdweb";
  title: string;
  description?: string;
  link: string;
  stellarPayUri?: string;
  receiver: string;
  amount: string;
  checkoutAmount?: string;
  memo?: string;
  asset?: string;
  companySlug?: string | null;
  status?: "paid" | "unpaid";
  stellarTxHash?: string;
  networkName?: string;
  networkExplorerUrl?: string;
  destinationToken: {
    chainId: number;
    address?: string;
    symbol: string;
    decimals: number;
    name: string;
    priceUsd?: number;
  };
  createdAt: string;
  invoiceBreakdown?: InvoiceBreakdown;
}

function formatAmount(amount: string, decimals: number = STELLAR_DECIMALS) {
  if (!decimals) return amount;
  const value = String(amount).padStart(decimals + 1, "0");
  const fraction = value.slice(-decimals).replace(/0+$/, "");
  return value.slice(0, -decimals) + (fraction ? "." + fraction : "");
}

export default function InvoicePage() {
  const params = useParams();
  const id = params.id as string;

  const [paymentLink, setPaymentLink] = useState<PaymentLinkDetails | null>(null);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [paused, setPaused] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tokenPrice, setTokenPrice] = useState<number | undefined>(undefined);
  const [cctpPending, setCctpPending] = useState(false);
  const [paid, setPaid] = useState(false);
  const [stellarTxHash, setStellarTxHash] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [showThirdwebCheckout, setShowThirdwebCheckout] = useState(false);

  useEffect(() => {
    const fetchPaymentLink = async () => {
      try {
        const response = await fetch(`/api/payment-link/${id}`);
        if (!response.ok) {
          if (response.status === 403) {
            const summary = await response.json();
            if (summary.paused) setPaused(formatAmount(summary.amount, summary.decimals) + " " + summary.currency);
            setError("Online payments are paused for this invoice.");
          } else if (response.status === 404) {
            setError("Invoice not found");
          } else {
            setError("Failed to load invoice");
          }
          return;
        }

        const data = await response.json();
        setPaymentLink(data.data);
        if (data.data?.status === "paid") {
          setPaid(true);
          setStellarTxHash(data.data.stellarTxHash || data.data.transactionHash || null);
        }

        const symbol = data.data?.destinationToken?.symbol;
        if (symbol === "USDC") {
          setTokenPrice(1);
        } else if (symbol === "XLM") {
          try {
            const priceRes = await fetch(
              "https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd"
            );
            if (priceRes.ok) {
              const priceJson = await priceRes.json();
              if (priceJson?.stellar?.usd) setTokenPrice(priceJson.stellar.usd);
            }
          } catch (err) {
            console.warn("Failed to fetch XLM price:", err);
          }
        }

        const qrSource = data.data?.paymentProvider === "thirdweb"
          ? null
          : data.data?.stellarPayUri || data.data?.link;
        if (qrSource) {
          const qrDataUrl = await QRCode.toDataURL(qrSource, {
            width: 180,
            margin: 0,
            color: {
              dark: "#000000",
              light: "#ffffff",
            },
          });
          setQrCodeDataUrl(qrDataUrl);
        }
      } catch (err) {
        console.error("Error fetching payment link:", err);
        setError("Failed to load invoice");
      } finally {
        setLoading(false);
      }
    };

    if (id) {
      fetchPaymentLink();
    }
  }, [id]);

  useEffect(() => {
    if (!id || paid || !paymentLink) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const isThirdwebLink = paymentLink?.paymentProvider === "thirdweb";
        const res = isThirdwebLink
          ? await fetch(`/api/thirdweb/verify-payment?id=${encodeURIComponent(id)}`)
          : await fetch("/api/stellar/verify-payment", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id }),
            });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data.paid) {
          setPaid(true);
          setStellarTxHash(data.stellarTxHash || data.transactionHash || null);
        }
      } catch (err) {
        console.warn("Invoice payment status poll failed:", err);
      }
    };

    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [id, paid, paymentLink]);

  const handleThirdwebSuccess = async (statuses: Array<{
    status: string;
    destinationChainId?: number;
    transactions?: Array<{ chainId: number; transactionHash: string }>;
  }>) => {
    if (!paymentLink) return;
    const destinationChainId = paymentLink.destinationToken.chainId;
    const completed = statuses.find(
      (status) => status.status === "COMPLETED" && status.destinationChainId === destinationChainId
    );
    const transaction = completed?.transactions?.find((item) => item.chainId === destinationChainId);
    if (!transaction) {
      setPaymentError(`Thirdweb completed checkout but did not return a ${paymentLink.networkName || "destination"} transaction hash.`);
      return;
    }

    try {
      const response = await fetch("/api/thirdweb/verify-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: paymentLink.id, transactionHash: transaction.transactionHash }),
      });
      const result = await response.json();
      if (!response.ok || !result.paid) {
        throw new Error(result.error || `Unable to verify the ${paymentLink.destinationToken.symbol} payment`);
      }

      setPaid(true);
      setStellarTxHash(result.transactionHash || transaction.transactionHash);
      setPaymentError(null);
    } catch (error) {
      console.error("Failed to verify Thirdweb checkout:", error);
      setPaymentError(error instanceof Error ? error.message : "Unable to verify payment");
    }
  };



  const formatUsdAmount = (amount: string, decimals: number = STELLAR_DECIMALS, priceUsd?: number) => {
    if (!priceUsd) return null;
    const tokenAmount = Number(amount) / Math.pow(10, decimals);
    const usdAmount = tokenAmount * priceUsd;
    return usdAmount.toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString();
  };

  const handleCopyLink = async () => {
    if (!paymentLink?.link) return;

    try {
      await navigator.clipboard.writeText(paymentLink.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy link:", err);
    }
  };

  const handleEmailForward = () => {
    if (!paymentLink) return;

    const subject = encodeURIComponent(`Invoice - ${paymentLink.title}`);
    const dec = paymentLink.destinationToken.decimals;
    const sym = paymentLink.destinationToken.symbol;
    const bd = paymentLink.invoiceBreakdown;
    const totalStr =
      formatUsdAmount(paymentLink.amount, dec, tokenPrice) ||
      `${formatAmount(paymentLink.amount, dec)} ${sym}`;

    let payLines: string;
    if (bd?.baseAmountWei && bd?.feeAmountWei) {
      const baseStr =
        formatUsdAmount(bd.baseAmountWei, dec, tokenPrice) ||
        `${formatAmount(bd.baseAmountWei, dec)} ${sym}`;
      const feeStr =
        formatUsdAmount(bd.feeAmountWei, dec, tokenPrice) ||
        `${formatAmount(bd.feeAmountWei, dec)} ${sym}`;
      payLines =
        `Amount to merchant: ${baseStr}\n` +
        `Zyra processing fee (${bd.feePercentage ?? 3}%): ${feeStr}\n` +
        `Total due (one payment): ${totalStr}\n\n` +
        `Pay now: ${paymentLink.link}`;
    } else {
      payLines = `Amount: ${totalStr}\n\nPay now: ${paymentLink.link}`;
    }

    const body = encodeURIComponent(
      `Please find the invoice details below:\n\n` +
        `Bill To: ${paymentLink.title}\n` +
        payLines +
        `\n\nIssue Date: ${formatDate(paymentLink.createdAt)}\n` +
        (paymentLink.description ? `Description: ${paymentLink.description}\n` : ""),
    );
    window.open(`mailto:?subject=${subject}&body=${body}`);
  };

  const handlePhoneForward = () => {
    if (!paymentLink) return;

    const dec = paymentLink.destinationToken.decimals;
    const sym = paymentLink.destinationToken.symbol;
    const totalStr =
      formatUsdAmount(paymentLink.amount, dec, tokenPrice) ||
      `${formatAmount(paymentLink.amount, dec)} ${sym}`;
    const note = paymentLink.invoiceBreakdown?.baseAmountWei ? " (includes Zyra fee) " : " ";
    const message = encodeURIComponent(`Invoice${note}for ${totalStr}. Pay: ${paymentLink.link}`);
    window.open(`sms:?body=${message}`);
  };

  const invoiceNetwork = paymentLink?.paymentProvider === "thirdweb"
    ? getThirdwebNetwork(paymentLink.destinationToken.chainId)
    : undefined;

  if (loading) {
    return (
      <div className="min-h-screen bg-background py-12 px-4">
        <div className="max-w-lg mx-auto">
          <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-foreground mb-2">Invoice</h1>
            <div className="w-12 h-1 bg-primary mx-auto rounded-full"></div>
          </div>

          <Card className="bg-card border-border shadow-xl">
            <CardContent className="p-6">
              <div className="space-y-6">
                  <div className="flex justify-center">
                  <div className="bg-gradient-to-br from-muted to-muted/80 p-8 rounded-2xl border-2 border-primary/30 shadow-2xl">
                    <div className="text-center mb-4">
                      <h3 className="text-sm font-bold text-primary uppercase tracking-wide">Loading Invoice</h3>
                    </div>
                    <div
                      className="bg-white p-4 rounded-xl mb-4 flex items-center justify-center"
                      style={{ width: 212, height: 212 }}
                    >
                      <Spinner size="lg" />
                    </div>
                    <div className="text-center">
                      <div className="h-4 w-24 bg-muted animate-pulse rounded mx-auto"></div>
                    </div>
                  </div>
                </div>

                <div className="text-center py-4 bg-muted rounded-lg border border-border">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                    Total Amount
                  </h3>
                  <div className="h-8 w-32 bg-background animate-pulse rounded mx-auto mb-2"></div>
                  <div className="w-16 h-1 bg-primary mx-auto rounded-full"></div>
                </div>

                <div className="bg-muted p-4 rounded-lg">
                  <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                    Loading Details
                  </h2>
                  <div className="space-y-2">
                    <div className="h-4 w-full bg-background animate-pulse rounded"></div>
                    <div className="h-4 w-3/4 bg-background animate-pulse rounded"></div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Bill To</h3>
                    <div className="h-4 w-20 bg-muted animate-pulse rounded"></div>
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Issue Date</h3>
                    <div className="h-4 w-16 bg-muted animate-pulse rounded"></div>
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-2">
                  <div className="h-10 w-full bg-muted animate-pulse rounded"></div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="h-10 w-full bg-muted animate-pulse rounded"></div>
                    <div className="h-10 w-full bg-muted animate-pulse rounded"></div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  if (error || !paymentLink) {
    return (
      <div className="min-h-screen bg-background py-12 px-4">
        <div className="max-w-lg mx-auto">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-foreground mb-2">{error || "Invoice not found"}</h1>
            {paused ? <>
              <p className="my-4 text-xl">{paused}</p>
              <p>Use this same link when the merchant is ready to receive payments.</p>
              <button className="mt-4 underline" onClick={() => location.reload()}>Refresh invoice</button>
            </> : <p className="text-muted-foreground">Please check the invoice link and try again</p>}
          </div>
        </div>
      </div>
    );
  }

  const dec = paymentLink.destinationToken.decimals;
  const sym = paymentLink.destinationToken.symbol;
  const bd = paymentLink.invoiceBreakdown;
  const hasBreakdown = Boolean(bd?.baseAmountWei && bd?.feeAmountWei);

  const merchantSubDisplay = hasBreakdown
    ? formatUsdAmount(bd!.baseAmountWei, dec, tokenPrice) || `${formatAmount(bd!.baseAmountWei, dec)} ${sym}`
    : null;
  const feeLineDisplay = hasBreakdown
    ? formatUsdAmount(bd!.feeAmountWei, dec, tokenPrice) || `${formatAmount(bd!.feeAmountWei, dec)} ${sym}`
    : null;
  const totalDisplay =
    formatUsdAmount(paymentLink.amount, dec, tokenPrice) ||
    `${formatAmount(paymentLink.amount, dec)} ${sym}`;

  return (
    <div className="min-h-screen bg-background py-12 px-4">
      <div className="max-w-lg mx-auto">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-foreground mb-2">Invoice</h1>
          <div className="w-12 h-1 bg-primary mx-auto rounded-full"></div>
        </div>

        <Card className="bg-card border-border shadow-xl">
          <CardContent className="p-6">
            <div className="space-y-6">
              {hasBreakdown && merchantSubDisplay && feeLineDisplay && (
                <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide text-center">
                    Payment summary
                  </h3>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">To merchant</span>
                    <span className="font-medium text-foreground">{merchantSubDisplay}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">
                      Zyra processing fee ({bd?.feePercentage ?? 3}%)
                    </span>
                    <span className="font-medium text-orange-500">{feeLineDisplay}</span>
                  </div>
                  <div className="border-t border-border pt-3 flex justify-between">
                    <span className="font-semibold">Total due (one payment)</span>
                    <span className="font-semibold text-lg">{totalDisplay}</span>
                  </div>
                  <p className="text-xs text-muted-foreground text-center leading-relaxed">
                    Scan the code below once — it covers the merchant amount and the processing fee together.
                  </p>
                </div>
              )}

              {!paid && process.env.NEXT_PUBLIC_CCTP_ENABLED === "true" &&
                !paymentLink.paymentProvider && paymentLink.asset === "USDC" &&
                paymentLink.destinationToken.address === getUsdcIssuer() &&
                /^[1-9]\d*0$/.test(paymentLink.amount) && (
                  <CctpCheckout key={paymentLink.id} id={paymentLink.id}
                    amount={paymentLink.amount} receiver={paymentLink.receiver} onPending={setCctpPending} />
                )}

              {paymentLink.paymentProvider === "thirdweb" ? (
                <div className="space-y-3">
                  {paid ? (
                    <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-center text-sm font-semibold text-emerald-600">
                      {paymentLink.destinationToken.symbol} received on {paymentLink.networkName || "selected network"}
                    </p>
                  ) : invoiceNetwork ? (
                    <>
                      {!showThirdwebCheckout && (
                        <Button
                          type="button"
                          onClick={() => setShowThirdwebCheckout(true)}
                          className="w-full"
                        >
                          Pay with crypto
                        </Button>
                      )}
                      {showThirdwebCheckout && (
                        <CheckoutWidget
                          client={client}
                          chain={invoiceNetwork.chain}
                          amount={paymentLink.checkoutAmount || formatAmount(paymentLink.amount, dec)}
                          seller={paymentLink.receiver as `0x${string}`}
                          tokenAddress={paymentLink.destinationToken.address as `0x${string}` | undefined}
                          paymentMethods={["crypto"]}
                          name={paymentLink.title}
                          description={paymentLink.description}
                          purchaseData={{
                            paymentLinkId: paymentLink.id,
                            companySlug: paymentLink.companySlug,
                          }}
                          onSuccess={({ statuses }) => void handleThirdwebSuccess(statuses)}
                          onError={(error) => setPaymentError(error.message)}
                          showThirdwebBranding
                        />
                      )}
                    </>
                  ) : (
                    <p role="alert" className="text-sm text-destructive">
                      This invoice uses an unsupported receiving network.
                    </p>
                  )}
                  {paymentError && (
                    <p role="alert" className="text-sm text-destructive">{paymentError}</p>
                  )}
                </div>
              ) : paid || cctpPending ? null : (
              <div className="flex justify-center">
                <div className="bg-gradient-to-br from-muted to-muted/80 p-8 rounded-2xl border-2 border-primary/30 shadow-2xl">
                  <div className="text-center mb-4">
                    <h3 className="text-sm font-bold text-primary uppercase tracking-wide">Scan to Pay</h3>
                  </div>
                  <div className="bg-white p-4 rounded-xl mb-4">
                    {qrCodeDataUrl && (
                      <Image unoptimized width={180} height={180}
                        src={qrCodeDataUrl}
                        alt="Invoice QR Code"
                        className="w-full h-auto"
                        style={{ width: 180, height: 180 }}
                      />
                    )}
                  </div>
                  <div className="text-center">
                    <a
                      href={paymentLink.stellarPayUri || paymentLink.link}
                      className="text-primary hover:text-primary/80 text-sm font-medium underline underline-offset-2"
                    >
                      Pay with Stellar wallet
                    </a>
                  </div>
                </div>
              </div>
              )}

              <div className="text-center py-4 bg-muted rounded-lg border border-border">
                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                  Total Amount
                </h3>
                <p className="text-3xl font-bold text-foreground mb-2">{totalDisplay}</p>
                <p className="text-xs text-muted-foreground">
                  {formatAmount(paymentLink.amount, dec)} {sym} on {
                    paymentLink.paymentProvider === "thirdweb"
                      ? paymentLink.networkName || getThirdwebNetwork(paymentLink.destinationToken.chainId)?.name
                      : "Stellar"
                  }
                </p>
                <div className="w-16 h-1 bg-primary mx-auto rounded-full mt-2"></div>
              </div>

              <InvoiceProof key={paymentLink.id} reference={paymentLink.id} paid={paid} />
              {paid ? (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4 text-center space-y-2">
                  <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                    Payment received on {
                      paymentLink.paymentProvider === "thirdweb"
                        ? paymentLink.networkName || getThirdwebNetwork(paymentLink.destinationToken.chainId)?.name
                        : "Stellar"
                    }
                  </p>
                  {stellarTxHash && (
                    <a
                      href={paymentLink.paymentProvider === "thirdweb"
                        ? `${paymentLink.networkExplorerUrl || getThirdwebNetwork(paymentLink.destinationToken.chainId)?.explorerUrl}/tx/${stellarTxHash}`
                        : explorerTxUrl(stellarTxHash)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-primary underline"
                    >
                      View transaction
                    </a>
                  )}
                </div>
              ) : (
                <p className="text-center text-xs text-muted-foreground">
                  {paymentLink.paymentProvider === "thirdweb"
                    ? `Pay with Thirdweb. The merchant receives ${paymentLink.destinationToken.symbol} on ${paymentLink.networkName || getThirdwebNetwork(paymentLink.destinationToken.chainId)?.name}.`
                    : <>Waiting for a Stellar payment with memo <span className="font-mono">{paymentLink.memo}</span></>}
                </p>
              )}

              <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Network</span>
                  <span className="font-medium">
                    {paymentLink.paymentProvider === "thirdweb"
                      ? paymentLink.networkName || getThirdwebNetwork(paymentLink.destinationToken.chainId)?.name
                      : "Stellar"}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Destination</span>
                  <a
                    href={paymentLink.paymentProvider === "thirdweb"
                      ? `${paymentLink.networkExplorerUrl || getThirdwebNetwork(paymentLink.destinationToken.chainId)?.explorerUrl}/address/${paymentLink.receiver}`
                      : explorerAccountUrl(paymentLink.receiver)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-xs truncate max-w-[60%] text-primary"
                  >
                    {paymentLink.receiver}
                  </a>
                </div>
                {paymentLink.memo && (
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Memo</span>
                    <span className="font-mono text-xs">{paymentLink.memo}</span>
                  </div>
                )}
              </div>

              {paymentLink.description && (
                <div className="bg-muted p-4 rounded-lg">
                  <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                    Service Description
                  </h2>
                  <p className="text-foreground leading-relaxed text-sm">{paymentLink.description}</p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Bill To</h3>
                  <p className="text-sm font-semibold text-foreground">{paymentLink.title}</p>
                </div>
                <div className="space-y-1">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Issue Date</h3>
                  <p className="text-sm font-semibold text-foreground">{formatDate(paymentLink.createdAt)}</p>
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-2">
                <Button onClick={handleEmailForward} className="font-medium py-2">
                  <Mail className="w-4 h-4 mr-2" />
                  Email Invoice
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button onClick={handlePhoneForward} variant="outline" className="font-medium py-2">
                    <Phone className="w-4 h-4 mr-2" />
                    SMS
                  </Button>
                  <Button onClick={handleCopyLink} variant="outline" className="font-medium py-2">
                    {copied ? <Check className="w-4 h-4 mr-2" /> : <Copy className="w-4 h-4 mr-2" />}
                    {copied ? "Copied!" : "Copy"}
                  </Button>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
