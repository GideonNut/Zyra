export async function startCheckout(payload: {
  reference: string;
  [field: string]: unknown;
}) {
  const response = await fetch(
    "https://api.paystack.co/transaction/initialize",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.PAYSTACK_SECRET_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    },
  );
  const { status, data } = await response.json();
  if (
    !response.ok ||
    status !== true ||
    typeof data?.access_code !== "string" ||
    !data.access_code.trim() ||
    data?.reference !== payload.reference ||
    new URL(data.authorization_url).origin !== "https://checkout.paystack.com"
  )
    throw Error("Checkout unavailable");
  return data;
}
