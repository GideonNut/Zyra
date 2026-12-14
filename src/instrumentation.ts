export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL ||
      process.env.NODE_ENV !== "development") return;
  const { runPaymentWorkers } = await import("./lib/payment-workers");
  const tick = () => runPaymentWorkers().catch(() => console.warn("Payment queue unavailable"));
  void tick();
  setInterval(tick, 15000).unref();
}
