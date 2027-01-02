import type { gmailCredentials } from "../../../../../database/schema/gmail-credentials.schema";
import type { rawEvents } from "../../../../../database/schema/raw-events.schema";
import type { transactions } from "../../../../../database/schema/transactions.schema";
import { EncryptionError } from "../../../../libs/encryption.lib";
import type { GmailAccountStatus } from "../../gmail.dto";
import { GmailError } from "../../gmail-error";
import type { EmailParserPlugin } from "../email-parser-plugin";
import { ImapError, type ImapCursor } from "./imap-client.service";

export type GmailCredentialRow = typeof gmailCredentials.$inferSelect;
export type RawEventRow = typeof rawEvents.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;

export type StoredRawEvent = {
  readonly id: string;
};

export type IngestOutcome = {
  readonly counted: boolean;
  readonly advancing: boolean;
};

export type AccountFetchResult = {
  readonly messages: number;
  readonly failed: boolean;
};

export type GmailAccountCounts = {
  readonly activeImportedTransactionCount: number;
  readonly failedMessageCount: number;
};

export const EMPTY_ACCOUNT_COUNTS: GmailAccountCounts = {
  activeImportedTransactionCount: 0,
  failedMessageCount: 0,
};

export interface GmailAccount {
  readonly id: string;
  readonly gmailAddress: string;
  readonly status: GmailAccountStatus;
  readonly lastAttemptAt: string | null;
  readonly lastSuccessfulSyncAt: string | null;
  readonly activeImportedTransactionCount: number;
  readonly failedMessageCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface GmailFetchSummary {
  readonly accounts: number;
  readonly messages: number;
  readonly failed: number;
  readonly lockSkipped: boolean;
}

export type InsertRawEventParams = {
  readonly userId: string;
  readonly source: string;
  readonly externalId: string;
  readonly rawEmail: string;
  readonly receivedAt: string;
  readonly plugin: EmailParserPlugin;
  readonly parserVersion: string | null;
  readonly errorReason: string | null;
};

export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const { message, cause } = error as {
    message?: unknown;
    cause?: unknown;
  };
  if (typeof message === "string" && /unique constraint failed/i.test(message)) {
    return true;
  }

  return cause !== error && isUniqueViolation(cause);
}

export function gmailSource(email: string): string {
  return `gmail:${email.toLowerCase()}`;
}

export function parseCursor(text: string | null): ImapCursor | null {
  if (text === null) {
    return null;
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof value !== "object" || value === null) {
    return null;
  }

  const { uidValidity, lastUid } = value as {
    uidValidity?: unknown;
    lastUid?: unknown;
  };
  if (
    typeof uidValidity !== "number" ||
    typeof lastUid !== "number" ||
    !Number.isSafeInteger(uidValidity) ||
    !Number.isSafeInteger(lastUid) ||
    uidValidity < 0 ||
    lastUid < 0
  ) {
    return null;
  }

  return { uidValidity, lastUid };
}

export function throwImapError(error: unknown): never {
  if (error instanceof ImapError) {
    if (error.code === "authentication_failed") {
      throw new GmailError("gmail_authentication_failed");
    }
    throw new GmailError("gmail_imap_failed");
  }
  throw error;
}

export function throwEncryptionError(error: unknown): never {
  if (error instanceof EncryptionError) {
    if (error.code === "invalid_key") {
      throw new GmailError("gmail_encryption_not_configured");
    }
    throw new GmailError("gmail_credential_invalid");
  }
  throw error;
}

