import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return {
      beforeFiles: [{
        source: "/kyc",
        has: [{ type: "query", key: "verificationSessionId" }],
        destination: "/api/merchant/kyc-return",
      }],
      afterFiles: [],
      fallback: [],
    };
  },
  serverExternalPackages: ["@stellar/stellar-sdk"],
};

export default nextConfig;
