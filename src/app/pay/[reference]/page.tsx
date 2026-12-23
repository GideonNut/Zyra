import { redirect } from "next/navigation";
export default async function Invoice({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  redirect("/checkout/" + encodeURIComponent((await params).reference));
}
