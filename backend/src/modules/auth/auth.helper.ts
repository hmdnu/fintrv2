import { AUTH_RANDOM_BYTES } from "../../constants/auth.constants";
import { AuthFlowError } from "./auth.types";
import type { AuthenticatedUser, GoogleIdentity } from "./auth.types";
import type { UserRow } from "./services/user.service";

export type JsonObject = Record<string, unknown>;

export class AuthHelper {
  private constructor() {}

  static readCodeVerifier(
    oauthCookie: string | undefined,
    expectedState: string,
  ): string {
    if (!oauthCookie) {
      throw new AuthFlowError("state_mismatch");
    }

    const separator = oauthCookie.indexOf(".");
    if (separator <= 0 || separator === oauthCookie.length - 1) {
      throw new AuthFlowError("state_mismatch");
    }

    const state = oauthCookie.slice(0, separator);
    if (state !== expectedState) {
      throw new AuthFlowError("state_mismatch");
    }

    return oauthCookie.slice(separator + 1);
  }

  static readBearerToken(header: string | undefined): string | undefined {
    if (!header) {
      return undefined;
    }

    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    return match?.[1];
  }

  static toAuthenticatedUser(user: UserRow): AuthenticatedUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      pictureUrl: user.pictureUrl,
    };
  }

  static async readJsonObject(response: Response): Promise<JsonObject | null> {
    try {
      const body: unknown = await response.json();
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return null;
      }
      return body as JsonObject;
    } catch {
      return null;
    }
  }

  static mapIdentity(payload: JsonObject): GoogleIdentity {
    const { sub, email, email_verified: emailVerified, name, picture } = payload;

    if (
      typeof sub !== "string" ||
      typeof email !== "string" ||
      typeof emailVerified !== "boolean"
    ) {
      throw new AuthFlowError("userinfo_failed");
    }

    return {
      sub,
      email,
      emailVerified,
      ...(typeof name === "string" ? { name } : {}),
      ...(typeof picture === "string" ? { picture } : {}),
    };
  }

  static randomToken(): string {
    const bytes = new Uint8Array(AUTH_RANDOM_BYTES);
    crypto.getRandomValues(bytes);
    return AuthHelper.base64UrlEncode(bytes);
  }

  static async sha256Base64Url(value: string): Promise<string> {
    return AuthHelper.base64UrlEncode(await AuthHelper.sha256(value));
  }

  static async sha256Hex(value: string): Promise<string> {
    const digest = await AuthHelper.sha256(value);

    let hex = "";
    for (const byte of digest) {
      hex += byte.toString(16).padStart(2, "0");
    }

    return hex;
  }

  private static base64UrlEncode(bytes: Uint8Array): string {
    let binary = "";
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }

    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  private static async sha256(value: string): Promise<Uint8Array> {
    return new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    );
  }
}
