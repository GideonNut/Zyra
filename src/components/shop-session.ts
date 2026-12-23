import { shopApi } from "@/lib/merchant/shop-api";
// Other tabs must drop their cached business data on sign-in or sign-out.
export function sessionChanged() {
  const channel = new BroadcastChannel("zyra-local-session");
  channel.postMessage("changed");
  channel.close();
  location.replace("/");
}

export async function authPost(action: string, body: object = {}) {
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
