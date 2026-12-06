export type AuthErrorCode =
  | "oauth_denied"
  | "invalid_callback"
  | "state_mismatch"
  | "token_exchange_failed"
  | "userinfo_failed"
  | "email_unverified"
  | "account_disabled"
  | "account_conflict";

export class AuthFlowError extends Error {
  constructor(readonly code: AuthErrorCode) {
    super(code);
    this.name = "AuthFlowError";
  }
}

export interface OAuthStart {
  readonly authorizationUrl: string;
  readonly oauthCookie: string;
}

export interface GoogleTokenExchangeRequest {
  readonly code: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
}

export interface GoogleIdentity {
  readonly sub: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name?: string;
  readonly picture?: string;
}

export interface GoogleOAuthClient {
  start(origin: string): Promise<OAuthStart>;
  exchangeCode(request: GoogleTokenExchangeRequest): Promise<GoogleIdentity>;
}

export interface AuthenticatedUser {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly pictureUrl: string | null;
}

export interface LoginResult {
  readonly user: AuthenticatedUser;
  readonly sessionToken: string;
}
