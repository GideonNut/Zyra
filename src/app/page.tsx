"use client";
import { Button as Action } from "@/design-system";
import { Menu, X, Copy, ArrowUpRight, ChevronRight } from "@/design-system/icons";
import { Panel, Profile } from "@/components/workspace";

import { Management, managementSection, localShop, LocalLogin, useLocalShop, LocalInvoice, LocalTools, ShopSignOut } from "@/components/local-shop";
import { nextBatch, validReference } from "@/lib/settlement-refs";
import { ConnectButton, WalletConnectButton } from "@/components/connect-button";
import { DisconnectButton } from "@/components/disconnect-button";
import { EmailAccess } from "@/components/email-access";
import { getAddress } from "thirdweb/utils";
import { MerchantWalletNotice, WalletSetup, useMerchantWallet } from "@/components/merchant-wallet";
import { MerchantBar, MerchantLogin, useMerchant } from "@/components/merchant-access";
import { PaymentForm } from "@/components/payment-form";
import { useActiveAccount } from "thirdweb/react";
import { DailySales } from "@/components/daily-sales";
import { useSyncExternalStore, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { STELLAR_DECIMALS } from "@/lib/stellar";
import { getStellarReceiver } from "@/lib/payment-methods";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { FileText, Plus, Check, Clock, Settings, ArrowUpRight as SocialLink, Send, Eye, Trash2 } from "@/design-system/icons";
import { ThemeToggle } from "@/components/theme-toggle";
import { AdvancedFilter, FilterState } from "@/components/ui/advanced-filter";
import { ExportInvoices } from "@/components/export-invoices";
import { InventoryDialog } from "@/components/inventory-dialog";
import { filterInvoices, sortInvoices, Invoice, getInvoiceAmount } from "@/lib/invoice-filtering";
import { useBrand } from "@/contexts/brand-context";
import { useTheme } from "@/contexts/theme-context";
import Image from "next/image";
import { Marquee } from "@/components/ui/marquee";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { TrendingUp } from "@/design-system/icons";
import { ScrollAnimate } from "@/components/scroll-animate";
import { useSearchParams } from "next/navigation";
import { Landing } from "@/components/landing/landing";
import { ContactInterestForm } from "@/components/contact-interest-form";
import Link from "next/link";

interface PaymentLink {
  id: string;
  paymentProvider?: "thirdweb";
  title: string;
  description?: string;
  link: string;
  receiver: string;
  amount: string;
  checkoutAmount?: string;
  networkName?: string;
  destinationToken: {
    chainId: number;
    address: string;
    decimals: number;
    symbol: string;
    name: string;
  };
  createdAt: string;
  priceUsd?: number;
  status?: "paid" | "unpaid";
}

interface Payment {
  id: string;
  paymentLinkId: string;
  status: string;
  amount: string;
  createdAt: string;
}

interface MobileMoneyInvoice {
  id: string;
  title: string;
  description: string;
  amount: string;
  currency: string;
  paymentMethod: 'mobile_money' | 'card';
  reference: string;
  customer: {
    id?: number;
    email?: string;
    first_name?: string;
    last_name?: string;
    phone?: string;
    customer_code?: string;
    metadata?: Record<string, unknown>;
    risk_action?: string;
    international_format_phone?: string;
  };
  paid_at: string;
  createdAt: string;
  metadata: {
    paystack_reference: string;
    paystack_transaction_id: string;
    customer_name?: string;
    phone_number?: string;
    original_amount: number;
    original_currency: string;
    selectedItems?: Array<{
      id: string;
      name: string;
      price: number;
      costPrice?: number;
      quantity: number;
    }>;
  };
}

function SignedOutHome({ error }: { error?: string }) {
  const params = useSearchParams();
  // Keep identity verification callbacks on the existing sign-in path.
  if (params.has("access") || params.has("verificationSessionId") || params.has("status")) {
    if (error) return <main className="work work-card">
      <p role="alert">{error}</p><Button onClick={() => location.reload()}>Try again</Button>
    </main>;
    return <LocalLogin />;
  }
  return <Landing />;
}

export default function Home() {
  const account = useActiveAccount();
  const { slug } = useBrand();
  return <Dashboard key={localShop?"merchant":(account?.address || "") + ":" + (slug || "")} />;
}

function CopyLink({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Action variant="secondary" aria-live="polite" onClick={async () => {
      const url = location.origin + path;
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      } catch {
        window.prompt("Copy invoice link", url);
      }
    }}>
      {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy link"}
    </Action>
  );
}

function ShareInvoice({path}:{path:string}){
  const enabled=typeof navigator!=="undefined" && typeof navigator.share==="function";
  return enabled?<Action variant="secondary" onClick={async()=>{
    const url=location.origin+path;
    try{await navigator.share({title:"Invoice",url})}
    catch(e){if(!(e instanceof Error && e.name==="AbortError"))window.prompt("Copy invoice link",url)}
  }}>Share</Action>:null;
}

function InvoiceActions({ path }: { path: string }) {
  return (
    <div className="work-links" onClick={e => e.stopPropagation()}>
      <Link className="zy-button" data-kind="primary" href={path}>
        Open invoice <ArrowUpRight size={16} />
      </Link>
      <CopyLink key={path} path={path} />
      <ShareInvoice path={path}/>
    </div>
  );
}

function subscribeSection(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

function Dashboard() {
  const section = useSyncExternalStore(subscribeSection, () => location.hash, () => "");
  const [menuOpen, setMenuOpen] = useState(false);
  const account = useActiveAccount();
  const [createdLink, setCreatedLink] = useState("");
  const [savedInvoices, setSavedInvoices] = useState<Array<{ id: string; title: string; amount: string; currency: string }>>([]);
  const [paymentLinks, setPaymentLinks] = useState<PaymentLink[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [mobileMoneyInvoices, setMobileMoneyInvoices] = useState<MobileMoneyInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showInterestFormAfterInvoice, setShowInterestFormAfterInvoice] = useState(false);
  const [inventoryDialogOpen, setInventoryDialogOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [deletingInvoiceId, setDeletingInvoiceId] = useState<string | null>(null);
  const { brand: liveBrand, slug } = useBrand();
  const shop = useLocalShop();
  const management = managementSection(shop, section);
  const ledger = section === "#invoices" && shop.can("sales.read");
  const daily = section === "#daily-sales" && (shop.can("reports.read") || shop.can("shifts.close"));
  useEffect(() => {
    if (!shop.data?.session || !localShop) return;
    if (daily || management || ledger) window.scrollTo(0, 0);
  }, [section, daily, management, ledger, shop.data?.session]);
  const brand = shop.brand ?? liveBrand;
  const salesDashboardMode = localShop || Boolean(brand?.salesDashboardMode);
  const access = useMerchant(slug, "dashboard");
  const authorized = access.data?.authorized;
  const merchantAddress = access.data?.merchantOwner ? getAddress(access.data.merchantOwner) : account?.address;
  const merchantWallet = useMerchantWallet(
    !authorized || (slug && !brand) ? undefined : account, slug, slug ? getStellarReceiver(brand?.payment) : undefined, access.data?.merchantOwner
  );
  const stellarReceiver = merchantWallet.address;
  const isMainAppExperience = !slug;
  const [filters, setFilters] = useState<FilterState>({
    search: "",
    status: [],
    paymentMethod: [],
    dateRange: { from: undefined, to: undefined },
    amountRange: { min: "", max: "" },
    customer: "",
  });
  const [sortBy, setSortBy] = useState<string>("date");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const { theme } = useTheme();


  const fetchMobileMoneyInvoices = useCallback(async () => {
    try {
      setMobileMoneyInvoices([]);
      // Always use company-specific endpoint when slug is available for proper isolation
      const url = slug
        ? `/api/companies/${slug}/mobile-money-invoices`
        : '/api/mobile-money-invoices?companySlug=';
      const mobileMoneyResponse = await fetch(url, { cache: 'no-store' });
      const mobileMoneyData = await mobileMoneyResponse.json();
      setMobileMoneyInvoices(Array.isArray(mobileMoneyData.invoices) ? mobileMoneyData.invoices : []);
    } catch (error) {
      console.error('Error fetching mobile money invoices:', error);
      setMobileMoneyInvoices([]);
    }
  }, [slug]);

  const latestLoad = useRef(0);
  const previousDashboard = useRef<string | null>(null);
  const fetchData = useCallback(async () => {
    const load = ++latestLoad.current;
    try {
      // Finishing wallet setup should not close an open invoice or erase its draft.
      const dashboard = account?.address + ":" + (slug || "");
      if (previousDashboard.current !== dashboard) {
        previousDashboard.current = dashboard;
        setLoading(true);
        setSavedInvoices([]);
        setPaymentLinks([]);
        setPayments([]);
        setMobileMoneyInvoices([]);
      }

      const dashboardParams = new URLSearchParams();
      if (stellarReceiver) dashboardParams.set("receiver", stellarReceiver);
      if (merchantAddress) dashboardParams.set("seller", merchantAddress);
      const linksUrl = slug
        ? `/api/payment-links?companySlug=${encodeURIComponent(slug)}`
        : dashboardParams.toString()
          ? `/api/payment-links?${dashboardParams.toString()}`
          : null;
      const paymentsUrl = slug
        ? `/api/payments?companySlug=${encodeURIComponent(slug)}`
        : `/api/payments?${dashboardParams.toString()}`;

      const [linksData, paymentsData] = await Promise.all([
        linksUrl ? fetch(linksUrl, { cache: "no-store" }).then(res => res.json()) : { data: [] },
        fetch(paymentsUrl, { cache: "no-store" }).then(res => res.json()),
      ]);

      const links = Array.isArray(linksData.data) ? linksData.data : [];

      let xlmUsd: number | undefined;
      try {
        if (links.some((link: PaymentLink) => link.destinationToken?.symbol === "XLM")) {
          const priceRes = await fetch(
            "https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd", { signal: AbortSignal.timeout(2500) }
          );
          if (priceRes.ok) xlmUsd = (await priceRes.json())?.stellar?.usd;
        }
      } catch (error) {
        console.warn("Failed to fetch XLM price:", error);
      }

      const linksWithPrices = links.map((link: PaymentLink) => ({
        ...link,
        priceUsd:
          link.destinationToken?.symbol === "USDC"
            ? 1
            : link.destinationToken?.symbol === "XLM"
              ? xlmUsd
              : undefined,
      }));

      if (load !== latestLoad.current) return;
      setSavedInvoices(linksData.invoices || []);
      setPaymentLinks(linksWithPrices);
      setPayments(paymentsData.data || []);
      await fetchMobileMoneyInvoices();
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      if (load === latestLoad.current) setLoading(false);
    }
  }, [account?.address, merchantAddress, slug, stellarReceiver, fetchMobileMoneyInvoices]);

  useEffect(() => {
    if (localShop || !account?.address || !authorized) {
      latestLoad.current++;
      previousDashboard.current = null;
      setPaymentLinks([]);
      setPayments([]);
      setMobileMoneyInvoices([]);
      return;
    }
    void fetchData();
  }, [account?.address, authorized, brand?.id, fetchData]);

  const invoiceRefs = useMemo(() => [...new Set([
    ...paymentLinks.map(link => link.id),
    ...savedInvoices.map(link => link.id),
    ...mobileMoneyInvoices.map(invoice => invoice.reference),
  ].filter(validReference))], [paymentLinks, mobileMoneyInvoices, savedInvoices]);

  useEffect(() => {
    if (localShop || !account?.address || !invoiceRefs.length) return;
    const unpaid = new Set(paymentLinks.filter(link =>
      link.status !== "paid" && link.destinationToken?.symbol === "USDC"
    ).map(link => link.id));
    let refs = invoiceRefs;
    let offset = 0;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function resume() {
      const batch = nextBatch(refs, offset);
      try {
        const response = await fetch("/api/payments/resume", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refs: batch, watch: batch.filter(id => unpaid.has(id)) }),
          signal: controller.signal,
        });
        if (response.ok) {
          const { paid, done }: { paid: string[]; done: string[] } = await response.json();
          if (controller.signal.aborted) return;
          if (paid.length) setPaymentLinks(previous => {
            if (!previous.some(link => paid.includes(link.id) && link.status !== "paid")) return previous;
            return previous.map(link => paid.includes(link.id) ? { ...link, status: "paid" } : link);
          });
          const finished = new Set(done);
          refs = refs.filter(ref => !finished.has(ref));
          offset += batch.filter(ref => !finished.has(ref)).length;
        } else {
          offset += batch.length;
        }
      } catch {
        offset += batch.length;
      }
      if (offset >= refs.length) offset = 0;
      if (refs.length && !controller.signal.aborted) timer = setTimeout(resume, 7000);
    }
    void resume();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [account?.address, slug, invoiceRefs, paymentLinks]);

  const getPaymentStatus = useCallback((linkId: string) => {
    const link = paymentLinks.find((p) => p.id === linkId);
    if (link?.status === "paid") return "Paid";
    const payment = payments.find(p => p.paymentLinkId === linkId);
    return payment ? 'Paid' : 'Unpaid';
  }, [payments, paymentLinks]);

  const formatAmount = (amount: string, decimals: number = STELLAR_DECIMALS) => {
    const num = Number(amount) / Math.pow(10, decimals);
    return parseFloat(num.toFixed(6)).toString();
  };

  const formatUsdAmount = (amount: string, decimals: number = STELLAR_DECIMALS, priceUsd?: number) => {
    if (!priceUsd) return null;
    const tokenAmount = Number(amount) / Math.pow(10, decimals);
    const usdAmount = tokenAmount * priceUsd;
    return usdAmount.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString();
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-GH', {
      style: 'currency',
      currency: 'GHS',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  };

  const metricAmount = (value: number) => {
    const amount = formatCurrency(value);
    return (
      <span className="metric-amount" style={{ fontSize: `min(1em, ${164 / amount.length}cqi)` }}>
        {amount}
      </span>
    );
  };

  const getAllInvoices = useCallback((): Invoice[] => {
    if (shop.data) return shop.data.invoices;
    const cryptoInvoices: Invoice[] = paymentLinks.map(link => ({
      id: link.id,
      title: link.title,
      description: link.description,
      amount: link.amount,
      paymentMethod: "crypto",
      status: getPaymentStatus(link.id),
      createdAt: link.createdAt,
      destinationToken: link.destinationToken,
      priceUsd: link.priceUsd,
      metadata:
        link.paymentProvider === "thirdweb" &&
        link.destinationToken.symbol === "USDC" &&
        link.checkoutAmount
        ? {
            original_amount: Number(link.checkoutAmount),
            original_currency: "USD",
          }
        : undefined,
    }));

    const mobileInvoices: Invoice[] = mobileMoneyInvoices.map(invoice => ({
      id: invoice.id,
      title: invoice.title,
      description: invoice.description,
      amount: invoice.amount,
      paymentMethod: "mobile_money",
      status: "paid",
      createdAt: invoice.createdAt,
      paidAt: invoice.paid_at,
      reference: invoice.reference,
      metadata: invoice.metadata,
    }));

    return [...cryptoInvoices, ...mobileInvoices];
  }, [paymentLinks, mobileMoneyInvoices, getPaymentStatus, shop.data]);

  const salesAnalytics = useMemo(() => {
    const records = getAllInvoices();
    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setUTCHours(0, 0, 0, 0);
    const todayEnd = new Date(now);
    todayEnd.setUTCHours(23, 59, 59, 999);
    const weekStart = new Date(now);
    weekStart.setUTCDate(now.getUTCDate() - 6);
    weekStart.setUTCHours(0, 0, 0, 0);

    const totals = {
      today: 0,
      week: 0,
      allTime: 0,
      profit: 0,
    };

    records.forEach((invoice) => {
      const createdAt = (localShop && invoice.paidAt) || invoice.createdAt || invoice.paidAt || new Date().toISOString();
      const timestamp = new Date(createdAt).getTime();
      if (!Number.isFinite(timestamp)) return;

      const isCompleted = invoice.status.toLowerCase() === "paid";
      if (!isCompleted || invoice.currency?.startsWith("USDC")) return;

      const amount = (() => {
        const metadata = (invoice as { metadata?: { original_amount?: number; original_currency?: string; selectedItems?: Array<{ id: string; name: string; price: number; costPrice?: number; quantity: number }> } }).metadata;
        const originalAmount = metadata?.original_amount;
        if (typeof originalAmount === 'number' && Number.isFinite(originalAmount)) {
          const currency = metadata?.original_currency || 'GHS';
          return currency === 'USD' ? originalAmount * 15.5 : originalAmount;
        }

        const fallbackAmount = Number(invoice.amount || 0);
        if (!Number.isFinite(fallbackAmount)) return 0;
        return fallbackAmount;
      })();

      totals.allTime += amount;
      if (timestamp >= todayStart.getTime() && timestamp <= todayEnd.getTime()) {
        totals.today += amount;
      }
      if (timestamp >= weekStart.getTime()) {
        totals.week += amount;
      }

      const selectedItems = (invoice as { metadata?: { selectedItems?: Array<{ id: string; name: string; price: number; costPrice?: number; quantity: number }> } }).metadata?.selectedItems;
      if (Array.isArray(selectedItems) && (!localShop || selectedItems.every(i=>i.costPrice!=null)) && brand?.inventory?.enabled) {
        selectedItems.forEach((item) => {
          const inventoryItem = brand.inventory?.items?.find((inventoryEntry) => inventoryEntry.id === item.id);
          const costPrice = item.costPrice ?? inventoryItem?.costPrice ?? 0;
          const quantity = Number(item.quantity || 0);
          const revenue = Number(item.price || 0) * quantity;
          const cost = costPrice * quantity;
          totals.profit += revenue - cost;
        });
      }
    });

    return totals;
  }, [brand, getAllInvoices]);

  const profitBreakdown = useMemo(() => {
    const sales = getAllInvoices().reduce<Array<{
      id: string;
      label: string;
      createdAt: string;
      revenue: number;
      cost: number;
      profit: number;
      items: Array<{ id: string; name: string; quantity: number; revenue: number; cost: number; profit: number }>;
    }>>((acc, invoice) => {
      const isCompleted = invoice.status.toLowerCase() === "paid";
      if (!isCompleted) return acc;

      const selectedItems = (invoice as { metadata?: { selectedItems?: Array<{ id: string; name: string; price: number; costPrice?: number; quantity: number }> } }).metadata?.selectedItems;
      if (!Array.isArray(selectedItems) || !brand?.inventory?.enabled || (localShop && selectedItems.some(i=>i.costPrice==null))) return acc;

      const items = selectedItems.reduce<Array<{ id: string; name: string; quantity: number; revenue: number; cost: number; profit: number }>>((itemAcc, item) => {
        const inventoryItem = brand.inventory?.items?.find((inventoryEntry) => inventoryEntry.id === item.id);
        const costPrice = item.costPrice ?? inventoryItem?.costPrice ?? 0;
        const quantity = Number(item.quantity || 0);
        const revenue = Number(item.price || 0) * quantity;
        const cost = costPrice * quantity;
        const profit = revenue - cost;

        if (profit === 0) return itemAcc;

        itemAcc.push({
          id: `${invoice.id}-${item.id}`,
          name: item.name || inventoryItem?.name || "Item",
          quantity,
          revenue,
          cost,
          profit,
        });
        return itemAcc;
      }, []);

      if (items.length === 0) return acc;

      const revenue = items.reduce((sum, item) => sum + item.revenue, 0);
      const cost = items.reduce((sum, item) => sum + item.cost, 0);
      const profit = revenue - cost;

      if (profit === 0) return acc;

      acc.push({
        id: invoice.id,
        label: invoice.title || `Sale ${invoice.id}`,
        createdAt: invoice.createdAt || invoice.paidAt || "",
        revenue,
        cost,
        profit,
        items,
      });
      return acc;
    }, []);

    return {
      totalProfit: sales.reduce((sum, sale) => sum + sale.profit, 0),
      sales: sales.sort((a, b) => b.profit - a.profit),
    };
  }, [brand, getAllInvoices]);

  const recent = localShop && !ledger;
  const filteredAndSortedInvoices = recent ? getAllInvoices().slice(0,5) : sortInvoices(
    filterInvoices(getAllInvoices(), filters),
    sortBy,
    sortOrder
  );

  const groupedInvoicesByDay = useMemo(() => {
    if (!salesDashboardMode || (ledger && (sortBy!=="date" || sortOrder!=="desc"))) {
      return [{
        dateKey: "",
        label: "",
        invoices: filteredAndSortedInvoices,
      }];
    }

    const grouped = new Map<string, Invoice[]>();

    filteredAndSortedInvoices.forEach((invoice) => {
      const createdAt = invoice.createdAt || invoice.paidAt || "";
      const timestamp = new Date(createdAt).getTime();
      if (!Number.isFinite(timestamp)) return;

      const dayKey = new Date(timestamp).toISOString().slice(0, 10);
      const existing = grouped.get(dayKey) || [];
      existing.push(invoice);
      grouped.set(dayKey, existing);
    });

    return Array.from(grouped.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([dateKey, invoices]) => ({
        dateKey,
        label: new Date(dateKey).toLocaleDateString("en-GH", {
          timeZone: "UTC",
          weekday: "short",
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
        invoices,
      }));
  }, [filteredAndSortedInvoices, salesDashboardMode, ledger, sortBy, sortOrder]);

  const handleInvoiceCreated = (link?: string) => {
    setCreatedLink(link || "");
    setIsModalOpen(false);
    if (!link && isMainAppExperience) {
      setShowInterestFormAfterInvoice(true);
    }
    void fetchData();
    void fetchMobileMoneyInvoices();
  };

  const clearFilters = () => {
    setFilters({
      search: "",
      status: [],
      paymentMethod: [],
      dateRange: { from: undefined, to: undefined },
      amountRange: { min: "", max: "" },
      customer: "",
    });
  };

  const openInvoiceDetails = (invoice: Invoice) => {
    setSelectedInvoice(invoice);
  };

  const closeInvoiceDetails = () => {
    setSelectedInvoice(null);
  };

  const handleDeleteInvoice = async (invoice: Invoice) => {
    const confirmed = window.confirm("Delete this recorded sale? This action cannot be undone.");
    if (!confirmed) return;

    setDeletingInvoiceId(invoice.id);

    try {
      const isPaystackInvoice = invoice.paymentMethod !== "crypto";
      const response = await fetch(`/api/invoice/${invoice.id}?type=${isPaystackInvoice ? "mobile_money" : "crypto"}${slug ? `&companySlug=${encodeURIComponent(slug)}` : ""}`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to delete sale");
      }

      if (selectedInvoice?.id === invoice.id) {
        closeInvoiceDetails();
      }

      if (isPaystackInvoice) {
        setMobileMoneyInvoices((prev) => prev.filter((item) => item.id !== invoice.id));
      } else {
        setPaymentLinks((prev) => prev.filter((link) => link.id !== invoice.id));
        setPayments((prev) => prev.filter((payment) => payment.paymentLinkId !== invoice.id));
      }
    } catch (error) {
      console.error("Error deleting sale:", error);
      alert(error instanceof Error ? error.message : "Failed to delete sale");
    } finally {
      setDeletingInvoiceId(null);
    }
  };

  if (!localShop && !account && !access.restoring) {
    return (
      <div className="min-h-screen bg-background">
        {/* Header */}
        <header className="border-b border-border/50 bg-card/50 backdrop-blur-sm">
          <div className="container mx-auto px-6 py-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Image
                  src="/zyra-logo.png"
                  alt="Zyra"
                  width={120}
                  height={40}
                  className="h-8 w-auto"
                />
              </div>
              <ThemeToggle />
            </div>
          </div>
        </header>

        {/* Hero Section */}
        <main className="container mx-auto px-6 py-16">
          <div className="max-w-6xl mx-auto relative">
            {/* Hero Grid: Text Left, Image Right */}
            <div className="grid md:grid-cols-2 gap-8 md:gap-12 items-center mb-20">
              {/* Left: Text Content */}
              <div>
                <ScrollAnimate delay={0}>
                  <h1 className="text-5xl md:text-6xl font-bold tracking-tight mb-6 bg-gradient-to-r from-foreground to-foreground/70 bg-clip-text text-transparent leading-tight pb-2">
                    Do you guys take momo?
                  </h1>
                </ScrollAnimate>
                <ScrollAnimate delay={200}>
                  <p className="text-xl text-muted-foreground leading-relaxed mb-8">
                    Says every Ghanaian when they want to pay for something
                  </p>
                </ScrollAnimate>
                <ScrollAnimate delay={400}>
                  <h2 className="text-4xl md:text-5xl font-bold tracking-tight bg-gradient-to-r from-foreground to-foreground/70 bg-clip-text text-transparent mb-6 leading-tight pb-2">
                    Yes, We even take Crypto!
                  </h2>
                </ScrollAnimate>
                <ScrollAnimate delay={600}>
                  <p className="text-xl text-muted-foreground leading-relaxed">
                    Says every Zyra user
                  </p>
                </ScrollAnimate>
              </div>

              {/* Right: Large Illustration */}
              <div className="flex justify-center">
                <Image
                  src="/gta.PNG"
                  alt="GTA-inspired artwork of a man seated in a city at night"
                  width={1672}
                  height={941}
                  priority
                  className="w-full max-w-xs md:max-w-none h-auto object-contain"
                />
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-16 items-center mb-20">
              {/* Left: Features */}
              <div className="space-y-8">
                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center">
                    <FileText className="w-6 h-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-lg mb-2">Mobile Money & Crypto</h3>
                    <p className="text-muted-foreground">Accept payments through MTN MoMo, Vodafone Cash, and crypto wallets.</p>
                  </div>
                </div>

                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center">
                    <div className="w-6 h-6 border-2 border-primary rounded-sm flex items-center justify-center">
                      <div className="w-2 h-2 bg-primary rounded-full"></div>
                    </div>
                  </div>
                  <div>
                    <h3 className="font-semibold text-lg mb-2">Ghana Cedi Support</h3>
                    <p className="text-muted-foreground">Price everything in Ghana Cedi with real-time conversion rates.</p>
                  </div>
                </div>

                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center">
                    <Check className="w-6 h-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-lg mb-2">Instant Payments</h3>
                    <p className="text-muted-foreground">Get paid instantly through mobile money or crypto with real-time tracking.</p>
                  </div>
                </div>
              </div>

              {/* Right: Connection */}
              <div className="bg-card border border-border rounded-lg p-8 shadow-lg">
                <div className="text-center mb-8">
                  <h2 className="text-2xl font-bold mb-3">Try it out</h2>
                  <p className="text-muted-foreground">Sign in to manage invoices or register a business</p>
                </div>

                <div className="space-y-4">
                  <Link href="/onboarding" className="block rounded-lg bg-primary p-3 text-center text-sm font-medium text-primary-foreground">Register a business</Link>
                  <ConnectButton id="email" isEmailSignIn variant="outline" className="flex items-center justify-center gap-2 h-10 px-3 w-full">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 12a4 4 0 10-8 0 4 4 0 008 0zm0 0v1.5a2.5 2.5 0 005 0V12a9 9 0 10-9 9m4.5-1.206a8.959 8.959 0 01-4.5 1.207" />
                    </svg>
                    Sign in with Email
                  </ConnectButton>
                  
                  <div className="grid grid-cols-2 gap-3">
                    <ConnectButton id="io.metamask" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                      <img src="https://upload.wikimedia.org/wikipedia/commons/3/36/MetaMask_Fox.svg" alt="MetaMask" className="w-5 h-5" />
                      MetaMask
                    </ConnectButton>
                    <ConnectButton id="com.coinbase.wallet" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                      <img src="https://avatars.githubusercontent.com/u/18060234?s=280&v=4" alt="Coinbase" className="w-5 h-5 rounded" />
                      Coinbase
                    </ConnectButton>
                    <ConnectButton id="io.rabby" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                      <img src="https://rabby.io/assets/images/logo-128.png" alt="Rabby" className="w-5 h-5 rounded" />
                      Rabby
                    </ConnectButton>
                    <ConnectButton id="me.rainbow" variant="outline" className="flex items-center justify-center gap-2 h-10 px-3">
                      <img src="https://rainbow.me/favicon.ico" alt="Rainbow" className="w-5 h-5 rounded" />
                      Rainbow
                    </ConnectButton>
                  </div>
                  <WalletConnectButton />
                </div>

                <div className="mt-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    Sign in securely with your email or wallet
                  </p>
                </div>
              </div>
            </div>

            {/* Supported Currencies Marquee */}
            <ScrollAnimate>
              <div className="mb-20">
                <div className="text-center mb-8">
                  <h2 className="text-3xl font-bold mb-3">Supported Currencies</h2>
                </div>
                <div className="relative overflow-hidden" style={{maskImage: 'linear-gradient(90deg, transparent 0%, black 15%, black 85%, transparent 100%)', WebkitMaskImage: 'linear-gradient(90deg, transparent 0%, black 15%, black 85%, transparent 100%)'}}>
                <Marquee pauseOnHover className="[--duration:80s] [--gap:3rem]">
                  {[
                    { 
                      symbol: "MTN", 
                      name: "MTN MoMo", 
                      logo: "https://upload.wikimedia.org/wikipedia/commons/thumb/7/7a/MTN_Logo.svg/512px-MTN_Logo.svg.png" 
                    },
                    { 
                      symbol: "VOD", 
                      name: "Vodafone Cash", 
                      logo: "https://upload.wikimedia.org/wikipedia/commons/thumb/d/df/Vodafone_logo_red.svg/512px-Vodafone_logo_red.svg.png" 
                    },
                    { 
                      symbol: "AT", 
                      name: "AirtelTigo", 
                      logo: "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/Airtel_logo.svg/512px-Airtel_logo.svg.png" 
                    },
                    { 
                      symbol: "GHS", 
                      name: "Ghana Cedi", 
                      logo: "https://flagcdn.com/w40/gh.png" 
                    },
                    { 
                      symbol: "USD", 
                      name: "US Dollar", 
                      logo: "https://flagcdn.com/w40/us.png" 
                    },
                    { 
                      symbol: "ETH", 
                      name: "Ethereum", 
                      logo: "https://assets.coingecko.com/coins/images/279/small/ethereum.png" 
                    },
                    { 
                      symbol: "BTC", 
                      name: "Bitcoin", 
                      logo: "https://assets.coingecko.com/coins/images/1/small/bitcoin.png" 
                    },
                    { 
                      symbol: "USDC", 
                      name: "USD Coin", 
                      logo: "https://assets.coingecko.com/coins/images/6319/small/USD_Coin_icon.png" 
                    },
                    { 
                      symbol: "USDT", 
                      name: "Tether", 
                      logo: "https://assets.coingecko.com/coins/images/325/small/Tether.png" 
                    },
                    { 
                      symbol: "MATIC", 
                      name: "Polygon", 
                      logo: "https://assets.coingecko.com/coins/images/4713/small/matic-token-icon.png" 
                    },
                    { 
                      symbol: "BNB", 
                      name: "BNB", 
                      logo: "https://assets.coingecko.com/coins/images/825/small/bnb-icon2_2x.png" 
                    },
                    { 
                      symbol: "SOL", 
                      name: "Solana", 
                      logo: "https://assets.coingecko.com/coins/images/4128/small/solana.png" 
                    },
                    { 
                      symbol: "AVAX", 
                      name: "Avalanche", 
                      logo: "https://assets.coingecko.com/coins/images/12559/small/avalanche-avax-logo.png" 
                    },
                  ].map((currency, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-4 px-2"
                    >
                      <img 
                        src={currency.logo} 
                        alt={currency.name}
                        className="w-12 h-12 rounded-full object-cover opacity-60 grayscale"
                        onError={(e) => {
                          // Fallback to a simple circle if image fails to load
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                      <div>
                        <div className="font-bold text-primary">{currency.symbol}</div>
                        <div className="text-xs text-muted-foreground">{currency.name}</div>
                      </div>
                    </div>
                  ))}
                </Marquee>
                </div>
              </div>
            </ScrollAnimate>

            {/* Features Grid */}
            <ScrollAnimate delay={100}>
              <div className="mb-20">
                <div className="text-center mb-12">
                  <h2 className="text-3xl font-bold mb-3">Why Choose Zyra?</h2>
                </div>
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
                <Card className="hover:border-primary/50 transition-colors relative overflow-hidden">
                  <Image
                    src="/absurd/absurd-intro-08.jpg"
                    alt=""
                    aria-hidden
                    width={260}
                    height={260}
                    className="pointer-events-none select-none absolute -right-8 sm:-right-14 -top-8 sm:-top-14 w-32 sm:w-44 h-32 sm:h-44 object-contain opacity-[0.08] dark:opacity-[0.06] scale-x-[-1]"
                  />
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <div className="p-2 rounded-lg bg-primary/10">
                        <TrendingUp className="h-5 w-5 text-primary" />
                      </div>
                      Real-time Tracking
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-muted-foreground">
                      Track all your invoices and payments in real-time. Know exactly when payments are received.
                    </p>
                  </CardContent>
                </Card>
                <Card className="hover:border-primary/50 transition-colors relative overflow-hidden">
                  <Image
                    src="/absurd/absurd-intro-06.jpg"
                    alt=""
                    aria-hidden
                    width={260}
                    height={260}
                    className="pointer-events-none select-none absolute -left-8 sm:-left-14 -bottom-8 sm:-bottom-14 w-32 sm:w-48 h-32 sm:h-48 object-contain opacity-[0.08] dark:opacity-[0.06] scale-y-[-1]"
                  />
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <div className="p-2 rounded-lg bg-primary/10">
                        <Check className="h-5 w-5 text-primary" />
                      </div>
                      Mobile Money Support
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-muted-foreground">
                      Accept payments through MTN MoMo, Vodafone Cash, and other mobile money services.
                    </p>
                  </CardContent>
                </Card>
                <Card className="hover:border-primary/50 transition-colors relative overflow-hidden">
                  <Image
                    src="/absurd/absurd-intro-01.jpg"
                    alt=""
                    aria-hidden
                    width={260}
                    height={260}
                    className="pointer-events-none select-none absolute -right-8 sm:-right-14 -bottom-8 sm:-bottom-14 w-32 sm:w-48 h-32 sm:h-48 object-contain opacity-[0.08] dark:opacity-[0.06] scale-x-[-1] scale-y-[-1]"
                  />
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <div className="p-2 rounded-lg bg-primary/10">
                        <Settings className="h-5 w-5 text-primary" />
                      </div>
                      Easy Management
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-muted-foreground">
                      Simple dashboard to create, manage, and export invoices. Filter and search with ease.
                    </p>
                  </CardContent>
                </Card>
                </div>
              </div>
            </ScrollAnimate>

            {/* Interest Form Section */}
            <ScrollAnimate delay={0}>
              <div className="mt-20 mb-20 max-w-2xl mx-auto">
                <div className="bg-muted/30 border border-border/50 rounded-lg p-8 md:p-12">
                  <div className="text-center mb-8">
                    <h3 className="text-2xl md:text-3xl font-bold mb-3">Interested in Zyra?</h3>
                    <p className="text-muted-foreground">
                      Leave your contact information and we&apos;ll get in touch with you soon
                    </p>
                  </div>
                  <ContactInterestForm />
                </div>
              </div>
            </ScrollAnimate>

            {/* FAQs Section */}
            <div className="mb-20">
              <ScrollAnimate delay={0}>
                <div className="text-center mb-12">
                  <h2 className="text-4xl md:text-5xl font-bold mb-4">Frequently Asked Questions</h2>
                  <p className="text-muted-foreground text-lg">
                    Everything you need to know about Zyra
                  </p>
                </div>
              </ScrollAnimate>
              <div className="max-w-3xl mx-auto">
                <Accordion type="single" collapsible className="w-full space-y-3">
                  <ScrollAnimate delay={100}>
                    <AccordionItem value="item-0" className="border-none">
                      <AccordionTrigger className="text-left bg-muted/50 hover:bg-muted rounded-lg px-6 py-4 [&[data-state=open]]:bg-muted [&[data-state=open]]:rounded-b-none">
                        <span className="font-medium">How do I start using Zyra?</span>
                      </AccordionTrigger>
                      <AccordionContent className="bg-muted/50 rounded-b-lg px-6 py-4 text-muted-foreground">
                        To get started, scroll down to the &quot;Interested in Zyra?&quot; section and fill in your email and phone number. We&apos;ll reach out to you within an hour to help you set up your account and get you started with creating invoices.
                      </AccordionContent>
                    </AccordionItem>
                  </ScrollAnimate>
                  <ScrollAnimate delay={200}>
                    <AccordionItem value="item-1" className="border-none">
                      <AccordionTrigger className="text-left bg-muted/50 hover:bg-muted rounded-lg px-6 py-4 [&[data-state=open]]:bg-muted [&[data-state=open]]:rounded-b-none">
                        <span className="font-medium">How do I create an invoice?</span>
                      </AccordionTrigger>
                      <AccordionContent className="bg-muted/50 rounded-b-lg px-6 py-4 text-muted-foreground">
                        Simply connect your wallet and click &quot;Create Invoice&quot;. Fill in the customer details, amount, and payment method. You can choose between mobile money or crypto payments. Once created, you&apos;ll get a shareable link and QR code.
                      </AccordionContent>
                    </AccordionItem>
                  </ScrollAnimate>
                  <ScrollAnimate delay={300}>
                    <AccordionItem value="item-2" className="border-none">
                      <AccordionTrigger className="text-left bg-muted/50 hover:bg-muted rounded-lg px-6 py-4 [&[data-state=open]]:bg-muted [&[data-state=open]]:rounded-b-none">
                        <span className="font-medium">What payment methods are supported?</span>
                      </AccordionTrigger>
                      <AccordionContent className="bg-muted/50 rounded-b-lg px-6 py-4 text-muted-foreground">
                        We support mobile money (MTN MoMo, Vodafone Cash) and cryptocurrency payments. For crypto, you can accept payments in various tokens including ETH, BTC, USDC, USDT, and many more across multiple blockchains.
                      </AccordionContent>
                    </AccordionItem>
                  </ScrollAnimate>
                  <ScrollAnimate delay={400}>
                    <AccordionItem value="item-3" className="border-none">
                      <AccordionTrigger className="text-left bg-muted/50 hover:bg-muted rounded-lg px-6 py-4 [&[data-state=open]]:bg-muted [&[data-state=open]]:rounded-b-none">
                        <span className="font-medium">How do I receive payments?</span>
                      </AccordionTrigger>
                      <AccordionContent className="bg-muted/50 rounded-b-lg px-6 py-4 text-muted-foreground">
                        For mobile money payments, funds are sent directly to your configured mobile money account. For crypto payments, funds are sent to your connected wallet address. You&apos;ll receive instant notifications when payments are completed.
                      </AccordionContent>
                    </AccordionItem>
                  </ScrollAnimate>
                  <ScrollAnimate delay={500}>
                    <AccordionItem value="item-4" className="border-none">
                      <AccordionTrigger className="text-left bg-muted/50 hover:bg-muted rounded-lg px-6 py-4 [&[data-state=open]]:bg-muted [&[data-state=open]]:rounded-b-none">
                        <span className="font-medium">Is Zyra secure?</span>
                      </AccordionTrigger>
                      <AccordionContent className="bg-muted/50 rounded-b-lg px-6 py-4 text-muted-foreground">
                        Yes, Zyra uses bank-level encryption and security measures. Zyra encrypts managed Testnet wallet keys before storage. Mobile money payments are processed through payment providers.
                      </AccordionContent>
                    </AccordionItem>
                  </ScrollAnimate>
                  <ScrollAnimate delay={600}>
                    <AccordionItem value="item-5" className="border-none">
                      <AccordionTrigger className="text-left bg-muted/50 hover:bg-muted rounded-lg px-6 py-4 [&[data-state=open]]:bg-muted [&[data-state=open]]:rounded-b-none">
                        <span className="font-medium">Can I export my invoices?</span>
                      </AccordionTrigger>
                      <AccordionContent className="bg-muted/50 rounded-b-lg px-6 py-4 text-muted-foreground">
                        Yes! You can export your invoices as PDFs or Excel files. Use the export feature in your dashboard to download individual invoices or bulk export all your invoices for accounting purposes.
                      </AccordionContent>
                    </AccordionItem>
                  </ScrollAnimate>
                  <ScrollAnimate delay={700}>
                    <AccordionItem value="item-6" className="border-none">
                      <AccordionTrigger className="text-left bg-muted/50 hover:bg-muted rounded-lg px-6 py-4 [&[data-state=open]]:bg-muted [&[data-state=open]]:rounded-b-none">
                        <span className="font-medium">What currencies can I use?</span>
                      </AccordionTrigger>
                      <AccordionContent className="bg-muted/50 rounded-b-lg px-6 py-4 text-muted-foreground">
                        You can price your invoices in Ghana Cedi (GHS) or US Dollars (USD). The system automatically handles currency conversion for crypto payments based on real-time exchange rates.
                      </AccordionContent>
                    </AccordionItem>
                  </ScrollAnimate>
                </Accordion>
              </div>
            </div>



            {/* Footer */}
            <footer className="mt-32 pt-16 border-t border-border/50">
              <div className="max-w-6xl mx-auto px-6">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-12 mb-12">
                  {/* Brand */}
                  <div>
                    <div className="flex items-center gap-2 mb-4">
                      <Image
                        src="/zyra-logo.png"
                        alt="Zyra"
                        width={100}
                        height={32}
                        className="h-6 w-auto"
                      />
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Modern invoicing made simple. Accept payments via mobile money and crypto.
                    </p>
                  </div>

                  {/* Product */}
                  <div>
                    <h4 className="font-semibold mb-4">Product</h4>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      <li>
                        <Link href="/docs" className="hover:text-foreground transition-colors">
                          Documentation
                        </Link>
                      </li>
                      <li>
                        <a href="#" className="hover:text-foreground transition-colors">
                          Features
                        </a>
                      </li>
                      <li>
                        <a href="#" className="hover:text-foreground transition-colors">
                          Pricing
                        </a>
                      </li>
                    </ul>
                  </div>

                  {/* Company */}
                  <div>
                    <h4 className="font-semibold mb-4">Company</h4>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      <li>
                        <a href="#" className="hover:text-foreground transition-colors">
                          About
                        </a>
                      </li>
                      <li>
                        <a href="#" className="hover:text-foreground transition-colors">
                          Blog
                        </a>
                      </li>
                      <li>
                        <a href="#" className="hover:text-foreground transition-colors">
                          Contact
                        </a>
                      </li>
                    </ul>
                  </div>

                  {/* Social */}
                  <div>
                    <h4 className="font-semibold mb-4">Follow Us</h4>
                    <div className="flex gap-3">
                      <a
                        href="https://x.com/myzyraxyz"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 rounded-lg bg-muted/50 hover:bg-muted transition-colors"
                        aria-label="Twitter"
                      >
                        <SocialLink className="h-5 w-5" />
                      </a>
                      <a
                        href="https://t.me/myzyra_xyz"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 rounded-lg bg-muted/50 hover:bg-muted transition-colors"
                        aria-label="Telegram"
                      >
                        <Send className="h-5 w-5" />
                      </a>
                    </div>
                  </div>
                </div>

                {/* Bottom Footer */}
                <div className="border-t border-border/50 pt-8 pb-8">
                  <div className="flex flex-col md:flex-row justify-between items-center gap-4 text-sm text-muted-foreground">
                    <p>&copy; 2026 Zyra. All rights reserved.</p>
                    <div className="flex gap-6">
                      <a href="#" className="hover:text-foreground transition-colors">
                        Privacy Policy
                      </a>
                      <a href="#" className="hover:text-foreground transition-colors">
                        Terms of Service
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </footer>

          </div>
        </main>
      </div>
    );
  }

  if (!localShop && !access.restoring && !access.data?.authorized) return <MerchantLogin access={access} />;

  if (localShop && shop.signedOut) return <SignedOutHome />;
  if (localShop && !shop.data && shop.error) return <SignedOutHome error={shop.error} />;
  if (localShop && !shop.data) return <div className="work-loading" role="status" aria-label="Loading Zyra" />;
  if (localShop ? !shop.data : loading || !account || !access.data?.authorized) {
    return (
      <div className="min-h-screen bg-background">
        <header className="border-b border-border bg-card">
          <div className="flex items-center justify-between px-4 md:px-6 py-3 md:py-4 gap-2 md:gap-4">
            {brand?.assets?.logo?.[theme] ? (
              <div className="flex items-center gap-2 md:gap-3 min-w-0">
                <Image
                  src={brand.assets.logo[theme]!}
                  alt={brand.assets.logo[theme] === "/zyra-logo.png" ? "Zyra" : brand.name || "Company"}
                  width={120}
                  height={24}
                  className="h-5 md:h-6 w-auto"
                />
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <FileText className="size-5 md:size-6" />
                <h1 className="text-base md:text-xl font-bold">Zyra</h1>
              </div>
            )}
            <ThemeToggle />
          </div>
        </header>
        <main className="p-4 md:p-8">
          <div className="mb-4 md:mb-6">
            <h1 className="text-2xl md:text-4xl font-bold tracking-tight mb-2 md:mb-3">Dashboard</h1>
            <p className="text-xs md:text-base text-muted-foreground">Manage your invoices and track payments</p>
          </div>

          <div className="space-y-4 md:space-y-6">
            {/* Loading Stats Cards */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 md:gap-6">
              {[1, 2, 3].map((i) => (
                <Card key={i}>
                  <CardContent className="px-3 md:px-6 py-3 md:py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="space-y-2 flex-1">
                        <div className="h-3 md:h-4 w-16 md:w-20 bg-muted animate-pulse rounded"></div>
                        <div className="h-6 md:h-8 w-8 md:w-12 bg-muted animate-pulse rounded"></div>
                      </div>
                      <div className="h-6 md:h-8 w-6 md:w-8 bg-muted animate-pulse rounded flex-shrink-0"></div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Loading Table */}
            <Card className="shadow-lg">
              <CardHeader className="pb-3 md:pb-4">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg md:text-xl font-semibold">Recent Invoices</CardTitle>

                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="rounded-lg border border-border/50 overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/30 hover:bg-muted/30 border-border/50">
                        <TableHead className="font-semibold text-xs md:text-sm">Invoice</TableHead>
                        <TableHead className="font-semibold text-xs md:text-sm hidden sm:table-cell">Amount</TableHead>
                        <TableHead className="font-semibold text-xs md:text-sm">Status</TableHead>
                        <TableHead className="font-semibold text-xs md:text-sm hidden sm:table-cell">Created</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[1, 2, 3].map((i) => (
                        <TableRow key={i}>
                          <TableCell className="py-3 md:py-4">
                            <div className="h-3 md:h-4 w-20 md:w-24 bg-muted animate-pulse rounded"></div>
                          </TableCell>
                          <TableCell className="py-3 md:py-4 hidden sm:table-cell">
                            <div className="h-3 md:h-4 w-12 md:w-16 bg-muted animate-pulse rounded"></div>
                          </TableCell>
                          <TableCell className="py-3 md:py-4">
                            <div className="h-4 md:h-5 w-10 md:w-12 bg-muted animate-pulse rounded-full"></div>
                          </TableCell>
                          <TableCell className="py-3 md:py-4 hidden sm:table-cell">
                            <div className="h-3 md:h-4 w-16 md:w-20 bg-muted animate-pulse rounded"></div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="work work-home" id="overview" data-sidebar={localShop} onKeyDown={e => {
      if (e.key === "Escape" && menuOpen && !document.querySelector('[role="dialog"]')) {
        setMenuOpen(false);
        document.getElementById("business-menu")?.focus();
      }
    }}>
      <header className="border-b border-border bg-card">
        <div className="flex items-center justify-between py-3 md:py-4 gap-2">
          <div className="flex items-center gap-2">
            {localShop && <button id="business-menu" aria-label="Business menu" aria-expanded={menuOpen}
              aria-controls="business-sidebar" onClick={() => setMenuOpen(open => !open)}>
              {menuOpen ? <X size={21} /> : <Menu size={21} />}
            </button>}
            <span className="work-logo" aria-label="Zyra" role="img" />
            {localShop && <span className="work-breadcrumb">Dashboard</span>}
          </div>
          <div className="flex items-center gap-2 md:gap-4">
            <ThemeToggle />
            {(!localShop || shop.can("sales.create")) && <Panel
              open={isModalOpen}
              onOpenChange={setIsModalOpen}
              title="Create invoice"
              hint={localShop ? "Test invoice · Choose how your customer will pay." : "Enter the sale and payment details."}
              trigger={<Button><Plus />Create invoice</Button>}
            >
                {localShop ? <LocalInvoice shop={shop} done={invoice => {setIsModalOpen(false);if(invoice)setSelectedInvoice(invoice)}} /> : access.data && <PaymentForm merchantAddress={merchantAddress} verified={access.data.state === "approved"} sandbox={access.data.mode === "sandbox"} testPaystack={access.data.testPaystack} receiver={stellarReceiver} onSuccess={handleInvoiceCreated} />}
            </Panel>}

            <Dialog open={!!createdLink} onOpenChange={open => { if (!open) setCreatedLink(""); }}>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>Invoice created</DialogTitle>
                  <DialogDescription>Share this link with your customer. They can use it once payments are enabled.</DialogDescription>
                </DialogHeader>
                <a className="break-all text-sm underline" href={createdLink}>{createdLink}</a>
                <Button onClick={() => navigator.clipboard.writeText(createdLink).then(() => setCreatedLink("")).catch(() => window.prompt("Copy this link", createdLink))}>Copy invoice link</Button>
              </DialogContent>
            </Dialog>
            {/* Interest Form Dialog - Shows only on the main app experience after creating an invoice */}
            {isMainAppExperience && (
              <Dialog open={showInterestFormAfterInvoice} onOpenChange={setShowInterestFormAfterInvoice}>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>Customize Your Zyra Experience</DialogTitle>
                    <DialogDescription>
                      To customize Zyra for your business, please share your details with us
                    </DialogDescription>
                  </DialogHeader>
                  <ContactInterestForm 
                    onSuccess={() => setShowInterestFormAfterInvoice(false)}
                  />
                </DialogContent>
              </Dialog>
            )}

            {!localShop && <>
            <div className="hidden sm:flex items-center gap-2 md:gap-3">
              <DisconnectButton variant="outline" size="sm" className="text-xs">
                {access.email ? "Sign out" : "Disconnect"}
              </DisconnectButton>
            </div>
            <div className="sm:hidden">
              <DisconnectButton variant="outline" size="sm" className="text-xs px-2">
                {access.email ? "Sign out" : "Disconnect"}
              </DisconnectButton>
            </div>
            </>}
          </div>
        </div>
      </header>

      {localShop && <aside id="business-sidebar" data-open={menuOpen}>
        <span className="work-logo" role="img" aria-label="Zyra" />
        <LocalTools section={management ?? (daily ? "daily" : section === "#invoices" ? "invoices" : "overview")} shop={shop} closeMenu={() => setMenuOpen(false)} />
        <div className="side-account">
          <div className="work-identity">
            <Profile name={brand?.name || "Zyra"} />
            <div><strong title={brand?.name}>{brand?.name}</strong><p>{shop.data?.role}</p></div>
          </div>
          <ShopSignOut shop={shop} />
        </div>
      </aside>}
      <main className="p-4 md:p-8">
        {management ? <Management openInvoice={setSelectedInvoice} shop={shop} section={management}/> : daily && shop.data ? <DailySales key={shop.data.session} context={shop.data.session}
          business={shop.data.name} slug={shop.data.slug} canReadHistory={shop.can("reports.read")}
          invoices={shop.data.invoices} /> : <>
        <div className="mb-4 md:mb-6">
          <div className="work-identity">
            <div>
              <p>{localShop ? (ledger ? shop.data?.name : shop.data?.role) + " · Test payments only" : "Sales overview"}</p>
              <h1>{ledger ? "Invoices" : brand?.name || "Dashboard"}</h1>
            </div>
            {shop.error && <p role="alert">{shop.error}</p>}
          </div>
          {savedInvoices.length > 0 && <section className="my-4 space-y-3 rounded-xl border p-4">
            <h2 className="font-semibold">Unpaid MoMo and card invoices</h2>
            {savedInvoices.map(invoice => <div key={invoice.id} className="flex flex-wrap justify-between gap-3 text-sm">
              <Link className="zy-button" data-kind="secondary" href={"/pay/" + invoice.id}>{invoice.title} · {invoice.currency} {(Number(invoice.amount) / 100).toFixed(2)}</Link>
              <CopyLink path={"/pay/" + invoice.id} />
            </div>)}
          </section>}
          {!localShop && account && access.data && <>
          <MerchantBar merchant={access.data} slug={slug}>
            <Dialog key={account.address + (slug || "")}>
              <DialogTrigger className="underline underline-offset-4">Payment settings</DialogTrigger>
              <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>Payment settings</DialogTitle>
                  <DialogDescription>Account details and recovery options</DialogDescription>
                </DialogHeader>
                <div className="space-y-1 text-sm">
                  <p className="font-medium">Receiving wallet</p>
                  <p className="break-all font-mono text-muted-foreground">{merchantAddress}</p>
                </div>
                {access.data.contactEmail && !access.email && <EmailAccess account={account}
                  email={access.data.contactEmail} linked={!!access.data.linked} refresh={access.refresh} />}
                <MerchantWalletNotice account={account} slug={slug} wallet={merchantWallet} />
              </DialogContent>
            </Dialog>
          </MerchantBar>
          <WalletSetup wallet={merchantWallet} />
          </>}
        </div>

        <div className="space-y-4 md:space-y-6">
          {!ledger && <div className="work-metrics" data-sales={!localShop || shop.can("sales.read")}>
            {salesDashboardMode ? (
              (!localShop || shop.can("sales.read")) && <>
                <Card>
                  <CardContent className="px-3 md:px-6 py-3 md:py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 w-full">
                        <p className="text-xs md:text-sm font-medium text-muted-foreground truncate">Today</p>
                        <p className="text-xl md:text-2xl font-bold">{metricAmount(salesAnalytics.today)}</p>
                      </div>
                      <FileText className="h-6 md:h-8 w-6 md:w-8 text-muted-foreground flex-shrink-0" />
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="px-3 md:px-6 py-3 md:py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs md:text-sm font-medium text-muted-foreground truncate">Last 7 days</p>
                        <p className="text-xl md:text-2xl font-bold">{metricAmount(salesAnalytics.week)}</p>
                      </div>
                      <TrendingUp className="h-6 md:h-8 w-6 md:w-8 text-muted-foreground flex-shrink-0" />
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="px-3 md:px-6 py-3 md:py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs md:text-sm font-medium text-muted-foreground truncate">All time</p>
                        <p className="text-xl md:text-2xl font-bold">{metricAmount(salesAnalytics.allTime)}</p>
                      </div>
                      <Check className="h-6 md:h-8 w-6 md:w-8 text-green-600 flex-shrink-0" />
                    </div>
                  </CardContent>
                </Card>
                {(!localShop || shop.can("reports.read")) && <Dialog>
                  <Card className="metric-action">
                    <CardContent>
                      <p>Profit</p>
                      <p className="text-green-600">{metricAmount(salesAnalytics.profit)}</p>
                      <DialogTrigger aria-label="View profit breakdown"><ChevronRight size={17} /></DialogTrigger>
                    </CardContent>
                  </Card>
                  <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                      <DialogTitle>Profit Breakdown</DialogTitle>
                      <DialogDescription>Tap each sale to see the item-level profit behind it.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3">
                      <div className="rounded-lg border border-border/50 bg-muted/30 p-3 md:p-4">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-medium text-muted-foreground">Total profit</p>
                          <p className="text-lg font-semibold text-green-600">{formatCurrency(profitBreakdown.totalProfit)}</p>
                        </div>
                      </div>
                      {profitBreakdown.sales.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No profit breakdown available yet.</p>
                      ) : (
                        <Accordion type="multiple" className="space-y-2">
                          {profitBreakdown.sales.map((sale) => (
                            <AccordionItem key={sale.id} value={sale.id} className="rounded-lg border border-border/50 px-3">
                              <AccordionTrigger className="py-3 text-left">
                                <div className="flex flex-col items-start gap-1 text-sm">
                                  <div className="flex w-full items-center justify-between gap-3">
                                    <span className="font-medium">{sale.label}</span>
                                    <span className="font-semibold text-green-600">{formatCurrency(sale.profit)}</span>
                                  </div>
                                  <span className="text-xs text-muted-foreground">
                                    {sale.createdAt ? new Date(sale.createdAt).toLocaleDateString("en-GH", {
                                      day: "numeric",
                                      month: "short",
                                      year: "numeric",
                                    }) : "Unknown date"}
                                  </span>
                                </div>
                              </AccordionTrigger>
                              <AccordionContent className="pb-3">
                                <div className="space-y-2 text-sm">
                                  {sale.items.map((item) => (
                                    <div key={item.id} className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2">
                                      <div>
                                        <p className="font-medium">{item.name}</p>
                                        <p className="text-xs text-muted-foreground">Qty {item.quantity}</p>
                                      </div>
                                      <div className="text-right">
                                        <p className="font-medium text-green-600">{formatCurrency(item.profit)}</p>
                                        <p className="text-xs text-muted-foreground">Revenue {formatCurrency(item.revenue)} • Cost {formatCurrency(item.cost)}</p>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </AccordionContent>
                            </AccordionItem>
                          ))}
                        </Accordion>
                      )}
                    </div>
                  </DialogContent>
                </Dialog>}
              </>
            ) : (
              <>
                <Card>
                  <CardContent className="px-3 md:px-6 py-3 md:py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs md:text-sm font-medium text-muted-foreground truncate">Total Sales</p>
                        <p className="text-2xl md:text-3xl font-bold">{paymentLinks.length + mobileMoneyInvoices.length + savedInvoices.length}</p>
                      </div>
                      <FileText className="h-6 md:h-8 w-6 md:w-8 text-muted-foreground flex-shrink-0" />
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="px-3 md:px-6 py-3 md:py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs md:text-sm font-medium text-muted-foreground truncate">Completed Sales</p>
                        <p className="text-2xl md:text-3xl font-bold text-green-600">
                          {paymentLinks.filter(link => getPaymentStatus(link.id) === 'Paid').length + mobileMoneyInvoices.length}
                        </p>
                      </div>
                      <div className="h-6 md:h-8 w-6 md:w-8 rounded-full bg-green-600/20 border border-green-600/30 flex items-center justify-center flex-shrink-0">
                        <Check className="h-3 md:h-4 w-3 md:w-4 text-green-600" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="px-3 md:px-6 py-3 md:py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs md:text-sm font-medium text-muted-foreground truncate">Pending Sales</p>
                        <p className="text-2xl md:text-3xl font-bold">
                          {paymentLinks.filter(link => getPaymentStatus(link.id) === 'Unpaid').length + savedInvoices.length}
                        </p>
                      </div>
                      <div className="h-6 md:h-8 w-6 md:w-8 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                        <Clock className="h-3 md:h-4 w-3 md:w-4 text-muted-foreground" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </>
            )}
            {salesDashboardMode && (!localShop || shop.can("stock.read")) && (
              <Card className="metric-action">
                <CardContent>
                  <p>Stock on hand</p>
                  <p>{brand?.inventory?.items?.reduce((total, item) => total + (item.quantity || 0), 0) ?? 0}</p>
                  <button aria-label="View inventory" onClick={() => { if (localShop) location.hash = "stock"; else setInventoryDialogOpen(true); }}>
                    <ChevronRight size={17} />
                  </button>
                </CardContent>
              </Card>
            )}
          </div>}

          {(!localShop || shop.can("sales.read")) && <>
          {!recent && <Card id="invoice-filters" className="work-filters">
            <CardContent className="pt-0">
              <AdvancedFilter
                filters={filters}
                onFiltersChange={setFilters}
                onClearFilters={clearFilters}
                manualPaymentsOnly={false}
                salesDashboardMode={salesDashboardMode}
              />
            </CardContent>
          </Card>}

          <Card className="work-ledger" data-recent={recent}>
            <CardHeader className="pb-3 md:pb-4">
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3 md:gap-4">
                <div className="flex items-center gap-3 md:gap-4">
                  <CardTitle className="text-lg md:text-xl font-semibold">{recent?"Recent invoices":"Invoices"}</CardTitle>
                  <div className="text-xs md:text-sm text-muted-foreground whitespace-nowrap">
                    {filteredAndSortedInvoices.length} of {getAllInvoices().length}
                  </div>
                </div>
                <div className="flex items-center gap-2 w-full md:w-auto">
                  {recent?<a className="zy-button" data-kind="secondary" href="#invoices">View all invoices <ChevronRight size={16}/></a>:<>
                  <ExportInvoices invoices={filteredAndSortedInvoices} />
                  <select
                    value={`${sortBy}-${sortOrder}`}
                    onChange={(e) => {
                      const [field, order] = e.target.value.split('-');
                      setSortBy(field);
                      setSortOrder(order as "asc" | "desc");
                    }}
                    aria-label="Sort invoices"
                    className="px-2 md:px-3 py-1 text-xs md:text-sm border border-border rounded-md bg-background"
                  >
                    <option value="date-desc">Newest</option>
                    <option value="date-asc">Oldest</option>
                    <option value="amount-desc">Amount (High)</option>
                    <option value="amount-asc">Amount (Low)</option>
                    <option value="customer-asc">Customer (A-Z)</option>
                    <option value="customer-desc">Customer (Z-A)</option>
                  </select></>}
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <div className="rounded-lg border border-border/50 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30 hover:bg-muted/30 border-border/50">
                      <TableHead className="font-semibold text-xs md:text-sm">Invoice</TableHead>
                      <TableHead className="font-semibold text-xs md:text-sm hidden sm:table-cell">Amount</TableHead>
                      <TableHead className="font-semibold text-xs md:text-sm hidden md:table-cell">Method</TableHead>
                      <TableHead className="font-semibold text-xs md:text-sm">Status</TableHead>
                      <TableHead className="font-semibold text-xs md:text-sm hidden sm:table-cell">Created</TableHead>
                      <TableHead className="font-semibold text-xs md:text-sm">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredAndSortedInvoices.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-8 md:py-12">
                          <div className="flex flex-col items-center gap-2 md:gap-3">
                            <span className="work-empty" aria-hidden="true" />
                            <div className="px-4">
                              <p className="font-medium text-muted-foreground text-sm md:text-base">
                                {getAllInvoices().length === 0 ? "No invoices yet" : "No invoices match your filters"}
                              </p>
                              <p className="text-xs md:text-sm text-muted-foreground/70">
                                {getAllInvoices().length === 0 
                                  ? "Your sales will appear here"
                                  : "Try adjusting your search criteria"}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : (
                      groupedInvoicesByDay.map((group) => (
                        <Fragment key={group.dateKey || "all"}>
                          {salesDashboardMode && group.dateKey ? (
                            <TableRow className="bg-muted/20 hover:bg-muted/20 border-border/50">
                              <TableCell colSpan={6} className="py-2 px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                {group.label}
                              </TableCell>
                            </TableRow>
                          ) : null}
                          {group.invoices.map((invoice) => (
                            <TableRow
                              key={invoice.id}
                              className="cursor-pointer hover:bg-muted/50 transition-colors border-border/50"
                              onClick={() => {
                                if (salesDashboardMode) {
                                  openInvoiceDetails(invoice);
                                } else if (invoice.paymentMethod !== "crypto") {
                                  window.open(`/invoice/${invoice.id}`, '_blank');
                                } else {
                                  window.open(`/${invoice.id}`, '_blank');
                                }
                              }}
                            >
                              <TableCell className="font-medium py-3 md:py-4 text-xs md:text-sm">
                                <div className="truncate">
                                  {invoice.paymentMethod !== "crypto"
                                    ? invoice.metadata?.customer_name || invoice.title
                                    : invoice.title
                                  }
                                </div>
                                <div className="md:hidden text-xs text-muted-foreground mt-1">
                                  {invoice.paymentMethod !== "crypto"
                                    ? `${invoice.metadata?.original_amount} ${invoice.metadata?.original_currency}`
                                    : (invoice.priceUsd 
                                      ? formatUsdAmount(invoice.amount, invoice.destinationToken?.decimals, invoice.priceUsd) ||
                                        `${formatAmount(invoice.amount, invoice.destinationToken?.decimals)} ${invoice.destinationToken?.symbol}`
                                      : `${formatAmount(invoice.amount, invoice.destinationToken?.decimals)} ${invoice.destinationToken?.symbol}`
                                    )
                                  }
                                </div>
                              </TableCell>
                              <TableCell className="py-3 md:py-4 text-xs md:text-sm hidden sm:table-cell font-mono font-medium">
                                {invoice.paymentMethod !== "crypto"
                                  ? `${invoice.metadata?.original_amount} ${invoice.metadata?.original_currency}`
                                  : (invoice.priceUsd 
                                    ? formatUsdAmount(invoice.amount, invoice.destinationToken?.decimals, invoice.priceUsd) ||
                                      `${formatAmount(invoice.amount, invoice.destinationToken?.decimals)} ${invoice.destinationToken?.symbol}`
                                    : `${formatAmount(invoice.amount, invoice.destinationToken?.decimals)} ${invoice.destinationToken?.symbol}`
                                  )
                                }
                              </TableCell>
                              <TableCell className="py-3 md:py-4 hidden md:table-cell">
                                <Badge variant="outline" className="text-xs whitespace-nowrap">
                                  {invoice.paymentMethod !== "crypto"
                                    ? invoice.paymentMethod === "cash" ? "Cash" : invoice.paymentMethod === "card" ? "Card" : "Mobile Money"
                                    : `Crypto`
                                  }
                                </Badge>
                              </TableCell>
                              <TableCell className="py-3 md:py-4">
                                <Badge
                                  variant={invoice.status === 'Paid' ? 'default' : 'secondary'}
                                  className={`text-xs whitespace-nowrap ${invoice.status === 'Paid' ? 'bg-green-600/20 hover:bg-green-600/20 border border-green-600 text-green-600' : ''}`}
                                >
                                  {invoice.status === 'Paid' && <Check className="h-2 md:h-3 w-2 md:w-3 mr-1" />}
                                  {invoice.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="py-3 md:py-4 text-muted-foreground text-xs md:text-sm hidden sm:table-cell">
                                {formatDate(invoice.createdAt)}
                              </TableCell>
                              <TableCell className="py-3 md:py-4">
                                <div className="work-row-actions flex flex-wrap items-center gap-2">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (salesDashboardMode) {
                                        openInvoiceDetails(invoice);
                                      } else if (invoice.paymentMethod !== "crypto") {
                                        window.open(`/invoice/${invoice.id}`, '_blank');
                                      } else {
                                        window.open(`/${invoice.id}`, '_blank');
                                      }
                                    }}
                                    className="text-xs"
                                  >
                                    <Eye className="h-3 w-3 mr-1" />
                                    <span className="max-sm:sr-only">{salesDashboardMode ? "View" : "Open"}</span>
                                  </Button>
                                  {localShop && invoice.checkoutPath ? (
                                    <InvoiceActions path={invoice.checkoutPath} />
                                  ) : localShop ? shop.can("sales.create") && invoice.status === "Unpaid" && (
                                    <Button size="sm" disabled={shop.busy}
                                      onClick={e => {
                                        e.stopPropagation();
                                        void shop.run({ action: "record", invoiceId: invoice.id });
                                      }}>
                                      {invoice.paymentMethod === "cash" ? "Record cash" : "Record MoMo"}
                                    </Button>
                                  ) : salesDashboardMode && (
                                    <Button
                                      variant="destructive"
                                      size="sm"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleDeleteInvoice(invoice);
                                      }}
                                      disabled={deletingInvoiceId === invoice.id}
                                      className="text-xs"
                                    >
                                      <Trash2 className="h-3 w-3 mr-1" />
                                      <span className="hidden sm:inline">{deletingInvoiceId === invoice.id ? "Deleting" : "Delete"}</span>
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </Fragment>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
          </>}
        </div>
        </>}
      </main>

      {/* Inventory Dialog */}
      <InventoryDialog
        open={inventoryDialogOpen}
        onOpenChange={setInventoryDialogOpen}
        inventory={brand?.inventory || { items: [] }}
      />

      <Panel open={Boolean(selectedInvoice)} onOpenChange={(open) => !open && closeInvoiceDetails()}
        title="Sale details" hint={selectedInvoice?.title || "Details for the recorded sale"}>
          {selectedInvoice && (
            <div className="space-y-4">
              {selectedInvoice.dueDate && <div className="work-status"><span>Payment due</span><strong>{selectedInvoice.dueDate}</strong></div>}
              {selectedInvoice.checkoutPath && <InvoiceActions path={selectedInvoice.checkoutPath} />}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border/50 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">{selectedInvoice.metadata?.customer_name ? "Customer" : "Invoice"}</p>
                  <p className="mt-1 font-medium">{selectedInvoice.metadata?.customer_name || selectedInvoice.title}</p>
                  {selectedInvoice.metadata?.phone_number && (
                    <p className="text-sm text-muted-foreground">{selectedInvoice.metadata.phone_number}</p>
                  )}
                </div>
                <div className="rounded-lg border border-border/50 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount</p>
                  <p className="mt-1 font-semibold">{selectedInvoice.paymentMethod === "crypto"
                    ? getInvoiceAmount(selectedInvoice) + " USDC"
                    : formatCurrency(getInvoiceAmount(selectedInvoice))}</p>
                  {selectedInvoice.paymentMethod === "crypto" && (
                    <p className="text-sm text-muted-foreground">{selectedInvoice.currency}</p>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border/50 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Method</p>
                  <p className="mt-1 font-medium">
                    {selectedInvoice.paymentMethod === "cash" ? "Cash" : selectedInvoice.paymentMethod === "card"
                      ? "Card"
                      : selectedInvoice.paymentMethod === "mobile_money"
                        ? "Mobile Money"
                        : "Crypto"}
                  </p>
                </div>
                <div className="rounded-lg border border-border/50 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Status</p>
                  <p className="mt-1 font-medium">{selectedInvoice.status}</p>
                </div>
              </div>

              <div className="rounded-lg border border-border/50 p-3">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Recorded On</p>
                <p className="mt-1 font-medium">{formatDate(selectedInvoice.createdAt)}</p>
                {selectedInvoice.reference && (
                  <p className="mt-1 text-sm text-muted-foreground">Reference: {selectedInvoice.reference}</p>
                )}
              </div>

              {(selectedInvoice.metadata as { selectedItems?: Array<{ id: string; name: string; price: number; costPrice?: number; quantity: number }> } | undefined)?.selectedItems?.length ? (
                <div className="rounded-lg border border-border/50 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Recorded Items</p>
                  <div className="mt-2 space-y-2">
                    {(selectedInvoice.metadata as { selectedItems?: Array<{ id: string; name: string; price: number; costPrice?: number; quantity: number }> } | undefined)?.selectedItems?.map((item) => (
                      <div key={item.id} className="flex items-center justify-between rounded-md bg-muted/30 px-3 py-2">
                        <div>
                          <p className="font-medium">{item.name}</p>
                          <p className="text-sm text-muted-foreground">Qty: {item.quantity}</p>
                        </div>
                        <p className="font-medium">{formatCurrency(item.price * item.quantity)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {selectedInvoice.description && (
                <div className="rounded-lg border border-border/50 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Description</p>
                  <p className="mt-1 text-sm">{selectedInvoice.description}</p>
                </div>
              )}

              {!localShop && <div className="flex justify-end">
                <Button
                  variant="destructive"
                  onClick={() => void handleDeleteInvoice(selectedInvoice)}
                  disabled={deletingInvoiceId === selectedInvoice.id}
                >
                  {deletingInvoiceId === selectedInvoice.id ? "Deleting..." : "Delete Sale"}
                </Button>
              </div>}
            </div>
          )}
      </Panel>
    </div>
  );
}
