"use client";

import React, { createContext, useContext, useEffect, useMemo, useCallback, useState } from "react";
import { usePathname } from "next/navigation";

export interface InventoryItem {
  id: string;
  name: string;
  description?: string;
  price: number;
  costPrice?: number;
  halfPrice?: number;
  quarterPrice?: number;
  quantity: number;
  sku?: string;
  imageUrl?: string;
  /** Allow selling ½ and ¼ unit quantities at checkout */
  allowHalfQuarter?: boolean;
}

export type Brand = {
  id: string;
  name: string;
  colors?: {
    primary?: string;
    primaryForeground?: string;
    secondary?: string;
    secondaryForeground?: string;
    accent?: string;
    accentForeground?: string;
    foreground?: string;
    background?: string;
    darkForeground?: string;
    darkBackground?: string;
  };
  assets?: {
    logo?: { light?: string; dark?: string };
    favicon?: string;
  };
  meta?: { title?: string; description?: string };
  payment?: {
    receiver?: string;
    paystackPublicKey?: string;
    skipPayments?: boolean;
    cashEnabled?: boolean;
    mobileMoneyEnabled?: boolean;
    cryptoEnabled?: boolean;
  };
  salesDashboardMode?: boolean;
  whatsapp?: {
    enabled?: boolean;
    accessToken?: string;
    phoneNumberId?: string;
    verifyWebhook?: boolean;
    webhookSecret?: string;
  };
  inventory?: {
    enabled?: boolean;
    items?: InventoryItem[];
  };
};

interface BrandContextType {
  brand?: Brand;
  slug?: string;
  refreshBrand: () => Promise<void>;
}

const BrandContext = createContext<BrandContextType | undefined>(undefined);

function applyCssVars(colors?: Brand["colors"]) {
  if (!colors) return;
  const root = document.documentElement;
  const entries: Array<[string, string | undefined]> = [
    ["--primary", colors.primary],
    ["--primary-foreground", colors.primaryForeground],
    ["--secondary", colors.secondary],
    ["--secondary-foreground", colors.secondaryForeground],
    ["--accent", colors.accent],
    ["--accent-foreground", colors.accentForeground],
    ["--foreground", colors.foreground],
    ["--background", colors.background],
  ];
  for (const [k, v] of entries) {
    if (v) root.style.setProperty(k, v);
  }
}

export function BrandProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [loaded, setLoaded] = useState<{ slug: string; brand: Brand }>();
  const version = React.useRef(0);

  const slug = useMemo(() => {
    if (!pathname) return undefined;
    const parts = pathname.split("/").filter(Boolean);
    // Use '/c/<company>' as the brand path to avoid root dynamic conflicts
    if (parts.length >= 2 && parts[0] === "c") return parts[1];
    return undefined;
  }, [pathname]);

  const brand = loaded && loaded.slug === slug ? loaded.brand : undefined;
  const refreshBrand = useCallback(async () => {
    const request = ++version.current;
    if (!slug) {
      setLoaded(undefined);
      return;
    }
    try {
      const api = await fetch(`/api/brands/${slug}`, { cache: "no-store" });
      const response = api.ok ? api : await fetch(`/brands/${slug}/brand.json`, { cache: "no-store" });
      const data: Brand | undefined = response.ok ? await response.json() : undefined;
      if (request === version.current) setLoaded(data ? { slug, brand: data } : undefined);
    } catch {
      if (request === version.current) setLoaded(undefined);
    }
  }, [slug]);

  useEffect(() => { void refreshBrand(); }, [refreshBrand]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    applyCssVars(brand?.colors);
  }, [brand]);

  const value = useMemo(() => ({ brand, slug, refreshBrand }), [brand, slug, refreshBrand]);
  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>;
}

export function useBrand() {
  const ctx = useContext(BrandContext);
  if (!ctx) throw new Error("useBrand must be used within BrandProvider");
  return ctx;
}
