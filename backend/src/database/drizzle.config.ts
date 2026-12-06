import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: ["./src/database/schema/*.schema.ts"],
  out: "./src/database/migrations",
  strict: true,
  verbose: true,
});
