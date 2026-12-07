import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context, Hono } from "hono";
import { StatusCodes } from "http-status-codes";

import {
  AUTH_OAUTH_COOKIE,
  AUTH_OAUTH_COOKIE_MAX_AGE_SECONDS,
  AUTH_OAUTH_COOKIE_PATH,
  AUTH_SESSION_COOKIE,
  AUTH_SESSION_COOKIE_MAX_AGE_SECONDS,
  AUTH_SESSION_COOKIE_PATH,
  AUTH_SESSION_TTL_SECONDS,
} from "../../constants/auth.constants";
import type { AppConfig } from "../../config";
import { readBearerToken } from "../../lib/auth";
import { apiResponse } from "../../lib/response";
import type { AppEnv, FeatureModule } from "../../module";
import { authCallbackQuerySchema } from "./auth.dto";
import { AuthHelper } from "./auth.helper";
import { AuthFlowError } from "./auth.types";
import type { AuthErrorCode } from "./auth.types";
import type { AuthService } from "./auth.service";

export class AuthModule implements FeatureModule<AppEnv> {
  readonly name = "auth";

  constructor(
    private readonly createService: (config: AppConfig) => AuthService,
  ) {}

  register(app: Hono<AppEnv>): void {
    app.get("/auth/google", (c) => this.handleGoogleStart(c));
    app.get("/auth/google/callback", (c) => this.handleGoogleCallback(c));
    app.get("/auth/me", (c) => this.handleMe(c));
    app.post("/auth/logout", (c) => this.handleLogout(c));
  }

  private async handleGoogleStart(c: Context<AppEnv>): Promise<Response> {
    const service = this.createService(c.get("config"));
    const url = new URL(c.req.url);
    const { authorizationUrl, oauthCookie } = await service.begin(url.origin);

    setCookie(c, AUTH_OAUTH_COOKIE, oauthCookie, {
      path: AUTH_OAUTH_COOKIE_PATH,
      httpOnly: true,
      sameSite: "Lax",
      maxAge: AUTH_OAUTH_COOKIE_MAX_AGE_SECONDS,
      secure: url.protocol === "https:",
    });

    return apiResponse(c, StatusCodes.OK, "Google authorization URL", {
      authorizationUrl,
    });
  }

  private async handleGoogleCallback(c: Context<AppEnv>): Promise<Response> {
    const service = this.createService(c.get("config"));
    deleteCookie(c, AUTH_OAUTH_COOKIE, { path: AUTH_OAUTH_COOKIE_PATH });

    const parsed = authCallbackQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path,
          code: issue.code,
          message: issue.message,
        })),
      });
    }

    const { code, state, error } = parsed.data;
    if (error !== undefined) {
      return this.authErrorResponse(c, "oauth_denied");
    }

    if (!code || !state) {
      return this.authErrorResponse(c, "invalid_callback");
    }

    const url = new URL(c.req.url);
    const codeFingerprint = (await AuthHelper.sha256Hex(code)).slice(0, 12);
    console.log("[oauth-callback]", {
      codeFingerprint,
      codeLength: code.length,
      redirectUri: `${url.origin}/auth/google/callback`,
    });

    try {
      const result = await service.complete({
        code,
        state,
        oauthCookie: getCookie(c, AUTH_OAUTH_COOKIE),
        origin: url.origin,
      });

      setCookie(c, AUTH_SESSION_COOKIE, result.sessionToken, {
        path: AUTH_SESSION_COOKIE_PATH,
        httpOnly: true,
        sameSite: "Lax",
        maxAge: AUTH_SESSION_COOKIE_MAX_AGE_SECONDS,
        secure: url.protocol === "https:",
      });
      c.header("Cache-Control", "no-store");

      return apiResponse(c, StatusCodes.OK, "Authenticated", {
        token: result.sessionToken,
        tokenType: "Bearer",
        expiresIn: AUTH_SESSION_TTL_SECONDS,
        user: result.user,
      });
    } catch (err) {
      if (err instanceof AuthFlowError) {
        return this.authErrorResponse(c, err.code);
      }
      throw err;
    }
  }

  private async handleMe(c: Context<AppEnv>): Promise<Response> {
    const service = this.createService(c.get("config"));
    c.header("Cache-Control", "no-store");
    const bearerToken = readBearerToken(
      c.req.header("Authorization"),
    );
    const cookieToken = getCookie(c, AUTH_SESSION_COOKIE);
    const user = await service.resolve(bearerToken ?? cookieToken);

    if (!user) {
      if (bearerToken === undefined && cookieToken !== undefined) {
        deleteCookie(c, AUTH_SESSION_COOKIE, {
          path: AUTH_SESSION_COOKIE_PATH,
        });
      }
      return apiResponse(
        c,
        StatusCodes.UNAUTHORIZED,
        "Authentication required",
        null,
      );
    }

    return apiResponse(c, StatusCodes.OK, "Current user", { user });
  }

  private async handleLogout(c: Context<AppEnv>): Promise<Response> {
    const service = this.createService(c.get("config"));
    const bearerToken = readBearerToken(
      c.req.header("Authorization"),
    );
    const cookieToken = getCookie(c, AUTH_SESSION_COOKIE);
    const tokens = new Set<string>();
    if (bearerToken !== undefined) {
      tokens.add(bearerToken);
    }
    if (cookieToken !== undefined) {
      tokens.add(cookieToken);
    }

    await Promise.all([...tokens].map((token) => service.logout(token)));
    deleteCookie(c, AUTH_SESSION_COOKIE, { path: AUTH_SESSION_COOKIE_PATH });

    return apiResponse(c, StatusCodes.OK, "Logged out", null);
  }

  private authErrorResponse(c: Context<AppEnv>, code: AuthErrorCode): Response {
    const data = { reason: code };

    switch (code) {
      case "oauth_denied":
        return apiResponse(
          c,
          StatusCodes.FORBIDDEN,
          "Google authorization was denied",
          data,
        );
      case "invalid_callback":
        return apiResponse(
          c,
          StatusCodes.BAD_REQUEST,
          "Invalid OAuth callback",
          data,
        );
      case "state_mismatch":
        return apiResponse(
          c,
          StatusCodes.BAD_REQUEST,
          "OAuth state mismatch",
          data,
        );
      case "token_exchange_failed":
        return apiResponse(
          c,
          StatusCodes.BAD_GATEWAY,
          "Google token exchange failed",
          data,
        );
      case "userinfo_failed":
        return apiResponse(
          c,
          StatusCodes.BAD_GATEWAY,
          "Google user info request failed",
          data,
        );
      case "email_unverified":
        return apiResponse(
          c,
          StatusCodes.FORBIDDEN,
          "Google email is not verified",
          data,
        );
      case "account_disabled":
        return apiResponse(
          c,
          StatusCodes.FORBIDDEN,
          "Account is disabled",
          data,
        );
      case "account_conflict":
        return apiResponse(
          c,
          StatusCodes.CONFLICT,
          "Account email is already linked",
          data,
        );
    }

    throw new Error(`Unhandled auth error: ${code satisfies never}`);
  }
}
