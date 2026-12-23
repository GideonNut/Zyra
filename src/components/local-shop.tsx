"use client";
import Link from "next/link";
import { useActiveAccount } from "thirdweb/react";
import { ConnectButton, WalletConnectButton } from "./connect-button";
import { DisconnectButton } from "./disconnect-button";
import { useState, useEffect, useRef } from "react";
import type { Brand, InventoryItem } from "@/contexts/brand-context";
import type { Invoice } from "@/lib/invoice-filtering";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

const hosted = !(
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_ZYRA_LOCAL_SHOP === "1"
);
export const localShop = true;
const connected =
  hosted || (localShop && process.env.NEXT_PUBLIC_LOCAL_PROVIDERS === "1");
type Product = InventoryItem & { sku: string; priceMinor: string };
type Snapshot = {
  team: { email: string; role: string; pending: boolean }[];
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
    if (!localShop) return;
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
    if (!localShop) return;
    const controller = new AbortController();
    fetch("/api/sandbox", { signal: controller.signal })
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
          const res = await fetch("/api/sandbox", { cache: "no-store" });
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
  async function run(command: { action: string; [field: string]: unknown }) {
    if (!localShop || busy || !data) return false;
    setBusy(true);
    setError("");
    const signature =
      command.action === "startKyc" ? "startKyc" : JSON.stringify(command);
    const key = pending.current.get(signature) ?? crypto.randomUUID();
    pending.current.set(signature, key);
    try {
      const response = await fetch("/api/sandbox", {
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
      return true;
    } catch {
      setError("Connection lost. Retry the same request to check it.");
      return false;
    } finally {
      setBusy(false);
    }
  }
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

function ImportBusiness({ email, kind }: { email: string; kind: string }) {
  const account = useActiveAccount();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(false);
  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Already have a Zyra business?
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
  back,
  email,
}: {
  back: () => void;
  email?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState("individual");
  const code = useRef("");
  const [created, setCreated] = useState<{ slug: string; code: string }>();
  if (created)
    return (
      <main className="mx-auto max-w-md space-y-4 p-6 pt-20">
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
    <main className="mx-auto max-w-md space-y-4 p-6 pt-12">
      <h1 className="text-2xl font-semibold">Register your business</h1>
      {hosted && email && <ImportBusiness email={email} kind={kind} />}
      <p className="text-sm text-muted-foreground">
        Test shop · Use fictional details. You can create invoices and record
        cash or MoMo sales immediately.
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
            const result = await fetch("/api/sandbox/signup", {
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
          <Input name="name" required minLength={2} maxLength={80} />
        </label>
        <label>
          Business handle
          <Input
            name="slug"
            placeholder="accra-coffee"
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
          <select
            className={selectStyle}
            name="kind"
            value={kind}
            disabled={busy}
            onChange={(event) => setKind(event.target.value)}
          >
            <option value="individual">Individual</option>
            <option value="registered">Registered business</option>
          </select>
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
          <Input name="phone" type="tel" required maxLength={40} />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy}>Register business</Button>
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
  const [activating, setActivating] = useState(false);
  const returned = useRef(false);
  useEffect(() => {
    if (!connected || returned.current || !verification?.id || shop.busy)
      return;
    const query = new URLSearchParams(location.search);
    if (query.has("verificationSessionId") || query.has("status")) {
      returned.current = true;
      history.replaceState(null, "", location.pathname);
      void shop.run({ action: "refreshKyc" });
    }
  }, [shop, verification]);
  if (!verification) return null;
  const { state, id } = verification;
  const kind = shop.data?.businessKind;
  const setup = shop.data?.walletSetup;
  if (state === "new" && !activating)
    return (
      <Button disabled={shop.busy} onClick={() => setActivating(true)}>
        Enable payments
      </Button>
    );
  const needsProfile = kind && !shop.data?.tinSuffix;
  return (
    <div className="min-w-0 space-y-2">
      {needsProfile && (
        <form
          className="grid gap-3 max-w-sm"
          onSubmit={(event) => {
            event.preventDefault();
            void shop.run({
              action: "startKyc",
              previous: id,
              profile: Object.fromEntries(new FormData(event.currentTarget)),
            });
          }}
        >
          <h3 className="font-semibold">Enable online payments</h3>
          <p>Enter fictional details to test identity verification.</p>
          <label>
            Business address
            <Input
              name="address"
              required
              minLength={5}
              maxLength={200}
              placeholder="Street or landmark, town and region"
              autoComplete="off"
            />
          </label>
          <label>
            {kind === "individual"
              ? "Ghana Card PIN (TIN)"
              : "Organisation TIN"}
            <Input
              key={kind}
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
                  : "Enter the organisation’s TIN"
              }
            />
          </label>

          <Button disabled={shop.busy}>Continue to verification</Button>
          <Button
            type="button"
            variant="outline"
            disabled={shop.busy}
            onClick={() => setActivating(false)}
          >
            Cancel
          </Button>
        </form>
      )}
      {connected && state !== "approved" && (
        <p className="text-sm text-muted-foreground">
          Didit sandbox · Use test data only. Never upload personal documents or
          selfies.
        </p>
      )}
      {shop.data?.tinSuffix && (
        <p className="text-sm text-muted-foreground">
          TIN ending in {shop.data.tinSuffix} · Self-reported
        </p>
      )}
      {!needsProfile && (
        <p>
          {state === "approved"
            ? setup === "ready"
              ? "Test payment accounts ready. Use test funds only."
              : setup === "failed"
                ? "Identity approved. Payment setup failed. Check status to retry."
                : setup === "unconfigured"
                  ? "Identity approved. Test payment service unavailable."
                  : setup === "pending"
                    ? "Identity approved. Check status to finish setup."
                    : "Test identity approved"
            : state === "pending"
              ? "Verification pending. Manual sales remain available."
              : state === "new"
                ? "Verify your identity to set up online payments."
                : state === "expired"
                  ? "Verification expired. Verify again to receive payments."
                  : "Verification declined. Try again to receive payments."}
        </p>
      )}
      {!needsProfile && state !== "approved" && state !== "pending" && (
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
      {!connected && id && (state === "pending" || state === "approved") && (
        <details className="text-sm">
          <summary className="cursor-pointer">Local reviewer simulator</summary>
          <form
            className="mt-2 grid gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const fields = Object.fromEntries(new FormData(e.currentTarget));
              setBusy(true);
              try {
                const result = await fetch("/api/sandbox/review", {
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
              <Input name="code" type="password" required autoComplete="off" />
            </label>
            <label>
              Simulated decision
              <select name="decision" className={selectStyle}>
                {state === "pending" && (
                  <option value="approved">Approve</option>
                )}
                <option value="declined">Decline</option>
                <option value="expired">Expire</option>
              </select>
            </label>
            {error && <p role="alert">{error}</p>}
            <Button disabled={busy}>Submit test decision</Button>
          </form>
        </details>
      )}
    </div>
  );
}

async function authPost(action: string, body: object = {}) {
  const response = await fetch("/api/sandbox/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 429) throw new Error("rate-limit");
  if (!response.ok) throw new Error();
  return response.json();
}

function ProviderLogin() {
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
        email={register}
        back={() =>
          void authPost("logout")
            .then(sessionChanged)
            .catch(() => location.reload())
        }
      />
    );
  return (
    <main className="mx-auto max-w-sm space-y-5 p-6 pt-24">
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
              err instanceof Error && err.message === "rate-limit"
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
        <Button disabled={busy}>{email ? "Verify code" : "Send code"}</Button>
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
            Start over
          </Button>
        )}
      </form>
    </main>
  );
}

export function LocalLogin() {
  return connected ? <ProviderLogin /> : <CodeLogin />;
}
function CodeLogin() {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (signup) return <LocalRegistration back={() => setSignup(false)} />;
  return (
    <main className="mx-auto max-w-sm p-6 pt-24">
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
            const response = await fetch("/api/sandbox/login", {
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
function Fields({ products }: { products: Product[] }) {
  return (
    <>
      {products.map((p) => (
        <option key={p.id} value={p.sku}>
          {p.name} · {p.price} GHS · {p.quantity} in stock
        </option>
      ))}
    </>
  );
}
const selectStyle = "block w-full min-w-0 rounded-md border bg-background p-2";
export function LocalTools({ shop }: { shop: Shop }) {
  const [adjust, setAdjust] = useState(false);
  const products = shop.data?.products ?? [];
  return (
    <section className="space-y-3 rounded-xl border p-4 text-sm">
      {connected && shop.data && shop.data.businesses.length > 1 && (
        <label>
          Business
          <select
            className={selectStyle}
            value={shop.data.slug}
            disabled={shop.busy}
            onChange={(e) => {
              void authPost("resume", { slug: e.target.value })
                .then(sessionChanged)
                .catch(() => shop.setError("Could not switch businesses."));
            }}
          >
            {shop.data.businesses.map((b) => (
              <option key={b.slug} value={b.slug}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="font-semibold">
        Test shop · {shop.data?.role} · Test payments only
      </p>
      <div className="flex flex-wrap gap-3 items-center">
        <Button
          variant="outline"
          onClick={async () => {
            const res = await fetch("/api/sandbox/logout", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: "{}",
            }).catch(() => null);
            if (res?.ok) sessionChanged();
            else shop.setError("Sign out failed. Please retry.");
          }}
        >
          Sign out
        </Button>
        {shop.can("sales.create") && <LocalVerification shop={shop} />}
        {connected && shop.can("staff.manage") && (
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Team</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogTitle>Manage staff</DialogTitle>
              <DialogDescription>
                Team members get access when they sign in with this email within
                48 hours. Changing a role ends their active session.
              </DialogDescription>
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
                  )
                    form.reset();
                }}
              >
                <label>
                  Staff email
                  <Input name="email" required type="email" />
                </label>
                <label>
                  Role
                  <select name="role" className={selectStyle}>
                    <option value="cashier">Cashier</option>
                    <option value="inventory">Inventory</option>
                    <option value="manager">Manager</option>
                    <option value="viewer">Reports only</option>
                  </select>
                </label>
                <Button disabled={shop.busy}>Save access</Button>
              </form>
              {shop.data?.team.map((member) => (
                <div
                  className="flex justify-between items-center gap-2"
                  key={member.email}
                >
                  <span className="break-all">
                    {member.email} · {member.role}
                    {member.pending ? " · Pending" : ""}
                  </span>
                  <Button
                    variant="outline"
                    disabled={shop.busy}
                    onClick={() =>
                      void shop.run({
                        action: "staff",
                        role: "remove",
                        email: member.email,
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
              {shop.error && <p role="alert">{shop.error}</p>}
            </DialogContent>
          </Dialog>
        )}
        {shop.can("stock.manage") && (
          <Dialog>
            <DialogTrigger asChild>
              <Button
                variant="outline"
                onClick={() => {
                  shop.setError("");
                  setAdjust(!!products.length);
                }}
              >
                Manage stock
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogTitle>Manage stock</DialogTitle>
              <DialogDescription>Test inventory · GHS</DialogDescription>
              <div className="flex gap-2">
                {["New product", "Adjust stock"].map((label, i) => (
                  <Button
                    key={label}
                    disabled={!!i && !products.length}
                    variant={adjust === !!i ? "default" : "outline"}
                    onClick={() => setAdjust(!!i)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <form
                key={String(adjust)}
                className="space-y-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const fields = new FormData(form);
                  const field = (name: string) =>
                    String(fields.get(name)).trim();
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
                          name: field("name"),
                          priceMinor: minor(field("price")),
                          costMinor: minor(field("cost")),
                        },
                  );
                  if (saved) {
                    form.reset();
                    setAdjust(true);
                  }
                }}
              >
                {adjust ? (
                  <>
                    <label>
                      Product
                      <select name="sku" required className={selectStyle}>
                        <Fields products={products} />
                      </select>
                    </label>
                    <label>
                      Quantity change
                      <Input
                        name="delta"
                        required
                        type="number"
                        step="0.000001"
                      />
                    </label>
                    <label>
                      Reason
                      <Input name="reason" required defaultValue="Restock" />
                    </label>
                  </>
                ) : (
                  <>
                    <label>
                      Product name
                      <Input name="name" required />
                    </label>
                    <label>
                      SKU
                      <Input name="sku" required />
                    </label>
                    <label>
                      Unit price (GHS)
                      <Input
                        name="price"
                        inputMode="decimal"
                        required
                        pattern="[0-9]+([.][0-9]{1,2})?"
                      />
                    </label>
                    <label>
                      Unit cost (GHS)
                      <Input
                        name="cost"
                        inputMode="decimal"
                        required
                        defaultValue="0"
                        pattern="[0-9]+([.][0-9]{1,2})?"
                      />
                    </label>
                  </>
                )}
                <Button disabled={shop.busy}>
                  {adjust ? "Save adjustment" : "Save product"}
                </Button>
              </form>
              {shop.error && <p role="alert">{shop.error}</p>}
            </DialogContent>
          </Dialog>
        )}
        {(shop.can("reports.read") || shop.can("shifts.close")) && (
          <Link
            prefetch={false}
            className="underline"
            href={"/sales?context=" + shop.data?.session}
          >
            Daily sales
          </Link>
        )}
      </div>
      {shop.error && <p role="alert">{shop.error}</p>}
    </section>
  );
}

export function LocalInvoice({ shop, done }: { shop: Shop; done: () => void }) {
  const [method, setMethod] = useState("cash");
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
          await shop.run({
            action: "invoice",
            title: fields.get("title"),
            method: cryptoPayment ? "crypto" : method,
            ...(cryptoPayment ? { network: method } : {}),
            amountMinor,
            items: cryptoPayment ? [] : lines,
          })
        )
          done();
      }}
    >
      <label>
        Invoice title
        <Input name="title" required />
      </label>
      {!cryptoPayment &&
        lines.map((line, index) => (
          <div className="grid gap-2" key={index}>
            <label>
              Product {index + 1}
              <select
                className={selectStyle}
                value={line.sku}
                onChange={(e) =>
                  setLines(
                    lines.map((l, n) =>
                      n === index ? { ...l, sku: e.target.value } : l,
                    ),
                  )
                }
              >
                <Fields
                  products={products.filter(
                    (p) => p.sku === line.sku || available.includes(p),
                  )}
                />
              </select>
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
      {!cryptoPayment && lines.length ? (
        <div className="flex justify-between items-center">
          <strong>
            Total GH₵{String(amount / BigInt(100))}.
            {String(amount % BigInt(100)).padStart(2, "0")}
          </strong>
          <Button type="button" variant="ghost" onClick={() => setLines([])}>
            Custom amount
          </Button>
        </div>
      ) : (
        <label>
          Amount ({cryptoPayment ? "USDC" : "GHS"})
          <Input
            name="amount"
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
      <label>
        Payment method
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          name="method"
          className={selectStyle}
        >
          <option value="cash">Cash</option>
          <option value="manual_mobile_money">Manual MoMo</option>
          <option value="mobile_money">Mobile money · online</option>
          <option value="card">Card · online</option>
          <option value="stellar">USDC · receive on Stellar testnet</option>
          <option value="base">USDC · receive on Base Sepolia</option>
        </select>
      </label>
      {shop.error && <p role="alert">{shop.error}</p>}
      <Button disabled={shop.busy}>Save invoice</Button>
    </form>
  );
}
