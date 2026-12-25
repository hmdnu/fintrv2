import type { PublicUser } from "./auth.lib";

export interface AppEnv {
  Bindings: {
    DB: D1Database;
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    GOOGLE_REDIRECT_URI: string;
  };
  Variables: {
    user: PublicUser;
  };
}

export type AuthBindings = AppEnv["Bindings"];
