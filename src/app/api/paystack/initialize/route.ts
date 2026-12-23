import { initialize } from "@/db/online-payments";
export async function POST(request: Request) {
  try {
    const { id, email } = await request.json();
    const url = await initialize(id, email);
    return url
      ? Response.json({ url })
      : Response.json({ error: "Checkout unavailable" }, { status: 409 });
  } catch {
    return Response.json(
      { error: "Unable to start checkout" },
      { status: 503 },
    );
  }
}
