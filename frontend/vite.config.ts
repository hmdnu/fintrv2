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
