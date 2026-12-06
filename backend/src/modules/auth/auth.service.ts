import { AuthFlowError } from "./auth.types";
import type {
  AuthenticatedUser,
  GoogleOAuthClient,
  LoginResult,
  OAuthStart,
} from "./auth.types";
import { AuthHelper } from "./auth.helper";
import type { SessionService } from "./services/session.service";
import type { UserService } from "./services/user.service";

export class AuthService {
  constructor(
    private readonly google: GoogleOAuthClient,
    private readonly users: UserService,
    private readonly sessions: SessionService,
  ) {}

  begin(origin: string): Promise<OAuthStart> {
    return this.google.start(origin);
  }

  async complete(input: {
    code: string;
    state: string;
    oauthCookie: string | undefined;
    origin: string;
  }): Promise<LoginResult> {
    const codeVerifier = AuthHelper.readCodeVerifier(input.oauthCookie, input.state);
    const identity = await this.google.exchangeCode({
      code: input.code,
      redirectUri: `${input.origin}/auth/google/callback`,
      codeVerifier,
    });

    if (identity.emailVerified !== true) {
      throw new AuthFlowError("email_unverified");
    }

    const now = new Date();
    const user = await this.users.findOrCreate(identity, now);
    const sessionToken = await this.sessions.create(user.id, now);

    return {
      user: AuthHelper.toAuthenticatedUser(user),
      sessionToken,
    };
  }

  resolve(token: string | undefined): Promise<AuthenticatedUser | null> {
    return this.sessions.resolve(token);
  }

  logout(token: string | undefined): Promise<void> {
    return this.sessions.logout(token);
  }
}
