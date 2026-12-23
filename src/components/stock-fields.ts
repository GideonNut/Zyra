import type { Product } from "./local-shop";
export function minor(value: string, decimals = 2) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(decimals, "0")).toString();
}
export function productOptions(products: Product[]) {
  return products.map((p) => ({
    value: p.sku,
    label: p.name + " at GH₵" + p.price + " (" + p.quantity + " in stock)",
  }));
}
