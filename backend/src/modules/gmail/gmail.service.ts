import { and, asc, eq, ne } from "drizzle-orm";
import { ResponseBodyError } from "openid-client";
import { createDatabase } from "../../../database/client";
import { gmailCredentials } from "../../../database/schema/gmail-credentials.schema";
import { gmailOauthFlowStates } from "../../../database/schema/gmail-oauth-flow-states.schema";
import { syncState } from "../../../database/schema/sync-state.schema";
import { GMAIL_SOURCE_PREFIX } from "../../constants/gmail.constants";
import type { AuthBindings } from "../../libs/app-env";
import { randomBase64Url, sha256Hex } from "../../libs/auth.lib";
import {
  decryptSecret,
  encryptSecret,
  EncryptionError,
} from "../../libs/encryption.lib";
import { GmailError } from "./gmail-error";
import type {
  GmailOAuthFlowService,
  GmailOauthPurpose,
} from "./services/gmail-oauth-flow.service";
import type { GmailOAuthService } from "./services/gmail-oauth.service";

export { GmailError } from "./gmail-error";
export type { GmailErrorCode } from "./gmail-error";

type GmailCredentialRow = typeof gmailCredentials.$inferSelect;

interface GmailIdentity {
  googleSub: string;
  gmailAddress: string;
  refreshToken: string;
}

export interface GmailAccount {
  readonly id: string;
  readonly gmailAddress: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const { message, cause } = error as {
    message?: unknown;
    cause?: unknown;
  };
  if (typeof message === "string" && /unique constraint failed/i.test(message)) {
    return true;
  }

  return cause !== error && isUniqueViolation(cause);
}

export function gmailSource(googleSub: string): string {
  return `${GMAIL_SOURCE_PREFIX}${googleSub}`;
}

export class GmailService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly flows: GmailOAuthFlowService,
    private readonly oauth: GmailOAuthService,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  private toAccount(row: GmailCredentialRow): GmailAccount {
    return {
      id: row.id,
      gmailAddress: row.gmailAddress,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private async findRow(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
  ): Promise<GmailCredentialRow | null> {
    const rows = await this.db(bindings)
      .select()
      .from(gmailCredentials)
      .where(
        and(
          eq(gmailCredentials.id, accountId),
          eq(gmailCredentials.userId, userId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  private throwEncryptionError(error: unknown): never {
    if (error instanceof EncryptionError) {
      if (error.code === "invalid_key") {
        throw new GmailError("gmail_oauth_not_configured");
      }
      throw new GmailError("gmail_credential_invalid");
    }
    throw error;
  }

  private async encryptToken(
    bindings: AuthBindings,
    accountId: string,
    refreshToken: string,
  ): Promise<string> {
    try {
      return await encryptSecret(
        refreshToken,
        bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountId}`,
      );
    } catch (error) {
      this.throwEncryptionError(error);
    }
  }

  private async decryptToken(
    bindings: AuthBindings,
    accountId: string,
    ciphertext: string,
  ): Promise<string> {
    try {
      return await decryptSecret(
        ciphertext,
        bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountId}`,
      );
    } catch (error) {
      this.throwEncryptionError(error);
    }
  }

  private async revoke(
    bindings: AuthBindings,
    refreshToken: string,
  ): Promise<void> {
    try {
      await this.oauth.revokeRefreshToken(bindings, refreshToken);
    } catch (error) {
      if (
        error instanceof ResponseBodyError &&
        error.error === "invalid_token"
      ) {
        return;
      }
      if (error instanceof GmailError) {
        throw error;
      }
      throw new GmailError("gmail_revocation_failed");
    }
  }

  async list(bindings: AuthBindings, userId: string): Promise<GmailAccount[]> {
    const rows = await this.db(bindings)
      .select()
      .from(gmailCredentials)
      .where(eq(gmailCredentials.userId, userId))
      .orderBy(asc(gmailCredentials.createdAt), asc(gmailCredentials.id));
    return rows.map((row) => this.toAccount(row));
  }

  async findOne(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
  ): Promise<GmailAccount | null> {
    const row = await this.findRow(bindings, userId, accountId);
    return row ? this.toAccount(row) : null;
  }

  private async begin(
    bindings: AuthBindings,
    userId: string,
    purpose: GmailOauthPurpose,
    gmailAccountId: string | null,
  ): Promise<{ authorizationUrl: string; browserToken: string }> {
    const request = await this.oauth.createAuthorizationRequest(bindings);
    const browserToken = randomBase64Url();
    const browserHash = await sha256Hex(browserToken);
    await this.flows.deleteExpired(bindings);
    await this.flows.create(bindings, {
      userId,
      gmailAccountId,
      purpose,
      stateHash: request.stateHash,
      browserHash,
      nonce: request.nonce,
      codeVerifier: request.codeVerifier,
      expiresAt: request.expiresAt,
    });

    return {
      authorizationUrl: request.authorizationUrl,
      browserToken,
    };
  }

  async beginConnect(
    bindings: AuthBindings,
    userId: string,
  ): Promise<{ authorizationUrl: string; browserToken: string }> {
    return this.begin(bindings, userId, "connect", null);
  }

  async beginReconnect(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
  ): Promise<{ authorizationUrl: string; browserToken: string }> {
    const existing = await this.findRow(bindings, userId, accountId);
    if (!existing) {
      throw new GmailError("gmail_account_not_found");
    }
    return this.begin(bindings, userId, "reconnect", accountId);
  }

  private async createAccount(
    bindings: AuthBindings,
    userId: string,
    identity: GmailIdentity,
  ): Promise<GmailAccount> {
    const db = this.db(bindings);
    const existing = await db
      .select({ id: gmailCredentials.id })
      .from(gmailCredentials)
      .where(eq(gmailCredentials.googleSub, identity.googleSub))
      .limit(1);
    if (existing.length > 0) {
      throw new GmailError("gmail_account_already_linked");
    }

    const accountId = crypto.randomUUID();
    const now = Date.now();
    const refreshTokenEnc = await this.encryptToken(
      bindings,
      accountId,
      identity.refreshToken,
    );

    try {
      const rows = await db
        .insert(gmailCredentials)
        .values({
          id: accountId,
          userId,
          googleSub: identity.googleSub,
          gmailAddress: identity.gmailAddress,
          refreshTokenEnc,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const row = rows[0];
      if (!row) {
        throw new Error("Gmail account insert returned no row");
      }
      return this.toAccount(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new GmailError("gmail_account_already_linked");
      }
      throw error;
    }
  }

  private async reconnectAccount(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
    identity: GmailIdentity,
  ): Promise<GmailAccount> {
    const existing = await this.findRow(bindings, userId, accountId);
    if (!existing) {
      throw new GmailError("gmail_account_not_found");
    }

    const db = this.db(bindings);
    const conflicts = await db
      .select({ id: gmailCredentials.id })
      .from(gmailCredentials)
      .where(
        and(
          eq(gmailCredentials.googleSub, identity.googleSub),
          ne(gmailCredentials.id, accountId),
        ),
      )
      .limit(1);
    if (conflicts.length > 0) {
      throw new GmailError("gmail_account_already_linked");
    }

    const refreshTokenEnc = await this.encryptToken(
      bindings,
      accountId,
      identity.refreshToken,
    );
    const previousSource = gmailSource(existing.googleSub);
    const nextSource = gmailSource(identity.googleSub);
    const changedMailbox = existing.googleSub !== identity.googleSub;

    if (changedMailbox) {
      const previousRefreshToken = await this.decryptToken(
        bindings,
        accountId,
        existing.refreshTokenEnc,
      );
      await this.revoke(bindings, previousRefreshToken);
    }

    const changes = {
      googleSub: identity.googleSub,
      gmailAddress: identity.gmailAddress,
      refreshTokenEnc,
      updatedAt: Date.now(),
    };

    try {
      if (!changedMailbox) {
        const rows = await db
          .update(gmailCredentials)
          .set(changes)
          .where(
            and(
              eq(gmailCredentials.id, accountId),
              eq(gmailCredentials.userId, userId),
            ),
          )
          .returning();
        const row = rows[0];
        if (!row) {
          throw new GmailError("gmail_account_not_found");
        }
        return this.toAccount(row);
      }

      const [updatedRows] = await db.batch([
        db
          .update(gmailCredentials)
          .set(changes)
          .where(
            and(
              eq(gmailCredentials.id, accountId),
              eq(gmailCredentials.userId, userId),
            ),
          )
          .returning(),
        db
          .delete(syncState)
          .where(
            and(
              eq(syncState.userId, userId),
              eq(syncState.source, previousSource),
            ),
          ),
        db
          .delete(syncState)
          .where(
            and(
              eq(syncState.userId, userId),
              eq(syncState.source, nextSource),
            ),
          ),
      ]);
      const row = updatedRows[0];
      if (!row) {
        throw new GmailError("gmail_account_not_found");
      }
      return this.toAccount(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new GmailError("gmail_account_already_linked");
      }
      throw error;
    }
  }

  async completeOAuth(
    bindings: AuthBindings,
    input: {
      code: string;
      state: string;
      browserToken: string | undefined;
    },
  ): Promise<{ account: GmailAccount; created: boolean }> {
    const flow = await this.flows.consume(
      bindings,
      input.state,
      input.browserToken,
    );
    if (!flow) {
      throw new GmailError("invalid_gmail_oauth_state");
    }

    const identity = await this.oauth.authenticateCallback(bindings, {
      code: input.code,
      state: input.state,
      codeVerifier: flow.codeVerifier,
      expectedNonce: flow.nonce,
    });

    if (flow.purpose === "connect") {
      const account = await this.createAccount(
        bindings,
        flow.userId,
        identity,
      );
      return { account, created: true };
    }

    if (!flow.gmailAccountId) {
      throw new GmailError("invalid_gmail_oauth_state");
    }
    const account = await this.reconnectAccount(
      bindings,
      flow.userId,
      flow.gmailAccountId,
      identity,
    );
    return { account, created: false };
  }

  async disconnect(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
  ): Promise<void> {
    const existing = await this.findRow(bindings, userId, accountId);
    if (!existing) {
      throw new GmailError("gmail_account_not_found");
    }

    const refreshToken = await this.decryptToken(
      bindings,
      accountId,
      existing.refreshTokenEnc,
    );
    await this.revoke(bindings, refreshToken);

    const db = this.db(bindings);
    await db.batch([
      db
        .delete(gmailOauthFlowStates)
        .where(
          and(
            eq(gmailOauthFlowStates.userId, userId),
            eq(gmailOauthFlowStates.gmailAccountId, accountId),
          ),
        ),
      db
        .delete(syncState)
        .where(
          and(
            eq(syncState.userId, userId),
            eq(syncState.source, gmailSource(existing.googleSub)),
          ),
        ),
      db
        .delete(gmailCredentials)
        .where(
          and(
            eq(gmailCredentials.id, accountId),
            eq(gmailCredentials.userId, userId),
          ),
        ),
    ]);
  }
}
