import { and, asc, eq } from "drizzle-orm";
import { createDatabase } from "../../../../../database/client";
import { gmailCredentials } from "../../../../../database/schema/gmail-credentials.schema";
import { syncState } from "../../../../../database/schema/sync-state.schema";
import { nowIso } from "../../../../libs/time.lib";
import type { AuthBindings } from "../../../../types/app-env.types";
import { EmailParserRegistry } from "../email-parser-registry";
import { GmailCredentialService } from "./gmail-credential.service";
import { GmailFetchLockService } from "./gmail-fetch-lock.service";
import { GmailIngestionService } from "./gmail-ingestion.service";
import {
  gmailSource,
  parseCursor,
  throwImapError,
  type AccountFetchResult,
  type GmailCredentialRow,
  type GmailFetchSummary,
} from "./gmail-shared";
import type {
  ImapClient,
  ImapCursor,
  ImapFetchBatch,
} from "./imap-client.service";

const FETCH_LIMIT = 20;

export class GmailFetchService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly imap: ImapClient,
    private readonly fetchLock: GmailFetchLockService,
    private readonly parsers: EmailParserRegistry,
    private readonly credentials: GmailCredentialService,
    private readonly ingestion: GmailIngestionService,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async fetchAll(bindings: AuthBindings): Promise<GmailFetchSummary> {
    const owner = await this.fetchLock.acquire(bindings);
    if (owner === null) {
      return { accounts: 0, messages: 0, failed: 0, lockSkipped: true };
    }

    try {
      return await this.fetchAllUnlocked(bindings);
    } finally {
      await this.fetchLock.release(bindings, owner);
    }
  }

  private async fetchAllUnlocked(
    bindings: AuthBindings,
  ): Promise<GmailFetchSummary> {
    const db = this.db(bindings);
    const rows = await db
      .select()
      .from(gmailCredentials)
      .orderBy(asc(gmailCredentials.createdAt), asc(gmailCredentials.id));

    let accounts = 0;
    let messages = 0;
    let failed = 0;

    for (const row of rows) {
      const appPasswordEnc = row.appPasswordEnc;
      const accountFilter = and(
        eq(gmailCredentials.id, row.id),
        eq(gmailCredentials.userId, row.userId),
      );
      accounts += 1;
      try {
        await db
          .update(gmailCredentials)
          .set({ status: "syncing", lastAttemptAt: nowIso() })
          .where(accountFilter);
        const result = await this.fetchAccount(bindings, row, appPasswordEnc);
        messages += result.messages;
        await db
          .update(gmailCredentials)
          .set({
            status: result.failed ? "error" : "ok",
            ...(result.failed
              ? {}
              : { lastSuccessfulSyncAt: nowIso() }),
          })
          .where(accountFilter);
        if (result.failed) {
          failed += 1;
        }
      } catch {
        await db
          .update(gmailCredentials)
          .set({ status: "error" })
          .where(accountFilter);
        failed += 1;
      }
    }

    await this.ingestion.replayStoredRows(bindings);
    return { accounts, messages, failed, lockSkipped: false };
  }

  private async fetchAccount(
    bindings: AuthBindings,
    row: GmailCredentialRow,
    appPasswordEnc: string,
  ): Promise<AccountFetchResult> {
    const appPassword = await this.credentials.decryptAppPassword(
      bindings,
      row.id,
      appPasswordEnc,
    );
    const source = gmailSource(row.gmailAddress);
    let messages = await this.ingestion.retryFailedRows(bindings, row, source);

    let cursor = await this.readCursor(bindings, row.userId, source);
    for (;;) {
      const batch = await this.fetchBatch(
        row.gmailAddress,
        appPassword,
        cursor,
      );

      if (batch.messages.length === 0) {
        const drained: ImapCursor = {
          uidValidity: batch.uidValidity,
          lastUid: batch.scannedThroughUid,
        };
        if (
          cursor === null ||
          cursor.uidValidity !== drained.uidValidity ||
          drained.lastUid > cursor.lastUid
        ) {
          await this.saveCursor(bindings, row.userId, source, drained);
        }
        return { messages, failed: false };
      }

      let handled = 0;
      for (const message of batch.messages) {
        if (
          cursor !== null &&
          cursor.uidValidity === batch.uidValidity &&
          message.uid <= cursor.lastUid
        ) {
          continue;
        }

        const outcome = await this.ingestion.ingest(
          bindings,
          row,
          source,
          batch.uidValidity,
          message.uid,
          message.rawEmail,
        );
        if (outcome.counted) {
          messages += 1;
        }
        if (!outcome.advancing) {
          return { messages, failed: true };
        }

        handled += 1;
        cursor = { uidValidity: batch.uidValidity, lastUid: message.uid };
        await this.saveCursor(bindings, row.userId, source, cursor);
      }

      if (handled === 0 || batch.messages.length < FETCH_LIMIT) {
        return { messages, failed: false };
      }
    }
  }

  private async fetchBatch(
    email: string,
    appPassword: string,
    cursor: ImapCursor | null,
  ): Promise<ImapFetchBatch> {
    try {
      return await this.imap.fetchBatch(email, appPassword, cursor, {
        senderDomains: this.parsers.senderDomains,
        limit: FETCH_LIMIT,
      });
    } catch (error) {
      throwImapError(error);
    }
  }

  private async readCursor(
    bindings: AuthBindings,
    userId: string,
    source: string,
  ): Promise<ImapCursor | null> {
    const rows = await this.db(bindings)
      .select({ cursor: syncState.cursor })
      .from(syncState)
      .where(and(eq(syncState.userId, userId), eq(syncState.source, source)))
      .limit(1);
    return parseCursor(rows[0]?.cursor ?? null);
  }

  private async saveCursor(
    bindings: AuthBindings,
    userId: string,
    source: string,
    cursor: ImapCursor,
  ): Promise<void> {
    const now = nowIso();
    const value = JSON.stringify(cursor);
    await this.db(bindings)
      .insert(syncState)
      .values({ userId, source, cursor: value, updatedAt: now })
      .onConflictDoUpdate({
        target: [syncState.userId, syncState.source],
        set: { cursor: value, updatedAt: now },
      });
  }
}
