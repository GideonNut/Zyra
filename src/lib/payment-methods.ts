interface BrandPaymentConfiguration {
  receiver?: string;
  paystackPublicKey?: string;
}

export function hasCryptoPaymentConfiguration(
  payment: BrandPaymentConfiguration | undefined
): boolean {
  return Boolean(payment?.receiver);
}

export function hasMobileMoneyPaymentConfiguration(
  payment: BrandPaymentConfiguration | undefined
): boolean {
  return Boolean(payment?.paystackPublicKey);
}
