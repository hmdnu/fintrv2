import { describe, expect, it } from "vitest";
import { AuthFlowError } from "../src/modules/auth/auth.types";
import type { AuthErrorCode } from "../src/modules/auth/auth.types";
import { GoogleOAuthService } from "../src/modules/auth/services/google-oauth.service";
import type { FetchLike } from "../src/modules/auth/services/google-oauth.service";
import type { GoogleTokenExchangeRequest } from "../src/modules/auth/auth.types";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
const CONFIG = {
  clientId: "test-client-id",
  clientSecret: "test-client-secret",
};

const EXCHANGE_REQUEST: GoogleTokenExchangeRequest = {
  code: "test-code",
  redirectUri: "http://localhost/auth/google/callback",
  codeVerifier: "test-verifier",
};

interface FetchCall {
  readonly input: RequestInfo | URL;
  readonly init: RequestInit | undefined;
}

function recordingFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Response | Promise<Response>,
): { calls: FetchCall[]; fetchImpl: FetchLike } {
  const calls: FetchCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({ input, init });
    return handler(input, init);
  };
  return { calls, fetchImpl };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function expectFlowError(
  promise: Promise<unknown>,
  code: AuthErrorCode,
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AuthFlowError);
    expect((error as AuthFlowError).code).toBe(code);
    return;
  }
  throw new Error(`Expected AuthFlowError with code ${code}`);
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("GoogleOAuthService.start", () => {
  it("builds the authorization URL and PKCE cookie", async () => {
    const service = new GoogleOAuthService(CONFIG);

    const start = await service.start("http://localhost");
    const url = new URL(start.authorizationUrl);

    expect(`${url.origin}${url.pathname}`).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(url.searchParams.get("client_id")).toBe("test-client-id");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://localhost/auth/google/callback",
    );
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");

    const state = url.searchParams.get("state");
    const challenge = url.searchParams.get("code_challenge");
    expect(state).toBeTruthy();
    expect(challenge).toBeTruthy();

    const separator = start.oauthCookie.indexOf(".");
    expect(separator).toBeGreaterThan(0);
    const cookieState = start.oauthCookie.slice(0, separator);
    const verifier = start.oauthCookie.slice(separator + 1);
    expect(cookieState).toBe(state);
    expect(verifier).toBeTruthy();

    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    );
    expect(challenge).toBe(base64Url(digest));
  });
});

describe("GoogleOAuthService.exchangeCode", () => {
  it("binds the platform fetch to globalThis", async () => {
    const originalFetch = globalThis.fetch;
    const calls: string[] = [];

    globalThis.fetch = function (this: unknown, input: RequestInfo | URL) {
      if (this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }

      const url = String(input);
      calls.push(url);

      if (url === TOKEN_ENDPOINT) {
        return Promise.resolve(jsonResponse({ access_token: "access-token" }));
      }

      return Promise.resolve(
        jsonResponse({
          sub: "google-sub-1",
          email: "user@example.com",
          email_verified: true,
        }),
      );
    } as typeof fetch;

    try {
      const identity = await new GoogleOAuthService(CONFIG).exchangeCode(
        EXCHANGE_REQUEST,
      );

      expect(identity.email).toBe("user@example.com");
      expect(calls).toEqual([TOKEN_ENDPOINT, USERINFO_ENDPOINT]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("exchanges the code and reads the identity from userinfo", async () => {
    const { calls, fetchImpl } = recordingFetch((input) => {
      const url = String(input);
      if (url === TOKEN_ENDPOINT) {
        return jsonResponse({ access_token: "access-token" });
      }
      if (url === USERINFO_ENDPOINT) {
        return jsonResponse({
          sub: "google-sub-1",
          email: "user@example.com",
          email_verified: true,
          name: "Test User",
          picture: "https://example.com/p.png",
        });
      }
      throw new Error(`Unexpected request to ${url}`);
    });

    const identity = await new GoogleOAuthService(
      CONFIG,
      fetchImpl,
    ).exchangeCode(EXCHANGE_REQUEST);

    expect(identity).toEqual({
      sub: "google-sub-1",
      email: "user@example.com",
      emailVerified: true,
      name: "Test User",
      picture: "https://example.com/p.png",
    });

    expect(calls).toHaveLength(2);
    expect(String(calls[0]!.input)).toBe(TOKEN_ENDPOINT);
    expect(calls[0]!.init?.method).toBe("POST");
    const tokenHeaders = new Headers(calls[0]!.init?.headers);
    expect(tokenHeaders.get("content-type")).toBe(
      "application/x-www-form-urlencoded",
    );
    const form = new URLSearchParams(String(calls[0]!.init?.body));
    expect(form.get("code")).toBe("test-code");
    expect(form.get("client_id")).toBe("test-client-id");
    expect(form.get("client_secret")).toBe("test-client-secret");
    expect(form.get("redirect_uri")).toBe(
      "http://localhost/auth/google/callback",
    );
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code_verifier")).toBe("test-verifier");

    expect(String(calls[1]!.input)).toBe(USERINFO_ENDPOINT);
    expect(calls[1]!.init?.method ?? "GET").toBe("GET");
    const userinfoHeaders = new Headers(calls[1]!.init?.headers);
    expect(userinfoHeaders.get("authorization")).toBe("Bearer access-token");
  });

  it("maps a missing optional name and picture to undefined fields", async () => {
    const { fetchImpl } = recordingFetch((input) => {
      const url = String(input);
      if (url === TOKEN_ENDPOINT) {
        return jsonResponse({ access_token: "access-token" });
      }
      return jsonResponse({
        sub: "google-sub-1",
        email: "user@example.com",
        email_verified: true,
        name: 123,
      });
    });

    const identity = await new GoogleOAuthService(
      CONFIG,
      fetchImpl,
    ).exchangeCode(EXCHANGE_REQUEST);

    expect(identity).toEqual({
      sub: "google-sub-1",
      email: "user@example.com",
      emailVerified: true,
    });
    expect(identity).not.toHaveProperty("name");
    expect(identity).not.toHaveProperty("picture");
  });

  it("rejects a non-2xx token response without calling userinfo", async () => {
    const { calls, fetchImpl } = recordingFetch(() =>
      jsonResponse({ error: "invalid_grant" }, 400),
    );

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "token_exchange_failed",
    );
    expect(calls).toHaveLength(1);
  });

  it("rejects a token response without access_token", async () => {
    const { fetchImpl } = recordingFetch(() => jsonResponse({}));

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "token_exchange_failed",
    );
  });

  it("rejects unparseable token JSON", async () => {
    const { fetchImpl } = recordingFetch(
      () => new Response("not-json", { status: 200 }),
    );

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "token_exchange_failed",
    );
  });

  it("rejects a token network failure", async () => {
    const { fetchImpl } = recordingFetch(() => {
      throw new TypeError("network down");
    });

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "token_exchange_failed",
    );
  });

  it("rejects a non-2xx userinfo response", async () => {
    const { fetchImpl } = recordingFetch((input) =>
      String(input) === TOKEN_ENDPOINT
        ? jsonResponse({ access_token: "access-token" })
        : jsonResponse({ error: "unauthorized" }, 401),
    );

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "userinfo_failed",
    );
  });

  it("rejects unparseable userinfo JSON", async () => {
    const { fetchImpl } = recordingFetch((input) =>
      String(input) === TOKEN_ENDPOINT
        ? jsonResponse({ access_token: "access-token" })
        : new Response("not-json", { status: 200 }),
    );

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "userinfo_failed",
    );
  });

  it("rejects a userinfo body that is not an object", async () => {
    const { fetchImpl } = recordingFetch((input) =>
      String(input) === TOKEN_ENDPOINT
        ? jsonResponse({ access_token: "access-token" })
        : jsonResponse(["google-sub-1", "user@example.com"]),
    );

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "userinfo_failed",
    );
  });

  it("rejects userinfo without required string and boolean fields", async () => {
    const { fetchImpl } = recordingFetch((input) =>
      String(input) === TOKEN_ENDPOINT
        ? jsonResponse({ access_token: "access-token" })
        : jsonResponse({
            sub: "google-sub-1",
            email: "user@example.com",
            email_verified: "true",
          }),
    );

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "userinfo_failed",
    );
  });

  it("rejects a userinfo network failure", async () => {
    const { fetchImpl } = recordingFetch((input) => {
      if (String(input) === TOKEN_ENDPOINT) {
        return jsonResponse({ access_token: "access-token" });
      }
      throw new TypeError("network down");
    });

    await expectFlowError(
      new GoogleOAuthService(CONFIG, fetchImpl).exchangeCode(EXCHANGE_REQUEST),
      "userinfo_failed",
    );
  });
});
