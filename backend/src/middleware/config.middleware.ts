import type { MiddlewareHandler } from "hono";

import { loadConfig } from "../config";
import type { AppEnv } from "../module";

export const configMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const config = loadConfig(c.env);
  c.set("config", config);

  await next();
};
