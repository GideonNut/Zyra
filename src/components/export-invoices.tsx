"use client";

import { useNotice } from "@/design-system/merchant-feedback";
import type { Invoice } from "@/lib/invoice-filtering";
import { decimal } from "@/lib/merchant/report";
import { useState } from "react";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import {
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
} from "@/design-system/icons";

interface ExportInvoicesProps {
  invoices: Invoice[];
  loadAll?:()=>Promise<Invoice[]>;
  total?:number;
  className?: string;
}

interface InvoiceData {
  id: string;
  title: string;
  description: string;
  amount: string;
  balance: string;
  tax: string;
  discount: string;
  currency: string;
  paymentMethod: string;
  status: string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  createdAt: string;
  paidAt?: string;
  reference?: string;
  transactionId?: string;
  chainId?: number;
  tokenSymbol?: string;
  usdValue?: string;
}

export function ExportInvoices({ invoices, className, loadAll, total=invoices.length }: ExportInvoicesProps) {
  const notify = useNotice();
  const [isExporting, setIsExporting] = useState(false);
  const [exportFormat, setExportFormat] = useState<"csv" | "excel" | null>(
    null,
  );

  const normalizeInvoiceData = (inv: Invoice): InvoiceData => {
    const crypto = inv.paymentMethod === "crypto";
    const token = inv.destinationToken;
    const amount =
      crypto && /^\d+$/.test(inv.amount)
        ? decimal(inv.amount, token?.decimals ?? 7)
        : String(inv.metadata?.original_amount ?? inv.amount);
    return {
      id: inv.id,
      title: inv.title,
      description: inv.description || "",
      amount,
      balance: inv.remainingMinor
        ? decimal(inv.remainingMinor, crypto ? (token?.decimals ?? 7) : 2)
        : inv.status === "Paid"
          ? "0"
          : amount,
      tax: decimal(inv.taxMinor || "0", 2),
      discount: decimal(inv.discountMinor || "0", 2),
      currency:
        inv.currency ||
        inv.metadata?.original_currency ||
        token?.symbol ||
        "GHS",
      paymentMethod: crypto
        ? "Crypto"
        : inv.paymentMethod === "cash"
          ? "Cash"
          : inv.paymentMethod === "card"
            ? "Card"
            : "MoMo",
      status:
        inv.status === "Unpaid" && inv.receipts?.length
          ? "Part paid"
          : inv.status,
      customerName: inv.metadata?.customer_name || inv.customerName || "",
      customerPhone: inv.metadata?.phone_number || inv.customerPhone,
      customerEmail: inv.customerEmail,
      createdAt: inv.createdAt,
      paidAt: inv.paidAt,
      reference: inv.reference,
      transactionId: inv.transactionId,
      chainId: token?.chainId,
      tokenSymbol: token?.symbol,
      usdValue: inv.priceUsd
        ? (Number(amount) * inv.priceUsd).toFixed(2)
        : undefined,
    };
  };

  const exportToCSV = async () => {
    setIsExporting(true);
    try {
      const normalizedData = (loadAll ? await loadAll() : invoices).map(normalizeInvoiceData);

      // CSV headers and their corresponding data keys
      const csvFields = [
        { header: "Invoice ID", key: "id" },
        { header: "Title", key: "title" },
        { header: "Description", key: "description" },
        { header: "Amount", key: "amount" },
        { header: "Balance due", key: "balance" },
        { header: "Tax", key: "tax" },
        { header: "Discount", key: "discount" },
        { header: "Currency", key: "currency" },
        { header: "Payment Method", key: "paymentMethod" },
        { header: "Status", key: "status" },
        { header: "Customer Name", key: "customerName" },
        { header: "Customer Email", key: "customerEmail" },
        { header: "Customer Phone", key: "customerPhone" },
        { header: "Created Date", key: "createdAt" },
        { header: "Paid Date", key: "paidAt" },
        { header: "Reference", key: "reference" },
        { header: "Transaction ID", key: "transactionId" },
        { header: "Chain ID", key: "chainId" },
        { header: "Token Symbol", key: "tokenSymbol" },
        { header: "USD Value", key: "usdValue" },
      ];

      // Helper function to escape CSV values
      const escapeCSVValue = (value: unknown): string => {
        if (value === null || value === undefined) return "";
        const stringValue = String(value).replace(/^[\s]*[=+@-]/, "'$&");
        if (
          stringValue.includes(",") ||
          stringValue.includes('"') ||
          /[\r\n]/.test(stringValue)
        ) {
          return `"${stringValue.replace(/"/g, '""')}"`;
        }
        return stringValue;
      };

      // Convert data to CSV format
      const csvContent = [
        csvFields.map((field) => field.header).join(","),
        ...normalizedData.map((row) =>
          csvFields
            .map((field) => escapeCSVValue(row[field.key as keyof InvoiceData]))
            .join(","),
        ),
      ].join("\n");

      // Create and download file
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.setAttribute("href", url);
      link.setAttribute(
        "download",
        `invoices-${new Date().toISOString().split("T")[0]}.csv`,
      );
      link.style.visibility = "hidden";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (error) {
      console.error("Error exporting CSV:", error);
      notify("Failed to export CSV file");
    } finally {
      setIsExporting(false);
      setExportFormat(null);
    }
  };

  const exportToExcel = async () => {
    setIsExporting(true);
    try {
      // Dynamic import for XLSX
      const XLSX = await import("xlsx");

      const normalizedData = (loadAll ? await loadAll() : invoices).map(normalizeInvoiceData);

      // Create workbook and worksheet
      const wb = XLSX.utils.book_new();

      // Prepare data for Excel with proper formatting
      const excelData = normalizedData.map((row) => ({
        "Invoice ID": row.id,
        Title: row.title,
        Description: row.description || "",
        Amount: row.amount ? parseFloat(row.amount) : 0,
        "Balance due": Number(row.balance),
        Tax: Number(row.tax),
        Discount: Number(row.discount),
        Currency: row.currency || "",
        "Payment Method": row.paymentMethod,
        Status: row.status,
        "Customer Name": row.customerName || "",
        "Customer Email": row.customerEmail || "",
        "Customer Phone": row.customerPhone || "",
        "Created Date": new Date(row.createdAt).toLocaleDateString(),
        "Paid Date": row.paidAt
          ? new Date(row.paidAt).toLocaleDateString()
          : "",
        Reference: row.reference || "",
        "Transaction ID": row.transactionId || "",
        "Chain ID": row.chainId ?? "",
        "Token Symbol": row.tokenSymbol || "",
        "USD Value":
          row.usdValue && row.usdValue !== "N/A"
            ? parseFloat(row.usdValue)
            : "",
      }));

      const ws = XLSX.utils.json_to_sheet(excelData);

      // Set column widths
      const colWidths = [
        { wch: 20 }, // Invoice ID
        { wch: 25 }, // Title
        { wch: 30 }, // Description
        { wch: 15 }, // Amount
        { wch: 15 },
        { wch: 15 },
        { wch: 15 },
        { wch: 10 }, // Currency
        { wch: 20 }, // Payment Method
        { wch: 10 }, // Status
        { wch: 20 }, // Customer Name
        { wch: 25 }, // Customer Email
        { wch: 15 }, // Customer Phone
        { wch: 12 }, // Created Date
        { wch: 12 }, // Paid Date
        { wch: 20 }, // Reference
        { wch: 15 }, // Transaction ID
        { wch: 10 }, // Chain ID
        { wch: 15 }, // Token Symbol
        { wch: 12 }, // USD Value
      ];
      ws["!cols"] = colWidths;

      XLSX.utils.book_append_sheet(wb, ws, "Invoices");

      // Generate and download file
      const excelBuffer = XLSX.write(wb, { bookType: "xlsx", type: "array" });
      const blob = new Blob([excelBuffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.setAttribute("href", url);
      link.setAttribute(
        "download",
        `invoices-${new Date().toISOString().split("T")[0]}.xlsx`,
      );
      link.style.visibility = "hidden";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (error) {
      console.error("Error exporting Excel:", error);
      notify("Failed to export Excel file");
    } finally {
      setIsExporting(false);
      setExportFormat(null);
    }
  };

  const handleExport = (format: "csv" | "excel") => {
    setExportFormat(format);
    if (format === "csv") {
      exportToCSV();
    } else {
      exportToExcel();
    }
  };

  if (total === 0) {
    return (
      <Button variant="outline" className={className} disabled>
        <Download className="h-4 w-4 mr-2" />
        Export (0)
      </Button>
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className={className} disabled={isExporting}>
          {isExporting ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Exporting...
            </>
          ) : (
            <>
              <Download className="h-4 w-4 mr-2" />
              Export ({total})
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-2" align="end">
        <h3 className="font-semibold">
          Export {total}{" "}
          {total === 1 ? "invoice" : "invoices"}
        </h3>
        <p className="text-sm text-muted-foreground">
          Only invoices matching your current filters are included.
        </p>
        {(["csv", "excel"] as const).map((format) => {
          const Icon =
            isExporting && exportFormat === format
              ? Loader2
              : format === "csv"
                ? FileText
                : FileSpreadsheet;
          return (
            <Button
              key={format}
              variant="outline"
              className="w-full justify-start rounded-full"
              disabled={isExporting}
              onClick={() => handleExport(format)}
            >
              <Icon
                className={
                  isExporting && exportFormat === format ? "animate-spin" : ""
                }
                size={17}
              />
              {format === "csv" ? "CSV Format" : "Excel Format"}
            </Button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
