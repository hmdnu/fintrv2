import { getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { AuthError } from "../../libs/auth.lib";
import { logRequestError } from "../../libs/request-log.lib";
import {
  OAUTH_BROWSER_COOKIE_NAME,
  OAUTH_BROWSER_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} from "../../constants/auth.constants";
import { apiResponse } from "../../libs/response.lib";
import {
  callbackQuerySchema,
  updateTimezoneSchema,
} from "./auth.dto";
import type { AuthService } from "./auth.service";

export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (error instanceof AuthError) {
      logRequestError(c, error);
      return apiResponse(c, error.status, error.message, null);
    }
    throw error;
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
        logRequestError(c, error);
        status = error.status;
        message = error.message;
      } else {
        throw error;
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

    return apiResponse(c, status, message, data);
  }

  me(c: Context<AppEnv>): Response {
    return apiResponse(c, StatusCodes.OK, "Current user", {
      user: c.get("user"),
    });
  }

  async updateTimezone(c: Context<AppEnv>): Promise<Response> {
    const raw: unknown = await c.req.json().catch(() => undefined);
    const body =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? raw
        : {};
    const parsed = updateTimezoneSchema.safeParse(body);
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    const user = await this.authService.updateTimezone(
      c.env,
      c.get("user").id,
      parsed.data.timezone,
    );
    return apiResponse(c, StatusCodes.OK, "Timezone updated", { user });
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
