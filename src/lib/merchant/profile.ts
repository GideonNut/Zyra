import { randomUUID } from "node:crypto";
import { getFirestoreInstance } from "../firestore";

export const profiles = () => getFirestoreInstance().collection("merchantProfiles");
export function business(input: Record<string, unknown>) {
  const field = (key: string) => typeof input[key] === "string" ? input[key].trim() : "";
  const name = field("name"), category = field("category"), email = field("email");
  const phone = field("phone").replace(/[ ()-]/g, ""), slug = field("slug"), logo = field("logo");
  if (name.length < 2 || name.length > 80 || !category || category.length > 60 ||
      !/^\+?\d{8,15}$/.test(phone) || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) || ["acme","fruity-gold"].includes(slug) ||
      (logo && (logo.length > 120000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(logo)))) return;
  return { name, category, email, phone, slug, logo: logo || "/zyra-logo.png" };
}

export async function register(owner: string, input: NonNullable<ReturnType<typeof business>>) {
  const { name, slug, category, email, phone, logo } = input;
  const db = getFirestoreInstance();
  const profile = profiles().doc(owner);
  const binding = db.collection("companyOwnership").doc(slug);
  const brands = db.collection("brands");
  const instance = "signup:" + randomUUID();
  const now = new Date().toISOString();
  return db.runTransaction(async tx => {
    const existing = (await tx.get(profile)).data();
    if (existing?.slug) return existing.slug === slug;
    if ((await tx.get(binding)).exists || (await tx.get(brands.doc(slug))).exists ||
        !(await tx.get(brands.where("slug", "==", slug).limit(1))).empty) return false;
    tx.create(brands.doc(slug), {
      id: slug, slug, name, registrationId: instance, createdAt: now, updatedAt: now,
      assets: { logo: { light: logo, dark: logo }, favicon: "/favicon.ico" },
      meta: { title: name + " Invoicing", description: "Payments powered by Zyra" },
      payment: { receiver: "", paystackPublicKey: "", cryptoEnabled: true, cashEnabled: false },
    });
    tx.create(binding, { instance, owner, verifiedAt: now });
    tx.set(profile, { name, category, email, phone, slug, createdAt: now }, { merge: true });
    return true;
  });
}
