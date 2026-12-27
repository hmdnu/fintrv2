import type { ContentfulStatusCode } from "hono/utils/http-status";

export type PublicUser = {
  id: string;
  email: string;
  timezone: string;
};

export type GoogleProfile = {
  sub: string;
  email: string;
};

export class AuthError extends Error {
  readonly name = "AuthError";

  constructor(readonly status: ContentfulStatusCode, message: string) {
    super(message);
  }
}

export function base64UrlEncode(data: Uint8Array): string {
  return btoa(String.fromCharCode(...data))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function randomBase64Url(byteLength = 32): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
