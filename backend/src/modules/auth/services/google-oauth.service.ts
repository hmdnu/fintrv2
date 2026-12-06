import {
  GOOGLE_AUTHORIZATION_URL,
  GOOGLE_OAUTH_PROMPT,
  GOOGLE_OAUTH_SCOPE,
  GOOGLE_OAUTH_TOKEN_CONTENT_TYPE,
  GOOGLE_TOKEN_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
} from "../../../constants/auth.constants";
import { AuthHelper } from "../auth.helper";
import type { JsonObject } from "../auth.helper";
import { AuthFlowError } from "../auth.types";
import type {
  GoogleIdentity,
  GoogleOAuthClient,
  GoogleTokenExchangeRequest,
  OAuthStart,
} from "../auth.types";

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface GoogleOAuthConfig {
  readonly clientId: string;
  readonly clientSecret: string;
}

export class GoogleOAuthService implements GoogleOAuthClient {
  constructor(
    private readonly config: GoogleOAuthConfig,
    private readonly fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
  ) {}

  async start(origin: string): Promise<OAuthStart> {
    const state = AuthHelper.randomToken();
    const codeVerifier = AuthHelper.randomToken();
    const codeChallenge = await AuthHelper.sha256Base64Url(codeVerifier);

    const authorizationUrl = new URL(GOOGLE_AUTHORIZATION_URL);
    authorizationUrl.searchParams.set("client_id", this.config.clientId);
    authorizationUrl.searchParams.set("redirect_uri", `${origin}/auth/google/callback`);
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPE);
    authorizationUrl.searchParams.set("state", state);
    authorizationUrl.searchParams.set("code_challenge", codeChallenge);
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
    authorizationUrl.searchParams.set("prompt", GOOGLE_OAUTH_PROMPT);

    return {
      authorizationUrl: authorizationUrl.toString(),
      oauthCookie: `${state}.${codeVerifier}`,
    };
  }

  async exchangeCode(request: GoogleTokenExchangeRequest): Promise<GoogleIdentity> {
    const accessToken = await this.requestAccessToken(request);
    const userInfo = await this.requestUserInfo(accessToken);
    return AuthHelper.mapIdentity(userInfo);
  }

  private async requestAccessToken(request: GoogleTokenExchangeRequest): Promise<string> {
    const form = new URLSearchParams({
      code: request.code,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      redirect_uri: request.redirectUri,
      grant_type: "authorization_code",
      code_verifier: request.codeVerifier,
    });

    const response = await this.send(
      GOOGLE_TOKEN_ENDPOINT,
      {
        method: "POST",
        headers: { "content-type": GOOGLE_OAUTH_TOKEN_CONTENT_TYPE },
        body: form.toString(),
      },
      "token_exchange_failed",
    );

    const payload = await AuthHelper.readJsonObject(response);
    if (!response.ok) {
      console.error("Google token exchange failed", {
        status: response.status,
        error: typeof payload?.error === "string" ? payload.error : undefined,
        errorDescription:
          typeof payload?.error_description === "string"
            ? payload.error_description
            : undefined,
        redirectUri: request.redirectUri,
        codeVerifierLength: request.codeVerifier.length,
      });
      throw new AuthFlowError("token_exchange_failed");
    }

    const accessToken = payload?.access_token;
    if (typeof accessToken !== "string" || accessToken.length === 0) {
      throw new AuthFlowError("token_exchange_failed");
    }

    return accessToken;
  }

  private async requestUserInfo(accessToken: string): Promise<JsonObject> {
    const response = await this.send(
      GOOGLE_USERINFO_ENDPOINT,
      { headers: { authorization: `Bearer ${accessToken}` } },
      "userinfo_failed",
    );

    if (!response.ok) {
      throw new AuthFlowError("userinfo_failed");
    }

    const payload = await AuthHelper.readJsonObject(response);
    if (payload === null) {
      throw new AuthFlowError("userinfo_failed");
    }

    return payload;
  }

  private async send(
    url: string,
    init: RequestInit,
    errorCode: "token_exchange_failed" | "userinfo_failed",
  ): Promise<Response> {
    try {
      const fetchImpl = this.fetchImpl;
      return await fetchImpl(url, init);
    } catch (cause) {
      console.error("[google-fetch-error]", {
        errorCode,
        name: cause instanceof Error ? cause.name : typeof cause,
        message: cause instanceof Error ? cause.message : String(cause),
      });
      throw new AuthFlowError(errorCode);
    }
  }
}
