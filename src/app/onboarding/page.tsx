"use client";

import Link from "next/link";
import { useActiveAccount } from "thirdweb/react";
import { WalletSetup, useMerchantWallet } from "@/components/merchant-wallet";

import { useState, type FormEvent } from "react";
import { MerchantLogin, merchantRequest, useMerchant } from "@/components/merchant-access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

async function thumbnail(file: File) {
  if (!file?.size) return "";
  if (file.size > 5000000 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw Error("Use a PNG, JPEG or WebP under 5 MB.");
  }
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 128 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/png");
}

export default function Onboarding() {
  const access = useMerchant();
  const account = useActiveAccount();
  const [registered, setRegistered] = useState<{ slug: string; owner: string }>();
  const business = registered?.owner === access.owner ? registered.slug : undefined;
  const wallet = useMerchantWallet(business && access.data?.authorized ? account : undefined, business);
  const [slug, setSlug] = useState("");
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!access.data) return <MerchantLogin access={access} />;
  if (business) return <main className="work work-card work-legacy mx-auto max-w-lg space-y-5 px-5 py-10">
    <h1 className="text-3xl font-semibold">Business registered</h1>
    <p>You can create invoices now. Verify your identity to receive online payments.</p>
    <WalletSetup wallet={wallet} />
    {wallet.status === "ready" && <p>Payment account linked.</p>}
    <Button asChild><Link href="/kyc">Verify identity</Link></Button>
    <Link href={"/c/" + business} className="block underline">Open dashboard</Link>
  </main>;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const fields = new FormData(event.currentTarget);
      const logo = await thumbnail(fields.get("logo") as File);
      const result = await merchantRequest("register", access.owner, { ...Object.fromEntries(fields), logo });
      setRegistered({ owner: access.owner, slug: result.slug });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to register. Please retry.");
      setBusy(false);
    }
  }
  return <main className="work work-card work-legacy mx-auto max-w-lg space-y-5 px-5 py-10">
    <Link href="/" className="text-sm underline">Back to Zyra</Link>
    <h1 className="text-3xl font-semibold">Set up your business</h1>
    {access.data.slug ? <Link className="block underline" href={"/c/" + access.data.slug}>Open {access.data.name}</Link> :
      <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5 text-sm">
        <p>Your business name, logo and URL will be public. You’ll manage this business with the account you used to sign in.</p>
        <label>Business name<Input name="name" required minLength={2} maxLength={80} autoComplete="organization"
          onChange={e => { if (!edited) setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0,48).replace(/^-|-$/g, "")); }} /></label>
        <label>Business URL<Input name="slug" value={slug} required maxLength={48} pattern="[a-z0-9][a-z0-9\-]{1,46}[a-z0-9]" title="3–48 lowercase letters, numbers or internal hyphens"
          onChange={e => { setEdited(true); setSlug(e.target.value.toLowerCase()); }} />
          <span className="break-all text-muted-foreground">/c/{slug || "your-business"}</span></label>
        <label>Business category<Input name="category" placeholder="e.g. Retail" required maxLength={60} /></label>
        <label>Business email<Input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
        <label>Phone number<Input name="phone" type="tel" autoComplete="tel" required placeholder="+233" maxLength={25} /></label>
        <label>Logo (optional)<Input name="logo" type="file" accept="image/png,image/jpeg,image/webp" /></label>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <Button disabled={busy}>{busy ? "Creating business…" : "Create business"}</Button>
        <p className="text-muted-foreground">You can explore the dashboard immediately. Receiving payments requires identity verification.</p>
      </form>}
  </main>;
}
