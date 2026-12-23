import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Layers,
  Pointer,
  ReceiptText,
  MessageSquare,
  Plus,
  ThemeIcon, LayoutDashboard, Users, Package, CreditCard, Smartphone, Wallet, Cash, Shield, Settings, Search, Filter, Download,
  CalendarDays,
  Check,
  ArrowRight,
} from "../../src/design-system/icons";
import {
  Surface,
  Button,
  Card,
  Orb,
  Badge,
  Illustration,
  Input,
  Select,
  Toggle,
  Overlay,
  Navigation,
  Notice,
  Feedback,
  PaymentTable,
  type Payment,
} from "../../src/design-system";
import "../../src/design-system/system.css";
import "./gallery.css";
const links = [
  { label: "Foundations", href: "#base", icon: <Layers /> },
  { label: "Controls", href: "#controls", icon: <Pointer /> },
  { label: "Payments", href: "#payments", icon: <ReceiptText /> },
  { label: "Feedback", href: "#feedback", icon: <MessageSquare /> },
];
const rows: Payment[] = Array.from({ length: 22 }, (_, i) => ({
  id: "#" + (1080 - i),
  name: [
    "Ama Owusu",
    "Kojo Asare",
    "Esi Arthur",
    "Kofi Mensah",
    "Afia Boateng",
    "Nana Adjei",
  ][i % 6],
  amountMinor: 12500 + i * 5050,
  method: ["Mobile Money", "Cash", "Card"][i % 3],
  status: (["Paid", "Pending", "Paid", "Failed", "Refunded"] as const)[i % 5],
}));
function Gallery() {
  const [dashboard, choose] = useState<
    | "received"
    | "chrome"
    | "wallet"
    | "growth"
    | "paid"
    | "folder"
    | "receipt"
    | "card"
  >("received");
  const [landing, pick] = useState<
    "checkout" | "offers" | "invoicing" | "revenue"
  >("offers");
  const [tab, select] = useState(location.hash),
    [dark, theme] = useState(false),
    [notice, tell] = useState(""),
    [error, setError] = useState(""),
    [state, change] = useState<"empty" | "error" | "loading">("error");
  useEffect(() => {
    function update() {
      select(location.hash);
      tell("");
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const active = links.find((l) => l.href === tab) ?? links[0];
  const palette = dark
    ? ["#141415", "#202023", "#fafafa", "#a8b4ff", "#d8f545"]
    : ["#fafbfd", "#ffffff", "#151518", "#233fff", "#d8f545"];
  const drawer = (
    <Overlay
      drawer
      title="New invoice"
      description="Try the form with sample data."
      trigger={
        <Button variant="ink">
          <Plus />
          New invoice
        </Button>
      }
    >
      {(close) => (
        <form
          className="zy-flow"
          onSubmit={(e) => {
            e.preventDefault();
            close();
            tell("Sample invoice created");
          }}
        >
          <Input label="Customer" required pattern=".*\S.*" />
          <Input
            type="number"
            step=".01"
            min=".01"
            required
            label="Amount in GHS"
            inputMode="decimal"
          />
          <Button variant="primary" type="submit">
            Create invoice
          </Button>
        </form>
      )}
    </Overlay>
  );
  return (
    <Surface theme={dark ? "dark" : "light"}>
      <div className="book">
        <aside>
          <strong>ZYRA</strong>
          <Navigation active={active.href} links={links} />
          <small>Design system · v1.1</small>
        </aside>
        <main className="zy-flow">
          <header className="zy-row">
            <div>
              <small>Zyra design system</small>
              <h1>{active.label}</h1>
            </div>
            <Button onClick={() => theme(!dark)} aria-label="Switch theme">
              <ThemeIcon />
            </Button>
          </header>
          {active.href === "#base" ? (
            <>
              <div className="pair">
                <Card
                  strip={
                    <div className="zy-row">
                      <span>
                        <CalendarDays /> Today
                      </span>
                      17 Mar 2026
                    </div>
                  }
                >
                  <div className="hero">
                    <div>
                      <p>Payments received</p>
                      <div className="figure">GH₵ 5,025</div>
                      <Badge status="Paid" />
                    </div>
                    <Illustration kind={dashboard} />
                  </div>
                </Card>
                <Card>
                  <div className="zy-flow">
                    <h2>Colour</h2>
                    <div className="chips">
                      {["Canvas", "Card", "Ink", "Accent", "Lime"].map(
                        (n, i) => (
                          <div key={n}>
                            <div style={{ background: palette[i] }} />
                            {n}
                            <small>{palette[i]}</small>
                          </div>
                        ),
                      )}
                    </div>
                  </div>
                </Card>
              </div>
              <div className="pair">
                <Card>
                  <div className="zy-flow">
                    <h2>Typography</h2>
                    <div className="type-specimen">
                      {[
                        ["display","GH₵5,025.00","Key figure"],
                        ["title","Sales overview","Page title"],
                        ["section","Recent invoices","Section heading"],
                        ["subhead","Payment details","Subheading"],
                        ["input","Business name","Input"],
                        ["body","Invoices and payments","Body"],
                        ["caption","Received today","Supporting text"],
                        ["tag","Part paid","Status"],
                      ].map(([token, example, label]) => (
                        <div key={token}>
                          <span style={{fontSize:`var(--zy-${token})`}}>{example}</span>
                          <small>{label}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
                <Card>
                  <div className="zy-flow">
                    <h2>Actions</h2>
                    <div className="line">
                      {drawer}
                      <Button
                        variant="primary"
                        onClick={() => (location.hash = "controls")}
                      >
                        All controls
                        <ArrowRight />
                      </Button>
                    </div>
                    <div className="line">
                      {[0, 90, 165, 225, 290].map((i) => (
                        <Orb key={i} hue={i} />
                      ))}
                    </div>
                  </div>
                </Card>
              </div>
              <Card>
                <div className="zy-flow">
                  <h2>Icons</h2>
                  <p>Nucleo UI Essential outline icons</p>
                  <small>Use 16 px inside compact buttons and 18 px in navigation. Use Core Essential for additional symbols. Pair icons with clear labels.</small>
                  <div className="icon-samples">
                    {Object.entries({Overview: LayoutDashboard, Invoices: ReceiptText, Sales: CalendarDays, Team: Users, Stock: Package, Payments: CreditCard, MoMo: Smartphone, Cash, Wallet, Verification: Shield, Settings, Search, Filter, Download, Add: Plus, Theme: ThemeIcon}).map(([label, Glyph]) => (
                      <div key={label}><Glyph size={18} aria-hidden="true"/><small>{label}</small></div>
                    ))}
                  </div>
                </div>
              </Card>
              <Card>
                <div className="zy-flow">
                  <h2>Landing page</h2>
                  <div className="zy-landing">
                    <div>
                      <small>ZYRA</small>
                      <h2>Make every sale count.</h2>
                      <p>
                        Send invoices, collect payments and track sales in one
                        place.
                      </p>
                    </div>
                    <Illustration kind={landing} />
                  </div>
                  <div className="arts">
                    {(
                      ["offers", "checkout", "invoicing", "revenue"] as const
                    ).map((k, i) => (
                      <button
                        key={k}
                        aria-pressed={landing === k}
                        onClick={() => pick(k)}
                      >
                        <Illustration kind={k} />
                        {["Tickets", "Cards", "Invoices", "Growth"][i]}
                      </button>
                    ))}
                  </div>
                </div>
              </Card>
              <Card>
                <div className="zy-flow">
                  <h2>Dashboard artwork</h2>
                  <p>
                    Choose an illustration to preview it on the sales card
                    above.
                  </p>
                  <div className="arts">
                    {(
                      [
                        "received",
                        "chrome",
                        "wallet",
                        "growth",
                        "paid",
                        "folder",
                        "receipt",
                        "card",
                      ] as const
                    ).map((k, i) => (
                      <button
                        key={k}
                        aria-pressed={dashboard === k}
                        onClick={() => {
                          choose(k);
                          window.scrollTo(0, 0);
                        }}
                      >
                        <Illustration kind={k} />
                        {
                          [
                            "Received",
                            "Silver",
                            "Wallet",
                            "Sales trend",
                            "Paid invoice",
                            "Folder",
                            "Receipt",
                            "Card",
                          ][i]
                        }
                      </button>
                    ))}
                  </div>
                </div>
              </Card>
            </>
          ) : active.href === "#controls" ? (
            <div className="pair">
              <Card
                strip={
                  <div className="zy-row">
                    <span>In person</span>
                    <span>GHS · Ghana</span>
                  </div>
                }
              >
                <form
                  className="zy-flow"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    const amount = String(
                      new FormData(e.currentTarget).get("amount"),
                    );
                    if (
                      !/^\d+(\.\d{1,2})?$/.test(amount) ||
                      Number(amount) <= 0
                    ) {
                      setError(
                        "Enter a positive amount with up to two decimal places.",
                      );
                      return;
                    }
                    setError("");
                    tell("Sample sale recorded");
                  }}
                >
                  <h2>Record a sale</h2>
                  <Input
                    label="Amount in GHS"
                    name="amount"
                    placeholder="0.00"
                    inputMode="decimal"
                    hint="Try a blank amount to see validation."
                    error={error}
                    onChange={() => setError("")}
                  />
                  <Select
                    label="Method"
                    name="method"
                    options={["Cash", "Mobile Money"].map((value) => ({
                      value,
                      label: value,
                    }))}
                  />
                  <Toggle label="Include receipt" />
                  <Button type="submit" variant="primary">
                    <Check />
                    Record sale
                  </Button>
                </form>
              </Card>
              <Card>
                <div className="zy-flow">
                  <h2>Button states</h2>
                  {drawer}
                  <Button onClick={() => tell("Draft saved")}>
                    Save draft
                  </Button>
                  <Button disabled>Unavailable</Button>
                  <Button busy>Saving</Button>
                  <Button
                    variant="quiet"
                    onClick={() => (location.hash = "feedback")}
                  >
                    View feedback
                  </Button>
                </div>
              </Card>
            </div>
          ) : active.href === "#payments" ? (
            <Card
              strip={
                <div className="zy-row">
                  <span>
                    <CalendarDays /> March 2026
                  </span>
                  <span>{rows.length} payments</span>
                </div>
              }
            >
              <div className="zy-flow">
                <h2>Payment history</h2>
                <PaymentTable rows={rows} />
              </div>
            </Card>
          ) : (
            <div className="pair">
              <Card>
                <div className="zy-flow">
                  <h2>Notifications and dialogs</h2>
                  <Button onClick={() => tell("Changes saved")}>
                    Show notification
                  </Button>
                  {drawer}
                  <Overlay
                    title="Discard draft?"
                    description="This removes the sample draft."
                    trigger={<Button variant="danger">Discard draft</Button>}
                  >
                    {(close) => (
                      <div className="zy-row">
                        <Button onClick={close}>Cancel</Button>
                        <Button
                          variant="danger"
                          onClick={() => {
                            close();
                            tell("Draft discarded");
                          }}
                        >
                          Discard
                        </Button>
                      </div>
                    )}
                  </Overlay>
                </div>
              </Card>
              <Card>
                <div className="zy-flow">
                  <h2>Activity states</h2>
                  <div className="line">
                    {(["loading", "empty", "error"] as const).map((s) => (
                      <Button
                        key={s}
                        aria-pressed={s === state}
                        variant={s === state ? "ink" : "secondary"}
                        onClick={() => change(s)}
                      >
                        {s}
                      </Button>
                    ))}
                  </div>
                  <Feedback
                    state={state}
                    message={
                      {
                        loading: "Loading payments…",
                        empty: "No payments yet",
                        error: "Couldn’t load payments",
                      }[state]
                    }
                    action={
                      state === "error" ? (
                        <Button onClick={() => (location.hash = "payments")}>
                          Try again
                        </Button>
                      ) : null
                    }
                  />
                </div>
              </Card>
            </div>
          )}
        </main>
        <Notice message={notice} onDismiss={() => tell("")} />
      </div>
    </Surface>
  );
}
createRoot(document.getElementById("root")!).render(<Gallery />);
