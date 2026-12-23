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
