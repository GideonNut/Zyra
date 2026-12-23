"use client";

import { useEffect, useRef, useState } from "react";
import { shopApi } from "@/lib/merchant/shop-api";
import type { FilterState } from "./ui/advanced-filter";
import type { Invoice } from "@/lib/invoice-filtering";

export type Overview = {
  revision: string;
  total: number;
  receipts: number;
  pending: number;
  today: string;
  week: string;
  lifetime: string;
  profit: string | null;
  completed: number;
  costed: number | null;
};
type Source = { session: string; summary?: Overview; invoices: Invoice[] };
type Cursor = { id: string; value: string };
type Page = { invoices: Invoice[]; next: Cursor | null; total: number };
type Purpose =
  | "list"
  | "analytics"
  | "settlements"
  | "notifications"
  | "profit"
  | "export";
const empty: Invoice[] = [];

async function read<T>(
  session: string,
  command: object,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(shopApi, {
    method: "POST",
    signal,
    cache: "no-store",
    headers: { "Content-Type": "application/json", "x-shop-session": session },
    body: JSON.stringify({ command }),
  });
  if ([401, 403, 409].includes(res.status) && !signal?.aborted)
    location.replace("/");
  if (!res.ok) throw Error("Unable to load invoices");
  return res.json();
}

function queryFilters(f: FilterState) {
  const to = f.dateRange.to && new Date(f.dateRange.to);
  if (to) to.setHours(24, 0, 0, 0);
  return {
    search: f.search,
    customer: f.customer,
    status: f.status,
    paymentMethod: f.paymentMethod,
    from: f.dateRange.from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    ...f.amountRange,
  };
}

async function pages(
  session: string,
  query: object,
  purpose: Purpose,
  cursor: Cursor | null,
  signal?: AbortSignal,
) {
  let page = await read<Page>(
    session,
    { action: "ledger", ...query, purpose, cursor },
    signal,
  );
  if (purpose === "list") return page;
  const rows = page.invoices,
    total = page.total;
  while (page.next) {
    page = await read<Page>(
      session,
      { action: "ledger", ...query, purpose, cursor: page.next },
      signal,
    );
    if (page.total !== total || !page.invoices.length)
      throw Error("Sales changed during export");
    rows.push(...page.invoices);
  }
  if (rows.length !== total || new Set(rows.map((i) => i.id)).size !== total)
    throw Error("Sales changed during export");
  return { invoices: rows, total, next: null };
}

// A filter change invalidates both in-flight requests and the cursor stack.
export function useInvoices(
  data: Source | undefined,
  purpose: Purpose | null,
  filters?: FilterState,
  sort = "date",
  order = "desc",
  invoiceId?: string,
) {
  const query = JSON.stringify({
    invoiceId,
    filters: filters && queryFilters(filters),
    sort,
    order,
  });
  const key = JSON.stringify([data?.session, purpose, query]);
  const [nav, setNav] = useState<{ key: string; stack: Cursor[] }>({
    key: "",
    stack: [],
  });
  const stack = key === nav.key ? nav.stack : [],
    cursor = stack.at(-1) ?? null;
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    cursor: Cursor | null;
    data: Source;
    page?: Page;
  }>();
  useEffect(() => {
    if (!data || !purpose || !data.summary) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        pages(
          data.session,
          JSON.parse(query),
          purpose,
          cursor,
          controller.signal,
        )
          .then((page) => {
            if (controller.signal.aborted) return;
            if (cursor && !page.invoices.length) {
              setNav({ key, stack: [] });
              return;
            }
            setLoaded({ key, cursor, data, page });
          })
          .catch(() => {
            if (!controller.signal.aborted) setLoaded({ key, cursor, data });
          });
      },
      purpose === "list" && filters?.search ? 150 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, query, cursor, data, purpose, retry, filters?.search]);
  const current =
    loaded?.key === key && loaded.cursor === cursor && loaded.data === data
      ? loaded
      : undefined;
  const page = current?.page;
  return {
    rows: data?.summary ? (page?.invoices ?? empty) : (data?.invoices ?? empty),
    total: page?.total ?? data?.invoices.length ?? 0,
    loading: !!(purpose && data?.summary && !current),
    failed: !!current && !page,
    retry: () => {
      setLoaded(undefined);
      setRetry((n) => n + 1);
    },
    start: stack.length * 50,
    previous: stack.length
      ? () => setNav({ key, stack: stack.slice(0, -1) })
      : undefined,
    next: page?.next
      ? () => setNav({ key, stack: [...stack, page.next!] })
      : undefined,
    exportAll: async () =>
      data?.summary
        ? (await pages(data.session, JSON.parse(query), "export", null))
            .invoices
        : (data?.invoices ?? empty),
  };
}

type Watch = {
  revision: string;
  batch: { id: string; reference: string }[];
  receipts: number;
  total: number;
};
export function usePaymentRefresh<T extends Source>(
  data: T | undefined,
  busy: boolean,
  enabled: boolean,
  setData: React.Dispatch<React.SetStateAction<T | undefined>>,
) {
  const position = useRef<{ session: string; id: string } | null>(null);
  useEffect(() => {
    if (!enabled || !data?.summary || busy) return;
    const { session, summary } = data;
    const controller = new AbortController(),
      signal = controller.signal;
    let timer: ReturnType<typeof setTimeout>,
      running = false;
    async function refresh() {
      if (running || signal.aborted) return;
      clearTimeout(timer);
      const inbox = location.hash === "#notifications";
      if (document.hidden || (!summary.pending && !inbox)) return;
      running = true;
      try {
        const state = await read<Watch>(
          session,
          {
            action: "watch",
            after:
              position.current?.session === session
                ? position.current.id
                : null,
          },
          signal,
        );
        if (signal.aborted) return;
        if (state.batch.length) {
          const refs = state.batch.map((v) => v.reference);
          const res = await fetch("/api/payments/resume", {
            method: "POST",
            signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refs, watch: refs }),
          });
          if (!signal.aborted && res.ok)
            position.current = { session, id: state.batch.at(-1)!.id };
        }
        if (
          state.revision !== summary.revision ||
          state.receipts !== summary.receipts ||
          state.total !== summary.total
        ) {
          const response = await fetch(shopApi, { cache: "no-store", signal });
          if ([401, 403].includes(response.status)) {
            location.replace("/");
            return;
          }
          if (response.ok) {
            const next: T = await response.json();
            if (next.session !== session) {
              location.reload();
              return;
            }
            if (!signal.aborted) setData((old) => (old === data ? next : old));
          }
        }
      } catch {
        /* Transient failures retry on the next visible tick. */
      } finally {
        running = false;
        if (!signal.aborted)
          timer = setTimeout(refresh, summary.pending ? 20000 : 60000);
      }
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("hashchange", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("hashchange", refresh);
    };
  }, [data, busy, enabled, setData]);
}
