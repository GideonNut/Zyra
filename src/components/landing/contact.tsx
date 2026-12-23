"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "@/design-system/icons";

export function Contact({ standalone }: { standalone: boolean }) {
  const [topic, choose] = useState("sales");
  const [status, update] = useState<"ready" | "busy" | "sent">("ready");
  const [error, fail] = useState("");
  const busy = status === "busy";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (!String(body.message).trim()) return fail("Please enter a message.");
    if (standalone)
      return fail(
        "This offline copy can’t send messages. Use the contact form on the Zyra website.",
      );
    update("busy");
    fail("");
    try {
      const result = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      if (result.status === 204) {
        update("sent");
        return;
      }
      fail(
        result.status === 429
          ? "Please wait a minute before sending another message."
          : result.status === 503
            ? "Email is unavailable right now. Your message hasn’t been sent."
            : result.status === 400
              ? "Check your email address and message."
              : "We couldn’t send your message. Please try again.",
      );
    } catch {
      fail(
        "We couldn’t confirm delivery. Check your connection and try again.",
      );
    }
    update("ready");
  }
  return (
    <section className="reach" id="contact" aria-labelledby="contact-title">
      <div className="wrap contact-grid">
        <div className="contact-intro">
          <span className="mail-art" aria-hidden="true" />
          <h2 id="contact-title">Contact us</h2>
          <p>
            Thinking about using Zyra or need help with a payment? Send us a
            message and we’ll reply by email.
          </p>
          <Link href="/docs">
            Browse the help guides <ArrowUpRight size={17} />
          </Link>
        </div>
        <div className="message-box">
          <div className="message-strip">How can we help?</div>
          {status === "sent" ? (
            <div className="message-form success" role="status">
              <h3>Message sent</h3>
              <p>
                Thanks for getting in touch. Look out for a reply in your inbox.
              </p>
              <button className="btn black" onClick={() => update("ready")}>
                Send another message
              </button>
            </div>
          ) : (
            <form className="message-form" onSubmit={submit}>
              <fieldset disabled={busy}>
                <legend>Choose a topic</legend>
                {["sales", "support"].map((t) => (
                  <label key={t}>
                    <input
                      type="radio"
                      name="topic"
                      checked={topic === t}
                      value={t}
                      onChange={() => choose(t)}
                    />
                    <span>
                      {t === "sales" ? "Talk to sales" : "Get support"}
                    </span>
                  </label>
                ))}
              </fieldset>
              <input hidden name="website" autoComplete="off" tabIndex={-1} />
              <label>
                Email address
                <input
                  type="email"
                  name="email"
                  required
                  autoComplete="email"
                  placeholder="you@business.com"
                  maxLength={254}
                  disabled={busy}
                />
              </label>
              <label>
                Message
                <textarea
                  name="message"
                  rows={4}
                  maxLength={1500}
                  required
                  placeholder={
                    topic === "sales"
                      ? "Tell us about your business and how you take payments."
                      : "What happened, and what were you trying to do?"
                  }
                  aria-describedby="contact-privacy"
                  disabled={busy}
                />
              </label>
              <small id="contact-privacy">
                Never share PINs, sign-in codes or card details.
              </small>
              {error && <p role="alert">{error}</p>}
              <button className="btn blue" type="submit" disabled={busy}>
                {busy ? "Sending…" : "Send message"} <ArrowRight size={18} />
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
