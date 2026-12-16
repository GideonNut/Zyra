import { validSlug } from "@/lib/company-claim";
import { sessionOwner } from "@/lib/merchant/session";
import { verification } from "@/lib/merchant/kyc";
import { profiles } from "@/lib/merchant/profile";

export const dynamic = "force-dynamic";

function redirectTo(path: string) {
  // Relative redirects preserve the public host behind a TLS proxy.
  return new Response(null, { status: 303, headers: {
    Location: path, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
  } });
}

// Handle the provider return before mounting the client wallet or Next router.
// Neither the query string nor a callback from another account can approve KYC.
export async function GET(request: Request) {
  const ids = new URL(request.url).searchParams.getAll("verificationSessionId");
  if (ids.length !== 1 || !ids[0]) return redirectTo("/kyc");
  try {
    const owner = await sessionOwner(request);
    if (owner && (await verification(owner, false, ids[0])).state === "approved") {
      const slug = (await profiles().doc(owner).get()).get("slug");
      return redirectTo(validSlug(slug) ? "/c/" + slug : "/");
    }
  } catch {
    console.warn("Unable to confirm verification on return");
  }
  // Clean URL for pending decisions, expired sessions or provider errors.
  return redirectTo("/kyc");
}
