import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const SPA_PATHS: Record<string, true> = {
  "/transactions": true,
  "/categories": true,
  "/income-schedules": true,
  "/analytics": true,
  "/settings": true,
};

const appPackage: unknown = JSON.parse(
  readFileSync(new URL("../backend/package.json", import.meta.url), "utf8"),
);
if (
  appPackage === null ||
  typeof appPackage !== "object" ||
  !("version" in appPackage)
) {
  throw new Error("backend/package.json must contain a non-empty version");
}
const packageVersion: unknown = appPackage.version;
if (typeof packageVersion !== "string" || packageVersion.trim() === "") {
  throw new Error("backend/package.json must contain a non-empty version");
}
const appVersion = packageVersion;

function bypassSpaNavigation(req: IncomingMessage): string | undefined {
  return req.headers.accept?.includes("text/html") ? "/index.html" : undefined;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiBaseUrl = (env.API_BASE_URL || "").replace(/\/+$/, "");
  const proxyTarget = apiBaseUrl || "http://localhost:8787";
  const proxy = Object.fromEntries(
    [
      "/auth/google",
      "/auth/me",
      "/auth/logout",
      "/balances",
      "/cashflow",
      "/reports",
      "/transactions",
      "/timezones",
      "/categories",
      "/gmail",
      "/income-schedules",
      "/docs",
    ].map((path) => [
      path,
      {
        target: proxyTarget,
        changeOrigin: true,
        secure: false,
        ...(SPA_PATHS[path] === true ? { bypass: bypassSpaNavigation } : {}),
      },
    ]),
  );

  return {
    define: {
      "import.meta.env.API_BASE_URL": JSON.stringify(apiBaseUrl),
      "import.meta.env.APP_VERSION": JSON.stringify(appVersion),
    },
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: { proxy },
  };
});
