interface BrandPaymentConfiguration {
  receiver?: string;
  paystackPublicKey?: string;
}

export function getStellarReceiver(
  payment: BrandPaymentConfiguration | undefined
): string | undefined {
  return payment?.receiver || process.env.NEXT_PUBLIC_STELLAR_RECEIVER || undefined;
}

export function getPaystackPublicKey(
  payment: BrandPaymentConfiguration | undefined
): string | undefined {
  return payment?.paystackPublicKey || process.env.NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY || undefined;
}

export function hasCryptoPaymentConfiguration(
  payment: BrandPaymentConfiguration | undefined
): boolean {
  return Boolean(getStellarReceiver(payment));
}

export function hasMobileMoneyPaymentConfiguration(
  payment: BrandPaymentConfiguration | undefined
): boolean {
  return Boolean(getPaystackPublicKey(payment));
}
