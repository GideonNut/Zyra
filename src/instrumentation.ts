export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_ZYRA_LOCAL_SHOP !== "1" &&
    /^(localhost|127\.0\.0\.1)$/.test(
      new URL(process.env.DATABASE_URL || "postgres://disabled").hostname,
    ) &&
    !process.env.VERCEL
  ) {
    const { runPaymentWorkers } = await import("./lib/payment-workers");
    const tick = () =>
      runPaymentWorkers().catch(() =>
        console.warn("Payment queue unavailable"),
      );
    void tick();
    setInterval(tick, 15000).unref();
  }
}
