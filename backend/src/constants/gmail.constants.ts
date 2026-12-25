import {
  GOOGLE_ENDPOINTS,
  type GoogleEndpoints,
} from "./auth.constants";

export const GMAIL_OAUTH_BROWSER_COOKIE_NAME = "fintr_gmail_oauth_browser";
export const GMAIL_OAUTH_COOKIE_PATH = "/gmail";
export const GMAIL_SCOPE =
  "openid email https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_SOURCE_PREFIX = "gmail:";

export interface GmailEndpoints extends GoogleEndpoints {
  revocationEndpoint: string;
  gmailProfileEndpoint: string;
}

export const GMAIL_ENDPOINTS: GmailEndpoints = {
  ...GOOGLE_ENDPOINTS,
  revocationEndpoint: "https://oauth2.googleapis.com/revoke",
  gmailProfileEndpoint: "https://gmail.googleapis.com/gmail/v1/users/me/profile",
};
