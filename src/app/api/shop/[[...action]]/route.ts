import { Readable } from "node:stream";
import { legacyLink } from "../../../../../scripts/sandbox/legacy-link.mjs";
import { getPostgres } from "@/db/runtime-pool";
import { enableHosted } from "../../../../../scripts/sandbox/runtime.mjs";
import { localAuth } from "../../../../../scripts/sandbox/auth.mjs";
import { emailDelivery } from "../../../../../scripts/sandbox/email.mjs";
import { stagingWallets } from "../../../../../scripts/sandbox/crossmint.mjs";
import { diditSandbox } from "../../../../../scripts/sandbox/didit.mjs";
import { createShop } from "../../../../../scripts/sandbox/shop.mjs";
import { serveShop } from "../../../../../scripts/sandbox/http.mjs";

export const runtime = "nodejs";
export const maxDuration = 60;

async function initialize() {
  let stage = "database configuration";
  try {
    const pool = getPostgres();
    stage = "hosted settings and Neon connection";
    const config = await enableHosted(pool, process.env);
    const { origin } = config;
    stage = "email delivery";
    const deliver = emailDelivery(process.env);
    stage = "authentication";
    const auth = await localAuth(pool, origin, deliver);
    stage = "Didit configuration";
    const provider = diditSandbox(process.env, origin);
    stage = "merchant services";
    const shop = await createShop(
      pool,
      undefined,
      provider,
      stagingWallets(process.env),
    );
    return {
      shop,
      auth: {
        ...auth,
        link: legacyLink(pool, { ...config, workflow: provider.workflow }),
      },
      origin,
      host: new URL(origin).host,
    };
  } catch (error) {
    // Never log exception text, database URLs, cookies or provider credentials.
    if (error instanceof Error) {
      if (error.message === "Missing secure deployment settings")
        stage = "auth origin, secret or profile key";
      if (error.message === "Unexpected Neon database")
        stage = "Neon branch or bootstrap";
    }
    console.error("[shop] Startup failed at", stage);
    throw error;
  }
}
let pending: ReturnType<typeof initialize> | undefined;
async function handler(request: Request) {
  const path = new URL(request.url).pathname;
  if (!/^\/api\/shop(?:\/(send|verify|resume|signup|logout|link))?$/.test(path))
    return new Response(null, { status: 404 });
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  // A missing shop cookie cannot authorize a snapshot. Keep the public sign-in
  // form available even when a provider is temporarily unavailable.
  if (
    request.method === "GET" &&
    path === "/api/shop" &&
    !/(?:^|; *)zyra-shop=[a-f0-9]{64}(?:;|$)/.test(request.headers.get("cookie") ?? "")
  ) {
    return Response.json({ error: "Sign in to continue." }, { status: 401, headers });
  }
  try {
    pending ??= initialize().catch((error) => {
      pending = undefined;
      throw error;
    });
    const { shop, auth, origin, host } = await pending;
    const req = Object.assign(
      request.body
        ? Readable.fromWeb(
            request.body as import("node:stream/web").ReadableStream,
          )
        : Readable.from([]),
      {
        method: request.method,
        url: path,
        headers: Object.fromEntries(request.headers),
        socket: { remoteAddress: "127.0.0.1" },
      },
    );
    let status = 200;
    const res = {
      setHeader: (key: string, value: string) => headers.set(key, value),
      appendHeader: (key: string, value: string) => headers.append(key, value),
      writeHead(code: number) {
        status = code;
        return this;
      },
      end(body?: string) {
        return new Response(body, { status, headers });
      },
    };
    const response = await serveShop(
      shop,
      host,
      req,
      res,
      auth,
      origin,
      "/api/shop",
    );
    if (response instanceof Response) return response;
  } catch {
    // No credentials, partial cookies or provider errors in the response.
  }
  return Response.json(
    { error: "Shop unavailable." },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}
export { handler as GET, handler as POST };
