export const ownerInvitationsEnabled = false;

export const validSlug = (slug: unknown): slug is string =>
  typeof slug === "string" && /^[a-z0-9_-]{1,100}$/i.test(slug);

export const validOwner = (value: unknown): value is string =>
  typeof value === "string" && /^0x[a-f0-9]{40}$/.test(value) && !/^0x0+$/.test(value);

export async function claimMessage(slug: string, address: string, invitation: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(invitation));
  const digest = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
  return [
    "Claim ownership of this Zyra company and authorize Stellar wallet setup.",
    "Company: " + slug, "Owner: " + address, "Invitation: " + digest,
  ].join("\n");
}
