import type { PublicUser } from "../libs/auth.lib";

export interface AppEnv {
  Bindings: {
    DB: D1Database;
    ASSETS: Fetcher;
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    GOOGLE_REDIRECT_URI: string;
    FRONTEND_ORIGIN?: string;
    GMAIL_TOKEN_ENCRYPTION_KEY: string;
  };
  Variables: {
    requestId: string;
    user: PublicUser;
  };
}

export type AuthBindings = AppEnv["Bindings"];
