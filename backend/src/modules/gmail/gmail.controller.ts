import { getCookie, setCookie } from "hono/cookie";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { StatusCodes } from "http-status-codes";
import { OAUTH_BROWSER_TTL_SECONDS } from "../../constants/auth.constants";
import {
  GMAIL_OAUTH_BROWSER_COOKIE_NAME,
  GMAIL_OAUTH_COOKIE_PATH,
} from "../../constants/gmail.constants";
import type { AppEnv } from "../../libs/app-env";
import { apiResponse } from "../../libs/response.lib";
import { callbackQuerySchema } from "../auth/auth.dto";
import { GmailError } from "./gmail-error";
import type { GmailErrorCode } from "./gmail-error";
import { gmailAccountParamsSchema } from "./gmail.dto";
import type { GmailService } from "./gmail.service";

const ERROR_RESPONSES: Record<
  GmailErrorCode,
  { status: ContentfulStatusCode; message: string }
> = {
  invalid_gmail_oauth_state: {
    status: StatusCodes.BAD_REQUEST,
    message: "Invalid OAuth state",
  },
  gmail_refresh_token_missing: {
    status: StatusCodes.BAD_REQUEST,
    message: "Google did not return a refresh token",
  },
  gmail_account_not_found: {
    status: StatusCodes.NOT_FOUND,
    message: "Gmail account not found",
  },
  gmail_account_already_linked: {
    status: StatusCodes.CONFLICT,
    message: "Gmail account is already linked",
  },
  gmail_oauth_not_configured: {
    status: StatusCodes.INTERNAL_SERVER_ERROR,
    message: "Gmail OAuth is not configured",
  },
  gmail_credential_invalid: {
    status: StatusCodes.INTERNAL_SERVER_ERROR,
    message: "Gmail credential decryption failed",
  },
  gmail_oauth_failed: {
    status: StatusCodes.BAD_GATEWAY,
    message: "Google authentication failed",
  },
  gmail_revocation_failed: {
    status: StatusCodes.BAD_GATEWAY,
    message: "Google token revocation failed",
  },
};

export class GmailController {
  constructor(private readonly service: GmailService) {}

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (!(error instanceof GmailError)) {
      throw error;
    }
    const response = ERROR_RESPONSES[error.code];
    return apiResponse(c, response.status, response.message, {
      reason: error.code,
    });
  }

  private setBrowserCookie(
    c: Context<AppEnv>,
    value: string,
    maxAge: number,
  ): void {
    setCookie(c, GMAIL_OAUTH_BROWSER_COOKIE_NAME, value, {
      httpOnly: true,
      sameSite: "Lax",
      secure: new URL(c.req.url).protocol === "https:",
      path: GMAIL_OAUTH_COOKIE_PATH,
      maxAge,
    });
  }

  async list(c: Context<AppEnv>): Promise<Response> {
    try {
      const accounts = await this.service.list(c.env, c.get("user").id);
      return apiResponse(c, StatusCodes.OK, "Gmail accounts", { accounts });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async connect(c: Context<AppEnv>): Promise<Response> {
    try {
      const { authorizationUrl, browserToken } =
        await this.service.beginConnect(c.env, c.get("user").id);
      this.setBrowserCookie(c, browserToken, OAUTH_BROWSER_TTL_SECONDS);
      return apiResponse(c, StatusCodes.OK, "Google authorization URL", {
        authorizationUrl,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async reconnect(c: Context<AppEnv>): Promise<Response> {
    const parsed = gmailAccountParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const { authorizationUrl, browserToken } =
        await this.service.beginReconnect(
          c.env,
          c.get("user").id,
          parsed.data.id,
        );
      this.setBrowserCookie(c, browserToken, OAUTH_BROWSER_TTL_SECONDS);
      return apiResponse(c, StatusCodes.OK, "Google authorization URL", {
        authorizationUrl,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async findOne(c: Context<AppEnv>): Promise<Response> {
    const parsed = gmailAccountParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const account = await this.service.findOne(
        c.env,
        c.get("user").id,
        parsed.data.id,
      );
      if (!account) {
        throw new GmailError("gmail_account_not_found");
      }
      return apiResponse(c, StatusCodes.OK, "Gmail account", { account });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async remove(c: Context<AppEnv>): Promise<Response> {
    const parsed = gmailAccountParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      await this.service.disconnect(
        c.env,
        c.get("user").id,
        parsed.data.id,
      );
      return apiResponse(
        c,
        StatusCodes.OK,
        "Gmail account disconnected",
        null,
      );
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async callback(c: Context<AppEnv>): Promise<Response> {
    let status: ContentfulStatusCode = StatusCodes.INTERNAL_SERVER_ERROR;
    let message = "Internal Server Error";
    let data: unknown = null;

    try {
      const parsed = callbackQuerySchema.safeParse(c.req.query());
      if (!parsed.success) {
        status = StatusCodes.BAD_REQUEST;
        message = "Invalid OAuth callback";
        data = { issues: parsed.error.issues };
      } else {
        const result = await this.service.completeOAuth(c.env, {
          code: parsed.data.code,
          state: parsed.data.state,
          browserToken: getCookie(c, GMAIL_OAUTH_BROWSER_COOKIE_NAME),
        });
        status = result.created ? StatusCodes.CREATED : StatusCodes.OK;
        message = result.created
          ? "Gmail account connected"
          : "Gmail account reconnected";
        data = { account: result.account };
      }
    } catch (error) {
      if (!(error instanceof GmailError)) {
        throw error;
      }
      const response = ERROR_RESPONSES[error.code];
      status = response.status;
      message = response.message;
      data = { reason: error.code };
    } finally {
      this.setBrowserCookie(c, "", 0);
    }

    return apiResponse(c, status, message, data);
  }
}
