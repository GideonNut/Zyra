import { createHmac, timingSafeEqual } from "node:crypto";
export function validSignature(body: string, signature: string | null) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret || !signature || !/^[a-f0-9]{128}$/i.test(signature))
    return false;
  const expected = createHmac("sha512", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

// Projects with a dedicated webhook signing secret must use the timestamped
// header. Never fall back to the legacy signature on a failed modern check.
export function authenticatedEvent(
  body: string,
  headers: Headers,
  now = Date.now(),
) {
  const secret = process.env.PAYSTACK_WEBHOOK_SECRET;
  if (!secret) return validSignature(body, headers.get("x-paystack-signature"));
  const parts =
    headers
      .get("paystack-signature")
      ?.split(",")
      .map((p) => p.trim()) ?? [];
  const timestamps = parts.filter((p) => /^t=\d{10}$/.test(p));
  if (timestamps.length !== 1 || !secret.startsWith("whsec_")) return false;
  const t = timestamps[0].slice(2);
  if (Math.abs(now / 1000 - Number(t)) > 300) return false;
  const mac = createHmac("sha512", secret)
    .update(t + "." + body)
    .digest();
  return parts.some((part) => {
    const match = /^v1=whk_[^:,]+:([a-f0-9]{128})$/.exec(part);
    return !!match && timingSafeEqual(mac, Buffer.from(match[1], "hex"));
  });
}
