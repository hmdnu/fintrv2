import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: ["./database/schema/*.schema.ts"],
  out: "./database/migrations",
  strict: true,
  verbose: true,
});
