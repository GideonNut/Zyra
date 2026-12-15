import { ownerInvitationsEnabled } from "@/lib/company-claim";
import { isAdmin, loginRequired } from "@/lib/admin-session";
import { claimCompany, inviteOwner } from "@/lib/company-ownership";

export async function POST(request: Request) {
  if (!ownerInvitationsEnabled) return new Response(null, { status: 404 });
  try {
    const { action, slug, owner, token, signature } = await request.json();
    if (action === "invite") {
      if (!await isAdmin()) return loginRequired();
      const invitation = await inviteOwner(slug);
      if (invitation) return Response.json({ invitation }, { headers: { "Cache-Control": "no-store" } });
      return Response.json({ error: "This company already has an owner or is unavailable." }, { status: 409 });
    }
    if (action === "claim" && await claimCompany(slug, owner, token, signature)) {
      return Response.json({ verified: true });
    }
    return Response.json({ error: "Invalid or expired invitation or wallet signature." }, { status: 403 });
  } catch {
    return Response.json({ error: "Could not verify company ownership. Try again." }, { status: 503 });
  }
}
