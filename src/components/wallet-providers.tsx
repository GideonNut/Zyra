"use client";
import { ThirdwebProvider } from "thirdweb/react";
import { MerchantProvider } from "./merchant-access";

export default function WalletProviders({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ThirdwebProvider>
      <MerchantProvider>{children}</MerchantProvider>
    </ThirdwebProvider>
  );
}
