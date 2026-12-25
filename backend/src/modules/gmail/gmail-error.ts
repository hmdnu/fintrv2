export type GmailErrorCode =
  | "invalid_gmail_oauth_state"
  | "gmail_refresh_token_missing"
  | "gmail_account_not_found"
  | "gmail_account_already_linked"
  | "gmail_oauth_not_configured"
  | "gmail_credential_invalid"
  | "gmail_oauth_failed"
  | "gmail_revocation_failed";

export class GmailError extends Error {
  readonly name = "GmailError";

  constructor(readonly code: GmailErrorCode) {
    super(code);
  }
}
