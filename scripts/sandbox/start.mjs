import { serveShop } from "./http.mjs";
import { writeFileSync } from "node:fs";
import next from "next";
import { createServer } from "node:http";
import { localPostgres } from "../migration/local.mjs";
import { createShop } from "./shop.mjs";

if (process.env.VERCEL || process.env.NODE_ENV === "production")
  throw Error("Local development only");
const connected = process.argv.includes("--providers");
const inbox = connected && process.argv.includes("--inbox");
const realEmail = connected && !inbox;
const deliver = realEmail
  ? (await import("./email.mjs")).emailDelivery(process.env)
  : null;
const diditEnv = connected
  ? {
      DIDIT_ENVIRONMENT: process.env.DIDIT_ENVIRONMENT,
      DIDIT_WORKFLOW_ID: process.env.DIDIT_WORKFLOW_ID,
      DIDIT_API_KEY: process.env.DIDIT_API_KEY,
    }
  : null;
Object.assign(process.env, {
  NEXT_PUBLIC_LOCAL_EMAIL: realEmail ? "1" : "0",
  NEXT_PUBLIC_LOCAL_PROVIDERS: connected ? "1" : "0",
  CCTP_ENABLED: "false",
  NODE_ENV: "development",
  NEXT_PUBLIC_ZYRA_LOCAL_SHOP: "1",
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_PUBLIC_THIRDWEB_CLIENT_ID: "0".repeat(32),
});
for (const name of [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "ZYRA_REHEARSAL_DATABASE_URL",
  "NEON_API_KEY",
  "ZYRA_TESTNET_REGISTRY_SECRET",
  "ZYRA_TESTNET_REGISTRY_HMAC",
  "FIREBASE_PROJECT_ID",
  "FIREBASE_PRIVATE_KEY",
  "FIREBASE_CLIENT_EMAIL",
  "RESEND_API_KEY",
  "GMAIL_APP_PASSWORD",
  "GMAIL_USER",
  "DIDIT_API_KEY",
])
  process.env[name] = "";
const hostname = "127.0.0.1",
  port = 3542,
  host = hostname + ":" + port;
const app = next({ dev: true, hostname, port, webpack: true });
const { pool, close } = await localPostgres();
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  try {
    await close();
  } finally {
    process.exit(code);
  }
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => void stop());
try {
  const codes = {};
  const origin = "http://" + host;
  const provider = connected
    ? (await import("./didit.mjs")).diditSandbox(diditEnv, origin)
    : null;
  const shop = await createShop(
    pool,
    (name, code) => {
      codes[name] = code;
    },
    provider,
    realEmail
      ? (await import("./crossmint.mjs")).stagingWallets(process.env)
      : null,
  );
  const path = pool.options.host + "/local-logins.json";
  if (!realEmail) {
    writeFileSync(path, JSON.stringify(codes, null, 2), {
      mode: 0o600,
      flag: "wx",
    });
    console.log(
      inbox ? "Private test inbox in" : "Private local test logins in",
      path,
    );
  }
  const auth = connected
    ? await (
        await import("./auth.mjs")
      ).localAuth(
        pool,
        origin,
        deliver ??
          ((email, otp) => {
            writeFileSync(path, JSON.stringify({ email, otp }), {
              mode: 0o600,
            });
          }),
      )
    : null;
  if (realEmail) console.log("Zyra email delivery enabled.");
  await app.prepare();
  const handle = app.getRequestHandler();
  const server = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    )
      return res.writeHead(403).end();
    if (
      ![
        "/api/sandbox",
        "/api/sandbox/login",
        "/api/sandbox/send",
        "/api/sandbox/verify",
        "/api/sandbox/resume",
        "/api/sandbox/logout",
        "/api/sandbox/signup",
        "/api/sandbox/review",
      ].includes(path)
    ) {
      if (
        req.method === "GET" &&
        (["/", "/sales", "/favicon.ico", "/zyra-logo.png"].includes(path) ||
          path.startsWith("/_next/static/"))
      )
        return handle(req, res);
      return res.writeHead(404).end();
    }
    return serveShop(shop, host, req, res, auth);
  });
  // Next attaches its own HMR upgrade handler on the first page request.
  server.on("upgrade", (req, socket) => {
    if (
      req.headers.host !== host ||
      req.headers.origin !== "http://" + host ||
      !req.url.startsWith("/_next/hmr")
    )
      socket.destroy();
  });
  server.on("error", () => void stop(1));
  server.listen(port, hostname, () =>
    console.log("Disposable test shop http://" + host),
  );
} catch (e) {
  console.error(e.message);
  await stop(1);
}
