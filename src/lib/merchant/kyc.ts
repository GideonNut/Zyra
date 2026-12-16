import { createHash } from "node:crypto";
import { profiles } from "./profile";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const workflow = () => process.env.DIDIT_WORKFLOW_ID || "";
export const mode = () => process.env.DIDIT_ENVIRONMENT === "sandbox" ? "sandbox" : "live";
const vendor = (owner: string) => createHash("sha256").update("zyra-kyc:" + mode() + ":" + owner).digest("hex");
const configured = () => !!process.env.DIDIT_API_KEY && uuid.test(workflow());
const sessionField = () => "didit_" + mode() + "_" + workflow();

async function didit(path: string, body?: object) {
  const response = await fetch("https://verification.didit.me/v3/session/" + path, {
    method: body ? "POST" : "GET", cache: "no-store", redirect: "error",
    headers: { "x-api-key": process.env.DIDIT_API_KEY!, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw Error("Verification unavailable");
  return response.json();
}

async function decision(id: string, owner: string) {
  if (!uuid.test(id)) throw Error("Invalid session");
  const data = await didit(id + "/decision/");
  if (data.session_kind !== "user" || data.vendor_data !== vendor(owner) ||
      data.workflow_id !== workflow() || data.session_id !== id || data.environment !== mode()) {
    throw Error("Session mismatch");
  }
  return data;
}

function hosted(value: string) {
  const url = new URL(value);
  if (url.origin !== "https://verify.didit.me") throw Error("Unexpected provider URL");
  return url.href;
}

export type KycState = "unavailable" | "new" | "pending" | "resume" | "declined" | "expired" | "approved";
export async function verification(owner: string, start = false, returnedId?: string): Promise<{ state: KycState; url?: string }> {
  if (!configured()) return { state: "unavailable" };
  const ref = profiles().doc(owner);
  const field = sessionField();
  const id = (await ref.get()).get(field);
  if (returnedId !== undefined && returnedId !== id) return { state: "unavailable" };
  let state: KycState = "new";
  if (id) {
    // Never trust redirect parameters or browser-supplied status.
    const data = await decision(id, owner);
    const status = String(data.status).toLowerCase().replaceAll("_", " ");
    if (status === "approved") {
      const verified = Array.isArray(data.id_verifications) &&
        data.id_verifications.some((item: {status?: string}) => item.status?.toLowerCase() === "approved");
      // Didit's sandbox simulator can approve a session without capturing any media.
      const simulated = mode() === "sandbox" && (data.sandbox_scenario === null || data.sandbox_scenario === "approve") &&
        data.status_override != null && data.id_verifications === null &&
        Array.isArray(data.features) && data.features.includes("ID_VERIFICATION");
      return { state: verified || simulated ? "approved" : "pending" };
    }
    if (["not started", "in progress", "awaiting user"].includes(status)) {
      return start ? { state: "resume", url: hosted(data.session_url) } : { state: "resume" };
    }
    if (status === "declined") state = "declined";
    else if (["expired", "kyc expired", "abandoned"].includes(status)) state = "expired";
    else return { state: "pending" };
  }
  if (!start) return { state };
  const origin = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_BASE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL && "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL);
  const callback = origin ? new URL("/kyc", origin).href : undefined;
  const data = await didit("", {
    workflow_id: workflow(), vendor_data: vendor(owner), callback, callback_method: "both",
  });
  if (data.vendor_data !== vendor(owner) || data.workflow_id !== workflow()) throw Error("Invalid verification");
  // Create omits session_kind and environment. Check the authoritative decision
  // before storing the reference or sending a merchant to the hosted page.
  await decision(data.session_id, owner);
  const url = hosted(data.url);
  await ref.firestore.runTransaction(async tx => {
    const current = (await tx.get(ref)).get(field);
    if (current !== id && current !== data.session_id) throw Error("Session changed");
    tx.set(ref, { [field]: data.session_id }, { merge: true });
  });
  return { state: "resume", url };
}
