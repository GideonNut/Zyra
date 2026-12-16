import type { Account } from "thirdweb/wallets";

export class MerchantRequestError extends Error {
  status: number;
  action: string;
  constructor(action: string, status: number, message: string) {
    super(message);
    this.status = status;
    this.action = action;
  }
}

export async function merchantRequest(action: string, owner: string, data = {}) {
  const res = await fetch("/api/merchant", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...data, action, owner }),
  });
  const result = await res.json();
  if (!res.ok) throw new MerchantRequestError(action, res.status, result.error || "Please try again.");
  return result;
}

// Concurrent mounts must share the single-use challenge cookie.
const signing = new Map<string, Promise<void>>();
export function authenticate(account: Account) {
  const owner = account.address.toLowerCase();
  const pending = signing.get(owner);
  if (pending) return pending;
  const task = (async () => {
    const { message } = await merchantRequest("challenge", owner);
    const signature = await account.signMessage({ message });
    await merchantRequest("login", owner, { signature });
  })().finally(() => signing.delete(owner));
  signing.set(owner, task);
  return task;
}

export async function loadSession(owner: string, slug: string | undefined, action: "session" | "status",
  embedded: (() => Account | undefined) | undefined) {
  const read = () => merchantRequest(action, owner, { slug });
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof MerchantRequestError) || error.status !== 401) throw error;
    // Get the account from the in-app wallet itself. Never auto-sign with an external wallet.
    const account = embedded?.();
    if (!account || account.address.toLowerCase() !== owner) throw error;
    await authenticate(account);
    return read();
  }
}
