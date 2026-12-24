"use client";

import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Menu,
  ThemeIcon,
  X,
  Plus,

} from "@/design-system/icons";
import { useTheme } from "../../contexts/theme-context";
import Link from "next/link";
import { Legal } from "./legal";
import { Contact } from "./contact";
import "../../design-system/fonts.css";
import "./landing.css";

const accounts = "/?access=1";
function Start({ dark = false }: { dark?: boolean }) {
  return (
    <Link className={dark ? "btn black" : "btn blue"} href={accounts}>
      Get started <ArrowRight size={18} />
    </Link>
  );
}
function Logo() {
  return (
    <a href="#top" aria-label="Zyra home">
      <span className="logo" />
    </a>
  );
}
function Stellar() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 47.3 40"
      width="23"
      height="20"
      fill="currentColor"
    >
      {/* Network symbol from stellar.org/brand-resources */}
      <path fillRule="evenodd" d="M40.6 5.23017L34.908 8.13017L7.422 22.1302C7.32906 21.4213 7.28229 20.7071 7.282 19.9922C7.28576 17.1395 8.0347 14.3374 9.45464 11.8633C10.8746 9.38919 12.9163 7.32896 15.3774 5.8867C17.8386 4.44444 20.6338 3.67018 23.4863 3.64062C26.3388 3.61106 29.1495 4.32722 31.64 5.71817L34.898 4.05817L35.384 3.81017C32.3995 1.64394 28.8741 0.345091 25.1975 0.0571559C21.521 -0.230779 17.8364 0.503418 14.551 2.1786C11.2656 3.85379 8.5074 6.40472 6.58114 9.54948C4.65488 12.6942 3.63562 16.3104 3.636 19.9982C3.636 20.5075 3.65533 21.0148 3.694 21.5202C3.74815 22.2358 3.58944 22.9514 3.23784 23.5771C2.88623 24.2027 2.35744 24.7104 1.718 25.0362L0 25.9122V29.9982L5.058 27.4202L6.696 26.5842L8.31 25.7622L37.286 10.9982L40.542 9.34017L47.272 5.91017V1.82617L40.6 5.23017ZM47.272 10L9.956 29L6.7 30.662L0 34.076V38.158L6.654 34.768L12.346 31.868L39.86 17.848C39.953 18.5616 39.9998 19.2804 40 20C39.9982 22.8559 39.2495 25.6617 37.8282 28.1388C36.4069 30.6159 34.3624 32.6782 31.8976 34.1209C29.4329 35.5637 26.6337 36.3366 23.7779 36.3631C20.9221 36.3896 18.1091 35.6687 15.618 34.272L15.418 34.378L11.886 36.178C14.8699 38.3443 18.3945 39.6435 22.0705 39.9322C25.7465 40.2208 29.4307 39.4876 32.7161 37.8135C36.0014 36.1395 38.7601 33.5898 40.6872 30.4461C42.6143 27.3025 43.6348 23.6873 43.636 20C43.636 19.486 43.616 18.972 43.578 18.464C43.5239 17.7486 43.6825 17.0332 44.0337 16.4077C44.3849 15.7821 44.9131 15.2743 45.552 14.948L47.272 14.072V10Z" />
    </svg>
  );
}
function Header() {
  const { theme, toggleTheme } = useTheme();
  const [open, set] = useState(false);
  return (
    <header
      className="wrap row"
      id="top"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          set(false);
          document.getElementById("menu-toggle")?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) set(false);
      }}
    >
      <Logo />
      <nav
        id="site-links"
        className={"links" + (open ? " open" : "")}
        onClick={() => set(false)}
      >
        <a href="#how">How it works</a>
        <a href="#features">Features</a>
        <a href="#stellar">Stellar</a>
        <a href="#faq">FAQs</a>
        <a href="#contact">Contact</a>
      </nav>
      <div className="line">
        <button
          type="button"
          className="theme-switch"
          aria-label="Dark mode"
          aria-pressed={theme === "dark"}
          title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          onClick={toggleTheme}
        >
          <ThemeIcon size={19} />
        </button>
        <Link href={accounts}>Sign in</Link>
        <Start dark />
        <button
          id="menu-toggle"
          className="hamb"
          aria-label="Menu"
          aria-controls="site-links"
          aria-expanded={open}
          onClick={() => set(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  );
}
const sales = [
  [
    { name: "Ama Owusu", amount: 450 },
    { name: "Kojo Asare", amount: 280 },
    { name: "Adwoa Tetteh", amount: 120 },
  ],
  [
    { name: "Kofi Mensah", amount: 180 },
    { name: "Esi Arthur", amount: 350 },
  ],
];
function Sales() {
  const [tab, set] = useState(0);
  return (
    <div className="sample">
      <span aria-hidden="true" className="picture left" />
      <div className="row sample-top">
        <small>Sample sales</small>
        <div className="tabs">
          {["Paid", "Pending"].map((label, i) => (
            <button key={label} aria-pressed={i === tab} onClick={() => set(i)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div aria-live="polite" className="records">
        <small>{tab ? "Still to collect" : "Received today"}</small>
        <div className="display">
          GH₵ {sales[tab].reduce((n, r) => n + r.amount, 0)}
        </div>
        {sales[tab].map(({ name, amount }, i) => (
          <div className="row" key={name}>
            <span className="line">
              <span
                className="orb"
                style={{ filter: "hue-rotate(" + i * 126 + "deg)" }}
              />
              {name}
            </span>
            <b>GH₵ {amount}</b>
          </div>
        ))}
      </div>
      <span aria-hidden="true" className="picture right" />
    </div>
  );
}
const marks = [
  ["GHS", "Ghana cedi"],
  ["MTN", "MTN MoMo"],
  ["USDC", "USDC"],
  ["XLM", "Stellar"],
  ["TC", "Telecel Cash"],
  ["BASE", "Base"],
  ["AT", "AT Money"],
  ["VISA", "Visa"],
  ["MC", "Mastercard"],
];
function CurrencyRail() {
  const [paused, set] = useState(false);
  return (
    <section
      id="payments"
      aria-label="Currencies, payment methods and networks"
      className="rail"
    >
      <div className="wrap rail-body">
        <div className="window">
          <div className="belt" data-paused={paused}>
            {[0, 1].map((i) => (
              <ul key={i} aria-hidden={i === 1}>
                {marks.map(([id, label]) => (
                  <li key={id}>
                    <span className="mark" data-id={id} aria-hidden="true">
                      {id === "XLM" && <Stellar />}
                      {id === "GHS" && "₵"}
                      {["MTN", "AT", "TC", "VISA"].includes(id) && id}
                    </span>
                    {label}
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>
        <button
          className="pause"
          aria-label={
            paused ? "Play currency carousel" : "Pause currency carousel"
          }
          onClick={() => set(!paused)}
        >
          <span aria-hidden="true" className={paused ? "rail-play" : "rail-pause"} />
        </button>
      </div>
    </section>
  );
}
function Tickets() {
  return (
    <div className="art" aria-hidden="true">
      <div className="ticket lime">
        <div className="code" />
        <span className="logo" />
      </div>
      <div className="ticket">
        <div className="code" />
        <small>INVOICE &nbsp; / &nbsp; 0248</small>
        <strong>GH₵ 450</strong>
        <div className="paid">
          <span className="tick">
            <Check />
          </span>
          Paid with MoMo
        </div>
      </div>
      {["first", "second", "third"].map((x) => (
        <span className={"coin " + x} key={x} />
      ))}
    </div>
  );
}
const faqs = [
  [
    "How do I get started?",
    "Select Get started and enter your email. Confirm the code we send you, then register your business.",
  ],
  [
    "Can I create invoices before verification?",
    "Yes. You can create invoices and record cash or MoMo sales right away. Complete identity verification to receive online payments.",
  ],
  [
    "What payment methods can I use?",
    "Create a MoMo or card invoice in Ghana cedis. For crypto invoices, choose USDC and a receiving network. Your payment menu shows the options available for your business.",
  ],
  [
    "Does my customer need a Zyra account?",
    "No. Share the invoice link with your customer. They can open it on their phone and follow the payment instructions.",
  ],
  [
    "How do I know an invoice is paid?",
    "Check the payment status in your dashboard before handing over the order. For cash or MoMo received outside Zyra, record the sale yourself.",
  ],
  [
    "Can I export my sales?",
    "Yes. Filter your invoices by date or payment status, then use Export to download the records you need.",
  ],
];
export function Landing({ standalone = false }: { standalone?: boolean }) {
  return (
    <div className="zyra-home">
      <div className="cloud">
        <Header />
        <section className="wrap center" aria-label="Zyra for merchants">
          <h1>
            Who’s paid?
            <br />
            <em>Who needs a reminder?</em>
          </h1>
          <p>
            Send invoices for MoMo, card and crypto payments. See who still owes
            you at a glance.
          </p>
          <div className="actions line">
            <Start />
            <a className="btn" href="#how">
              How it works
            </a>
          </div>
          <a className="net" href="#stellar">
            Explore USDC on{" "}
            <b>
              <Stellar /> Stellar
            </b>{" "}
            <ChevronRight size={17} />
          </a>
          <Sales />
        </section>
      </div>
      <main>
        <CurrencyRail />
        <section className="wrap hero" id="how">
          <div>
            <div className="pill">
              <span className="flag" aria-hidden="true">
                <svg viewBox="0 0 10 10" width="8" height="8" fill="currentColor"><path d="M5 0 6.2 3.6H10L7 5.9 8.1 9.5 5 7.3 1.9 9.5 3 5.9 0 3.6H3.8Z"/></svg>
              </span>{" "}
              Built for businesses in Ghana
            </div>
            <h2>“Do you take MoMo?”</h2>
            <p>
              Say yes with a link. Send an invoice in the same WhatsApp chat
              where your customer placed the order.
            </p>
            <ol>
              {[
                "Enter the amount and pick a payment method.",
                "Copy the invoice link and share it.",
                "Check the payment status in your dashboard.",
              ].map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <Start dark />
          </div>
          <Tickets />
        </section>
        <section className="features" id="features">
          <div className="wrap section-pad">
            <h2>
              From the first order
              <br />
              to the last sale of the day.
            </h2>
            <div className="steps">
              <article>
                <span className="step-art invoice-art" aria-hidden="true" />
                <h3>Send an invoice</h3>
                <p>
                  Enter the order and price in cedis. Share the link in the same
                  chat where your customer placed the order.
                </p>
              </article>
              <article>
                <span className="step-art checkout-art" aria-hidden="true" />
                <h3>Choose how to get paid</h3>
                <p>
                  Pick MoMo or card for the invoice. Your customer opens the
                  link on their phone and follows the payment steps.
                </p>
              </article>
              <article>
                <span className="step-art revenue-art" aria-hidden="true" />
                <h3>Close the day</h3>
                <p>
                  Check what came in, record cash sales and see which invoices
                  still need a follow-up.
                </p>
              </article>
            </div>
          </div>
        </section>
        <section className="wrap stellar" id="stellar">
          <div>
            <div className="line">
              <Stellar /> Stellar
            </div>
            <h2>
              Crypto payments,
              <br />
              in USDC.
            </h2>
            <p>
              Accept crypto with a USDC invoice. Choose Stellar as your
              receiving network and track the payment alongside your other
              sales.
            </p>
            <a href="https://stellar.org/blog/foundation-news/circle-cctp-is-live-on-stellar">
              Learn about USDC on Stellar <ArrowUpRight size={18} />
            </a>
          </div>
          <div className="orbit">
            <Stellar />
            <span className="coin first" />
            <span className="coin third" />
          </div>
        </section>
        <section className="wrap section-pad reasons" id="why">
          <div>
            <h2>Why choose Zyra?</h2>
            <span className="reasons-art" aria-hidden="true" />
          </div>
          <ol>
            <li>
              <h3>Keep the sale in the chat</h3>
              <p>Send a link on WhatsApp. Your customer can pay from their
                phone without creating a Zyra account.</p>
            </li>
            <li>
              <h3>Check the payment before you deliver</h3>
              <p>See whether an online invoice is paid or still pending,
                even when a customer sends you a screenshot.</p>
            </li>
            <li>
              <h3>Spend less time matching payments</h3>
              <p>Keep cash sales and online payments together. Filter by
                date and export your records when it’s time to do the books.</p>
            </li>
          </ol>
        </section>
        <section className="wrap section-pad faq" id="faq">
          <h2>
            Before you
            <br />
            get started.
          </h2>
          <div>
            {faqs.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <Plus size={20} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
        <Contact standalone={standalone} />
      </main>
      <footer className="site-footer">
        <div className="wrap">
          <div className="directory">
            <div className="footer-brand">
              <Logo />
              <p>Invoicing and payments for businesses in Ghana.</p>
              <Start dark />
            </div>
            <nav aria-label="Product">
              <h3>Product</h3>
              <a href="#how">How it works</a>
              <a href="#why">Why choose Zyra?</a>
              <a href="#features">Invoicing</a>
              <a href="#stellar">USDC on Stellar</a>
              <Link href={accounts}>Sign in</Link>
            </nav>
            <nav aria-label="Resources">
              <h3>Resources</h3>
              <Link href="/docs">Help guides</Link>
              <Link href="/docs/create-first-invoice">Your first invoice</Link>
              <a href="#faq">FAQs</a>
              <a href="#contact">Contact us</a>
            </nav>
            <nav aria-label="Community">
              <h3>Community</h3>
              <a href="https://x.com/myzyraxyz">
                X <ArrowUpRight size={15} />
              </a>
              <a href="https://t.me/myzyra_xyz">
                Telegram <ArrowUpRight size={15} />
              </a>
            </nav>
          </div>
          <div className="credits">
            <span>© {new Date().getFullYear()} Zyra</span>
            <Legal />
            <span>
              <span className="flag" aria-hidden="true">
                <svg viewBox="0 0 10 10" width="8" height="8" fill="currentColor"><path d="M5 0 6.2 3.6H10L7 5.9 8.1 9.5 5 7.3 1.9 9.5 3 5.9 0 3.6H3.8Z"/></svg>
              </span>{" "}
              Ghana
            </span>
            <a href="#top">Back to top</a>
          </div>
          <div className="footer-wordmark" aria-hidden="true" />
        </div>
      </footer>
    </div>
  );
}
