import nodemailer from "nodemailer";
import { Resend } from "resend";
import { z } from "zod";

export const otpLifetime = 300;

export function resendDelivery(env, client) {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM?.trim() || "";
  if (!apiKey) throw Error("Set RESEND_API_KEY to use email sign-in.");
  const sender = from.match(/^[^<>\r\n]*<([^<>]+)>$/)?.[1] ?? from;
  if (!z.email().safeParse(sender).success || /@resend\.dev$/i.test(sender))
    throw Error("Set RESEND_FROM to a sender on a verified domain.");
  const resend = client ?? new Resend(apiKey);
  return otpDelivery(from, async (message) => {
    const { data, error } = await resend.emails.send(message, {
      signal: AbortSignal.timeout(12000),
    });
    if (error || !data?.id) throw Error();
  });
}

export function emailDelivery(
  env,
  createTransport = nodemailer.createTransport,
) {
  const provider = env.EMAIL_PROVIDER?.trim().toLowerCase() ?? "resend";
  if (provider === "resend") return resendDelivery(env);
  if (provider !== "gmail")
    throw Error("Set EMAIL_PROVIDER to gmail or resend.");
  const { user, send } = gmailSender(env, createTransport);
  return otpDelivery("Zyra <" + user + ">", send);
}

export function gmailContactDelivery(
  env,
  createTransport = nodemailer.createTransport,
) {
  const { user, send } = gmailSender(env, createTransport);
  return async (topic, replyTo, text) => {
    if (
      !z.email().safeParse(replyTo).success ||
      !["sales", "support"].includes(topic)
    )
      throw Error("Invalid contact request");
    await send({
      from: "Zyra <" + user + ">",
      to: [user],
      replyTo,
      subject:
        topic === "sales"
          ? "Zyra website · Sales"
          : "Zyra website · Merchant support",
      text,
    });
  };
}

function gmailSender(env, createTransport) {
  const user = env.GMAIL_USER?.trim().toLowerCase();
  const pass = env.GMAIL_APP_PASSWORD?.replaceAll(" ", "");
  if (!z.email().safeParse(user).success || !user.endsWith("@gmail.com"))
    throw Error("Set GMAIL_USER to the dedicated Gmail address.");
  if (!pass || !/^[a-zA-Z0-9]{16}$/.test(pass))
    throw Error("Set GMAIL_APP_PASSWORD to a Google App Password.");
  const smtp = createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    user,
    send: async (message) => {
      const info = await smtp.sendMail(message);
      if (
        info.accepted?.length !== 1 ||
        info.accepted[0] !== message.to[0] ||
        info.rejected?.length
      )
        throw Error();
    },
  };
}

function otpDelivery(from, send) {
  return async (email, otp) => {
    if (!z.email().safeParse(email).success || !/^\d{6}$/.test(otp))
      throw Error("Invalid sign-in request");
    const notice =
      "This code expires in five minutes. Never share it with anyone. If you didn’t request it, you can ignore this email.";
    try {
      await send({
        from,
        to: [email],
        subject: "Your Zyra sign-in code",
        text: `Your Zyra sign-in code is ${otp}.\n\n${notice}`,
        html: `<div style="max-width:420px;margin:auto;padding:24px;font:16px/1.5 Arial,sans-serif;color:#161616">
          <strong>Zyra</strong><h2>Sign in to Zyra</h2>
          <p>Enter this code to continue.</p>
          <p style="font-size:32px;letter-spacing:5px;font-weight:bold">${otp}</p>
          <p style="color:#555">${notice}</p></div>`,
      });
    } catch {
      // Provider errors may include the destination or parts of the request.
      throw Error("Sign-in email delivery failed");
    }
  };
}
