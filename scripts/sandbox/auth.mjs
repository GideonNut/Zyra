import { activateStaff } from "./staff.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { otpLifetime } from "./email.mjs";
import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { authModels } from "./auth-models.mjs";
import { emailOTP } from "better-auth/plugins/email-otp";
import { z } from "zod";
import { shopConfig } from "./runtime.mjs";
import {
  AccessError,
  issueSession,
  digest,
} from "../../src/db/merchant-session.ts";

export async function localAuth(pool, origin, deliver) {
  const config = shopConfig(pool);
  // Better Auth catches delivery callback errors. Track acceptance per request
  // so a failed send cannot advance the form, even with concurrent logins.
  const delivery = new AsyncLocalStorage();
  const options = {
    database: pool,
    telemetry: { enabled: false },
    baseURL: origin,
    trustedOrigins: [origin],
    secret: config?.secret ?? randomBytes(48).toString("base64url"),
    advanced: {
      cookiePrefix: "zyra4d",
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
    },
    ...authModels,
    logger: { disabled: true },
    plugins: [
      emailOTP({
        expiresIn: otpLifetime,
        allowedAttempts: 3,
        storeOTP: "hashed",
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== "sign-in") throw Error("Only sign in is enabled");
          const receipt = delivery.getStore();
          if (!receipt || receipt.email !== email)
            throw Error("Unexpected OTP recipient");
          await deliver(email, otp);
          receipt.accepted = true;
        },
      }),
    ],
  };

  const auth = betterAuth(options);
  const email = z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase());
  async function route(action, body, req, res) {
    const headers = new Headers({
      origin,
      cookie: req.headers.cookie ?? "",
      "content-type": "application/json",
      "x-real-ip": config
        ? req.headers["x-real-ip"] || req.socket.remoteAddress
        : "127.0.0.1",
    });
    const send = action === "send";
    const data = send
      ? { ...z.strictObject({ email }).parse(body), type: "sign-in" }
      : z.strictObject({ email, otp: z.string().regex(/^\d{6}$/) }).parse(body);
    if (config && !config.emails.has(data.email)) throw new AccessError(403);
    const path = send ? "email-otp/send-verification-otp" : "sign-in/email-otp";
    const receipt = { email: data.email, accepted: false };
    const response = await delivery.run(receipt, () =>
      auth.handler(
        new Request(origin + "/api/auth/" + path, {
          method: "POST",
          headers,
          body: JSON.stringify(data),
        }),
      ),
    );
    if (!response.ok) return res.writeHead(response.status).end("{}");
    if (send && !receipt.accepted) return res.writeHead(503).end("{}");
    // Never forward Better Auth's JSON body (it can contain a session token).
    for (const cookie of response.headers.getSetCookie())
      res.appendHeader("Set-Cookie", cookie);
    return res.end("{}");
  }
  async function user(req) {
    const session = await auth.api.getSession({
      headers: new Headers({ cookie: req.headers.cookie ?? "" }),
    });
    if (!session?.user.emailVerified) throw new AccessError(401);
    if (config && !config.emails.has(session.user.email))
      throw new AccessError(403);
    return session.user;
  }
  async function authorize(req, token) {
    const verified = await user(req);
    const match = await pool.query(
      "select 1 from zyra.merchant_sessions where token_digest=$1 and provider='better-auth' and subject=$2",
      [digest(token), verified.id],
    );
    if (!match.rowCount) throw new AccessError(401);
    return verified;
  }
  async function resume(verified, previous, slug) {
    if (slug === undefined) await activateStaff(pool, verified);
    if (slug !== undefined) z.string().min(1).max(100).parse(slug);
    const {
      rows: [business],
    } = await pool.query(
      `select b.slug from zyra.identities i join zyra.businesses b on (b.owner_id=i.merchant_id or exists(select from zyra.staff s where s.merchant_id=i.merchant_id and s.business_id=b.id and s.disabled_at is null))
      where i.provider='better-auth' and i.subject=$1 and i.revoked_at is null and not b.personal
      and ($2::text is null or b.slug=$2) and not (b.settings ? 'ownershipReview')
      and b.settings->>'writeSandbox'='true' order by (b.owner_id=i.merchant_id) desc,b.created_at limit 1`,
      [verified.id, slug ?? null],
    );
    if (!business && slug) throw new AccessError(403);
    if (!business) return null;
    return issueSession(
      pool,
      { provider: "better-auth", subject: verified.id },
      business.slug,
      previous,
    );
  }
  async function logout(req, res) {
    const response = await auth.api.signOut({
      headers: new Headers({ cookie: req.headers.cookie ?? "", origin }),
      asResponse: true,
    });
    if (!response.ok) throw new AccessError(401);
    for (const cookie of response.headers.getSetCookie())
      res.appendHeader("Set-Cookie", cookie);
  }
  return { route, user, authorize, resume, logout };
}
