import { prepareLink, linkLogin, unlinkLogin } from "@/lib/merchant/sign-in-link";
import { companyOwner } from "@/lib/company-ownership";
import { validOwner } from "@/lib/company-claim";
import { challenge, login, sameSite, sessionOwner, sessionIdentity, originOf } from "@/lib/merchant/session";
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
    const { action, signature, slug } = body;
    let { owner } = body;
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
    const identity = await sessionIdentity(request);
    if (!identity || identity.signer !== owner) return fail("Sign in to Zyra.", 401);
    owner = identity.owner;
    if (["prepareLink", "linkLogin", "unlinkLogin"].includes(action)) {
      if (identity.signer !== owner) return fail("Use your original wallet.", 403);
      const profile = (await profiles().doc(owner).get()).data();
      if (!profile?.slug || await companyOwner(profile.slug) !== owner) return fail("Owner required.", 403);
      if (action === "prepareLink") {
        const message = await prepareLink(originOf(request), owner, body.alias);
        return message ? Response.json({ message }) : fail("Choose a different sign-in.");
      }
      const ok = action === "unlinkLogin" ? await unlinkLogin(owner)
        : await linkLogin(originOf(request), owner, body.alias, body.signatures);
      return ok ? Response.json({}) : fail("Unable to change sign-in. Existing merchant profiles cannot be merged.", 409);
    }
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
      authorized, merchantOwner: owner, linked: !!profile?.additionalLogin,
      contactEmail: identity.signer === owner ? profile?.email : undefined, slug: profile?.slug, name: profile?.name,
    },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    console.error("Merchant service failed during", stage);
    return fail("Could not reach the merchant service. Please try again.", 503);
  }
}
