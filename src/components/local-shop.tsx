"use client";
import { pesewas, useTerms } from "./invoice-terms";
import { SelectControl } from "@/design-system/select";
import {
  Mail,
  LayoutDashboard,
  BarChart3,
  Wallet,
  Copy,
  ReceiptText,
  Plus,
  Search,
  Shield,
  CreditCard,
  SlidersHorizontal,
  ChevronDown,
} from "@/design-system/icons";
import { invoiceNotices } from "@/lib/merchant/notifications";
import { Analytics } from "./analytics";
import { money } from "@/lib/merchant/analytics";
import { useActiveAccount } from "thirdweb/react";
import { ConnectButton, WalletConnectButton } from "./connect-button";
import { DisconnectButton } from "./disconnect-button";
import { useState, useEffect, useRef } from "react";
import type { Brand, InventoryItem } from "@/contexts/brand-context";
import type { Invoice } from "@/lib/invoice-filtering";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel, BrandLine } from "./workspace";
import {
  CalendarDays,
  Package,
  Users,
  Settings,
  LogOut,
} from "@/design-system/icons";

import { hosted, shopApi } from "@/lib/merchant/shop-api";
const connected = hosted || process.env.NEXT_PUBLIC_LOCAL_PROVIDERS === "1";
type Product = InventoryItem & {
  sku: string;
  priceMinor: string;
  minimum?: number;
  category?: string;
  parentSku?: string;
  variant?: string;
};
type Snapshot = {
  createdInvoiceId?: string;
  receiptBrand?: { accent?: string; note?: string };
  preferences?: { category: string; accent?: string; note?: string };
  preferredMethod?: string;
  wallets?: { chain: "evm" | "stellar"; address: string }[];
  team: {
    email: string;
    role: string;
    pending: boolean;
    suspended?: boolean;
    activity?: number;
    sales?: number;
    expires?: string;
  }[];
  slug: string;
  businesses: { slug: string; name: string }[];
  session: string;
  name: string;
  role: string;
  permissions: string[];
  approved: boolean;
  businessKind?: "individual" | "registered";
  walletSetup?: "ready" | "pending" | "failed" | "unconfigured";
  tinSuffix?: string;
  verification?: {
    state: "new" | "pending" | "approved" | "declined" | "expired";
    id: string | null;
  };
  products: Product[];
  invoices: Invoice[];
};
type Shop = ReturnType<typeof useLocalShop>;

// Other tabs must drop their cached business data on sign-in or sign-out.
function sessionChanged() {
  const channel = new BroadcastChannel("zyra-local-session");
  channel.postMessage("changed");
  channel.close();
  location.replace("/");
}

export function useLocalSessionRefresh() {
  useEffect(() => {
    const channel = new BroadcastChannel("zyra-local-session");
    channel.onmessage = () => location.replace("/");
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    window.addEventListener("pageshow", restore);
    return () => {
      channel.close();
      window.removeEventListener("pageshow", restore);
    };
  }, []);
}

export function useLocalShop() {
  useLocalSessionRefresh();
  const [data, setData] = useState<Snapshot>();
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(new Map<string, string>());
  useEffect(() => {
    const controller = new AbortController();
    fetch(shopApi, { signal: controller.signal })
      .then((r) => {
        if (controller.signal.aborted) return;
        if (r.status === 401 || r.status === 403) {
          setSignedOut(true);
          return undefined;
        }
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted)
          setError("The shop is unavailable. Please try again.");
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!hosted || !data || busy) return;
    const refs = data.invoices
      .filter((i) => i.checkoutPath && i.status === "Unpaid")
      .map((i) => i.reference);
    if (!refs.length) return;
    let stopped = false,
      index = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        if (document.visibilityState !== "hidden") {
          const batch = refs.slice(index, index + 10);
          index = index + 10 >= refs.length ? 0 : index + 10;
          await fetch("/api/payments/resume", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refs: batch, watch: batch }),
          });
          const res = await fetch(shopApi, { cache: "no-store" });
          if (stopped) return;
          if (res.status === 401 || res.status === 403) {
            location.reload();
            return;
          }
          if (res.ok) {
            const next: Snapshot = await res.json();
            if (
              !stopped &&
              next.session === data?.session &&
              next.invoices.some(
                (i) => refs.includes(i.reference) && i.status === "Paid",
              )
            )
              setData(next);
          }
        }
      } catch {
        /* Retry after a transient network failure. */
      }
      if (!stopped) timer = setTimeout(refresh, 20000);
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [data, busy]);
  async function run(
    command: { action: string; [field: string]: unknown },
    saved?: (data: Snapshot) => void,
  ) {
    if (busy || !data) return false;
    setBusy(true);
    setError("");
    const signature =
      command.action === "startKyc" ? "startKyc" : JSON.stringify(command);
    const key = pending.current.get(signature) ?? crypto.randomUUID();
    pending.current.set(signature, key);
    try {
      const response = await fetch(shopApi, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-shop-session": data.session,
        },
        body: JSON.stringify(
          ["startKyc", "refreshKyc"].includes(command.action)
            ? { command }
            : { command, key },
        ),
      });
      if (response.status === 401 || response.status === 409) {
        location.reload();
        return false;
      }
      const result = await response.json();
      if (!response.ok) {
        setError(result.error);
        return false;
      }
      pending.current.delete(signature);
      if (connected && result.verificationUrl) {
        location.assign(result.verificationUrl);
        return true;
      }
      setData(result);
      saved?.(result);
      return true;
    } catch {
      setError("Connection lost. Retry the same request to check it.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  // Keep the inbox current without polling hidden tabs or overwriting a newer mutation.
  useEffect(() => {
    if (!data || busy) return;
    const controller = new AbortController();
    let loading = false;
    async function updateInbox() {
      if (loading || document.hidden || location.hash !== "#notifications")
        return;
      loading = true;
      try {
        const response = await fetch(shopApi, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          location.reload();
          return;
        }
        if (!response.ok) return;
        const next: Snapshot = await response.json();
        if (controller.signal.aborted || location.hash !== "#notifications")
          return;
        if (next.session !== data?.session) {
          location.reload();
          return;
        }
        setData((previous) => (previous === data ? next : previous));
      } catch {
        /* The next visible refresh will retry. */
      } finally {
        loading = false;
      }
    }
    const timer = setInterval(updateInbox, 60000);
    document.addEventListener("visibilitychange", updateInbox);
    window.addEventListener("hashchange", updateInbox);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", updateInbox);
      window.removeEventListener("hashchange", updateInbox);
    };
  }, [data, busy]);
  const brand: Brand | undefined = data
    ? {
        id: "local",
        name: data.name,
        salesDashboardMode: true,
        inventory: { enabled: true, items: data.products },
      }
    : undefined;
  const can = (permission: string) => !!data?.permissions.includes(permission);
  return { data, brand, run, error, busy, setError, signedOut, can };
}

function ImportBusiness({
  email,
  kind,
  expanded,
}: {
  email: string;
  kind: string;
  expanded: boolean;
}) {
  const account = useActiveAccount();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(false);
  return (
    <details open={expanded} className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Link an existing business with WalletConnect or email
      </summary>
      <div className="grid gap-3 pt-3">
        <p>
          Connect your original account once to link its existing businesses to{" "}
          {email}. Future sign-ins use email.
        </p>
        {!account ? (
          <>
            <ConnectButton id="email" isEmailSignIn>
              Use original email
            </ConnectButton>
            <ConnectButton id="io.metamask" variant="outline">
              MetaMask
            </ConnectButton>
            <WalletConnectButton />
          </>
        ) : (
          <>
            <p>
              Only approve if you control both accounts. This gives that email
              access to all businesses linked to your original account.
            </p>
            <Button
              disabled={pending}
              onClick={async () => {
                setPending(true);
                setFailure(false);
                try {
                  const { message, ...fields } = await authPost("link", {
                    owner: account.address.toLowerCase(),
                    kind,
                  });
                  const signature = await account.signMessage({ message });
                  await authPost("link", { ...fields, signature });
                  sessionChanged();
                } catch {
                  setFailure(true);
                } finally {
                  setPending(false);
                }
              }}
            >
              Confirm ownership
            </Button>
            <DisconnectButton />
          </>
        )}
        {failure && (
          <p role="alert">
            Couldn’t link this account. Check that you used the original account
            and try again.
          </p>
        )}
      </div>
    </details>
  );
}

function LocalRegistration({
  linkWallet = false,
  back,
  email,
}: {
  linkWallet?: boolean;
  back: () => void;
  email?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState("individual");
  const [customHandle, setCustomHandle] = useState(false);
  const [handle, setHandle] = useState("");
  const code = useRef("");
  const [created, setCreated] = useState<{ slug: string; code: string }>();
  if (created)
    return (
      <main className="work-card space-y-4">
        <h1 className="text-2xl font-semibold">Business registered</h1>
        <p>
          Save this test access code for <strong>{created.slug}</strong>. It
          appears only once and works until the sandbox restarts.
        </p>
        <code className="block break-all rounded-lg border p-3 select-all">
          {created.code}
        </code>
        <Button onClick={sessionChanged}>Go to dashboard</Button>
      </main>
    );
  return (
    <main className="work-card work-register space-y-4">
      <h1 className="text-2xl font-semibold">Register your business</h1>
      {hosted && email && linkWallet && (
        <ImportBusiness email={email} kind={kind} expanded={linkWallet} />
      )}
      <p className="text-sm text-muted-foreground">
        Use fictional details for this test account.
      </p>
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          setBusy(true);
          setError("");
          try {
            if (!connected && !code.current)
              code.current = Array.from(
                crypto.getRandomValues(new Uint8Array(32)),
                (n) => n.toString(16).padStart(2, "0"),
              ).join("");
            const result = await fetch(shopApi + "/signup", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                connected ? fields : { ...fields, code: code.current },
              ),
            });
            if (result.ok && connected) return sessionChanged();
            if (result.ok)
              setCreated({ slug: String(fields.slug), code: code.current });
            else
              setError(
                result.status === 409
                  ? (await result.json()).error
                  : "Check the business details and try again.",
              );
          } catch {
            setError("Connection lost. Retry with the same details.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Business name
          <Input
            name="name"
            placeholder="Accra Coffee"
            onChange={(e) => {
              if (!customHandle)
                setHandle(
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "-")
                    .slice(0, 48)
                    .replace(/^-|-$/g, ""),
                );
            }}
            autoComplete="organization"
            required
            minLength={2}
            maxLength={80}
          />
        </label>
        <label>
          Business handle
          <Input
            name="slug"
            placeholder="accra-coffee"
            value={handle}
            onChange={(e) => {
              setHandle(e.target.value.toLowerCase());
              setCustomHandle(!!e.target.value);
            }}
            autoCapitalize="none"
            required
            pattern="[a-z0-9][a-z0-9\-]{1,46}[a-z0-9]"
          />
        </label>
        <label>
          Category
          <Input name="category" required maxLength={60} placeholder="Retail" />
        </label>
        <label>
          Business type
          <SelectControl
            name="kind"
            value={kind}
            disabled={busy}
            onChange={setKind}
            options={businessTypes}
          />
        </label>
        <label>
          Contact email
          <Input
            name="email"
            required
            type="email"
            maxLength={254}
            readOnly={!!email}
            defaultValue={email}
          />
        </label>
        <label>
          Phone
          <Input
            name="phone"
            autoComplete="tel"
            type="tel"
            required
            maxLength={40}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy}>
          {busy ? "Registering…" : "Register business"}
        </Button>
        <Button disabled={busy} variant="outline" type="button" onClick={back}>
          Back to sign-in
        </Button>
      </form>
    </main>
  );
}

function LocalVerification({ shop }: { shop: Shop }) {
  const verification = shop.data?.verification;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedKind, setSelectedKind] = useState("");
  if (!verification) return null;
  const { state, id } = verification;
  const kind = shop.data?.businessKind || selectedKind;
  const setup = shop.data?.walletSetup;
  const needsProfile =
    !["approved", "pending"].includes(state) &&
    (hosted || kind) &&
    !shop.data?.tinSuffix;
  const approved = state === "approved";
  const ready = approved && (setup === "ready" || !connected);
  const failed = setup === "failed" || setup === "unconfigured";
  const status = approved
    ? ready
      ? "Payments enabled"
      : failed
        ? "Setup unavailable"
        : "Setting up payments"
    : {
        new: "Not verified",
        pending: "In review",
        expired: "Verification expired",
        declined: "Verification declined",
      }[state];
  return (
    <>
      <section className="work-card work-verification" data-ready={ready}>
        <div className="daily-heading">
          <h2>
            <Shield size={21} />{" "}
            {approved ? "Online payments" : "Identity verification"}
          </h2>
          <span
            className="setup-status"
            data-ready={ready}
            data-error={failed || state === "declined" || state === "expired"}
          >
            {status}
          </span>
        </div>
        {connected && !approved && (
          <p>
            Use test details only. Never upload personal documents or selfies.
          </p>
        )}
        {approved && !ready && (
          <p>
            {setup === "failed"
              ? "Check the status to retry setup."
              : setup === "unconfigured"
                ? "Payment setup is temporarily unavailable."
                : "Check the status to finish setup."}
          </p>
        )}
        {needsProfile && (
          <form
            className="setup-form"
            onSubmit={(event) => {
              event.preventDefault();
              void shop.run({
                action: "startKyc",
                previous: id,
                profile: Object.fromEntries(new FormData(event.currentTarget)),
              });
            }}
          >
            {hosted && !shop.data?.businessKind && (
              <label>
                Business type
                <SelectControl
                  name="kind"
                  required
                  placeholder="Choose business type"
                  value={selectedKind}
                  onChange={setSelectedKind}
                  options={businessTypes}
                />
              </label>
            )}
            <label>
              Business address
              <Input
                name="address"
                required
                minLength={5}
                maxLength={200}
                placeholder="Street, town and region"
                autoComplete="off"
              />
            </label>
            <label>
              {kind === "individual"
                ? "Ghana Card PIN (TIN)"
                : kind
                  ? "Organisation TIN"
                  : "Tax identification number"}
              <Input
                disabled={!kind}
                name="tin"
                required
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="characters"
                maxLength={32}
                pattern={
                  kind === "individual"
                    ? "[A-Za-z]{3}(?: |-)?[0-9]{9}(?: |-)?[0-9]"
                    : "(?=.*[0-9])[A-Za-z0-9]{8,20}"
                }
                title={
                  kind === "individual"
                    ? "Three letters followed by ten digits"
                    : "8 to 20 letters and digits, including at least one digit"
                }
                placeholder={
                  kind === "individual"
                    ? "GHA-000000000-0"
                    : kind
                      ? "Organisation TIN"
                      : ""
                }
              />
            </label>

            <div className="setup-actions">
              <Button disabled={shop.busy}>Start verification</Button>
            </div>
          </form>
        )}
        {shop.data?.tinSuffix && <p>TIN ending in {shop.data.tinSuffix}</p>}
        {!needsProfile && (
          <div className="setup-actions">
            {state !== "approved" && state !== "pending" && (
              <Button
                disabled={shop.busy}
                onClick={() => shop.run({ action: "startKyc", previous: id })}
              >
                {state === "new" ? "Start verification" : "Retry verification"}
              </Button>
            )}
            {connected && state === "pending" && (
              <Button
                disabled={shop.busy}
                onClick={() => shop.run({ action: "startKyc", previous: id })}
              >
                Resume verification
              </Button>
            )}
            {connected && (state === "approved" || state === "pending") && (
              <Button
                variant="outline"
                disabled={shop.busy}
                onClick={() => shop.run({ action: "refreshKyc" })}
              >
                Check status
              </Button>
            )}
            {!connected && state === "pending" && (
              <Button variant="outline" onClick={() => location.reload()}>
                Refresh status
              </Button>
            )}
          </div>
        )}
        {!connected && id && (state === "pending" || state === "approved") && (
          <details className="text-sm">
            <summary className="cursor-pointer">
              Local reviewer simulator
            </summary>
            <form
              className="mt-2 grid gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const fields = Object.fromEntries(
                  new FormData(e.currentTarget),
                );
                setBusy(true);
                try {
                  const result = await fetch(shopApi + "/review", {
                    method: "POST",
                    credentials: "omit",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      ...fields,
                      sessionId: id,
                      eventId: crypto.randomUUID(),
                    }),
                  });
                  if (!result.ok) throw Error();
                  location.reload();
                } catch {
                  setError(
                    "Check the separate reviewer code and refresh the verification status.",
                  );
                  setBusy(false);
                }
              }}
            >
              <label>
                Reviewer code
                <Input
                  name="code"
                  type="password"
                  required
                  autoComplete="off"
                />
              </label>
              <label>
                Simulated decision
                <SelectControl
                  name="decision"
                  key={state}
                  options={[
                    ...(state === "pending"
                      ? [{ value: "approved", label: "Approve" }]
                      : []),
                    { value: "declined", label: "Decline" },
                    { value: "expired", label: "Expire" },
                  ]}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              <Button disabled={busy}>Save test decision</Button>
            </form>
          </details>
        )}
        {shop.error && <p role="alert">{shop.error}</p>}
      </section>
      {(approved || !!shop.data?.wallets?.length) && (
        <ReceivingNetworks shop={shop} />
      )}
    </>
  );
}

async function authPost(action: string, body: object = {}) {
  const response = await fetch(shopApi + "/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 429) throw new Error("rate-limit");
  if (response.status >= 500) throw new Error("unavailable");
  if (!response.ok) throw new Error();
  return response.json();
}

function ProviderLogin({ recovery }: { recovery: boolean }) {
  const realEmail = hosted || process.env.NEXT_PUBLIC_LOCAL_EMAIL === "1";
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!remaining) return;
    const timer = setTimeout(
      () => setRemaining((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [remaining]);
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [register, setRegister] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function resume() {
    const result = await authPost("resume");
    if (result.registered) sessionChanged();
    else setRegister(result.email);
  }
  if (register)
    return (
      <LocalRegistration
        linkWallet={recovery}
        email={register}
        back={() =>
          void authPost("logout")
            .then(sessionChanged)
            .catch(() => location.reload())
        }
      />
    );
  return (
    <main className="work-card space-y-5" data-code={!!email}>
      <div
        className="journey"
        aria-label={email ? "Step 2 of 2" : "Step 1 of 2"}
      >
        <span data-active>Email</span>
        <span data-active={!!email}>Confirmation</span>
      </div>
      <h1 className="text-2xl font-semibold">
        {email ? "Enter your code" : "Sign in or register"}
      </h1>
      <p className="text-sm text-muted-foreground">
        {realEmail
          ? email
            ? `We sent a six-digit code to ${email}. It expires in five minutes.`
            : "Enter your email to receive a sign-in code."
          : email
            ? "Use the six-digit code from the private test inbox for " +
              email +
              "."
            : "Use a fictional email. Codes go to the local test inbox."}
      </p>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setError("");
          setBusy(true);
          try {
            if (!email) {
              const address = String(form.get("email")).trim();
              await authPost("send", { email: address });
              setEmail(address);
              setRemaining(30);
              setNotice("");
            } else {
              await authPost("verify", { email, otp: form.get("otp") });
              await resume();
            }
          } catch (err) {
            setError(
              err instanceof Error && err.message === "unavailable"
                ? "Sign-in is temporarily unavailable. Try again in a moment."
                : err instanceof Error && err.message === "rate-limit"
                  ? "Too many attempts. Wait a minute and try again."
                  : email
                    ? "Check the code or request a new one."
                    : "Could not send a code. Please try again.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {email ? (
          <label>
            Verification code
            <Input
              key="otp"
              autoFocus
              name="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </label>
        ) : (
          <label>
            Email
            <Input
              key="email"
              placeholder="you@business.com"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        {!error && notice && <p role="status">{notice}</p>}
        <Button disabled={busy}>
          {busy ? "Please wait…" : email ? "Verify code" : "Send code"}
        </Button>
        {email && (
          <Button
            variant="outline"
            type="button"
            disabled={busy || remaining > 0}
            onClick={async () => {
              setBusy(true);
              setError("");
              setNotice("");
              try {
                await authPost("send", { email });
                setRemaining(30);
                setNotice("New code sent. Use the most recent code.");
              } catch {
                setError(
                  "Could not send another code. Wait a minute and try again.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {remaining ? `Resend code in ${remaining}s` : "Resend code"}
          </Button>
        )}
        {email && (
          <Button
            variant="outline"
            type="button"
            disabled={busy}
            onClick={() => {
              setEmail("");
              setNotice("");
              setError("");
            }}
          >
            Change email
          </Button>
        )}
      </form>
    </main>
  );
}

export function LocalLogin({ recovery = false }: { recovery?: boolean }) {
  return (
    <div className="work work-access">
      <BrandLine label="Merchant access" />
      {connected ? <ProviderLogin recovery={recovery} /> : <CodeLogin />}
    </div>
  );
}
function CodeLogin() {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (signup) return <LocalRegistration back={() => setSignup(false)} />;
  return (
    <main className="work-card">
      <h1 className="text-2xl font-semibold">Test shop sign-in</h1>
      <p className="my-3 text-sm text-muted-foreground">
        Use the code from registration or a seeded account’s local test code.
      </p>
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          setBusy(true);
          try {
            const response = await fetch(shopApi + "/login", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(Object.fromEntries(fields)),
            });
            if (!response.ok) throw Error();
            sessionChanged();
          } catch {
            setError("Check the test code and business.");
            setBusy(false);
          }
        }}
      >
        <label>
          Business handle
          <Input
            required
            name="slug"
            autoCapitalize="none"
            list="local-shops"
            placeholder="accra"
          />
          <datalist id="local-shops">
            <option value="accra" />
            <option value="kumasi" />
          </datalist>
        </label>
        <label>
          Test access code
          <Input name="code" type="password" autoComplete="off" required />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy}>Sign in</Button>
        <Button
          disabled={busy}
          type="button"
          variant="outline"
          onClick={() => setSignup(true)}
        >
          Register a business
        </Button>
      </form>
    </main>
  );
}
function minor(value: string, decimals = 2) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(decimals, "0")).toString();
}
const businessTypes = [
  { value: "individual", label: "Individual" },
  { value: "registered", label: "Registered business" },
];
function productOptions(products: Product[]) {
  return products.map((p) => ({
    value: p.sku,
    label: p.name + " at GH₵" + p.price + " (" + p.quantity + " in stock)",
  }));
}
export function ShopSignOut({ shop }: { shop: Shop }) {
  return (
    <Button
      variant="outline"
      onClick={async () => {
        const res = await fetch(shopApi + "/logout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }).catch(() => null);
        if (res?.ok) sessionChanged();
        else shop.setError("Sign out failed. Please retry.");
      }}
    >
      <LogOut /> Sign out
    </Button>
  );
}

export function LocalTools({
  section,
  shop,
  closeMenu,
}: {
  shop: Shop;
  section: string;
  closeMenu: () => void;
}) {
  const verification = shop.data?.verification;
  const returned = useRef(false);
  useEffect(() => {
    if (!connected || returned.current || !verification?.id || shop.busy)
      return;
    const query = new URLSearchParams(location.search);
    if (query.has("verificationSessionId") || query.has("status")) {
      returned.current = true;
      history.replaceState(history.state, "", location.pathname);
      location.replace("#payments");
      void shop.run({ action: "refreshKyc" });
    }
  }, [shop, verification]);
  return (
    <section className="work-tools" aria-label="Business tools">
      {connected && shop.data && shop.data.businesses.length > 1 && (
        <label>
          Business
          <SelectControl
            value={shop.data.slug}
            disabled={shop.busy}
            onChange={(slug) => {
              void authPost("resume", { slug })
                .then(sessionChanged)
                .catch(() => shop.setError("Could not switch businesses."));
            }}
            options={shop.data.businesses.map((b) => ({
              value: b.slug,
              label: b.name,
            }))}
          />
        </label>
      )}
      <nav className="work-actions" aria-label="Merchant navigation">
        <a
          href="#overview"
          aria-current={section === "overview" ? "page" : undefined}
          onClick={closeMenu}
        >
          <LayoutDashboard />
          Overview
        </a>
        <a
          href="#notifications"
          aria-current={section === "notifications" ? "page" : undefined}
          onClick={closeMenu}
        >
          <Mail />
          Notifications
          {shop.can("stock.read") &&
            shop.data?.products.some(
              (p) => Number(p.quantity ?? 0) <= Number(p.minimum ?? 0),
            ) && (
              <span
                className="inventory-dot"
                aria-label="Low stock"
                role="img"
              />
            )}
        </a>
        {shop.can("sales.read") && (
          <a
            href="#invoices"
            aria-current={section === "invoices" ? "page" : undefined}
            onClick={closeMenu}
          >
            <ReceiptText />
            Invoices
          </a>
        )}
        {shop.can("reports.read") && shop.can("sales.read") && (
          <a
            href="#analytics"
            aria-current={section === "analytics" ? "page" : undefined}
            onClick={closeMenu}
          >
            <BarChart3 />
            Analytics
          </a>
        )}
        {(shop.can("reports.read") || shop.can("shifts.close")) && (
          <a
            href="#daily-sales"
            aria-current={section === "daily" ? "page" : undefined}
            onClick={closeMenu}
          >
            <CalendarDays size={16} /> Daily sales
          </a>
        )}
        {connected && shop.can("staff.manage") && (
          <a
            href="#team"
            aria-current={section === "team" ? "page" : undefined}
            onClick={closeMenu}
          >
            <Users />
            Team
          </a>
        )}
        {shop.can("stock.read") && (
          <a
            href="#stock"
            aria-current={section === "stock" ? "page" : undefined}
            onClick={closeMenu}
          >
            <Package />
            {shop.can("stock.manage") ? "Manage stock" : "Inventory"}
          </a>
        )}
        {shop.can("staff.manage") && (
          <a
            href="#business"
            aria-current={
              ["business", "payments", "settlements"].includes(section)
                ? "page"
                : undefined
            }
            onClick={closeMenu}
          >
            <Settings />
            Business settings
          </a>
        )}
      </nav>
    </section>
  );
}

export function LocalInvoice({
  shop,
  done,
}: {
  shop: Shop;
  done: (i?: Invoice) => void;
}) {
  const [method, setMethod] = useState(shop.data?.preferredMethod || "cash");
  const cryptoPayment = method === "base" || method === "stellar";
  const products = shop.data?.products ?? [];
  const [lines, setLines] = useState(() =>
    products.length ? [{ sku: products[0].sku, quantity: "1" }] : [],
  );
  const amount = lines.reduce(
    (sum, l) =>
      sum +
      BigInt(products.find((p) => p.sku === l.sku)?.priceMinor ?? 0) *
        BigInt(/^[1-9]\d{0,11}$/.test(l.quantity) ? l.quantity : 0),
    BigInt(0),
  );
  const [custom, setCustom] = useState("");
  const terms = useTerms(
    lines.length ? amount : pesewas(custom),
    method === "cash" || method === "manual_mobile_money",
  );
  const available = products.filter((p) => !lines.some((l) => l.sku === p.sku));
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const amountMinor =
          !cryptoPayment && lines.length
            ? amount.toString()
            : minor(
                String(fields.get("amount")),
                method === "stellar" ? 7 : method === "base" ? 6 : 2,
              );
        if (
          await shop.run(
            {
              action: "invoice",
              ...(!cryptoPayment ? terms.fields : {}),
              ...(fields.get("dueDate")
                ? { dueDate: fields.get("dueDate") }
                : {}),
              title: fields.get("title"),
              method: cryptoPayment ? "crypto" : method,
              ...(cryptoPayment ? { network: method } : {}),
              amountMinor,
              items: cryptoPayment ? [] : lines,
            },
            (result) =>
              done(
                result.invoices.find((i) => i.id === result.createdInvoiceId),
              ),
          )
        )
          return;
      }}
    >
      <label>
        Payment method
        <SelectControl
          name="method"
          value={method}
          onChange={setMethod}
          options={methods}
        />
      </label>
      <label>
        Invoice title
        <Input
          name="title"
          maxLength={160}
          placeholder="e.g. Catering for 12 guests"
          required
        />
      </label>
      <label>
        Due date (optional)
        <Input
          type="date"
          name="dueDate"
          min={new Date().toISOString().slice(0, 10)}
        />
      </label>
      {!cryptoPayment &&
        lines.map((line, index) => (
          <div className="grid gap-2 work-inset" key={line.sku}>
            <label>
              Product {index + 1}
              <SelectControl
                value={line.sku}
                onChange={(sku) =>
                  setLines(
                    lines.map((l, n) => (n === index ? { ...l, sku } : l)),
                  )
                }
                options={productOptions(
                  products.filter(
                    (p) => p.sku === line.sku || available.includes(p),
                  ),
                )}
              />
            </label>
            <div className="flex items-end gap-2">
              <label>
                Quantity
                <Input
                  value={line.quantity}
                  onChange={(e) =>
                    setLines(
                      lines.map((l, n) =>
                        n === index ? { ...l, quantity: e.target.value } : l,
                      ),
                    )
                  }
                  required
                  inputMode="numeric"
                  pattern="[1-9][0-9]{0,11}"
                />
              </label>
              <Button
                type="button"
                variant="outline"
                onClick={() => setLines(lines.filter((_, n) => n !== index))}
              >
                Remove
              </Button>
            </div>
          </div>
        ))}
      {!cryptoPayment && (
        <div className="term-buttons">
          {!cryptoPayment && available.length > 0 && lines.length < 100 && (
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setLines([...lines, { sku: available[0].sku, quantity: "1" }])
              }
            >
              Add product
            </Button>
          )}
          {!!lines.length && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setLines([])}
            >
              Custom amount
            </Button>
          )}
        </div>
      )}
      {(cryptoPayment || !lines.length) && (
        <label>
          Amount ({cryptoPayment ? "USDC" : "GHS"})
          <Input
            key={cryptoPayment ? "usdc" : "ghs"}
            {...(!cryptoPayment
              ? {
                  value: custom,
                  onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                    setCustom(e.target.value),
                }
              : {})}
            name="amount"
            placeholder="0.00"
            inputMode="decimal"
            required
            pattern={
              cryptoPayment
                ? "[0-9]+([.][0-9]{1,6})?"
                : "[0-9]+([.][0-9]{1,2})?"
            }
          />
        </label>
      )}
      {!cryptoPayment && terms.controls}
      {shop.error && <p role="alert">{shop.error}</p>}
      {!shop.data?.approved &&
        (cryptoPayment || method === "card" || method === "mobile_money") && (
          <p className="work-note work-inset">
            Verify your identity before accepting online payments.
          </p>
        )}
      <Button
        className="w-full"
        disabled={shop.busy || (!cryptoPayment && !!terms.error)}
      >
        {shop.busy ? "Saving…" : "Save invoice"}
      </Button>
    </form>
  );
}

function SectionHeading({ title }: { title: string }) {
  return <h1>{title}</h1>;
}

export function managementSection(shop: Shop, section: string) {
  if (
    section === "#analytics" &&
    shop.can("sales.read") &&
    shop.can("reports.read")
  )
    return "analytics";
  if (section === "#notifications" && shop.data) return "notifications";
  if (section === "#business" && shop.can("staff.manage")) return "business";
  if (section === "#stock" && shop.can("stock.read")) return "stock";
  if (
    (section === "#payments" || section === "#settlements") &&
    shop.data?.role === "owner" &&
    shop.can("sales.create") &&
    shop.data?.verification
  )
    return section === "#payments" ? "payments" : "settlements";
  if (section === "#team" && connected && shop.can("staff.manage"))
    return "team";
}

export function Management({
  openInvoice,
  shop,
  section,
}: {
  shop: Shop;
  openInvoice: (i: Invoice) => void;
  section:
    | "notifications"
    | "team"
    | "stock"
    | "payments"
    | "settlements"
    | "business"
    | "analytics";
}) {
  if (section === "notifications")
    return <Notifications shop={shop} openInvoice={openInvoice} />;
  if (section === "analytics" && shop.data)
    return <Analytics invoices={shop.data.invoices} />;
  if (
    section === "business" ||
    section === "payments" ||
    section === "settlements"
  ) {
    const verification = shop.data?.verification;
    return (
      <div className="daily business-settings">
        <h1>Business settings</h1>
        {verification && shop.can("sales.create") && (
          <nav className="settings-nav" aria-label="Business settings">
            <a
              href="#business"
              aria-current={section === "business" ? "page" : undefined}
            >
              <Settings size={18} />
              Profile
            </a>
            <a
              href="#payments"
              aria-current={section === "payments" ? "page" : undefined}
            >
              <CreditCard size={18} />
              {verification.state === "approved"
                ? "Payments"
                : "Enable payments"}
            </a>
            <a
              href="#settlements"
              aria-current={section === "settlements" ? "page" : undefined}
            >
              <ReceiptText size={18} />
              Settlement history
            </a>
          </nav>
        )}
        {section === "business" ? (
          <BusinessSettings shop={shop} />
        ) : section === "payments" ? (
          <LocalVerification shop={shop} />
        ) : (
          <SettlementHistory shop={shop} />
        )}
      </div>
    );
  }
  if (section === "team") return <Team shop={shop} />;
  return <Stock shop={shop} />;
}

function Team({ shop }: { shop: Shop }) {
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [remove, setRemove] = useState("");
  const owner = shop.data?.role === "owner";
  const [role, setRole] = useState("staff");
  const members = (shop.data?.team ?? []).filter(
    (m) =>
      (filter === "All" ||
        filter ===
          (m.pending ? "Pending" : m.suspended ? "Suspended" : "Active")) &&
      m.email.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const [editing, setEditing] = useState<{
    email: string;
    role: string;
  } | null>(null);
  return (
    <div className="daily">
      <div className="daily-heading">
        <SectionHeading title="Team" />
        <Button
          onClick={() => {
            shop.setError("");
            setRole("staff");
            setEditing({ email: "", role: "staff" });
          }}
        >
          <Plus />
          Invite member
        </Button>
      </div>
      <section className="work-card">
        <h2>Team members</h2>
        <div className="work-filters-row">
          <Input
            type="search"
            aria-label="Search team"
            placeholder="Search by email"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <SelectControl
            aria-label="Membership"
            value={filter}
            onChange={setFilter}
            options={["All", "Active", "Pending", "Suspended"].map((value) => ({
              label: value,
              value,
            }))}
          />
        </div>
        {!!shop.data?.team.length && !members.length && (
          <p className="daily-empty">No matching members.</p>
        )}
        {!shop.data?.team.length && (
          <p className="daily-empty">No additional team members yet.</p>
        )}
        {members.map((member) => (
          <div className="management-row" key={member.email}>
            <span className="break-all">
              {member.email}
              <small className="flex gap-3">
                <span className="capitalize">{member.role}</span>
                <span>
                  {member.pending
                    ? "Pending"
                    : member.suspended
                      ? "Suspended"
                      : "Active"}
                </span>
              </small>
              {!member.pending && (
                <small>
                  {member.sales} sales · {member.activity} recorded actions
                </small>
              )}
              {member.pending && member.expires && (
                <small>
                  Expires{" "}
                  {new Date(member.expires).toLocaleString("en-GH", {
                    timeZone: "Africa/Accra",
                  })}{" "}
                  GMT
                </small>
              )}
            </span>
            {(owner || member.role === "staff") && (
              <div className="daily-controls flex-wrap">
                {!member.pending && (
                  <Button
                    variant="outline"
                    disabled={shop.busy}
                    onClick={() =>
                      void shop.run({
                        action: "staff",
                        email: member.email,
                        role: member.suspended ? "reactivate" : "suspend",
                      })
                    }
                  >
                    {member.suspended ? "Reactivate" : "Suspend"}
                  </Button>
                )}
                {owner && !member.suspended && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      shop.setError("");
                      setRole(member.role === "admin" ? "admin" : "staff");
                      setEditing(member);
                    }}
                  >
                    Edit access
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={shop.busy}
                  onClick={() => {
                    shop.setError("");
                    setRemove(member.email);
                  }}
                >
                  {member.pending ? "Cancel invite" : "Remove"}
                </Button>
              </div>
            )}
          </div>
        ))}
        {shop.error && <p role="alert">{shop.error}</p>}
      </section>
      <Panel
        open={!!remove}
        onOpenChange={(v) => {
          if (!v) setRemove("");
        }}
        title="Remove access?"
        hint="This cancels pending invitations and ends access to this business."
      >
        <p className="break-all">{remove}</p>
        {shop.error && <p role="alert">{shop.error}</p>}
        <Button
          disabled={shop.busy}
          onClick={async () => {
            if (
              await shop.run({ action: "staff", role: "remove", email: remove })
            )
              setRemove("");
          }}
        >
          Confirm removal
        </Button>
      </Panel>
      <Panel
        open={!!editing}
        onOpenChange={(v) => {
          if (!v) setEditing(null);
        }}
        title={editing?.email ? "Edit access" : "Invite member"}
        hint="Team members must sign in with this email within 48 hours. Changing a role ends their active session."
      >
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            if (
              await shop.run({
                action: "staff",
                ...Object.fromEntries(new FormData(form)),
              })
            ) {
              form.reset();
              setEditing(null);
            }
          }}
        >
          <label>
            Staff email
            <Input
              name="email"
              defaultValue={editing?.email}
              readOnly={!!editing?.email}
              required
              type="email"
            />
          </label>
          <label>
            Role
            <SelectControl
              name="role"
              value={role}
              onChange={setRole}
              disabled={!owner}
              options={[
                { value: "staff", label: "Staff" },
                ...(owner ? [{ value: "admin", label: "Admin" }] : []),
              ]}
            />
          </label>
          {!owner && <input type="hidden" name="role" value="staff" />}
          <p className="work-inset" role="status">
            {role === "admin"
              ? "Manage Staff, inventory and sales, view reports and close the day. Payment settings stay with the Owner."
              : "Create invoices, record sales, see your own sales and manage inventory."}
          </p>
          {!editing?.email && (
            <p className="work-note">
              Share the sign-in page with your teammate. They have 48 hours to
              use this email. No invitation email is sent.
            </p>
          )}
          <Button disabled={shop.busy}>Save access</Button>
        </form>

        {shop.error && <p role="alert">{shop.error}</p>}
      </Panel>
    </div>
  );
}

function Stock({ shop }: { shop: Shop }) {
  const products = shop.data?.products ?? [];
  const manage = shop.can("stock.manage");
  const categories = Array.from(
    new Set(products.map((p) => p.category).filter((c): c is string => !!c)),
  ).sort();
  const [category, setCategory] = useState("");
  const [parent, setParent] = useState<Product>();
  function categoryField(current = "") {
    return (
      <label>
        Category
        <Input
          list="category-options"
          name="category"
          maxLength={60}
          defaultValue={current}
          placeholder="Choose or enter a category"
        />
        <datalist id="category-options">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
    );
  }
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [details, setDetails] = useState<Product>();
  const [level, setLevel] = useState("All");
  const [delta, setDelta] = useState("");
  const selected = products.find((p) => p.sku === editing);
  const adjust = !!editing;
  function state(p: Product) {
    return !Number(p.quantity)
      ? "Out of stock"
      : Number(p.quantity) <= Number(p.minimum || 0)
        ? "Low stock"
        : "In stock";
  }
  const filtered = products.filter(
    (p) =>
      (!category || category === p.category) &&
      (level === "All" || state(p) === level) &&
      (p.name + " " + p.sku).toLowerCase().includes(query.trim().toLowerCase()),
  );
  function edit(sku: string, base?: Product) {
    setParent(base);
    shop.setError("");
    setDelta("");
    setEditing(sku);
  }
  return (
    <div className="daily">
      <div className="daily-heading">
        <SectionHeading title={manage ? "Manage stock" : "Inventory"} />
        {manage && (
          <Button onClick={() => edit("")}>
            <Plus />
            New product
          </Button>
        )}
      </div>
      <section>
        <div className="daily-strip">
          <strong className="flex flex-wrap gap-3">
            <span>
              {products.length} {products.length === 1 ? "product" : "products"}
            </span>
            <span>
              {products
                .reduce((n, p) => n + Number(p.quantity ?? 0), 0)
                .toLocaleString("en-GH", { maximumFractionDigits: 6 })}{" "}
              units
            </span>
          </strong>
          <label className="stock-search">
            <Search size={18} />
            <Input
              type="search"
              placeholder="Search products or SKU"
              aria-label="Search products or SKU"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        <div className="work-card daily-transactions">
          <div className="catalog-top">
            <h2>Products</h2>
            {categories.length > 0 && (
              <SelectControl
                aria-label="Filter by category"
                value={category}
                onChange={setCategory}
                options={[
                  { value: "", label: "All categories" },
                  ...categories.map((c) => ({ value: c, label: c })),
                ]}
              />
            )}
          </div>
          <div className="work-filters-row stock-filters">
            {["All", "Low stock", "Out of stock", "In stock"].map((v) => (
              <Button
                key={v}
                variant={level === v ? "default" : "outline"}
                aria-pressed={level === v}
                onClick={() => setLevel(v)}
              >
                <span>{v}</span>
                <span className="stock-count">
                  {
                    products.filter(
                      (p) =>
                        (!category || category === p.category) &&
                        (v === "All" || state(p) === v),
                    ).length
                  }
                </span>
              </Button>
            ))}
          </div>
          {!filtered.length && (
            <p className="daily-empty">
              {query || level !== "All"
                ? "No matching products."
                : "No products in stock yet."}
            </p>
          )}
          {filtered.map((p) => (
            <div key={p.id} className="management-row catalog-row">
              <div className="product-name">
                <span>
                  <Package size={22} />
                </span>
                <div>
                  <strong>{p.name}</strong>
                  <small className="sku-detail">
                    <span>{p.sku}</span>
                    {p.category && <span>{p.category}</span>}
                  </small>
                </div>
              </div>
              <div>
                <small>Unit price</small>GH₵
                {Number(p.price).toLocaleString("en-GH", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>
              <div>
                <small
                  className={state(p) === "In stock" ? "" : "work-warning"}
                >
                  {state(p)}
                </small>
                {p.quantity ?? 0}
              </div>
              {manage && (
                <div className="daily-controls">
                  {!p.parentSku && (
                    <Button variant="outline" onClick={() => edit("", p)}>
                      <Plus />
                      Add variant
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => {
                      shop.setError("");
                      setDetails(p);
                    }}
                  >
                    Edit product
                  </Button>
                  <Button variant="outline" onClick={() => edit(p.sku)}>
                    <SlidersHorizontal />
                    Adjust stock
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
      {manage && (
        <Panel
          open={!!details}
          onOpenChange={(v) => {
            if (!v) setDetails(undefined);
          }}
          title="Edit product"
        >
          {details && (
            <form
              key={details.id}
              className="grid gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                if (
                  await shop.run({
                    action: "editProduct",
                    sku: details.sku,
                    name: form.get("name"),
                    category: form.get("category"),
                    priceMinor: minor(String(form.get("price"))),
                    minimum: form.get("minimum"),
                  })
                )
                  setDetails(undefined);
              }}
            >
              <label>
                Product name
                <Input
                  required
                  maxLength={160}
                  name="name"
                  defaultValue={details.name}
                />
              </label>
              {categoryField(details.category)}
              <label>
                Unit price (GHS)
                <Input
                  required
                  name="price"
                  inputMode="decimal"
                  pattern="[0-9]+([.][0-9]{1,2})?"
                  defaultValue={details.price}
                />
              </label>
              <label>
                Low stock at
                <Input
                  required
                  name="minimum"
                  inputMode="numeric"
                  pattern="[0-9]{1,12}"
                  defaultValue={details.minimum ?? 0}
                />
              </label>
              {shop.error && <p role="alert">{shop.error}</p>}
              <Button disabled={shop.busy}>Save product</Button>
            </form>
          )}
        </Panel>
      )}
      {manage && (
        <Panel
          open={editing !== null}
          onOpenChange={(v) => {
            if (!v) setEditing(null);
          }}
          title={
            adjust ? "Adjust stock" : parent ? "Add variant" : "New product"
          }
          hint={
            adjust ? "Enter a negative quantity to remove units." : parent?.name
          }
        >
          <form
            key={String(adjust)}
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fields = new FormData(form);
              const field = (name: string) => String(fields.get(name)).trim();
              const sku = field("sku");
              const saved = await shop.run(
                adjust
                  ? {
                      action: "adjust",
                      sku,
                      delta: field("delta"),
                      reason: field("reason"),
                    }
                  : {
                      action: "product",
                      sku,
                      name: parent
                        ? parent.name
                            .slice(0, 159 - field("variant").length)
                            .trimEnd() +
                          " " +
                          field("variant")
                        : field("name"),
                      ...(parent
                        ? { parentSku: parent.sku, variant: field("variant") }
                        : { category: field("category") }),
                      minimum: field("minimum"),
                      opening: field("opening"),
                      priceMinor: minor(field("price")),
                      costMinor: minor(field("cost")),
                    },
              );
              if (saved) {
                form.reset();
                if (!adjust) {
                  setQuery("");
                  setCategory("");
                  setLevel("All");
                }
                setEditing(null);
              }
            }}
          >
            {adjust ? (
              <>
                <label>
                  Product
                  <SelectControl
                    name="sku"
                    required
                    value={editing ?? ""}
                    onChange={edit}
                    options={productOptions(products)}
                  />
                </label>
                <label>
                  Quantity change
                  <Input
                    name="delta"
                    required
                    type="number"
                    step="0.000001"
                    min={-Number(selected?.quantity ?? 0)}
                    value={delta}
                    onChange={(e) => setDelta(e.target.value)}
                  />
                </label>
                <p className="work-inset" role="status">
                  Current stock {selected?.quantity ?? 0}
                  <br />
                  After adjustment{" "}
                  {Number(
                    (Number(selected?.quantity ?? 0) + Number(delta)).toFixed(
                      6,
                    ),
                  )}
                </p>
                <label>
                  Reason
                  <Input name="reason" required defaultValue="Restock" />
                </label>
              </>
            ) : (
              <>
                {parent ? (
                  <label>
                    Variant
                    <Input
                      name="variant"
                      required
                      maxLength={60}
                      placeholder="e.g. Large, blue"
                    />
                  </label>
                ) : (
                  <>
                    <label>
                      Product name
                      <Input name="name" required maxLength={160} />
                    </label>
                    {categoryField()}
                  </>
                )}
                <label>
                  SKU
                  <Input name="sku" maxLength={64} required />
                </label>
                <div className="stock-fields">
                  <label>
                    Unit price (GHS)
                    <Input
                      name="price"
                      inputMode="decimal"
                      required
                      defaultValue={parent?.price}
                      pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    />
                  </label>
                  <label>
                    Unit cost (GHS)
                    <Input
                      name="cost"
                      inputMode="decimal"
                      required
                      defaultValue="0"
                      pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    />
                  </label>
                  <label>
                    Opening stock
                    <Input
                      name="opening"
                      inputMode="numeric"
                      required
                      defaultValue="0"
                      pattern="[0-9]{1,12}"
                    />
                  </label>
                  <label>
                    Low stock at
                    <Input
                      name="minimum"
                      inputMode="numeric"
                      required
                      defaultValue={parent?.minimum ?? 0}
                      pattern="[0-9]{1,12}"
                    />
                  </label>
                </div>
              </>
            )}
            {shop.error && <p role="alert">{shop.error}</p>}
            <Button className="w-full" disabled={shop.busy}>
              {adjust
                ? "Save adjustment"
                : parent
                  ? "Save variant"
                  : "Save product"}
            </Button>
          </form>
        </Panel>
      )}
    </div>
  );
}

const methods = [
  ["cash", "Cash"],
  ["manual_mobile_money", "Manual MoMo"],
  ["mobile_money", "Online MoMo"],
  ["card", "Card"],
  ["stellar", "USDC on Stellar"],
  ["base", "USDC on Base"],
].map(([value, label]) => ({ value, label }));
function BusinessSettings({ shop }: { shop: Shop }) {
  const data = shop.data!;
  const [accent, setAccent] = useState(data.preferences?.accent || "blue");
  const [note, setNote] = useState(data.preferences?.note || "");
  const [status, setStatus] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [ended, setEnded] = useState(false);
  return (
    <div className="payment-layout">
      <form
        className="work-card space-y-4"
        onChange={() => setStatus("")}
        onSubmit={async (e) => {
          e.preventDefault();
          setStatus("");
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          if (
            await shop.run({
              action: "preferences",
              method: data.preferredMethod || "cash",
              ...fields,
              accent,
              note,
            })
          )
            setStatus("Changes saved.");
        }}
      >
        <h2>Business profile</h2>
        <div className="work-status">
          <strong>{data.name}</strong>
          <span>
            {data.businessKind === "registered"
              ? "Registered business"
              : data.businessKind
                ? "Individual"
                : "Business type pending"}
          </span>
        </div>
        <div className="profile-fields">
          <label>
            Business category
            <Input
              name="category"
              required
              maxLength={60}
              defaultValue={data.preferences?.category || ""}
            />
          </label>
          {data.role === "owner" && (
            <label>
              Default payment method
              <SelectControl
                name="method"
                defaultValue={data.preferredMethod || "cash"}
                onChange={() => setStatus("")}
                options={methods}
              />
            </label>
          )}
        </div>
        <fieldset className="space-y-2">
          <legend>Checkout colour</legend>
          <div className="daily-controls">
            {["blue", "plum", "green"].map((c) => (
              <Button
                type="button"
                key={c}
                aria-pressed={accent === c}
                variant="outline"
                onClick={() => {
                  setAccent(c);
                  setStatus("");
                }}
              >
                <span className="accent-dot" data-accent={c} />
                {c[0].toUpperCase() + c.slice(1)}
              </Button>
            ))}
          </div>
        </fieldset>
        <label>
          Receipt message
          <Input
            maxLength={100}
            value={note}
            placeholder="Thank you for your order"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <Button disabled={shop.busy}>Save changes</Button>
        {status && <p role="status">{status}</p>}
        {shop.error && <p role="alert">{shop.error}</p>}
      </form>
      <div className="space-y-4">
        <section className="work-card space-y-4">
          <h2>Receipt preview</h2>
          <div className="receipt-sample" data-accent={accent}>
            <small>{data.name}</small>
            <strong>Payment received</strong>
            <p>{note || "Thank you for your order"}</p>
          </div>
        </section>
        {data.role === "owner" && (
          <section className="work-card space-y-4 account-access">
            <h2>Account access</h2>
            <div className="daily-controls">
              <Button
                variant="outline"
                disabled={shop.busy}
                onClick={async () => {
                  if (!confirm) {
                    setEnded(false);
                    return setConfirm(true);
                  }
                  if (await shop.run({ action: "endSessions" })) setEnded(true);
                  setConfirm(false);
                }}
              >
                {confirm ? "Confirm sign out" : "Sign out other devices"}
              </Button>
              {confirm && (
                <Button variant="outline" onClick={() => setConfirm(false)}>
                  Cancel
                </Button>
              )}
            </div>
            {ended && <p role="status">Signed out other devices.</p>}
            {connected && shop.can("staff.manage") && (
              <a className="zy-button" data-kind="secondary" href="#team">
                Manage team
              </a>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function ReceivingNetworks({ shop }: { shop: Shop }) {
  const [copied, setCopied] = useState("");
  const data = shop.data!;
  return (
    <section className="work-card receiving-networks">
      <h2>Receiving networks</h2>
      {(["stellar", "evm"] as const).map((chain) => {
        const address = data.wallets?.find((w) => w.chain === chain)?.address;
        return (
          <div key={chain} className="management-row">
            <div className="flex items-center gap-3">
              <Wallet size={19} />
              <strong>
                {chain === "stellar" ? "Stellar testnet" : "Base Sepolia"}
              </strong>
            </div>
            {address ? (
              <details className="wallet-detail">
                <summary>
                  Wallet details <ChevronDown size={16} />
                </summary>
                <p className="break-all">{address}</p>
                <Button
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(address);
                      setCopied(address);
                    } catch {
                      setCopied("failed");
                    }
                  }}
                >
                  <Copy />
                  {copied === address ? "Copied" : "Copy address"}
                </Button>
                {copied === "failed" && (
                  <p role="alert">Select the address to copy it manually.</p>
                )}
              </details>
            ) : (
              <span className="sub">Awaiting setup</span>
            )}
          </div>
        );
      })}
    </section>
  );
}

function SettlementHistory({ shop }: { shop: Shop }) {
  const [network, setNetwork] = useState("All");
  const data = shop.data!;
  const paid = data.invoices
    .filter(
      (i) =>
        i.checkoutPath &&
        i.status === "Paid" &&
        (network === "All" || i.currency === network),
    )
    .sort((a, b) => Date.parse(b.paidAt!) - Date.parse(a.paidAt!));
  return (
    <section className="work-card settlements">
      <div className="daily-heading">
        <h2>Online payments</h2>
        <label>
          <SelectControl
            aria-label="Settlement currency"
            value={network}
            onChange={setNetwork}
            options={[
              { value: "All", label: "All payments" },
              { value: "GHS", label: "GHS" },
              { value: "USDC-Stellar", label: "USDC on Stellar" },
              { value: "USDC-Base", label: "USDC on Base" },
            ]}
          />
        </label>
      </div>
      {!paid.length && (
        <p className="daily-empty">
          {network === "All"
            ? "No online payments yet."
            : "No payments in this currency."}
        </p>
      )}
      {paid.map((i) => (
        <div className="settlement-row" key={i.id}>
          <div>
            <strong>{i.title}</strong>
            <div className="settlement-meta">
              {i.paidAt && (
                <time dateTime={i.paidAt}>
                  {new Date(i.paidAt).toLocaleString("en-GB", {
                    timeZone: "UTC",
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}{" "}
                  GMT
                </time>
              )}
              <span>
                {i.currency?.startsWith("USDC-")
                  ? i.currency.slice(5)
                  : i.paymentMethod === "card"
                    ? "Card"
                    : "MoMo"}
              </span>
            </div>
          </div>
          <strong>
            {i.paymentMethod === "crypto"
              ? money(BigInt(i.amount), i.currency!)
              : "GH₵" + i.amount}
          </strong>
          {i.transactionId && (
            <details>
              <summary>
                Reference <ChevronDown size={16} />
              </summary>
              <div className="mt-2">{i.transactionId}</div>
            </details>
          )}
        </div>
      ))}
    </section>
  );
}

function Notifications({
  shop,
  openInvoice,
}: {
  shop: Shop;
  openInvoice: (invoice: Invoice) => void;
}) {
  const [filter, setFilter] = useState("All");
  const [today, setToday] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  useEffect(() => {
    const timer = setInterval(
      () => setToday(new Date().toISOString().slice(0, 10)),
      60000,
    );
    return () => clearInterval(timer);
  }, []);
  const verification = shop.data?.verification?.state;
  const notices = invoiceNotices(
    shop.can("sales.read") ? (shop.data?.invoices ?? []) : [],
    today,
  );
  const list = notices.filter((n) => filter === "All" || filter === n.kind);
  const warnings =
    shop.can("stock.read") && (filter === "All" || filter === "Stock")
      ? (shop.data?.products ?? []).filter(
          (p) => Number(p.quantity ?? 0) <= Number(p.minimum ?? 0),
        )
      : [];
  const showVerification =
    verification && (filter === "All" || filter === "Verification");
  return (
    <div className="daily">
      <SectionHeading title="Notifications" />
      <section className="work-card">
        <div className="work-filters-row">
          {[
            "All",
            "Overdue",
            "Payment received",
            ...(shop.can("stock.read") ? ["Stock"] : []),
            ...(verification ? ["Verification"] : []),
          ].map((v) => (
            <Button
              key={v}
              variant={filter === v ? "default" : "outline"}
              aria-pressed={filter === v}
              onClick={() => setFilter(v)}
            >
              {v}
            </Button>
          ))}
        </div>
        {showVerification && (
          <div className="management-row">
            <div>
              <strong>Identity verification</strong>
              <small>
                {verification === "new"
                  ? "Verify your identity to receive online payments."
                  : verification === "approved"
                    ? "Approved"
                    : verification === "pending"
                      ? "Under review"
                      : verification === "expired"
                        ? "Session expired"
                        : "Declined"}
              </small>
            </div>
            <a href="#payments" className="zy-button" data-kind="secondary">
              View payment settings
            </a>
          </div>
        )}
        {list.map((n) => (
          <div key={n.id} className="management-row">
            <div>
              <strong className={n.kind === "Overdue" ? "work-warning" : ""}>
                {n.kind}
                <span className="ml-3">{n.amount}</span>
              </strong>
              <small>
                {n.invoice.title}
                <time className="ml-3">{n.date.slice(0, 10)}</time>
              </small>
            </div>
            <Button variant="outline" onClick={() => openInvoice(n.invoice)}>
              View invoice
            </Button>
          </div>
        ))}
        {warnings.map((p) => (
          <div className="management-row" key={p.id}>
            <div>
              <strong>{p.name}</strong>
              <small className="work-warning">
                {Number(p.quantity) ? p.quantity + " left" : "Out of stock"}
              </small>
            </div>
            <a href="#stock" className="zy-button" data-kind="secondary">
              View stock
            </a>
          </div>
        ))}
        {!list.length && !showVerification && !warnings.length && (
          <p className="daily-empty">No notifications here yet.</p>
        )}
      </section>
    </div>
  );
}
