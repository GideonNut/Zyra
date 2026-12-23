import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    // Better Auth selects a business through the verified session. A legacy
    // URL is never proof of ownership. Preserve Didit return parameters.
    return [
      { source: "/kyc", destination: "/", permanent: false },
      { source: "/onboarding", destination: "/", permanent: false },
      { source: "/c/:company", destination: "/", permanent: false },
      { source: "/:id((?:stl|tw|zyra)_[a-z0-9_-]+)", destination: "/checkout/:id", permanent: false },
    ];
  },
  serverExternalPackages: ["@stellar/stellar-sdk"],
};

export default nextConfig;
