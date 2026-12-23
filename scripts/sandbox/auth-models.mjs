// Stable names for Better Auth's PostgreSQL tables across deployments.
export const authModels = {
  user: { modelName: "zyra_auth_user" },
  account: { modelName: "zyra_auth_account" },
  verification: { modelName: "zyra_auth_verification" },
  session: {
    modelName: "zyra_auth_session",
    expiresIn: 3600,
    disableSessionRefresh: true,
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 35,
    storage: "database",
    modelName: "zyra_auth_rate",
  },
};
