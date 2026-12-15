// WalletConnect validates the approved namespace before forwarding a request.
// Ignore generic RPC errors where a payment may already have been sent.
export function missingSessionChain(error: unknown, chainId: number) {
  let current = error;
  for (let i = 0; i < 5 && current; i++) {
    const message = typeof current === "string" ? current : (current as Error).message;
    if (typeof message === "string" && message.split("\n").some(line =>
      line.trim() === "Missing or invalid. request() chainId: eip155:" + chainId)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
