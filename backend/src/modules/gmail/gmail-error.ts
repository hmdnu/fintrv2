export type GmailErrorCode =
  | "gmail_account_not_found"
  | "gmail_account_already_linked"
  | "gmail_authentication_failed"
  | "gmail_imap_failed"
  | "gmail_credential_invalid"
  | "gmail_encryption_not_configured";

export class GmailError extends Error {
  readonly name = "GmailError";

  constructor(readonly code: GmailErrorCode) {
    super(code);
  }
}
