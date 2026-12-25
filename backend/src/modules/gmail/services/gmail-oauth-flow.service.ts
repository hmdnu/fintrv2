import { and, eq, gt, lte } from "drizzle-orm";
import { createDatabase } from "../../../../database/client";
import { gmailOauthFlowStates } from "../../../../database/schema/gmail-oauth-flow-states.schema";
import type { AuthBindings } from "../../../libs/app-env";
import { sha256Hex } from "../../../libs/auth.lib";

export type GmailOauthPurpose = "connect" | "reconnect";

interface CreateGmailFlowInput {
  userId: string;
  gmailAccountId: string | null;
  purpose: GmailOauthPurpose;
  stateHash: string;
  browserHash: string;
  nonce: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface ConsumedGmailFlow {
  userId: string;
  gmailAccountId: string | null;
  purpose: GmailOauthPurpose;
  nonce: string;
  codeVerifier: string;
}

export class GmailOAuthFlowService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async deleteExpired(bindings: AuthBindings): Promise<void> {
    await this.db(bindings)
      .delete(gmailOauthFlowStates)
      .where(lte(gmailOauthFlowStates.expiresAt, Date.now()));
  }

  async create(
    bindings: AuthBindings,
    input: CreateGmailFlowInput,
  ): Promise<void> {
    await this.db(bindings).insert(gmailOauthFlowStates).values({
      id: crypto.randomUUID(),
      stateHash: input.stateHash,
      browserHash: input.browserHash,
      nonce: input.nonce,
      codeVerifier: input.codeVerifier,
      userId: input.userId,
      gmailAccountId: input.gmailAccountId,
      purpose: input.purpose,
      expiresAt: input.expiresAt,
      createdAt: Date.now(),
    });
  }

  async consume(
    bindings: AuthBindings,
    state: string,
    browserToken: string | undefined,
  ): Promise<ConsumedGmailFlow | null> {
    if (!browserToken) {
      return null;
    }

    const [stateHash, browserHash] = await Promise.all([
      sha256Hex(state),
      sha256Hex(browserToken),
    ]);
    const rows = await this.db(bindings)
      .delete(gmailOauthFlowStates)
      .where(
        and(
          eq(gmailOauthFlowStates.stateHash, stateHash),
          eq(gmailOauthFlowStates.browserHash, browserHash),
          gt(gmailOauthFlowStates.expiresAt, Date.now()),
        ),
      )
      .returning({
        userId: gmailOauthFlowStates.userId,
        gmailAccountId: gmailOauthFlowStates.gmailAccountId,
        purpose: gmailOauthFlowStates.purpose,
        nonce: gmailOauthFlowStates.nonce,
        codeVerifier: gmailOauthFlowStates.codeVerifier,
      });

    return rows[0] ?? null;
  }
}
