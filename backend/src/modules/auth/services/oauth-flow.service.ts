import { and, eq, gt, lte } from "drizzle-orm";
import { createDatabase } from "../../../../database/client";
import { oauthFlowStates } from "../../../../database/schema/oauth-flow-states.schema";
import type { AuthBindings } from "../../../types/app-env.types";
import { sha256Hex } from "../../../libs/auth.lib";
import { nowIso } from "../../../libs/time.lib";

interface CreateFlowInput {
  stateHash: string;
  browserHash: string;
  nonce: string;
  codeVerifier: string;
  expiresAt: string;
  stayLoggedIn: boolean;
}

interface ConsumedFlow {
  nonce: string;
  codeVerifier: string;
  stayLoggedIn: boolean;
}

export class OAuthFlowService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async deleteExpired(bindings: AuthBindings): Promise<void> {
    await this.db(bindings)
      .delete(oauthFlowStates)
      .where(lte(oauthFlowStates.expiresAt, nowIso()));
  }

  async create(bindings: AuthBindings, input: CreateFlowInput): Promise<void> {
    await this.db(bindings).insert(oauthFlowStates).values({
      id: crypto.randomUUID(),
      stateHash: input.stateHash,
      browserHash: input.browserHash,
      nonce: input.nonce,
      codeVerifier: input.codeVerifier,
      expiresAt: input.expiresAt,
      stayLoggedIn: input.stayLoggedIn,
      createdAt: nowIso(),
    });
  }

  async consume(
    bindings: AuthBindings,
    state: string,
    browserToken: string | undefined,
  ): Promise<ConsumedFlow | null> {
    if (!browserToken) {
      return null;
    }

    const [stateHash, browserHash] = await Promise.all([
      sha256Hex(state),
      sha256Hex(browserToken),
    ]);
    const rows = await this.db(bindings)
      .delete(oauthFlowStates)
      .where(
        and(
          eq(oauthFlowStates.stateHash, stateHash),
          eq(oauthFlowStates.browserHash, browserHash),
          gt(oauthFlowStates.expiresAt, nowIso()),
        ),
      )
      .returning({
        nonce: oauthFlowStates.nonce,
        codeVerifier: oauthFlowStates.codeVerifier,
        stayLoggedIn: oauthFlowStates.stayLoggedIn,
      });

    return rows[0] ?? null;
  }
}
