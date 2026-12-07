import type { MiddlewareHandler } from "hono";

import type { AppEnv } from "../module";

export const docsCorsMiddleware: MiddlewareHandler<AppEnv> = async (
  c,
  next,
) => {
  const path = c.req.path;
  if (path === "/docs" || path.startsWith("/docs/")) {
    // Scalar's web client imports the public document from another origin.
    c.header("Access-Control-Allow-Origin", "*");
  }
  await next();
};
