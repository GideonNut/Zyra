import { notFound, redirect } from "next/navigation";
import { savedCheckout } from "@/lib/merchant/paystack";

export const dynamic = "force-dynamic";

export default async function Invoice({ params, searchParams }: {
  params: Promise<{ reference: string }>;
  searchParams: Promise<{ retry?: string }>;
}) {
  const { reference } = await params;
  const { retry } = await searchParams;
  const invoice = await savedCheckout(reference);
  if (!invoice) notFound();
  async function pay() {
    "use server";
    const checkout = await savedCheckout(reference, true).catch(() => undefined);
    if (checkout && "url" in checkout && checkout.url) redirect(checkout.url);
    redirect("/pay/" + reference + "?retry=1");
  }
  return <main className="mx-auto my-16 max-w-sm space-y-6 rounded-xl border bg-card p-6">
    <h1 className="font-semibold">Zyra invoice</h1>
    <p className="text-3xl font-semibold">{invoice.currency} {invoice.amount}</p>
    {retry && invoice.available && <p role="alert">Checkout could not open. Please try again.</p>}
    {invoice.paid ? <p>Paid</p> : invoice.available ?
      <form action={pay}><button className="w-full rounded-lg bg-primary p-3 text-primary-foreground">Pay now</button></form> :
      <p>Online payments are paused. Use this link again when the merchant is ready.</p>}
  </main>;
}
