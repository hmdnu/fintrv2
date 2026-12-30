import { getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { AuthError } from "../../libs/auth.lib";
import { logRequestError } from "../../libs/request-log.lib";
import {
  OAUTH_BROWSER_COOKIE_NAME,
  OAUTH_BROWSER_TTL_SECONDS,
  SESSION_COOKIE_NAME,
} from "../../constants/auth.constants";
import { apiResponse } from "../../libs/response.lib";
import { setSessionCookie } from "../../libs/session-cookie.lib";
import {
  callbackQuerySchema,
  startGoogleQuerySchema,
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
    const parsed = startGoogleQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const { authorizationUrl, browserToken } = await this.authService.start(
        c.env,
        { stayLoggedIn: parsed.data.stayLoggedIn === "true" },
      );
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
    let location = "/auth/callback?error=auth_failed";
    let knownError: AuthError | null = null;

    try {
      secure = new URL(c.req.url).protocol === "https:";
      const parsed = callbackQuerySchema.safeParse(c.req.query());
      if (!parsed.success) {
        throw new AuthError(
          StatusCodes.BAD_REQUEST,
          "Invalid OAuth callback",
        );
      }

      const result = await this.authService.callback(c.env, {
        code: parsed.data.code,
        state: parsed.data.state,
        browserToken: getCookie(c, OAUTH_BROWSER_COOKIE_NAME),
      });
      setSessionCookie(c, result.sessionToken, {
        stayLoggedIn: result.stayLoggedIn,
      });
      location = "/auth/callback";
    } catch (error) {
      if (error instanceof AuthError) {
        logRequestError(c, error);
        knownError = error;
      } else {
        throw error;
      }
    } finally {
      setCookie(c, OAUTH_BROWSER_COOKIE_NAME, "", {
        httpOnly: true,
        sameSite: "Lax",
        secure,
        path: "/auth/google",
        maxAge: 0,
      });
    }

    if (
      knownError &&
      knownError.status >= StatusCodes.INTERNAL_SERVER_ERROR &&
      knownError.status !== StatusCodes.BAD_GATEWAY
    ) {
      return apiResponse(c, knownError.status, knownError.message, null);
    }
    return c.redirect(location, StatusCodes.SEE_OTHER);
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
      setSessionCookie(c, "", { maxAge: 0 });
      return apiResponse(c, StatusCodes.OK, "Logged out", null);
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }
}
