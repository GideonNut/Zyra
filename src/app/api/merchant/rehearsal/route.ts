import {
  requestBody,
  writeCommand,
  writesEnabled,
} from "@/db/merchant-command";
import { sessionOwner, sameSite } from "@/lib/merchant/session";

export async function POST(request: Request) {
  const fail = (status: number, error: string) =>
    Response.json({ error }, { status });
  if (!writesEnabled()) return new Response(null, { status: 404 });
  if (!sameSite(request)) return fail(403, "Merchant session required.");
  const parsed = requestBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, "Invalid sandbox command.");
  try {
    const owner = await sessionOwner(request, parsed.data.slug);
    if (!owner) return fail(403, "Merchant session required.");
    const result = await writeCommand(owner, parsed.data);
    return Response.json(
      { sandbox: true, result },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "42501")
      return fail(403, "This operation is unavailable for this business.");
    if (code === "23505" || code === "23514" || code === "P0002")
      return fail(409, "Check the invoice, stock and request key.");
    return fail(503, "Unable to confirm. Retry using the same request key.");
  }
}
