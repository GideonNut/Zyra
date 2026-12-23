"use client";

import { useId, useState, type ReactNode, type ComponentProps } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Select as Choice } from "@base-ui/react/select";
import { Switch } from "@base-ui/react/switch";
import {
  createContext,
  useContext,
  useRef,
  type ReactElement,
  type RefObject,
} from "react";
import {
  Check,
  ChevronDown,
  Search,
  SlidersHorizontal,
  Wallet,
  ArrowUpDown,
} from "@/design-system/icons";
const Container = createContext<RefObject<HTMLDivElement | null> | undefined>(
  undefined,
);

import { ChevronLeft, ChevronRight, X, LoaderCircle } from "@/design-system/icons";

type Content = { children: ReactNode };
export function Surface({
  children,
  theme = "light",
}: Content & { theme?: "dark" | "light" }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} className="zy" data-theme={theme}>
      <Container.Provider value={root}>{children}</Container.Provider>
    </div>
  );
}
export function Button({
  variant = "secondary",
  busy,
  children,
  disabled,
  type = "button",
  className = "",
  ...props
}: ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "ink" | "danger" | "quiet";
  busy?: boolean;
}) {
  return (
    <button
      {...props}
      type={type}
      aria-busy={busy}
      disabled={busy || disabled}
      className={"zy-button " + className}
      data-kind={variant}
    >
      {busy && <LoaderCircle aria-hidden="true" className="zy-spin" />}
      {children}
    </button>
  );
}
export function Card({ children, strip }: Content & { strip?: ReactNode }) {
  return (
    <div className="zy-stack">
      {strip && <div className="zy-strip">{strip}</div>}
      <div className="zy-card">{children}</div>
    </div>
  );
}
export function Illustration({
  kind,
}: {
  kind:
    | "offers"
    | "checkout"
    | "invoicing"
    | "revenue"
    | "issue"
    | "paid"
    | "growth"
    | "wallet"
    | "chrome"
    | "received"
    | "folder"
    | "receipt"
    | "card";
}) {
  return (
    <span className="zy-art" data-art={kind} aria-hidden="true">
      <i />
    </span>
  );
}
export function Orb({ hue = 0 }: { hue?: number }) {
  return (
    <span
      aria-hidden="true"
      className="zy-orb"
      style={{ filter: "hue-rotate(" + hue + "deg)" }}
    />
  );
}
export type PaymentStatus = "Paid" | "Pending" | "Failed" | "Refunded";
export function Badge({ status }: { status: PaymentStatus }) {
  return (
    <span className="zy-badge" data-status={status}>
      {status}
    </span>
  );
}

type LabelProps = { label: string; error?: string; hint?: string };
function useField({ error, hint }: LabelProps) {
  const id = useId();
  const description = error || hint;
  return {
    control: {
      id,
      "aria-describedby": description ? id + "-note" : undefined,
      "aria-invalid": error ? true : undefined,
    },
    note: description && (
      <small id={id + "-note"} role={error ? "alert" : undefined}>
        {description}
      </small>
    ),
  };
}
export function Input({
  label,
  error,
  hint,
  ...props
}: LabelProps & Omit<ComponentProps<"input">, "id">) {
  const { control, note } = useField({ label, error, hint });
  return (
    <div className="zy-field">
      <label htmlFor={control.id}>{label}</label>
      <div className="zy-entry">
        {props.type === "search" ? (
          <Search aria-hidden />
        ) : props.inputMode === "decimal" ? (
          <span>GH₵</span>
        ) : null}
        <input {...props} {...control} />
      </div>
      {note}
    </div>
  );
}
export function Select({
  label,
  error,
  hint,
  options,
  value,
  onChange,
  name,
}: LabelProps & {
  options: { label: string; value: string }[];
  value?: string;
  onChange?: (v: string) => void;
  name?: string;
}) {
  const { control, note } = useField({ label, error, hint });
  const container = useContext(Container);
  return (
    <div className="zy-field">
      <label id={control.id + "-label"} htmlFor={control.id}>
        {label}
      </label>
      <Choice.Root
        name={name}
        items={options}
        value={value}
        defaultValue={value === undefined ? options[0]?.value : undefined}
        onValueChange={(v) => onChange?.(v ?? "")}
      >
        <Choice.Trigger
          {...control}
          aria-labelledby={control.id + "-label"}
          className="zy-choice"
        >
          {label === "Status" ? (
            <SlidersHorizontal aria-hidden />
          ) : (
            <Wallet aria-hidden />
          )}
          <Choice.Value />
          <ChevronDown aria-hidden />
        </Choice.Trigger>
        <Choice.Portal container={container}>
          <Choice.Positioner
            className="zy-float"
            sideOffset={6}
            alignItemWithTrigger={false}
          >
            <Choice.Popup className="zy-options">
              <Choice.List>
                {options.map((o) => (
                  <Choice.Item
                    key={o.value}
                    className="zy-option"
                    value={o.value}
                  >
                    <Choice.ItemText>{o.label}</Choice.ItemText>
                    <Choice.ItemIndicator>
                      <Check />
                    </Choice.ItemIndicator>
                  </Choice.Item>
                ))}
              </Choice.List>
            </Choice.Popup>
          </Choice.Positioner>
        </Choice.Portal>
      </Choice.Root>
      {note}
    </div>
  );
}
export function Toggle({
  label,
  ...props
}: { label: string } & Omit<ComponentProps<typeof Switch.Root>, "children">) {
  return (
    <label className="zy-toggle">
      <Switch.Root {...props} className="zy-switch" aria-label={label}>
        <Switch.Thumb />
      </Switch.Root>
      {label}
    </label>
  );
}
export function Navigation({
  links,
  active,
}: {
  links: { label: string; href: string; icon: ReactNode }[];
  active: string;
}) {
  return (
    <nav className="zy-nav" aria-label="Main">
      {links.map((l) => (
        <a
          key={l.href}
          href={l.href}
          aria-current={active === l.href ? "page" : undefined}
        >
          {l.icon}
          {l.label}
        </a>
      ))}
    </nav>
  );
}
export function Overlay({
  trigger,
  title,
  description,
  drawer,
  children,
}: {
  trigger: ReactElement;
  title: string;
  description: string;
  drawer?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const container = useContext(Container);
  const [open, set] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={set}>
      <Dialog.Trigger render={trigger} />
      <Dialog.Portal container={container}>
        <Dialog.Backdrop className="zy-shade" />
        <Dialog.Popup className={drawer ? "zy-modal zy-drawer" : "zy-modal"}>
          <div className="zy-row">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close
              render={
                <Button variant="quiet" aria-label="Close">
                  <X />
                </Button>
              }
            />
          </div>
          <Dialog.Description>{description}</Dialog.Description>
          {children(() => set(false))}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Notice({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  return (
    <div role="status" className="zy-toast">
      {message && (
        <>
          <span>{message}</span>
          <Button aria-label="Dismiss" variant="quiet" onClick={onDismiss}>
            <X />
          </Button>
        </>
      )}
    </div>
  );
}
export function Feedback({
  state,
  message,
  action,
}: {
  state: "loading" | "empty" | "error";
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="zy-feedback" role={state === "error" ? "alert" : "status"}>
      {state === "loading" ? (
        <LoaderCircle className="zy-spin" aria-hidden="true" />
      ) : (
        <Illustration kind={state === "empty" ? "folder" : "issue"} />
      )}
      <strong>{message}</strong>
      {state === "error" && <p>Check your connection and try again.</p>}
      {action}
    </div>
  );
}
export function Pagination({
  page,
  count,
  onChange,
}: {
  page: number;
  count: number;
  onChange: (page: number) => void;
}) {
  return (
    <nav aria-label="Pages" className="zy-row">
      <Button
        aria-label="Previous page"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <ChevronLeft />
      </Button>
      <span aria-live="polite">
        Page {page} of {count}
      </span>
      <Button
        aria-label="Next page"
        disabled={page >= count}
        onClick={() => onChange(page + 1)}
      >
        <ChevronRight />
      </Button>
    </nav>
  );
}
export type Payment = {
  id: string;
  name: string;
  status: PaymentStatus;
  amountMinor: number;
  method: string;
};
export function PaymentTable({
  rows,
  pageSize = 5,
}: {
  rows: Payment[];
  pageSize?: number;
}) {
  const [query, search] = useState(""),
    [status, setStatus] = useState(""),
    [method, setMethod] = useState(""),
    [page, go] = useState(1);
  const filtered = rows.filter(
    (r) =>
      (!status || r.status === status) &&
      (!method || r.method === method) &&
      (r.name + " " + r.id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const limit = Math.max(1, Math.floor(pageSize)),
    pages = Math.max(1, Math.ceil(filtered.length / limit)),
    index = Math.min(page, pages);
  const money = new Intl.NumberFormat("en-GH", {
    style: "currency",
    currency: "GHS",
  });
  function reset() {
    search("");
    setStatus("");
    setMethod("");
    go(1);
  }
  const [sort, setSort] = useState<"ascending" | "descending" | "none">("none");
  const sorted =
    sort === "none"
      ? filtered
      : [...filtered].sort(
          (a, b) =>
            (sort === "ascending" ? 1 : -1) * (a.amountMinor - b.amountMinor),
        );
  const options = (field: "method" | "status", all: string) => [
    { label: all, value: "" },
    ...Array.from(new Set(rows.map((r) => r[field]))).map((value) => ({
      label: value,
      value,
    })),
  ];
  return (
    <div className="zy-flow">
      <div className="zy-filters">
        <Input
          label="Customer or ID"
          placeholder="Search payments"
          type="search"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            go(1);
          }}
        />
        <Select
          label="Status"
          value={status}
          options={options("status", "All statuses")}
          onChange={(v) => {
            setStatus(v);
            go(1);
          }}
        />
        <Select
          label="Method"
          value={method}
          options={options("method", "All methods")}
          onChange={(v) => {
            setMethod(v);
            go(1);
          }}
        />
      </div>
      {(query || status || method) && filtered.length > 0 && (
        <div className="zy-row">
          <small role="status">
            {filtered.length} of {rows.length} payments
          </small>
          <Button variant="quiet" onClick={reset}>
            <X />
            Clear filters
          </Button>
        </div>
      )}
      {filtered.length ? (
        <>
          <table className="zy-table" aria-label="Payments">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Method</th>
                <th>Status</th>
                <th aria-sort={sort}>
                  <button
                    className="zy-sort"
                    onClick={() => {
                      setSort(
                        sort === "ascending" ? "descending" : "ascending",
                      );
                      go(1);
                    }}
                  >
                    Amount
                    <ArrowUpDown />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.slice((index - 1) * limit, index * limit).map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    <div className="zy-person">
                      <Orb
                        hue={
                          (Array.from(r.name).reduce(
                            (a, c) => a + c.charCodeAt(0),
                            0,
                          ) *
                            11) %
                          360
                        }
                      />
                      <span>
                        {r.name}
                        <small>
                          {r.id}
                          <span className="zy-method"> · {r.method}</span>
                        </small>
                      </span>
                    </div>
                  </th>
                  <td>{r.method}</td>
                  <td>
                    <Badge status={r.status} />
                  </td>
                  <td>{money.format(r.amountMinor / 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={index} count={pages} onChange={go} />
        </>
      ) : (
        <Feedback
          state="empty"
          message={rows.length ? "No matching payments" : "No payments yet"}
          action={
            rows.length ? <Button onClick={reset}>Clear filters</Button> : null
          }
        />
      )}
    </div>
  );
}
