// The standalone development server is the only process that provides test
// sign-in codes and a simulated reviewer. Never select it in a release build.
export function shopMode(environment: string, localFlag?: string) {
  const local = environment === "development" && localFlag === "1";
  return { hosted: !local, endpoint: local ? "/api/sandbox" : "/api/shop" };
}

export const { hosted, endpoint: shopApi } = shopMode(
  process.env.NODE_ENV,
  process.env.NEXT_PUBLIC_ZYRA_LOCAL_SHOP,
);
