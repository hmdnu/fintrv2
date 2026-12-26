import { getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { AuthError } from "../../libs/auth.lib";
import {
  OAUTH_BROWSER_COOKIE_NAME,
  OAUTH_BROWSER_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from "../../constants/auth.constants";
import { apiResponse } from "../../libs/response.lib";
import { callbackQuerySchema } from "./auth.dto";
import type { AuthService } from "./auth.service";

export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (error instanceof AuthError) {
      return apiResponse(c, error.status, error.message, null);
    }
    return apiResponse(
      c,
      StatusCodes.INTERNAL_SERVER_ERROR,
      "Internal Server Error",
      null,
    );
  }

  async start(c: Context<AppEnv>): Promise<Response> {
    try {
      const { authorizationUrl, browserToken } =
        await this.authService.start(c.env);
      setCookie(c, OAUTH_BROWSER_COOKIE_NAME, browserToken, {
        httpOnly: true,
        sameSite: "Lax",
        secure: new URL(c.req.url).protocol === "https:",
        path: "/auth/google",
        maxAge: OAUTH_BROWSER_TTL_SECONDS,
      });
      return apiResponse(c, StatusCodes.OK, "Google authorization URL", {
        authorizationUrl,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async callback(c: Context<AppEnv>): Promise<Response> {
    let secure = false;
    let status: ContentfulStatusCode = StatusCodes.INTERNAL_SERVER_ERROR;
    let message = "Internal Server Error";
    let data: unknown = null;

    try {
      secure = new URL(c.req.url).protocol === "https:";
      const parsed = callbackQuerySchema.safeParse(c.req.query());
      if (!parsed.success) {
        status = StatusCodes.BAD_REQUEST;
        message = "Invalid OAuth callback";
        data = { issues: parsed.error.issues };
      } else {
        const result = await this.authService.callback(c.env, {
          code: parsed.data.code,
          state: parsed.data.state,
          browserToken: getCookie(c, OAUTH_BROWSER_COOKIE_NAME),
        });
        setCookie(c, SESSION_COOKIE_NAME, result.sessionToken, {
          httpOnly: true,
          sameSite: "Lax",
          secure,
          path: "/",
          maxAge: SESSION_TTL_SECONDS,
        });
        status = StatusCodes.OK;
        message = "Authenticated";
        data = { user: result.user, token: result.sessionToken };
      }
    } catch (error) {
      if (error instanceof AuthError) {
        status = error.status;
        message = error.message;
      } else {
        status = StatusCodes.INTERNAL_SERVER_ERROR;
        message = "Internal Server Error";
      }
      data = null;
    } finally {
      setCookie(c, OAUTH_BROWSER_COOKIE_NAME, "", {
        httpOnly: true,
        sameSite: "Lax",
        secure,
        path: "/auth/google",
        maxAge: 0,
      });
    }

    try {
      return apiResponse(c, status, message, data);
    } catch {
      return apiResponse(
        c,
        StatusCodes.INTERNAL_SERVER_ERROR,
        "Internal Server Error",
        null,
      );
    }
  }

  me(c: Context<AppEnv>): Response {
    return apiResponse(c, StatusCodes.OK, "Current user", {
      user: c.get("user"),
    });
  }

  async logout(c: Context<AppEnv>): Promise<Response> {
    try {
      const token = getCookie(c, SESSION_COOKIE_NAME);
      if (!token) {
        return apiResponse(c, StatusCodes.UNAUTHORIZED, "Unauthorized", null);
      }

      await this.authService.logout(c.env, token);
      setCookie(c, SESSION_COOKIE_NAME, "", {
        httpOnly: true,
        sameSite: "Lax",
        secure: new URL(c.req.url).protocol === "https:",
        path: "/",
        maxAge: 0,
      });
      return apiResponse(c, StatusCodes.OK, "Logged out", null);
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }
}
