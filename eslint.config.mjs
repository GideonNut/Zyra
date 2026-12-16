import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

// Temporary Next 16 migration list. Keep pre-existing React Hooks findings
// visible while preserving error severity elsewhere. Remove each entry as fixed.
const existingHooksFindings = {
  "set-state-in-effect": [
    "app/c/\\[company\\]/page.tsx",
    "app/page.tsx",
    "app/payment/callback/page.tsx",
    "app/sales/page.tsx",
    "components/address-manager.tsx",
    "components/cctp-checkout.tsx",
    "components/invoice-proof.tsx",
    "components/merchant-access.tsx",
    "components/merchant-wallet.tsx",
    "contexts/brand-context.tsx",
    "contexts/theme-context.tsx",
    "hooks/use-mobile.ts",
  ],
  "immutability": ["app/admin/companies/\\[slug\\]/page.tsx"],
  "preserve-manual-memoization": ["app/page.tsx"],
  "purity": ["app/sales/page.tsx", "components/cctp-checkout.tsx", "components/ui/sidebar.tsx"],
};

const config = [
  ...nextVitals,
  ...nextTypeScript,
  ...Object.entries(existingHooksFindings).map(([rule, files]) => ({
    files: files.map((file) => "src/" + file),
    rules: { ["react-hooks/" + rule]: "warn" },
  })),
];

export default config;
