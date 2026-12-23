"use client";

import { useState } from "react";
import { Button } from "./button";
import { Input } from "./input";
import { Label } from "./label";
import { Badge } from "./badge";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Calendar } from "./calendar";
import { Smartphone, CreditCard, Cash, Wallet, CalendarIcon, Filter, X, Search } from "@/design-system/icons";
import { format } from "date-fns";
import { cn } from "@/lib/utils";

export interface FilterState {
  search: string;
  status: string[];
  paymentMethod: string[];
  dateRange: {
    from: Date | undefined;
    to: Date | undefined;
  };
  amountRange: {
    min: string;
    max: string;
  };
  customer: string;
}

interface AdvancedFilterProps {
  filters: FilterState;
  onFiltersChange: (filters: FilterState) => void;
  onClearFilters: () => void;
  className?: string;
  salesDashboardMode?: boolean;
  manualPaymentsOnly?: boolean;
}

const STATUS_OPTIONS = [
  { value: "paid", label: "Paid", color: "bg-green-100 text-green-800" },
  { value: "partial", label: "Part paid", color: "bg-blue-100 text-blue-800" },
  { value: "unpaid", label: "Unpaid", color: "bg-yellow-100 text-yellow-800" },
];

const PAYMENT_METHOD_OPTIONS = [
  { value: "mobile_money", label: "Mobile money", icon: <Smartphone aria-hidden="true" size={16} /> },
  { value: "card", label: "Card", icon: <CreditCard aria-hidden="true" size={16} /> },
  { value: "cash", label: "Cash", icon: <Cash aria-hidden="true" size={16} /> },
  { value: "crypto", label: "Crypto", icon: <Wallet aria-hidden="true" size={16} /> },
];

export function AdvancedFilter({ 
  filters, 
  onFiltersChange, 
  onClearFilters, 
  className,
  manualPaymentsOnly = false,
  salesDashboardMode = false
}: AdvancedFilterProps) {
  const paymentMethods = manualPaymentsOnly ? [PAYMENT_METHOD_OPTIONS[0], PAYMENT_METHOD_OPTIONS[2]] : PAYMENT_METHOD_OPTIONS;
  const [isOpen, setIsOpen] = useState(false);

  const updateFilter = (key: keyof FilterState, value: unknown) => {
    onFiltersChange({
      ...filters,
      [key]: value,
    });
  };

  const setTodayFilter = () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);
    
    updateFilter("dateRange", { from: today, to: endOfDay });
  };

  const toggleStatus = (status: string) => {
    const newStatus = filters.status.includes(status)
      ? filters.status.filter(s => s !== status)
      : [...filters.status, status];
    updateFilter("status", newStatus);
  };

  const togglePaymentMethod = (method: string) => {
    const newMethods = filters.paymentMethod.includes(method)
      ? filters.paymentMethod.filter(m => m !== method)
      : [...filters.paymentMethod, method];
    updateFilter("paymentMethod", newMethods);
  };

  const activeFiltersCount = 
    filters.status.length +
    filters.paymentMethod.length +
    (filters.dateRange.from || filters.dateRange.to ? 1 : 0) +
    (filters.amountRange.min || filters.amountRange.max ? 1 : 0) +
    (filters.customer.length ? 1 : 0);

  return (
    <div className={cn("space-y-4", className)}>
      {/* Search Bar */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
        <Input
          aria-label="Search invoices" placeholder="Search invoices"
          value={filters.search}
          onChange={(e) => updateFilter("search", e.target.value)}
          className="pl-10" type="search"
        />
      </div>

      {/* Filter Toggle */}
      <div className="flex flex-wrap items-center gap-2">
        {salesDashboardMode && (
          <Button
            variant="outline"
            size="sm"
            onClick={setTodayFilter}
            className="gap-2"
          >
            <CalendarIcon className="h-4 w-4" />
            Today
          </Button>
        )}
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <Button aria-label="Filters" variant="outline" className="gap-2">
              <Filter className="h-4 w-4" />
              Filters
              {activeFiltersCount > 0 && (
                <Badge variant="secondary" aria-hidden className="ml-1">
                  {activeFiltersCount}
                </Badge>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="work invoice-filters w-96 max-w-[94vw] max-h-[80dvh] overflow-y-auto rounded-2xl p-4" align="start">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Filters</h3>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onClearFilters();
                    setIsOpen(false);
                  }}
                  className="h-8 px-2"
                >
                  <X className="h-4 w-4 mr-1" />
                  Clear all
                </Button>
              </div>

              {/* Customer Filter */}
              <div className="space-y-2">
                <Label>Customer</Label>
                <Input
                  aria-label="Customer name" placeholder="Filter by customer name..."
                  value={filters.customer}
                  onChange={(e) => updateFilter("customer", e.target.value)}
                />
              </div>

              {/* Status Filter */}
              <div className="space-y-2">
                <Label>Status</Label>
                <div className="flex flex-wrap gap-2">
                  {STATUS_OPTIONS.map((status) => (
                    <Button
                      key={status.value}
                      aria-pressed={filters.status.includes(status.value)}
                      variant={filters.status.includes(status.value) ? "default" : "outline"}
                      size="sm"
                      onClick={() => toggleStatus(status.value)}
                      className={cn(
                        "h-8",
                        filters.status.includes(status.value) && status.color
                      )}
                    >
                      {status.label}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Payment method Filter */}
              <div className="space-y-2">
                <Label>Payment method</Label>
                <div className="flex flex-wrap gap-2">
                  {paymentMethods.map((method) => (
                    <Button
                      key={method.value}
                      aria-pressed={filters.paymentMethod.includes(method.value)}
                      variant={filters.paymentMethod.includes(method.value) ? "default" : "outline"}
                      size="sm"
                      onClick={() => togglePaymentMethod(method.value)}
                      className="h-8"
                    >
                      <span className="mr-1">{method.icon}</span>
                      {method.label}
                    </Button>
                  ))}
                </div>
              </div>

              {/* Date range Filter */}
              <div className="space-y-2">
                <Label>Date range</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className={cn(
                          "justify-start text-left font-normal h-8",
                          !filters.dateRange.from && "text-muted-foreground"
                        )}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {filters.dateRange.from ? (
                          format(filters.dateRange.from, "MMM dd")
                        ) : (
                          "From"
                        )}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={filters.dateRange.from}
                        onSelect={(date) => 
                          updateFilter("dateRange", { 
                            ...filters.dateRange, 
                            from: date 
                          })
                        }
                        initialFocus
                      />
                    </PopoverContent>
                  </Popover>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        className={cn(
                          "justify-start text-left font-normal h-8",
                          !filters.dateRange.to && "text-muted-foreground"
                        )}
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {filters.dateRange.to ? (
                          format(filters.dateRange.to, "MMM dd")
                        ) : (
                          "To"
                        )}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={filters.dateRange.to}
                        onSelect={(date) => 
                          updateFilter("dateRange", { 
                            ...filters.dateRange, 
                            to: date 
                          })
                        }
                        disabled={(date) => 
                          filters.dateRange.from ? date < filters.dateRange.from : false
                        }
                        initialFocus
                      />
                    </PopoverContent>
                  </Popover>
                </div>
              </div>

              {/* Amount range Filter */}
              <div className="space-y-2">
                <Label>Amount range</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="number"
                    placeholder="Min amount"
                    value={filters.amountRange.min}
                    onChange={(e) => 
                      updateFilter("amountRange", { 
                        ...filters.amountRange, 
                        min: e.target.value 
                      })
                    }
                  />
                  <Input
                    type="number"
                    placeholder="Max amount"
                    value={filters.amountRange.max}
                    onChange={(e) => 
                      updateFilter("amountRange", { 
                        ...filters.amountRange, 
                        max: e.target.value 
                      })
                    }
                  />
                </div>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        {activeFiltersCount > 0 && (
          <div className="applied-filters">
            {filters.status.map(status => (
              <button type="button" key={status} onClick={()=>toggleStatus(status)}>
                {STATUS_OPTIONS.find(s=>s.value===status)?.label}
                <span className="sr-only"> remove filter</span><X size={14} aria-hidden/>
              </button>
            ))}
            {filters.paymentMethod.map(method => (
              <button type="button" key={method} onClick={()=>togglePaymentMethod(method)}>
                {paymentMethods.find(m=>m.value===method)?.label}
                <span className="sr-only"> remove filter</span><X size={14} aria-hidden/>
              </button>
            ))}
            {(filters.dateRange.from || filters.dateRange.to) && (
              <button type="button" onClick={()=>updateFilter("dateRange", {})}>
                {filters.dateRange.from && "From "+format(filters.dateRange.from,"d MMM yyyy")}
                {filters.dateRange.to && " to "+format(filters.dateRange.to,"d MMM yyyy")}
                <span className="sr-only"> remove date filter</span><X size={14} aria-hidden/>
              </button>
            )}
            {(filters.amountRange.min || filters.amountRange.max) && (
              <button type="button" onClick={()=>updateFilter("amountRange",{min:"",max:""})}>
                Amount <span className="sr-only">remove filter</span><X size={14} aria-hidden/>
              </button>
            )}
            {filters.customer && (
              <button type="button" onClick={()=>updateFilter("customer","")}>
                Customer <span className="sr-only">remove filter</span><X size={14} aria-hidden/>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
