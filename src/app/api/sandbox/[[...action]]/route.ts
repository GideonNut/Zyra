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
  const pool = getPostgres();
  const config = await enableHosted(pool, process.env);
  const { origin } = config;
  const auth = await localAuth(pool, origin, emailDelivery(process.env));
  const provider = diditSandbox(process.env, origin);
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
}
let pending: ReturnType<typeof initialize> | undefined;
async function handler(request: Request) {
  const path = new URL(request.url).pathname;
  if (
    process.env.NEXT_PUBLIC_ZYRA_NEON_TEST !== "1" ||
    process.env.ZYRA_NEON_TEST !== "1" ||
    !/^\/api\/sandbox(?:\/(send|verify|resume|signup|logout|link))?$/.test(path)
  )
    return new Response(null, { status: 404 });
  const headers = new Headers({ "Cache-Control": "private, no-store" });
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
    const response = await serveShop(shop, host, req, res, auth, origin);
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
