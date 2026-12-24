"use client";
import { MerchantStart, PendingRows } from "@/components/merchant-loading";
import { CopyLabel } from "@/design-system/feedback";
import { SaleDetails } from "@/components/sale-details";
import { SelectControl } from "@/design-system/select";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";
import { Button as Action } from "@/design-system";
import { Menu, X, ArrowUpRight, ChevronRight, RefreshCw } from "@/design-system/icons";
import { BrandLine, Panel, Profile } from "@/components/workspace";

import { Management, managementSection, LocalLogin, useLocalShop, LocalInvoice, LocalTools, ShopSignOut } from "@/components/local-shop";
import { DailySales } from "@/components/daily-sales";
import { useSyncExternalStore, Fragment, useEffect, useMemo, useState } from "react";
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
import { AdvancedFilter } from "@/components/ui/advanced-filter";
import { ExportInvoices } from "@/components/export-invoices";
import {money} from "@/lib/merchant/analytics";
import {breakdown, cedisMinor} from "@/lib/merchant/profit";
import {useInvoices} from "@/components/use-invoices";
import type { Invoice } from "@/lib/invoice-filtering";
import { useInvoiceFilters, useOption } from "@/components/view-options";
import { TrendingUp } from "@/design-system/icons";
import { useSearchParams } from "next/navigation";
import { Landing } from "@/components/landing/landing";
import Link from "next/link";

function SignedOutHome({ error }: { error?: string }) {
  const params = useSearchParams();
  // Keep identity verification callbacks on the existing sign-in path.
  if (error || params.has("access") || params.has("verificationSessionId") || params.has("status")) {
    if (error) return (
      <div className="work work-access">
        <BrandLine label="Merchant access" />
        <main className="work-card access-error" aria-labelledby="access-title">
          <div role="alert">
            <h1 id="access-title">Account unavailable</h1>
            <p>We couldn’t reach your account. Wait a moment and try again.</p>
          </div>
          <div className="access-recovery">
            <Button onClick={() => location.reload()}><RefreshCw size={17} />Try again</Button>
            {params.has("access") && <Link href="/" className="zy-button" data-kind="secondary">Back to home</Link>}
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

function CopyLink({ path, fallback }: { path: string; fallback: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <Action variant="secondary" aria-live="polite" onClick={async () => {
      const url = location.origin + path;
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      } catch {
        fallback();
      }
    }}>
      <CopyLabel copied={copied} label="Copy link" />
    </Action>
  );
}

function ShareInvoice({ path, fallback }: { path: string; fallback: () => void }){
  const enabled=typeof navigator!=="undefined" && typeof navigator.share==="function";
  return enabled?<Action variant="secondary" onClick={async()=>{
    const url=location.origin+path;
    try{await navigator.share({title:"Invoice",url})}
    catch(e){if(!(e instanceof Error && e.name==="AbortError"))fallback()}
  }}>Share</Action>:null;
}

function InvoiceActions({ path }: { path: string }) {
  const [showLink, setShowLink] = useState(false);
  const fallback = () => setShowLink(true);
  return (
    <div className="work-links" onClick={e => e.stopPropagation()}>
      <Link className="zy-button" data-kind="primary" href={path}>
        Open invoice <ArrowUpRight size={16} />
      </Link>
      <CopyLink key={path} path={path} fallback={fallback} />
      <ShareInvoice path={path} fallback={fallback} />
      {showLink && (
        <input aria-label="Invoice link" readOnly value={location.origin + path}
          autoFocus onFocus={e => e.currentTarget.select()} onClick={e => e.currentTarget.select()} />
      )}
    </div>
  );
}

function subscribeSection(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

function invoiceAmount(invoice: Invoice) {
  if (invoice.paymentMethod !== "crypto") {
    const currency = invoice.metadata?.original_currency ?? invoice.currency ?? "GHS";
    return currency === "GHS"
      ? money(cedisMinor(invoice.amount), "GHS")
      : `${invoice.metadata?.original_amount ?? invoice.amount} ${currency}`;
  }
  const token = invoice.destinationToken;
  const decimals = token?.decimals ?? STELLAR_DECIMALS;
  if (invoice.priceUsd) {
    return (Number(invoice.amount) / 10 ** decimals * invoice.priceUsd)
      .toLocaleString("en-US", { style: "currency", currency: "USD" });
  }
  if (invoice.currency?.startsWith("USDC-")) return money(BigInt(invoice.amount), invoice.currency);
  return `${Number(invoice.amount) / 10 ** decimals} ${token?.symbol ?? "USDC"}`;
}

function InvoiceState({ invoice }: { invoice: Invoice }) {
  const label = invoice.status === "Unpaid" && invoice.receipts?.length ? "Part paid" : invoice.status;
  return <Badge className="invoice-state" variant="secondary" data-state-label={label}>
    {label === "Paid" && <Check size={14} aria-hidden />}{label}
  </Badge>;
}

const emptyInvoices: Invoice[] = [];

function Dashboard() {
  const section = useSyncExternalStore(subscribeSection, () => location.hash, () => "");
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [draftSession, setDraftSession] = useState<string | null>(null);
  const [selectedSale, setSelectedInvoice] = useState<Invoice | null>(null);
  const shop = useLocalShop();
  const management = managementSection(shop, section);
  const ledger = section === "#invoices" && shop.can("sales.read");
  const daily = section === "#daily-sales" && (shop.can("reports.read") || shop.can("shifts.close"));
  useEffect(() => {
    if (!shop.data?.session) return;
    if (daily || management || ledger) window.scrollTo(0, 0);
  }, [section, daily, management, ledger, shop.data?.session]);
  const brand = shop.brand;
  const [filters, setFilters] = useInvoiceFilters();
  const [sort, setSort] = useOption("sort","date-desc",[
    "date-desc","date-asc","customer-asc","customer-desc","amount-asc","amount-desc",
  ]);
  const [sortBy, direction] = sort.split("-");
  const sortOrder = direction === "asc" ? "asc" : "desc";
  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString();
  };

  const formatCurrency = (value:bigint) => money(value,"GHS");

  const metricAmount = (value: bigint) => {
    const amount = formatCurrency(value);
    return (
      <span className="metric-amount" data-wide={amount.length > 11} style={{ fontSize: `clamp(16px, ${164 / amount.length}cqi, 1em)` }}>
        {amount.split(",").map((part, index) => <Fragment key={index}>{index > 0 && <>,<wbr /></>}{part}</Fragment>)}
      </span>
    );
  };

  const recent = !ledger;
  const list = useInvoices(shop.data, ledger ? "list" : null, filters, sortBy, sortOrder);
  const [showBreakdown,setShowBreakdown] = useState(false);
  const details = useInvoices(shop.data,showBreakdown && shop.can("reports.read") ? "profit" : null);
  const sales = useMemo(()=>breakdown(details.rows),[details.rows]);
  const summary = shop.data?.summary;
  const total = summary?.total ?? shop.data?.invoices.length ?? 0;
  const salesAnalytics = {
    today: BigInt(summary?.today ?? 0),
    week: BigInt(summary?.week ?? 0),
    allTime: BigInt(summary?.lifetime ?? 0),
    profit: summary?.profit == null ? null : BigInt(summary.profit),
  };
  const profitLabel = summary?.costed != null && summary.costed < summary.completed && summary.costed > 0
    ? "Profit on costed sales" : "Profit";
  const missingProfit = summary?.completed === 0 ? "No completed sales" : "No costs recorded";
  const stockCount = brand?.inventory?.items?.reduce((total, item) => total + (item.quantity || 0), 0) ?? 0;
  const filteredAndSortedInvoices = recent ? shop.data?.invoices ?? emptyInvoices : list.rows;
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
    shop.setError("");
    setSelectedInvoice(invoice);
  };

  const closeInvoiceDetails = () => {
    setSelectedInvoice(null);
  };

  const visibleSale = selectedSale && (shop.data?.focused?.id === selectedSale.id ? shop.data.focused :
    shop.data?.invoices.find(i=>i.id===selectedSale.id) ?? list.rows.find(i=>i.id===selectedSale.id));
  const lookup = useInvoices(shop.data, selectedSale && !visibleSale && !list.loading ? "list" : null,
    undefined,"date","desc",selectedSale?.id);
  const selectedInvoice = visibleSale ?? (selectedSale && (lookup.loading || list.loading ? selectedSale : lookup.rows.find(i=>i.id===selectedSale.id)));

  const finishDraft = (invoice?: Invoice) => {
    setConfirmDiscard(false);
    setDraftSession(null);
    setIsModalOpen(false);
    if (invoice) setSelectedInvoice(invoice);
  };

  if (shop.signedOut) return <SignedOutHome />;
  if (!shop.data && shop.error) return <SignedOutHome error={shop.error} />;
  if (!shop.data) return <MerchantStart />;

  const draftKey = shop.data.session + ":" + shop.data.slug;
  return (
    <div className="work work-home" id="overview" data-sidebar="true" onKeyDown={e => {
      if (e.key === "Escape" && menuOpen && !document.querySelector('[role="dialog"]:not([hidden])')) {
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
          </div>
          <div className="flex items-center gap-2 md:gap-4">
            <ThemeToggle />
            {(shop.can("sales.create")) && <Panel
              key={draftKey}
              keepMounted={draftSession === draftKey}
              open={isModalOpen}
              onOpenChange={open => {
                setConfirmDiscard(false);
                setIsModalOpen(open);
              }}
              title={confirmDiscard ? "Discard this draft?" : "Create invoice"}
              trigger={<Button><Plus />Create invoice</Button>}
            >
              {confirmDiscard && (
                <div className="space-y-4">
                  <p>Your unsaved invoice details will be lost.</p>
                  <div className="draft-actions">
                    <Action autoFocus onClick={() => {
                      setConfirmDiscard(false);
                      requestAnimationFrame(() => document.getElementById("discard-draft")?.focus());
                    }}>Keep editing</Action>
                    <Action variant="danger" onClick={() => finishDraft()}>Discard draft</Action>
                  </div>
                </div>
              )}
              <LocalInvoice shop={shop} hidden={confirmDiscard} onDiscard={() => setConfirmDiscard(true)}
                onEdit={() => setDraftSession(draftKey)} done={finishDraft} />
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
                {(shop.can("reports.read")) && <Dialog onOpenChange={setShowBreakdown}>
                  <Card className="metric-action">
                    <CardContent>
                      <p>{profitLabel}</p>
                      {salesAnalytics.profit === null
                        ? <p className="profit-missing">{missingProfit}</p>
                        : <p className={salesAnalytics.profit < 0 ? "text-destructive" : "text-green-600"}>{metricAmount(salesAnalytics.profit)}</p>}
                      <DialogTrigger aria-label="View profit breakdown"><ChevronRight size={17} /></DialogTrigger>
                    </CardContent>
                  </Card>
                  <DialogContent className="sm:max-w-2xl max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                      <DialogTitle>Profit Breakdown</DialogTitle>
                      <DialogDescription>Profit by item after discounts and before tax</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3">
                      <div className="rounded-lg border border-border/50 bg-muted/30 p-3 md:p-4">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-medium text-muted-foreground">{profitLabel}</p>
                          <p className="text-lg font-semibold">{salesAnalytics.profit === null ? missingProfit : formatCurrency(salesAnalytics.profit)}</p>
                        </div>
                      </div>
                      {details.loading ? <PendingRows label="Loading sales" /> : details.failed ? <Button onClick={details.retry}>Retry loading sales</Button> : sales.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No profit breakdown available yet.</p>
                      ) : (
                        <Accordion type="multiple" className="space-y-2">
                          {sales.map((sale) => (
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
                  <p data-wide={String(stockCount).length > 7}>{stockCount.toLocaleString("en-GH", {maximumFractionDigits: 6})}</p>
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
                  {recent && <CardTitle role="heading" aria-level={2}>Recent invoices</CardTitle>}
                  <div className="text-xs md:text-sm text-muted-foreground whitespace-nowrap">
                    {recent ? `${filteredAndSortedInvoices.length} of ${total}` : list.loading || list.failed ? null : `${list.total ? list.start+1 : 0}–${list.start+list.rows.length} of ${list.total}`}
                  </div>
                </div>
                <div className="flex items-center gap-2 w-full md:w-auto">
                  {recent?<a className="zy-button" data-kind="secondary" href="#invoices" aria-label="View all invoices">View all invoices <ChevronRight size={16}/></a>:<>
                  {list.loading || list.failed ? <Button variant="outline" disabled>Export</Button> : <ExportInvoices invoices={list.rows} total={list.total} loadAll={list.exportAll} />}
                  <SelectControl aria-label="Sort invoices"
                    value={sort}
                    onChange={setSort}
                    options={[
                      {value:"date-desc",label:"Newest"},
                      {value:"date-asc",label:"Oldest"},
                      {value:"amount-desc",label:"Highest amount"},
                      {value:"amount-asc",label:"Lowest amount"},
                      {value:"customer-asc",label:"Customer A to Z"},
                      {value:"customer-desc",label:"Customer Z to A"},
                     ]} /></>}
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-0">
              <div className="invoice-frame rounded-lg border border-border/50 overflow-x-auto">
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
                    {ledger && (list.loading || list.failed) ? (
                      <TableRow><TableCell colSpan={6} className="text-center">
                        {list.failed ? <Button onClick={list.retry}>Retry loading invoices</Button> : <PendingRows label="Loading invoices" count={5} />}
                      </TableCell></TableRow>
                    ) : filteredAndSortedInvoices.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-8 md:py-12">
                          <div className="flex flex-col items-center gap-2 md:gap-3">

                            <div className="px-4">
                              <p className="font-medium text-muted-foreground text-sm md:text-base">
                                {total === 0 ? "No invoices yet" : "No invoices match your filters"}
                              </p>
                              {total > 0 && <Button variant="outline" onClick={clearFilters}>Clear filters</Button>}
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
                              className="invoice-row cursor-pointer hover:bg-muted/50 transition-colors border-border/50"
                              onClick={() => {
                                  openInvoiceDetails(invoice);
                              }}
                            >
                              <TableCell className="font-medium py-3 md:py-4 text-xs md:text-sm">
                                <div className="invoice-name truncate">
                                  {invoice.paymentMethod !== "crypto"
                                    ? invoice.metadata?.customer_name || invoice.title
                                    : invoice.title
                                  }
                                </div>
                                {invoice.createdBy && shop.can("staff.manage") && (
                                  <div className="truncate text-xs text-muted-foreground">By {invoice.createdBy}</div>
                                )}
                                <div className="invoice-meta">
                                  <span>{invoiceAmount(invoice)}</span>
                                  <InvoiceState invoice={invoice} />
                                </div>
                              </TableCell>
                              <TableCell className="invoice-value hidden sm:table-cell">
                                {invoiceAmount(invoice)}
                              </TableCell>
                              <TableCell className="py-3 md:py-4 hidden md:table-cell">
                                <Badge variant="outline" className="text-xs whitespace-nowrap">
                                  {invoice.paymentMethod !== "crypto"
                                    ? invoice.paymentMethod === "cash" ? "Cash" : invoice.paymentMethod === "card" ? "Card" : "MoMo"
                                    : `Crypto`
                                  }
                                </Badge>
                              </TableCell>
                              <TableCell className="py-3 md:py-4">
                                <InvoiceState invoice={invoice} />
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
                                    aria-label={`View ${invoice.title}`}
                                    className="invoice-view text-xs"
                                  >
                                    <Eye className="h-3 w-3 mr-1" />
                                    <span>View</span>
                                    <ChevronRight className="invoice-chevron" aria-hidden />

                                  </Button>
                                  {invoice.checkoutPath ? (
                                    <InvoiceActions path={invoice.checkoutPath} />
                                  ) : shop.can("sales.create") && invoice.status === "Unpaid" && (
                                    <Button className="invoice-record" size="sm" disabled={shop.busy}
                                      onClick={e => {
                                        e.stopPropagation();
                                        openInvoiceDetails(invoice);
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
              {ledger && (list.previous || list.next) && <nav aria-label="Invoice pages" className="flex justify-end gap-2 py-3">
                <Button variant="outline" disabled={list.loading || !list.previous} onClick={list.previous}>Previous</Button>
                <Button variant="outline" disabled={list.loading || !list.next} onClick={list.next}>Next</Button>
              </nav>}
            </CardContent>
          </Card>
          </>}
        </div>
        </>}
      </main>


      <Panel open={Boolean(selectedInvoice)} onOpenChange={(open) => !open && closeInvoiceDetails()}
        title="Sale details">
        {selectedInvoice && <SaleDetails key={selectedInvoice.id+selectedInvoice.remainingMinor} invoice={selectedInvoice}
          business={shop.data.name} accent={shop.data.receiptBrand?.accent} note={shop.data.receiptBrand?.note}
          busy={shop.busy} error={shop.error}
          record={shop.can("sales.create")?fields=>shop.run({action:"record",invoiceId:selectedInvoice.id,...fields}):undefined}>
          {selectedInvoice.checkoutPath && <InvoiceActions path={selectedInvoice.checkoutPath}/>}
        </SaleDetails>}
      </Panel>
    </div>
  );
}
