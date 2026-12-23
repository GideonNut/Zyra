"use client";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";
import { Button as Action } from "@/design-system";
import { Menu, X, Copy, ArrowUpRight, ChevronRight, RefreshCw } from "@/design-system/icons";
import { BrandLine, Panel, Profile } from "@/components/workspace";

import { Management, managementSection, LocalLogin, useLocalShop, LocalInvoice, LocalTools, ShopSignOut } from "@/components/local-shop";
import { DailySales } from "@/components/daily-sales";
import { useSyncExternalStore, Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { STELLAR_DECIMALS } from "@/lib/stellar";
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
import { FileText, Plus, Check, Eye } from "@/design-system/icons";
import { ThemeToggle } from "@/components/theme-toggle";
import { AdvancedFilter, FilterState } from "@/components/ui/advanced-filter";
import { ExportInvoices } from "@/components/export-invoices";
import { filterInvoices, sortInvoices, Invoice, getInvoiceAmount } from "@/lib/invoice-filtering";
import { TrendingUp } from "@/design-system/icons";
import { useSearchParams } from "next/navigation";
import { Landing } from "@/components/landing/landing";
import Link from "next/link";

function SignedOutHome({ error }: { error?: string }) {
  const params = useSearchParams();
  // Keep identity verification callbacks on the existing sign-in path.
  if (params.has("access") || params.has("verificationSessionId") || params.has("status")) {
    if (error) return (
      <div className="work work-access">
        <BrandLine label="Merchant access" />
        <main className="work-card access-error" aria-labelledby="access-title">
          <div role="alert">
            <h1 id="access-title">Sign-in unavailable</h1>
            <p>We couldn’t reach your account. Wait a moment and try again.</p>
          </div>
          <div className="access-recovery">
            <Button onClick={() => location.reload()}><RefreshCw size={17} />Try again</Button>
            <Link href="/" className="zy-button" data-kind="secondary">Back to home</Link>
          </div>
        </main>
      </div>
    );
    return <LocalLogin recovery={params.get("access") === "recover"} />;
  }
  return <Landing />;
}

export default function Home() {
  return <Dashboard />;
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
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const shop = useLocalShop();
  const management = managementSection(shop, section);
  const ledger = section === "#invoices" && shop.can("sales.read");
  const daily = section === "#daily-sales" && (shop.can("reports.read") || shop.can("shifts.close"));
  useEffect(() => {
    if (!shop.data?.session) return;
    if (daily || management || ledger) window.scrollTo(0, 0);
  }, [section, daily, management, ledger, shop.data?.session]);
  const brand = shop.brand;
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

  const getAllInvoices = useCallback((): Invoice[] => shop.data?.invoices ?? [], [shop.data]);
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
      const createdAt = (invoice.paidAt || invoice.createdAt) || new Date().toISOString();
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
      if (Array.isArray(selectedItems) && (selectedItems.every(i=>i.costPrice!=null)) && brand?.inventory?.enabled) {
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
      if (!Array.isArray(selectedItems) || !brand?.inventory?.enabled || (selectedItems.some(i=>i.costPrice==null))) return acc;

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

  const recent = !ledger;
  const filteredAndSortedInvoices = recent ? getAllInvoices().slice(0,5) : sortInvoices(
    filterInvoices(getAllInvoices(), filters),
    sortBy,
    sortOrder
  );

  const groupedInvoicesByDay = useMemo(() => {
    if ((ledger && (sortBy!=="date" || sortOrder!=="desc"))) {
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
  }, [filteredAndSortedInvoices, ledger, sortBy, sortOrder]);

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

  if (shop.signedOut) return <SignedOutHome />;
  if (!shop.data && shop.error) return <SignedOutHome error={shop.error} />;
  if (!shop.data) return <div className="work-loading" role="status" aria-label="Loading Zyra" />;

  return (
    <div className="work work-home" id="overview" data-sidebar="true" onKeyDown={e => {
      if (e.key === "Escape" && menuOpen && !document.querySelector('[role="dialog"]')) {
        setMenuOpen(false);
        document.getElementById("business-menu")?.focus();
      }
    }}>
      <header className="border-b border-border bg-card">
        <div className="flex items-center justify-between py-3 md:py-4 gap-2">
          <div className="flex items-center gap-2">
            <button id="business-menu" aria-label="Business menu" aria-expanded={menuOpen}
              aria-controls="business-sidebar" onClick={() => setMenuOpen(open => !open)}>
              {menuOpen ? <X size={21} /> : <Menu size={21} />}
            </button>
            <span className="work-logo" aria-label="Zyra" role="img" />
            <span className="work-breadcrumb">Test payments only</span>
          </div>
          <div className="flex items-center gap-2 md:gap-4">
            <ThemeToggle />
            {(shop.can("sales.create")) && <Panel
              open={isModalOpen}
              onOpenChange={setIsModalOpen}
              title="Create invoice"
              trigger={<Button><Plus />Create invoice</Button>}
            >
                <LocalInvoice shop={shop} done={invoice => {setIsModalOpen(false);if(invoice)setSelectedInvoice(invoice)}} />
            </Panel>}
          </div>
        </div>
      </header>

      <aside id="business-sidebar" data-open={menuOpen}>
        <span className="work-logo" role="img" aria-label="Zyra" />
        <LocalTools section={management ?? (daily ? "daily" : section === "#invoices" ? "invoices" : "overview")} shop={shop} closeMenu={() => setMenuOpen(false)} />
        <div className="side-account">
          <div className="work-identity">
            <Profile name={brand?.name || "Zyra"} />
            <div><strong title={brand?.name}>{brand?.name}</strong><p>{shop.data?.role}</p></div>
          </div>
          <ShopSignOut shop={shop} />
        </div>
      </aside>
      <main className="p-4 md:p-8">
        {management ? <Management openInvoice={setSelectedInvoice} shop={shop} section={management}/> : daily && shop.data ? <DailySales key={shop.data.session} context={shop.data.session}
          business={shop.data.name} slug={shop.data.slug} canReadHistory={shop.can("reports.read")}
          invoices={shop.data.invoices} /> : <>
        <div className="mb-4 md:mb-6">
          <div className="work-identity">
            <div>
              <h1>{ledger ? "Invoices" : brand?.name || "Dashboard"}</h1>
            </div>
            {shop.error && <p role="alert">{shop.error}</p>}
          </div>
        </div>

        <div className="space-y-4 md:space-y-6">
          {!ledger && <div className="work-metrics" data-sales={shop.can("sales.read")}>
              {shop.can("sales.read") && <>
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
                {(shop.can("reports.read")) && <Dialog>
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
                      <DialogDescription>Profit by item</DialogDescription>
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
              </>}
            {(shop.can("stock.read")) && (
              <Card className="metric-action">
                <CardContent>
                  <p>Stock on hand</p>
                  <p>{brand?.inventory?.items?.reduce((total, item) => total + (item.quantity || 0), 0) ?? 0}</p>
                  <button aria-label="View inventory" onClick={() => { location.hash = "stock"; }}>
                    <ChevronRight size={17} />
                  </button>
                </CardContent>
              </Card>
            )}
          </div>}

          {(shop.can("sales.read")) && <>
          {!recent && <Card id="invoice-filters" className="work-filters">
            <CardContent className="pt-0">
              <AdvancedFilter
                filters={filters}
                onFiltersChange={setFilters}
                onClearFilters={clearFilters}
                manualPaymentsOnly={false}
                salesDashboardMode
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
                          {group.dateKey ? (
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
                                  openInvoiceDetails(invoice);
                              }}
                            >
                              <TableCell className="font-medium py-3 md:py-4 text-xs md:text-sm">
                                <div className="truncate">
                                  {invoice.paymentMethod !== "crypto"
                                    ? invoice.metadata?.customer_name || invoice.title
                                    : invoice.title
                                  }
                                </div>
                                {invoice.createdBy && shop.can("staff.manage") && (
                                  <div className="truncate text-xs text-muted-foreground">By {invoice.createdBy}</div>
                                )}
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
                                        openInvoiceDetails(invoice);
                                    }}
                                    className="text-xs"
                                  >
                                    <Eye className="h-3 w-3 mr-1" />
                                    <span className="max-sm:sr-only">View</span>
                                  </Button>
                                  {invoice.checkoutPath ? (
                                    <InvoiceActions path={invoice.checkoutPath} />
                                  ) : shop.can("sales.create") && invoice.status === "Unpaid" && (
                                    <Button size="sm" disabled={shop.busy}
                                      onClick={e => {
                                        e.stopPropagation();
                                        void shop.run({ action: "record", invoiceId: invoice.id });
                                      }}>
                                      {invoice.paymentMethod === "cash" ? "Record cash" : "Record MoMo"}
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

            </div>
          )}
      </Panel>
    </div>
  );
}
