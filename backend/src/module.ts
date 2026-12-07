import type { Hono } from "hono";
import type { AppConfig, Bindings } from "./config";

export interface AppEnv {
  Bindings: Bindings;
  Variables: {
    config: AppConfig;
    userId: string;
  };
}

export interface FeatureModule<E extends AppEnv = AppEnv> {
  readonly name: string;
  register(app: Hono<E>): void;
}
