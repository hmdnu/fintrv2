import { getCookie } from "hono/cookie";
import type { MiddlewareHandler } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../types/app-env.types";
import { SESSION_COOKIE_NAME } from "../constants/auth.constants";
import { apiResponse } from "../libs/response.lib";
import { setSessionCookie } from "../libs/session-cookie.lib";
import type { AuthService } from "../modules/auth/auth.service";

export function createAuthMiddleware(
  authService: AuthService,
  options: { renewSession?: boolean } = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (!token) {
      return apiResponse(c, StatusCodes.UNAUTHORIZED, "Unauthorized", null);
    }

    const session = await authService.authenticate(c.env, token, {
      renew: options.renewSession ?? true,
    });
    if (!session) {
      return apiResponse(c, StatusCodes.UNAUTHORIZED, "Unauthorized", null);
    }

    c.set("user", session.user);
    if (session.renewed) {
      setSessionCookie(c, token, { stayLoggedIn: session.stayLoggedIn });
    }
    await next();
  };
}
