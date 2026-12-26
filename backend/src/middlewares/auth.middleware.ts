import { getCookie } from "hono/cookie";
import type { MiddlewareHandler } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../types/app-env.types";
import { SESSION_COOKIE_NAME } from "../constants/auth.constants";
import { apiResponse } from "../libs/response.lib";
import type { AuthService } from "../modules/auth/auth.service";

export function createAuthMiddleware(
  authService: AuthService,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    try {
      const token = getCookie(c, SESSION_COOKIE_NAME);
      if (!token) {
        return apiResponse(c, StatusCodes.UNAUTHORIZED, "Unauthorized", null);
      }

      const user = await authService.authenticate(c.env, token);
      if (!user) {
        return apiResponse(c, StatusCodes.UNAUTHORIZED, "Unauthorized", null);
      }

      c.set("user", user);
      await next();
    } catch {
      return apiResponse(
        c,
        StatusCodes.INTERNAL_SERVER_ERROR,
        "Internal Server Error",
        null,
      );
    }
  };
}
