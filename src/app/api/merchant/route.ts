import { companyOwner } from "@/lib/company-ownership";
import { validOwner } from "@/lib/company-claim";
import { challenge, login, sameSite, sessionOwner } from "@/lib/merchant/session";
import { business, profiles, register } from "@/lib/merchant/profile";
import { mode, verification } from "@/lib/merchant/kyc";

export const dynamic = "force-dynamic";
const fail = (error: string, status = 400) => Response.json({ error }, { status });

export async function POST(request: Request) {
  if (!sameSite(request)) {
    console.warn("Merchant request rejected: origin or content type");
    return fail("Invalid origin", 403);
  }
  let stage = "request";
  try {
    const body = await request.json();
    const { action, owner, signature, slug } = body;
    if (["challenge", "login", "session", "status", "logout"].includes(action)) stage = action;
    if (action === "logout") {
      await sessionOwner(request, null, true);
      return Response.json({});
    }
    if (!validOwner(owner)) return fail("Connect your wallet.");
    if (action === "challenge") return Response.json({ message: await challenge(request, owner) });
    if (action === "login") {
      if (!await login(request, owner, signature)) {
        console.warn("Merchant login rejected: challenge or proof invalid");
        return fail("Sign in again.", 401);
      }
      return Response.json({});
    }
    if (await sessionOwner(request) !== owner) return fail("Sign in to Zyra.", 401);
    if (action === "identity") {
      const { state } = await verification(owner).catch(() => ({ state: "unavailable" }));
      return Response.json({ state }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (action === "register") {
      const input = business(body);
      if (!input) return fail("Check the business details, contact information and URL.");
      if (!await register(owner, input)) return fail("That URL is taken or your wallet already has a business.", 409);
      return Response.json({ slug: input.slug });
    }
    if (action !== "session" && action !== "status" && action !== "start") return fail("Invalid action");
    const profile = (await profiles().doc(owner).get()).data();
    const authorized = slug == null || await companyOwner(slug) === owner;
    const kyc = action === "session" ? {} : await verification(owner, action === "start").catch(() => ({ state: "unavailable" }));
    return Response.json({
      ...kyc, mode: mode(), testPaystack: !!process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_test_"),
      authorized, slug: profile?.slug, name: profile?.name,
    },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    console.error("Merchant service failed during", stage);
    return fail("Could not reach the merchant service. Please try again.", 503);
  }
}
