"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import type { FilterState } from "./ui/advanced-filter";

function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener("zyra-options", notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener("zyra-options", notify);
  };
}
const search = () => window.location.search;

function write(values: Record<string, string>) {
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(values)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  if (url.href === window.location.href) return;
  window.history.pushState(null, "", url.href);
  window.dispatchEvent(new Event("zyra-options"));
}

export function useOption(
  name: string,
  initial: string,
  choices: readonly string[],
) {
  const query = useSyncExternalStore(subscribe, search, () => "");
  const value = new URLSearchParams(query).get(name);
  return [
    value && choices.includes(value) ? value : initial,
    (next: string) => write({ [name]: next === initial ? "" : next }),
  ] as const;
}

export function calendarDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "2000-01-01")
    return;
  const date = new Date(value + "T00:00:00Z");
  if (Number.isFinite(+date) && date.toISOString().slice(0, 10) === value)
    return new Date(value + "T00:00:00");
}
export function useDay(name: string, today: string) {
  const query = useSyncExternalStore(subscribe, search, () => "");
  const value = new URLSearchParams(query).get(name);
  return [
    value && value <= today && calendarDate(value) ? value : today,
    (next: string) => write({ [name]: next }),
  ] as const;
}

function localDay(date?: Date) {
  return date
    ? new Date(+date - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 10)
    : "";
}

// Only bounded selections go into history. Free text and payment amounts stay in memory.
export function useInvoiceFilters() {
  const query = useSyncExternalStore(subscribe, search, () => "");
  const [privateFields, setPrivate] = useState({
    search: "",
    customer: "",
    amountRange: { min: "", max: "" },
  });
  const filters = useMemo(() => {
    const params = new URLSearchParams(query);
    const read = (name: string, choices: string[]) =>
      choices.filter((item) => params.get(name)?.split(",").includes(item));
    return {
      ...privateFields,
      status: read("invoiceStatus", ["paid", "partial", "unpaid"]),
      paymentMethod: read("method", ["mobile_money", "card", "cash", "crypto"]),
      dateRange: {
        from: calendarDate(params.get("from")),
        to: calendarDate(params.get("to")),
      },
    };
  }, [query, privateFields]);
  function update(next: FilterState) {
    const { search, customer, amountRange } = next;
    setPrivate({ search, customer, amountRange });
    write({
      invoiceStatus: next.status.join(","),
      method: next.paymentMethod.join(","),
      from: localDay(next.dateRange.from),
      to: localDay(next.dateRange.to),
    });
  }
  return [filters, update] as const;
}
