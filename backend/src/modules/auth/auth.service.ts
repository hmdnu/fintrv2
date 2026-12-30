import { StatusCodes } from "http-status-codes";
import type { AuthBindings } from "../../types/app-env.types";
import {
  AuthError,
  randomBase64Url,
  sha256Hex,
  type PublicUser,
} from "../../libs/auth.lib";
import { GoogleOAuthService } from "./services/google-oauth.service";
import { OAuthFlowService } from "./services/oauth-flow.service";
import {
  SessionService,
  type AuthenticateSessionOptions,
  type AuthenticatedSession,
} from "./services/session.service";
import { UserService } from "./services/user.service";

export class AuthService {
  constructor(
    private readonly google: GoogleOAuthService,
    private readonly flows: OAuthFlowService,
    private readonly sessions: SessionService,
    private readonly users: UserService,
  ) {}

  async start(
    bindings: AuthBindings,
    options: { stayLoggedIn: boolean },
  ): Promise<{ authorizationUrl: string; browserToken: string }> {
    const request = await this.google.createAuthorizationRequest(bindings);
    const browserToken = randomBase64Url();
    const browserHash = await sha256Hex(browserToken);
    await this.flows.deleteExpired(bindings);
    await this.sessions.deleteExpired(bindings);
    await this.flows.create(bindings, {
      stateHash: request.stateHash,
      browserHash,
      nonce: request.nonce,
      codeVerifier: request.codeVerifier,
      expiresAt: request.expiresAt,
      stayLoggedIn: options.stayLoggedIn,
    });

    return {
      authorizationUrl: request.authorizationUrl,
      browserToken,
    };
  }

  async callback(
    bindings: AuthBindings,
    input: {
      code: string;
      state: string;
      browserToken: string | undefined;
    },
  ): Promise<{ user: PublicUser; sessionToken: string; stayLoggedIn: boolean }> {
    const flow = await this.flows.consume(
      bindings,
      input.state,
      input.browserToken,
    );
    if (!flow) {
      throw new AuthError(StatusCodes.BAD_REQUEST, "Invalid OAuth state");
    }

    const profile = await this.google.authenticateCallback(bindings, {
      code: input.code,
      state: input.state,
      codeVerifier: flow.codeVerifier,
      expectedNonce: flow.nonce,
    });
    const user = await this.users.upsertGoogleUser(bindings, profile);
    const { token } = await this.sessions.create(bindings, user.id, {
      stayLoggedIn: flow.stayLoggedIn,
    });

    return {
      user: { id: user.id, email: user.email, timezone: user.timezone },
      sessionToken: token,
      stayLoggedIn: flow.stayLoggedIn,
    };
  }

  async authenticate(
    bindings: AuthBindings,
    token: string,
    options: AuthenticateSessionOptions = {},
  ): Promise<AuthenticatedSession | null> {
    return this.sessions.authenticate(bindings, token, options);
  }

  async updateTimezone(
    bindings: AuthBindings,
    userId: string,
    timezone: string,
  ): Promise<PublicUser> {
    return this.users.updateTimezone(bindings, userId, timezone);
  }

  async logout(bindings: AuthBindings, token: string): Promise<void> {
    await this.sessions.revoke(bindings, token);
  }
}
