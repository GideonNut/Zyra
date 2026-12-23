import { checkout, onlineId } from "@/db/checkout";
import { transferData, verifyBase, Reverted } from "@/db/online-payments";
import { USDC } from "@/lib/cctp/protocol";
type Context = { params: Promise<{ id: string }> };
async function read(id: string, start = false) {
  const order = await checkout(id, start);
  if (!order) return new Response(null, { status: 404 });
  const { receiver, amount, provider, available } = order;
  const transfer =
    start && available && receiver && provider === "base:84532"
      ? { token: USDC, data: transferData(id, receiver, amount) }
      : undefined;
  return Response.json(
    { ...order, transfer },
    { headers: { "Cache-Control": "private,no-store" } },
  );
}
export async function GET(_: Request, { params }: Context) {
  return read((await params).id);
}
export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  if (!onlineId.test(id) || !id.startsWith("tw_"))
    return new Response(null, { status: 400 });
  const body = await request.json().catch(() => null);
  if (body?.action === "start") return read(id, true);
  if (body?.action !== "verify") return new Response(null, { status: 400 });
  try {
    return Response.json({ paid: await verifyBase(id, body.hash) });
  } catch (e) {
    if (e instanceof Reverted) return Response.json({ reverted: true });
    return new Response(null, { status: 409 });
  }
}
