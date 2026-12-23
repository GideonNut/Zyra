import { defineConfig } from "drizzle-kit";

// Offline schema review only. No runtime credentials or remote target.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  strict: true,
});
