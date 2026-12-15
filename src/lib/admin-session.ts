import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const name = "zyra-admin";
const lifetime = 60 * 60 * 4;

function sign(expires: string, password: string) {
  return createHmac("sha256", password).update("zyra-admin-v1:" + expires).digest("hex");
}

export async function startSession(password: string) {
  const expires = String(Date.now() + lifetime * 1000);
  (await cookies()).set(name, expires + "." + sign(expires, password), {
    httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
    path: "/", maxAge: lifetime,
  });
}

export async function isAdmin() {
  const password = process.env.MASTER_ADMIN_PASSWORD;
  const value = (await cookies()).get(name)?.value;
  if (!password || !value || !/^\d{13}\.[a-f0-9]{64}$/.test(value)) return false;
  const [expires, mac] = value.split(".");
  return Number(expires) > Date.now() &&
    timingSafeEqual(Buffer.from(mac), Buffer.from(sign(expires, password)));
}

export const loginRequired = () => Response.json({ error: "Sign in to Admin again." }, { status: 401 });

export async function endSession() {
  (await cookies()).delete(name);
}
