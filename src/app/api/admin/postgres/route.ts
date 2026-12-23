import { isAdmin, loginRequired } from "@/lib/admin-session";
import { checkPostgres } from "@/lib/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!await isAdmin()) return loginRequired();

  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (await checkPostgres()) return Response.json({ connected: true }, { headers });
  } catch {
    // Never expose connection details to clients or logs.
  }
  return Response.json({ connected: false }, { status: 503, headers });
}
