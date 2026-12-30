export interface GoogleEndpoints {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  issuer: string;
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
  issuer: "https://accounts.google.com",
};

export const SESSION_COOKIE_NAME = "kas_session";
export const OAUTH_BROWSER_COOKIE_NAME = "kas_oauth_browser";
export const SESSION_TTL_SECONDS = 3600;
export const SESSION_TTL_MS = 3_600_000;
export const SESSION_RENEWAL_WINDOW_MS = 15 * 60 * 1000;
export const STAY_LOGGED_IN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const STAY_LOGGED_IN_TTL_MS = STAY_LOGGED_IN_TTL_SECONDS * 1000;
export const STAY_LOGGED_IN_RENEWAL_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const OAUTH_FLOW_TTL_MS = 600_000;
export const OAUTH_BROWSER_TTL_SECONDS = 600;
