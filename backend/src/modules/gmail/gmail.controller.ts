import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { apiResponse } from "../../libs/response.lib";
import { logRequestError } from "../../libs/request-log.lib";
import { GmailError } from "./gmail-error";
import type { GmailErrorCode } from "./gmail-error";
import {
  gmailAccountParamsSchema,
  gmailCredentialsSchema,
} from "./gmail.dto";
import type { GmailService } from "./engine/gmail.service";

const ERROR_RESPONSES: Record<
  GmailErrorCode,
  { status: ContentfulStatusCode; message: string }
> = {
  gmail_account_not_found: {
    status: StatusCodes.NOT_FOUND,
    message: "Gmail account not found",
  },
  gmail_account_already_linked: {
    status: StatusCodes.CONFLICT,
    message: "Gmail account is already linked",
  },
  gmail_authentication_failed: {
    status: StatusCodes.UNAUTHORIZED,
    message: "Gmail IMAP authentication failed",
  },
  gmail_imap_failed: {
    status: StatusCodes.BAD_GATEWAY,
    message: "Gmail IMAP connection failed",
  },
  gmail_credential_invalid: {
    status: StatusCodes.INTERNAL_SERVER_ERROR,
    message: "Gmail credential decryption failed",
  },
  gmail_encryption_not_configured: {
    status: StatusCodes.INTERNAL_SERVER_ERROR,
    message: "Gmail credential encryption is not configured",
  },
};

export class GmailController {
  constructor(private readonly service: GmailService) {}

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (!(error instanceof GmailError)) {
      throw error;
    }
    logRequestError(c, error);
    const response = ERROR_RESPONSES[error.code];
    return apiResponse(c, response.status, response.message, {
      reason: error.code,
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
    const body = await c.req.json().catch(() => undefined);
    const parsed = gmailCredentialsSchema.safeParse(body);
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const account = await this.service.connect(
        c.env,
        c.get("user").id,
        parsed.data,
      );
      return apiResponse(c, StatusCodes.CREATED, "Gmail account connected", {
        account,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async reconnect(c: Context<AppEnv>): Promise<Response> {
    const params = gmailAccountParamsSchema.safeParse(c.req.param());
    if (!params.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: params.error.issues,
      });
    }
    const body = await c.req.json().catch(() => undefined);
    const parsed = gmailCredentialsSchema.safeParse(body);
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const account = await this.service.reconnect(
        c.env,
        c.get("user").id,
        params.data.id,
        parsed.data,
      );
      return apiResponse(c, StatusCodes.OK, "Gmail account reconnected", {
        account,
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
}
