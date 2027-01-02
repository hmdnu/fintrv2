import {
  and,
  asc,
  eq,
  isNotNull,
  isNull,
  ne,
  or,
} from "drizzle-orm";
import { createDatabase } from "../../../../../database/client";
import { rawEvents } from "../../../../../database/schema/raw-events.schema";
import {
  decryptSecret,
  EncryptionError,
} from "../../../../libs/encryption.lib";
import { nowIso } from "../../../../libs/time.lib";
import type { AuthBindings } from "../../../../types/app-env.types";
import { EmailParserRegistry } from "../email-parser-registry";
import { GmailRawEventService } from "./gmail-raw-event.service";
import { GmailTransactionSyncService } from "./gmail-transaction-sync.service";
import {
  isUniqueViolation,
  type GmailCredentialRow,
  type IngestOutcome,
  type RawEventRow,
  type StoredRawEvent,
} from "./gmail-shared";

const REPLAY_BATCH_SIZE = 50;

export class GmailIngestionService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly parsers: EmailParserRegistry,
    private readonly rawEventStore: GmailRawEventService,
    private readonly transactionSync: GmailTransactionSyncService,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async retryFailedRows(
    bindings: AuthBindings,
    row: GmailCredentialRow,
    source: string,
  ): Promise<number> {
    const ownerConditions = this.parsers.plugins.map((plugin) =>
      and(
        eq(rawEvents.parserId, plugin.id),
        ne(
          rawEvents.errorReason,
          this.parsers.notTransactionReason(plugin),
        ),
      ),
    );
    const rows = await this.db(bindings)
      .select()
      .from(rawEvents)
      .where(
        and(
          eq(rawEvents.userId, row.userId),
          eq(rawEvents.source, source),
          eq(rawEvents.status, "failed"),
          or(...ownerConditions),
          isNotNull(rawEvents.rawEmail),
        ),
      )
      .orderBy(asc(rawEvents.createdAt), asc(rawEvents.id));

    let parsed = 0;
    for (const failed of rows) {
      const plugin = this.parsers.get(failed.parserId);
      if (!plugin) {
        continue;
      }
      try {
        if (await this.processStoredRaw(bindings, failed)) {
          parsed += 1;
        }
      } catch {
        await this.rawEventStore.markFailed(
          bindings,
          failed.id,
          plugin,
          this.parsers.parseFailedReason(plugin),
        );
      }
    }
    return parsed;
  }

  async replayStoredRows(bindings: AuthBindings): Promise<void> {
    const staleConditions = this.parsers.plugins.map((plugin) =>
      and(
        eq(rawEvents.parserId, plugin.id),
        or(
          isNull(rawEvents.parserVersion),
          ne(rawEvents.parserVersion, plugin.version),
        ),
      ),
    );
    const rows = await this.db(bindings)
      .select()
      .from(rawEvents)
      .where(and(isNotNull(rawEvents.rawEmail), or(...staleConditions)))
      .orderBy(asc(rawEvents.createdAt), asc(rawEvents.id))
      .limit(REPLAY_BATCH_SIZE);

    for (const stored of rows) {
      const plugin = this.parsers.get(stored.parserId);
      if (!plugin) {
        continue;
      }
      try {
        await this.processStoredRaw(bindings, stored);
      } catch {
        await this.rawEventStore.markFailed(
          bindings,
          stored.id,
          plugin,
          this.parsers.parseFailedReason(plugin),
        );
      }
    }
  }

  private async processStoredRaw(
    bindings: AuthBindings,
    stored: RawEventRow,
  ): Promise<boolean> {
    const plugin = this.parsers.get(stored.parserId);
    if (!plugin) {
      return false;
    }
    const ciphertext = stored.rawEmail;
    if (ciphertext === null) {
      return false;
    }

    let rawEmail: string;
    try {
      rawEmail = await decryptSecret(
        ciphertext,
        bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-raw-event:${stored.id}`,
      );
    } catch (error) {
      if (!(error instanceof EncryptionError)) {
        throw error;
      }
      await this.rawEventStore.markFailed(
        bindings,
        stored.id,
        plugin,
        "raw_email_encryption_failed",
      );
      return false;
    }

    const dispatch = await this.parsers.parseOwned(stored.parserId, rawEmail);
    if (dispatch.status === "unregistered") {
      return false;
    }
    if (dispatch.status === "failed") {
      console.error("Email parser plugin failed", {
        parserId: dispatch.plugin.id,
        parserVersion: dispatch.plugin.version,
        errorName:
          dispatch.error instanceof Error
            ? dispatch.error.name
            : typeof dispatch.error,
      });
      await this.rawEventStore.markFailed(
        bindings,
        stored.id,
        dispatch.plugin,
        this.parsers.parseFailedReason(dispatch.plugin),
      );
      return false;
    }
    if (dispatch.status === "ignored") {
      await this.rawEventStore.markFailed(
        bindings,
        stored.id,
        plugin,
        this.parsers.notTransactionReason(plugin),
      );
      return false;
    }
    const saved = await this.transactionSync.syncTransactions(
      bindings,
      stored.userId,
      stored.id,
      dispatch.plugin,
      dispatch.transactions,
    );
    if (!saved) {
      await this.rawEventStore.markFailed(
        bindings,
        stored.id,
        dispatch.plugin,
        "transaction_store_failed",
      );
      return false;
    }

    return true;
  }

  async ingest(
    bindings: AuthBindings,
    row: GmailCredentialRow,
    source: string,
    uidValidity: number,
    uid: number,
    rawEmail: string,
  ): Promise<IngestOutcome> {
    const externalId = `${uidValidity}:${uid}`;
    const db = this.db(bindings);
    const existingRows = await db
      .select()
      .from(rawEvents)
      .where(
        and(
          eq(rawEvents.userId, row.userId),
          eq(rawEvents.source, source),
          eq(rawEvents.externalId, externalId),
        ),
      )
      .limit(1);
    const existing = existingRows[0];
    if (existing) {
      if (existing.status === "parsed" || existing.rawEmail === null) {
        return { counted: false, advancing: true };
      }
      const parsed = await this.processStoredRaw(bindings, existing);
      return { counted: parsed, advancing: true };
    }

    const dispatch = await this.parsers.parse(rawEmail);
    if (dispatch.status === "failed") {
      console.error("Email parser plugin failed", {
        parserId: dispatch.plugin.id,
        parserVersion: dispatch.plugin.version,
        errorName:
          dispatch.error instanceof Error
            ? dispatch.error.name
            : typeof dispatch.error,
      });
      await this.rawEventStore.insertRawEvent(bindings, {
        userId: row.userId,
        source,
        externalId,
        rawEmail,
        receivedAt: nowIso(),
        plugin: dispatch.plugin,
        parserVersion: dispatch.plugin.version,
        errorReason: this.parsers.parseFailedReason(dispatch.plugin),
      });
      return { counted: false, advancing: true };
    }
    if (dispatch.status === "ignored") {
      return { counted: false, advancing: true };
    }
    const receivedAt = dispatch.transactions[0].receivedAt;

    let stored: StoredRawEvent;
    try {
      stored = await this.rawEventStore.insertRawEvent(bindings, {
        userId: row.userId,
        source,
        externalId,
        rawEmail,
        receivedAt,
        plugin: dispatch.plugin,
        parserVersion: null,
        errorReason: null,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) {
        return { counted: false, advancing: false };
      }
      const racedRows = await db
        .select()
        .from(rawEvents)
        .where(
          and(
            eq(rawEvents.userId, row.userId),
            eq(rawEvents.source, source),
            eq(rawEvents.externalId, externalId),
          ),
        )
        .limit(1);
      const raced = racedRows[0];
      if (!raced) {
        return { counted: false, advancing: false };
      }
      if (raced.status === "parsed" || raced.rawEmail === null) {
        return { counted: false, advancing: true };
      }
      const parsed = await this.processStoredRaw(bindings, raced);
      return { counted: parsed, advancing: true };
    }

    const saved = await this.transactionSync.syncTransactions(
      bindings,
      row.userId,
      stored.id,
      dispatch.plugin,
      dispatch.transactions,
    );
    if (!saved) {
      await this.rawEventStore.markFailed(
        bindings,
        stored.id,
        dispatch.plugin,
        "transaction_store_failed",
      );
    }

    return { counted: saved, advancing: true };
  }
}
