import { isAdmin, loginRequired } from "@/lib/admin-session";
import { overviewQuery } from "@/db/admin-overview";
import { readNeonOverview } from "@/lib/postgres";
export async function GET() {
  if (!(await isAdmin())) return loginRequired();
  try {
    return Response.json(await readNeonOverview(overviewQuery), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return Response.json({ error: "Directory unavailable" }, { status: 503 });
  }
}

import { administer, directoryAction } from "@/db/admin-overview";
import { transaction } from "@/db/merchant-session";
import { getPostgres } from "@/db/runtime-pool";
import { enableHosted } from "../../../../../scripts/sandbox/runtime.mjs";

export async function PATCH(request: Request) {
  if (!(await isAdmin())) return loginRequired();
  if (
    !process.env.BETTER_AUTH_URL ||
    request.headers.get("origin") !== process.env.BETTER_AUTH_URL ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return new Response(null, { status: 403 });
  const data = directoryAction.safeParse(
    await request.json().catch(() => null),
  );
  if (!data.success) return new Response(null, { status: 400 });
  try {
    const pool = getPostgres();
    await enableHosted(pool, process.env);
    const ok = await transaction(pool, (db) => administer(db, data.data));
    return Response.json({ ok }, { status: ok ? 200 : 409 });
  } catch {
    return Response.json(
      { error: "Could not update this business." },
      { status: 503 },
    );
  }
}
