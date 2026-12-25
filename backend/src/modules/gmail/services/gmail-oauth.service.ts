import * as client from "openid-client";
import {
  OAUTH_FLOW_TTL_MS,
} from "../../../constants/auth.constants";
import {
  GMAIL_ENDPOINTS,
  GMAIL_SCOPE,
  type GmailEndpoints,
} from "../../../constants/gmail.constants";
import type { AuthBindings } from "../../../libs/app-env";
import { sha256Hex } from "../../../libs/auth.lib";
import { googleClaimsSchema } from "../../auth/auth.dto";
import { GmailError } from "../gmail-error";
import {
  gmailOAuthConfigSchema,
  gmailProfileSchema,
  type GmailOAuthConfig,
} from "../gmail.dto";

const LOOPBACK_HOSTS: Record<string, true> = {
  localhost: true,
  "127.0.0.1": true,
  "[::1]": true,
};

export class GmailOAuthService {
  constructor(private readonly endpoints: GmailEndpoints = GMAIL_ENDPOINTS) {}

  private getConfig(bindings: AuthBindings): GmailOAuthConfig {
    const parsed = gmailOAuthConfigSchema.safeParse(bindings);
    if (!parsed.success) {
      throw new GmailError("gmail_oauth_not_configured");
    }
    return parsed.data;
  }

  private createConfiguration(config: GmailOAuthConfig): client.Configuration {
    const configuration = new client.Configuration(
      {
        issuer: this.endpoints.issuer,
        authorization_endpoint: this.endpoints.authorizationEndpoint,
        token_endpoint: this.endpoints.tokenEndpoint,
        jwks_uri: this.endpoints.jwksUri,
        revocation_endpoint: this.endpoints.revocationEndpoint,
        code_challenge_methods_supported: ["S256"],
        id_token_signing_alg_values_supported: ["RS256"],
      },
      config.GMAIL_CLIENT_ID,
      {
        client_secret: config.GMAIL_CLIENT_SECRET,
        id_token_signed_response_alg: "RS256",
        token_endpoint_auth_method: "client_secret_post",
      },
      client.ClientSecretPost(config.GMAIL_CLIENT_SECRET),
    );
    client.enableNonRepudiationChecks(configuration);

    let urls: URL[];
    try {
      urls = [
        this.endpoints.authorizationEndpoint,
        this.endpoints.issuer,
        this.endpoints.tokenEndpoint,
        this.endpoints.jwksUri,
        this.endpoints.revocationEndpoint,
        this.endpoints.gmailProfileEndpoint,
      ].map((value) => new URL(value));
    } catch {
      throw new GmailError("gmail_oauth_not_configured");
    }

    const hasHttp = urls.some((url) => url.protocol === "http:");
    if (hasHttp) {
      const hasNonLoopbackHttp = urls.some(
        (url) =>
          url.protocol === "http:" && !LOOPBACK_HOSTS[url.hostname],
      );
      if (hasNonLoopbackHttp) {
        throw new GmailError("gmail_oauth_not_configured");
      }
      client.allowInsecureRequests(configuration);
    }

    return configuration;
  }

  async createAuthorizationRequest(bindings: AuthBindings) {
    const config = this.getConfig(bindings);
    const configuration = this.createConfiguration(config);
    const state = client.randomState();
    const nonce = client.randomNonce();
    const codeVerifier = client.randomPKCECodeVerifier();
    const codeChallenge =
      await client.calculatePKCECodeChallenge(codeVerifier);
    const url = client.buildAuthorizationUrl(configuration, {
      redirect_uri: config.GMAIL_REDIRECT_URI,
      scope: GMAIL_SCOPE,
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
    });

    return {
      authorizationUrl: url.toString(),
      stateHash: await sha256Hex(state),
      nonce,
      codeVerifier,
      expiresAt: Date.now() + OAUTH_FLOW_TTL_MS,
    };
  }

  async authenticateCallback(
    bindings: AuthBindings,
    input: {
      code: string;
      state: string;
      codeVerifier: string;
      expectedNonce: string;
    },
  ): Promise<{
    googleSub: string;
    gmailAddress: string;
    refreshToken: string;
  }> {
    const config = this.getConfig(bindings);

    try {
      const configuration = this.createConfiguration(config);
      const callbackUrl = new URL(config.GMAIL_REDIRECT_URI);
      callbackUrl.searchParams.set("code", input.code);
      callbackUrl.searchParams.set("state", input.state);
      const tokens = await client.authorizationCodeGrant(
        configuration,
        callbackUrl,
        {
          pkceCodeVerifier: input.codeVerifier,
          expectedState: input.state,
          expectedNonce: input.expectedNonce,
          idTokenExpected: true,
        },
      );
      const claimResult = googleClaimsSchema.safeParse(tokens.claims());
      if (!claimResult.success) {
        throw new GmailError("gmail_oauth_failed");
      }
      if (!tokens.refresh_token) {
        throw new GmailError("gmail_refresh_token_missing");
      }

      const profileResponse = await client.fetchProtectedResource(
        configuration,
        tokens.access_token,
        new URL(this.endpoints.gmailProfileEndpoint),
        "GET",
      );
      if (!profileResponse.ok) {
        throw new GmailError("gmail_oauth_failed");
      }
      const profileResult = gmailProfileSchema.safeParse(
        await profileResponse.json(),
      );
      if (!profileResult.success) {
        throw new GmailError("gmail_oauth_failed");
      }

      return {
        googleSub: claimResult.data.sub,
        gmailAddress: profileResult.data.emailAddress,
        refreshToken: tokens.refresh_token,
      };
    } catch (error) {
      if (error instanceof GmailError) {
        throw error;
      }
      throw new GmailError("gmail_oauth_failed");
    }
  }

  async revokeRefreshToken(
    bindings: AuthBindings,
    refreshToken: string,
  ): Promise<void> {
    const config = this.getConfig(bindings);
    const configuration = this.createConfiguration(config);

    try {
      await client.tokenRevocation(configuration, refreshToken);
    } catch (error) {
      if (error instanceof client.ResponseBodyError) {
        throw error;
      }
      throw new GmailError("gmail_revocation_failed");
    }
  }
}
