export const AUTH_OAUTH_COOKIE = "fin_oauth";
export const AUTH_OAUTH_COOKIE_PATH = "/auth";
export const AUTH_OAUTH_COOKIE_MAX_AGE_SECONDS = 600;

export const AUTH_SESSION_COOKIE = "fin_session";
export const AUTH_SESSION_COOKIE_PATH = "/";
export const AUTH_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const AUTH_SESSION_COOKIE_MAX_AGE_SECONDS = AUTH_SESSION_TTL_SECONDS;

export const AUTH_RANDOM_BYTES = 32;

export const GOOGLE_AUTHORIZATION_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
export const GOOGLE_OAUTH_SCOPE = "openid email profile";
export const GOOGLE_OAUTH_PROMPT = "select_account";
export const GOOGLE_OAUTH_TOKEN_CONTENT_TYPE = "application/x-www-form-urlencoded";
