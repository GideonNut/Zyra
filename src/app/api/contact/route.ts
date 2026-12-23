import { gmailContactDelivery } from "../../../../scripts/sandbox/email.mjs";
import { z } from "zod";

// Bound bursts per warm instance. The recipient always comes from server config.
const limits = new Map<string, number[]>();
function limited(req: Request) {
  const now = Date.now();
  const key = process.env.VERCEL
    ? (req.headers.get("x-vercel-forwarded-for") ?? "unknown")
    : "local";
  for (const [ip, times] of limits) {
    if (times[times.length - 1] <= now - 60000) limits.delete(ip);
  }
  const times = (limits.get(key) ?? []).filter((t) => t > now - 60000);
  if (times.length >= 3 || limits.size >= 2000) return true;
  limits.set(key, [...times, now]);
  return false;
}

export async function POST(req: Request) {
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return new Response(null, { status: 403 });
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return new Response(null, { status: 415 });
  if (Number(req.headers.get("content-length")) > 12000)
    return new Response(null, { status: 413 });
  const body = await req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const topic = body?.topic;
  if (
    (topic !== "sales" && topic !== "support") ||
    email.length > 254 ||
    !z.email().safeParse(email).success ||
    !message ||
    message.length > 1500 ||
    body.website
  )
    return new Response(null, { status: 400 });
  if (limited(req)) return new Response(null, { status: 429 });
  let deliver;
  try {
    deliver = gmailContactDelivery(process.env);
  } catch {
    return new Response(null, { status: 503 });
  }
  try {
    await deliver(topic, email, message);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 502 });
  }
}
