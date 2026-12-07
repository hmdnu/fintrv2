import type { MiddlewareHandler } from "hono";
import { StatusCodes } from "http-status-codes";

import type { AppConfig } from "../config";
import { readSessionToken } from "../lib/auth";
import { apiResponse } from "../lib/response";
import type { AppEnv } from "../module";
import type { AuthService } from "../modules/auth";

export function createAuthMiddleware(
  createAuthService: (config: AppConfig) => AuthService,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = await createAuthService(c.get("config")).resolve(
      readSessionToken(c),
    );
    if (!user) {
      return apiResponse(
        c,
        StatusCodes.UNAUTHORIZED,
        "Authentication required",
        null,
      );
    }

    c.set("userId", user.id);
    c.header("Cache-Control", "no-store");
    await next();
  };
}
