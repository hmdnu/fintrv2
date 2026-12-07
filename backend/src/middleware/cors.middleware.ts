import type { MiddlewareHandler } from "hono";
import { StatusCodes } from "http-status-codes";

import type { AppEnv } from "../module";

export const corsMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const origin = c.req.header("Origin");
  const allowedOrigin = c.get("config").webAppUrl;
  c.header("Vary", "Origin");

  if (origin === allowedOrigin) {
    c.header("Access-Control-Allow-Origin", allowedOrigin);
    c.header("Access-Control-Allow-Credentials", "true");
  }

  if (c.req.method === "OPTIONS") {
    c.header(
      "Access-Control-Allow-Methods",
      "GET, POST, PATCH, DELETE, OPTIONS",
    );
    c.header(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization",
    );
    c.header("Access-Control-Max-Age", "600");
    return c.body(null, StatusCodes.NO_CONTENT);
  }

  await next();
};
