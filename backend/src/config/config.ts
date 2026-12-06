export interface Bindings {
  readonly DB: D1Database;
  readonly GOOGLE_CLIENT_ID: string;
  readonly GOOGLE_CLIENT_SECRET: string;
  readonly WEB_APP_URL: string;
}

export interface AppConfig {
  readonly db: D1Database;
  readonly webAppUrl: string;
  readonly google: {
    readonly clientId: string;
    readonly clientSecret: string;
  };
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const REQUIRED_STRING_KEYS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "WEB_APP_URL",
] as const;

export function loadConfig(env: Bindings): AppConfig {
  const missing: string[] = [];

  if (!env.DB) {
    missing.push("DB");
  }

  for (const key of REQUIRED_STRING_KEYS) {
    const value = env[key];
    if (typeof value !== "string" || value.trim() === "") {
      missing.push(key);
    }
  }

  if (missing.length > 0) {
    throw new ConfigError(`Missing required configuration: ${missing.join(", ")}`);
  }

  const webAppUrl = parseWebAppUrl(env.WEB_APP_URL);

  return {
    db: env.DB,
    webAppUrl: webAppUrl.origin,
    google: {
      clientId: env.GOOGLE_CLIENT_ID.trim(),
      clientSecret: env.GOOGLE_CLIENT_SECRET.trim(),
    },
  };
}

function parseWebAppUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError("WEB_APP_URL must be an absolute URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError("WEB_APP_URL must use http or https");
  }

  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new ConfigError("WEB_APP_URL must be an origin without path, query, or hash");
  }

  return url;
}
