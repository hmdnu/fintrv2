import * as client from "openid-client";
import { StatusCodes } from "http-status-codes";
import type { AuthBindings } from "../../../types/app-env.types";
import {
  AuthError,
  sha256Hex,
  type GoogleProfile,
} from "../../../libs/auth.lib";
import {
  GOOGLE_ENDPOINTS,
  OAUTH_FLOW_TTL_MS,
  type GoogleEndpoints,
} from "../../../constants/auth.constants";
import {
  googleClaimsSchema,
  googleConfigSchema,
  type GoogleConfig,
} from "../auth.dto";
import { isoFromEpoch } from "../../../libs/time.lib";

export class GoogleOAuthService {
  constructor(private readonly endpoints: GoogleEndpoints = GOOGLE_ENDPOINTS) {}

  private getConfig(bindings: AuthBindings): GoogleConfig {
    const parsed = googleConfigSchema.safeParse(bindings);
    if (!parsed.success) {
      throw new AuthError(StatusCodes.INTERNAL_SERVER_ERROR, "OAuth is not configured");
    }
    return parsed.data;
  }

  private createConfiguration(config: GoogleConfig): client.Configuration {
    const configuration = new client.Configuration(
      {
        issuer: this.endpoints.issuer,
        authorization_endpoint: this.endpoints.authorizationEndpoint,
        token_endpoint: this.endpoints.tokenEndpoint,
        jwks_uri: this.endpoints.jwksUri,
        code_challenge_methods_supported: ["S256"],
        id_token_signing_alg_values_supported: ["RS256"],
      },
      config.GOOGLE_CLIENT_ID,
      {
        client_secret: config.GOOGLE_CLIENT_SECRET,
        id_token_signed_response_alg: "RS256",
        token_endpoint_auth_method: "client_secret_post",
      },
      client.ClientSecretPost(config.GOOGLE_CLIENT_SECRET),
    );
    client.enableNonRepudiationChecks(configuration);

    if (
      new URL(this.endpoints.tokenEndpoint).protocol === "http:" ||
      new URL(this.endpoints.jwksUri).protocol === "http:"
    ) {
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
      redirect_uri: config.GOOGLE_REDIRECT_URI,
      scope: "openid email",
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });

    return {
      authorizationUrl: url.toString(),
      stateHash: await sha256Hex(state),
      nonce,
      codeVerifier,
      expiresAt: isoFromEpoch(Date.now() + OAUTH_FLOW_TTL_MS),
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
  ): Promise<GoogleProfile> {
    const config = this.getConfig(bindings);

    try {
      const configuration = this.createConfiguration(config);
      const callbackUrl = new URL(config.GOOGLE_REDIRECT_URI);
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
        throw new AuthError(StatusCodes.BAD_GATEWAY, "Google authentication failed");
      }

      return {
        sub: claimResult.data.sub,
        email: claimResult.data.email,
      };
    } catch (error) {
      if (error instanceof AuthError) {
        throw error;
      }
      throw new AuthError(
        StatusCodes.BAD_GATEWAY,
        "Google authentication failed",
      );
    }
  }
}
