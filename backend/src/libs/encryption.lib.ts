import { base64UrlEncode } from "./auth.lib";

export type EncryptionErrorCode =
  | "invalid_key"
  | "invalid_payload"
  | "decryption_failed";

export class EncryptionError extends Error {
  readonly name = "EncryptionError";

  constructor(readonly code: EncryptionErrorCode) {
    super(code);
  }
}

function decodeKey(keyBase64: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(keyBase64)) {
    throw new EncryptionError("invalid_key");
  }

  try {
    const binary = atob(keyBase64);
    const bytes = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0),
    );
    if (
      bytes.length !== 32 ||
      btoa(String.fromCharCode(...bytes)) !== keyBase64
    ) {
      throw new EncryptionError("invalid_key");
    }
    return bytes;
  } catch (error) {
    if (error instanceof EncryptionError) {
      throw error;
    }
    throw new EncryptionError("invalid_key");
  }
}

function decodeBase64Url(
  value: string,
  code: "invalid_payload",
): Uint8Array {
  if (
    value.length === 0 ||
    !/^[A-Za-z0-9_-]+$/.test(value) ||
    value.length % 4 === 1
  ) {
    throw new EncryptionError(code);
  }

  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0),
    );
    if (base64UrlEncode(bytes) !== value) {
      throw new EncryptionError(code);
    }
    return bytes;
  } catch (error) {
    if (error instanceof EncryptionError) {
      throw error;
    }
    throw new EncryptionError(code);
  }
}

export async function encryptSecret(
  value: string,
  keyBase64: string,
  associatedData: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    decodeKey(keyBase64),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(associatedData),
      tagLength: 128,
    },
    key,
    new TextEncoder().encode(value),
  );

  return `v1.${base64UrlEncode(iv)}.${base64UrlEncode(new Uint8Array(encrypted))}`;
}

export async function decryptSecret(
  payload: string,
  keyBase64: string,
  associatedData: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    decodeKey(keyBase64),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const parts = payload.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new EncryptionError("invalid_payload");
  }

  const iv = decodeBase64Url(parts[1], "invalid_payload");
  const encrypted = decodeBase64Url(parts[2], "invalid_payload");
  if (iv.length !== 12 || encrypted.length < 16) {
    throw new EncryptionError("invalid_payload");
  }

  try {
    const decrypted = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(associatedData),
        tagLength: 128,
      },
      key,
      encrypted,
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(decrypted);
  } catch {
    throw new EncryptionError("decryption_failed");
  }
}
