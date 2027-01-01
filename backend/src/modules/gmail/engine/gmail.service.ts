import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { createDatabase } from "../../../../database/client";
import { categories } from "../../../../database/schema/categories.schema";
import { gmailCredentials } from "../../../../database/schema/gmail-credentials.schema";
import { merchantRules } from "../../../../database/schema/merchant-rules.schema";
import { rawEvents } from "../../../../database/schema/raw-events.schema";
import { syncState } from "../../../../database/schema/sync-state.schema";
import { transactions } from "../../../../database/schema/transactions.schema";
import type { AuthBindings } from "../../../types/app-env.types";
import {
  decryptSecret,
  encryptSecret,
  EncryptionError,
} from "../../../libs/encryption.lib";
import { isoFromEpoch, nowIso } from "../../../libs/time.lib";
import { categoryKindSchema } from "../../categories/categories.dto";
import { createMerchantCategoryMatcher } from "../../categories/merchant-rule-matcher";
import {
  gmailAccountStatusSchema,
  gmailCredentialsSchema,
  type GmailAccountStatus,
  type GmailCredentialsInput,
} from "../gmail.dto";
import { GmailError } from "../gmail-error";
import { EmailParserRegistry } from "./email-parser-registry";
import type {
  EmailParserPlugin,
  ParsedEmailBatch,
} from "./email-parser-plugin";
import {
  ImapError,
  type ImapClient,
  type ImapCursor,
  type ImapFetchBatch,
} from "./services/imap-client.service";
import { GmailFetchLockService } from "./services/gmail-fetch-lock.service";

const FETCH_LIMIT = 20;
const REPLAY_BATCH_SIZE = 50;
const RAW_EMAIL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type GmailCredentialRow = typeof gmailCredentials.$inferSelect;
type RawEventRow = typeof rawEvents.$inferSelect;
type TransactionRow = typeof transactions.$inferSelect;

type StoredRawEvent = {
  readonly id: string;
};

type IngestOutcome = {
  readonly counted: boolean;
  readonly advancing: boolean;
};

type AccountFetchResult = {
  readonly messages: number;
  readonly failed: boolean;
};

type GmailAccountCounts = {
  readonly activeImportedTransactionCount: number;
  readonly failedMessageCount: number;
};

const EMPTY_ACCOUNT_COUNTS: GmailAccountCounts = {
  activeImportedTransactionCount: 0,
  failedMessageCount: 0,
};

interface GmailAccount {
  readonly id: string;
  readonly gmailAddress: string;
  readonly status: GmailAccountStatus;
  readonly lastAttemptAt: string | null;
  readonly lastSuccessfulSyncAt: string | null;
  readonly activeImportedTransactionCount: number;
  readonly failedMessageCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface GmailFetchSummary {
  readonly accounts: number;
  readonly messages: number;
  readonly failed: number;
  readonly lockSkipped: boolean;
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

function gmailSource(email: string): string {
  return `gmail:${email.toLowerCase()}`;
}

function readCursor(text: string | null): ImapCursor | null {
  if (text === null) {
    return null;
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof value !== "object" || value === null) {
    return null;
  }

  const { uidValidity, lastUid } = value as {
    uidValidity?: unknown;
    lastUid?: unknown;
  };
  if (
    typeof uidValidity !== "number" ||
    typeof lastUid !== "number" ||
    !Number.isSafeInteger(uidValidity) ||
    !Number.isSafeInteger(lastUid) ||
    uidValidity < 0 ||
    lastUid < 0
  ) {
    return null;
  }

  return { uidValidity, lastUid };
}

export class GmailService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly imap: ImapClient,
    private readonly fetchLock: GmailFetchLockService,
    private readonly parsers: EmailParserRegistry,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  private toAccount(
    row: GmailCredentialRow,
    counts: GmailAccountCounts,
  ): GmailAccount {
    return {
      id: row.id,
      gmailAddress: row.gmailAddress,
      status: gmailAccountStatusSchema.parse(row.status),
      lastAttemptAt:
        row.lastAttemptAt === null
          ? null
          : new Date(row.lastAttemptAt).toISOString(),
      lastSuccessfulSyncAt:
        row.lastSuccessfulSyncAt === null
          ? null
          : new Date(row.lastSuccessfulSyncAt).toISOString(),
      activeImportedTransactionCount: counts.activeImportedTransactionCount,
      failedMessageCount: counts.failedMessageCount,
      createdAt: new Date(row.createdAt).toISOString(),
      updatedAt: new Date(row.updatedAt).toISOString(),
    };
  }

  private async loadAccountCounts(
    bindings: AuthBindings,
    userId: string,
    emails: readonly string[],
  ): Promise<Map<string, GmailAccountCounts>> {
    const counts = new Map<string, GmailAccountCounts>();
    const sources = [...new Set(emails.map(gmailSource))];
    if (sources.length === 0) {
      return counts;
    }

    const db = this.db(bindings);
    const [importedRows, failedRows] = await Promise.all([
      db
        .select({ source: rawEvents.source, total: count() })
        .from(transactions)
        .innerJoin(rawEvents, eq(transactions.rawEventId, rawEvents.id))
        .where(
          and(
            eq(rawEvents.userId, userId),
            eq(transactions.userId, userId),
            inArray(rawEvents.source, sources),
            isNull(transactions.deletedAt),
          ),
        )
        .groupBy(rawEvents.source),
      db
        .select({ source: rawEvents.source, total: count() })
        .from(rawEvents)
        .where(
          and(
            eq(rawEvents.userId, userId),
            inArray(rawEvents.source, sources),
            eq(rawEvents.status, "failed"),
          ),
        )
        .groupBy(rawEvents.source),
    ]);

    const importedBySource = new Map(
      importedRows.map((row) => [row.source, row.total]),
    );
    const failedBySource = new Map(
      failedRows.map((row) => [row.source, row.total]),
    );
    for (const source of sources) {
      counts.set(source, {
        activeImportedTransactionCount: importedBySource.get(source) ?? 0,
        failedMessageCount: failedBySource.get(source) ?? 0,
      });
    }
    return counts;
  }

  private countsFor(
    counts: ReadonlyMap<string, GmailAccountCounts>,
    email: string,
  ): GmailAccountCounts {
    return counts.get(gmailSource(email)) ?? EMPTY_ACCOUNT_COUNTS;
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

  private throwImapError(error: unknown): never {
    if (error instanceof ImapError) {
      if (error.code === "authentication_failed") {
        throw new GmailError("gmail_authentication_failed");
      }
      throw new GmailError("gmail_imap_failed");
    }
    throw error;
  }

  private throwEncryptionError(error: unknown): never {
    if (error instanceof EncryptionError) {
      if (error.code === "invalid_key") {
        throw new GmailError("gmail_encryption_not_configured");
      }
      throw new GmailError("gmail_credential_invalid");
    }
    throw error;
  }

  private async verifyCredentials(
    email: string,
    appPassword: string,
  ): Promise<void> {
    try {
      await this.imap.verifyCredentials(email, appPassword);
    } catch (error) {
      this.throwImapError(error);
    }
  }

  private async encryptAppPassword(
    bindings: AuthBindings,
    accountId: string,
    appPassword: string,
  ): Promise<string> {
    try {
      return await encryptSecret(
        appPassword,
        bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
        `gmail-account:${accountId}`,
      );
    } catch (error) {
      this.throwEncryptionError(error);
    }
  }

  private async decryptAppPassword(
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

  private async findAddressConflict(
    bindings: AuthBindings,
    email: string,
    excludeAccountId: string | null,
  ): Promise<boolean> {
    const condition =
      excludeAccountId === null
        ? sql`lower(${gmailCredentials.gmailAddress}) = ${email}`
        : and(
            sql`lower(${gmailCredentials.gmailAddress}) = ${email}`,
            ne(gmailCredentials.id, excludeAccountId),
          );
    const rows = await this.db(bindings)
      .select({ id: gmailCredentials.id })
      .from(gmailCredentials)
      .where(condition)
      .limit(1);
    return rows.length > 0;
  }

  async connect(
    bindings: AuthBindings,
    userId: string,
    input: GmailCredentialsInput,
  ): Promise<GmailAccount> {
    const { email, appPassword } = gmailCredentialsSchema.parse(input);
    await this.verifyCredentials(email, appPassword);

    if (await this.findAddressConflict(bindings, email, null)) {
      throw new GmailError("gmail_account_already_linked");
    }

    const accountId = crypto.randomUUID();
    const now = nowIso();
    const appPasswordEnc = await this.encryptAppPassword(
      bindings,
      accountId,
      appPassword,
    );

    try {
      const rows = await this.db(bindings)
        .insert(gmailCredentials)
        .values({
          id: accountId,
          userId,
          gmailAddress: email,
          appPasswordEnc,
          status: "ok",
          lastAttemptAt: null,
          lastSuccessfulSyncAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const row = rows[0];
      if (!row) {
        throw new Error("Gmail account insert returned no row");
      }
      const counts = await this.loadAccountCounts(bindings, userId, [
        row.gmailAddress,
      ]);
      return this.toAccount(row, this.countsFor(counts, row.gmailAddress));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new GmailError("gmail_account_already_linked");
      }
      throw error;
    }
  }

  async reconnect(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
    input: GmailCredentialsInput,
  ): Promise<GmailAccount> {
    const existing = await this.findRow(bindings, userId, accountId);
    if (!existing) {
      throw new GmailError("gmail_account_not_found");
    }

    const { email, appPassword } = gmailCredentialsSchema.parse(input);
    await this.verifyCredentials(email, appPassword);

    if (await this.findAddressConflict(bindings, email, accountId)) {
      throw new GmailError("gmail_account_already_linked");
    }

    const appPasswordEnc = await this.encryptAppPassword(
      bindings,
      accountId,
      appPassword,
    );
    const mailboxChanged = existing.gmailAddress.toLowerCase() !== email;
    const changes = {
      gmailAddress: email,
      appPasswordEnc,
      status: "ok",
      updatedAt: nowIso(),
      ...(mailboxChanged
        ? { lastAttemptAt: null, lastSuccessfulSyncAt: null }
        : {}),
    };
    const db = this.db(bindings);
    const accountFilter = and(
      eq(gmailCredentials.id, accountId),
      eq(gmailCredentials.userId, userId),
    );

    try {
      if (!mailboxChanged) {
        const rows = await db
          .update(gmailCredentials)
          .set(changes)
          .where(accountFilter)
          .returning();
        const row = rows[0];
        if (!row) {
          throw new GmailError("gmail_account_not_found");
        }
        const counts = await this.loadAccountCounts(bindings, userId, [
          row.gmailAddress,
        ]);
        return this.toAccount(row, this.countsFor(counts, row.gmailAddress));
      }

      const [updatedRows] = await db.batch([
        db
          .update(gmailCredentials)
          .set(changes)
          .where(accountFilter)
          .returning(),
        db
          .delete(syncState)
          .where(
            and(
              eq(syncState.userId, userId),
              eq(syncState.source, gmailSource(existing.gmailAddress)),
            ),
          ),
        db
          .delete(syncState)
          .where(
            and(
              eq(syncState.userId, userId),
              eq(syncState.source, gmailSource(email)),
            ),
          ),
      ]);
      const row = updatedRows[0];
      if (!row) {
        throw new GmailError("gmail_account_not_found");
      }
      const counts = await this.loadAccountCounts(bindings, userId, [
        row.gmailAddress,
      ]);
      return this.toAccount(row, this.countsFor(counts, row.gmailAddress));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new GmailError("gmail_account_already_linked");
      }
      throw error;
    }
  }

  async list(bindings: AuthBindings, userId: string): Promise<GmailAccount[]> {
    const rows = await this.db(bindings)
      .select()
      .from(gmailCredentials)
      .where(eq(gmailCredentials.userId, userId))
      .orderBy(asc(gmailCredentials.createdAt), asc(gmailCredentials.id));
    const counts = await this.loadAccountCounts(
      bindings,
      userId,
      rows.map((row) => row.gmailAddress),
    );
    return rows.map((row) =>
      this.toAccount(row, this.countsFor(counts, row.gmailAddress)),
    );
  }

  async findOne(
    bindings: AuthBindings,
    userId: string,
    accountId: string,
  ): Promise<GmailAccount | null> {
    const row = await this.findRow(bindings, userId, accountId);
    if (!row) {
      return null;
    }
    const counts = await this.loadAccountCounts(bindings, userId, [
      row.gmailAddress,
    ]);
    return this.toAccount(row, this.countsFor(counts, row.gmailAddress));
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

    const db = this.db(bindings);
    await db.batch([
      db
        .delete(syncState)
        .where(
          and(
            eq(syncState.userId, userId),
            eq(syncState.source, gmailSource(existing.gmailAddress)),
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

  async purgeExpiredRawEmails(
    bindings: AuthBindings,
    nowEpochMs = Date.now(),
  ): Promise<void> {
    const cutoff = isoFromEpoch(nowEpochMs - RAW_EMAIL_RETENTION_MS);
    await this.db(bindings)
      .update(rawEvents)
      .set({
        rawEmail: null,
        rawEmailPurgedAt: isoFromEpoch(nowEpochMs),
      })
      .where(
        and(
          isNotNull(rawEvents.rawEmail),
          lt(rawEvents.createdAt, cutoff),
        ),
      );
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

    await this.replayStoredRows(bindings);
    return { accounts, messages, failed, lockSkipped: false };
  }

  private async fetchAccount(
    bindings: AuthBindings,
    row: GmailCredentialRow,
    appPasswordEnc: string,
  ): Promise<AccountFetchResult> {
    const appPassword = await this.decryptAppPassword(
      bindings,
      row.id,
      appPasswordEnc,
    );
    const source = gmailSource(row.gmailAddress);
    let messages = await this.retryFailedRows(bindings, row, source);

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

        const outcome = await this.ingest(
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
      this.throwImapError(error);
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
    return readCursor(rows[0]?.cursor ?? null);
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

  private async retryFailedRows(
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
        await this.markFailed(
          bindings,
          failed.id,
          plugin,
          this.parsers.parseFailedReason(plugin),
        );
      }
    }
    return parsed;
  }

  private async replayStoredRows(bindings: AuthBindings): Promise<void> {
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
        await this.markFailed(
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
      await this.markFailed(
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
      this.logParserFailure(dispatch.plugin, dispatch.error);
      await this.markFailed(
        bindings,
        stored.id,
        dispatch.plugin,
        this.parsers.parseFailedReason(dispatch.plugin),
      );
      return false;
    }
    if (dispatch.status === "ignored") {
      await this.markFailed(
        bindings,
        stored.id,
        plugin,
        this.parsers.notTransactionReason(plugin),
      );
      return false;
    }
    const saved = await this.syncTransactions(
      bindings,
      stored.userId,
      stored.id,
      dispatch.plugin,
      dispatch.transactions,
    );
    if (!saved) {
      await this.markFailed(
        bindings,
        stored.id,
        dispatch.plugin,
        "transaction_store_failed",
      );
      return false;
    }

    return true;
  }

  private logParserFailure(plugin: EmailParserPlugin, error: unknown): void {
    console.error("Email parser plugin failed", {
      parserId: plugin.id,
      parserVersion: plugin.version,
      errorName: error instanceof Error ? error.name : typeof error,
    });
  }

  private async ingest(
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
      this.logParserFailure(dispatch.plugin, dispatch.error);
      await this.insertRawEvent(bindings, {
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
      stored = await this.insertRawEvent(bindings, {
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

    const saved = await this.syncTransactions(
      bindings,
      row.userId,
      stored.id,
      dispatch.plugin,
      dispatch.transactions,
    );
    if (!saved) {
      await this.markFailed(
        bindings,
        stored.id,
        dispatch.plugin,
        "transaction_store_failed",
      );
    }

    return { counted: saved, advancing: true };
  }

  private async insertRawEvent(
    bindings: AuthBindings,
    params: {
      userId: string;
      source: string;
      externalId: string;
      rawEmail: string;
      receivedAt: string;
      plugin: EmailParserPlugin;
      parserVersion: string | null;
      errorReason: string | null;
    },
  ): Promise<StoredRawEvent> {
    const id = crypto.randomUUID();
    const encrypted = await this.encryptRawEmail(bindings, id, params.rawEmail);
    const status = params.errorReason === null ? "received" : "failed";

    await this.db(bindings)
      .insert(rawEvents)
      .values({
        id,
        userId: params.userId,
        source: params.source,
        externalId: params.externalId,
        receivedAt: params.receivedAt,
        rawEmail: encrypted,
        rawEmailPurgedAt: null,
        status,
        parserId: params.plugin.id,
        parserVersion: params.parserVersion,
        errorReason: params.errorReason,
        processedAt: null,
        createdAt: nowIso(),
      });

    return { id };
  }

  private async encryptRawEmail(
    bindings: AuthBindings,
    rawEventId: string,
    rawEmail: string,
  ): Promise<string> {
    return await encryptSecret(
      rawEmail,
      bindings.GMAIL_TOKEN_ENCRYPTION_KEY,
      `gmail-raw-event:${rawEventId}`,
    );
  }

  private async markFailed(
    bindings: AuthBindings,
    rawEventId: string,
    plugin: EmailParserPlugin,
    errorReason: string,
  ): Promise<void> {
    await this.db(bindings)
      .update(rawEvents)
      .set({
        status: "failed",
        parserVersion: plugin.version,
        errorReason,
        processedAt: null,
      })
      .where(
        and(
          eq(rawEvents.id, rawEventId),
          eq(rawEvents.parserId, plugin.id),
        ),
      );
  }

  private async syncTransactions(
    bindings: AuthBindings,
    userId: string,
    rawEventId: string,
    plugin: EmailParserPlugin,
    parsed: ParsedEmailBatch,
  ): Promise<boolean> {
    const db = this.db(bindings);
    try {
      const [existingRows, merchantRuleRows] = await Promise.all([
        db
          .select()
          .from(transactions)
          .where(eq(transactions.rawEventId, rawEventId)),
        db
          .select({
            categoryId: merchantRules.categoryId,
            normalizedMerchant: merchantRules.normalizedMerchant,
            kind: categories.kind,
          })
          .from(merchantRules)
          .innerJoin(
            categories,
            eq(merchantRules.categoryId, categories.id),
          )
          .where(
            and(
              eq(merchantRules.userId, userId),
              eq(categories.userId, userId),
              isNull(merchantRules.deletedAt),
              isNull(categories.deletedAt),
            ),
          ),
      ]);
      const matchMerchantCategory = createMerchantCategoryMatcher(
        merchantRuleRows.map((rule) => ({
          categoryId: rule.categoryId,
          normalizedMerchant: rule.normalizedMerchant,
          kind: categoryKindSchema.parse(rule.kind),
        })),
      );
      const existingByRef = new Map<string, TransactionRow>();
      const parsedByRef = new Map<string, ParsedEmailBatch[number]>();
      for (const row of existingRows) {
        if (row.externalRef !== null) {
          existingByRef.set(row.externalRef, row);
        }
      }
      for (const transaction of parsed) {
        parsedByRef.set(transaction.externalRef, transaction);
      }

      const deletions: BatchItem<"sqlite">[] = [];
      const updates: BatchItem<"sqlite">[] = [];
      const insertions: BatchItem<"sqlite">[] = [];
      for (const row of existingRows) {
        if (row.localModifiedAt !== null || row.deletedAt !== null) {
          continue;
        }
        if (
          row.externalRef === null ||
          !parsedByRef.has(row.externalRef)
        ) {
          deletions.push(
            db
              .delete(transactions)
              .where(
                and(
                  eq(transactions.id, row.id),
                  eq(transactions.rawEventId, rawEventId),
                  isNull(transactions.localModifiedAt),
                  isNull(transactions.deletedAt),
                ),
              ),
          );
        }
      }

      const now = nowIso();
      for (const transaction of parsed) {
        const existing = existingByRef.get(transaction.externalRef);
        if (
          existing &&
          (existing.localModifiedAt !== null || existing.deletedAt !== null)
        ) {
          continue;
        }
        const matchedCategoryId = matchMerchantCategory(
          transaction.kind,
          transaction.merchant,
        );
        if (!existing) {
          insertions.push(
            db
              .insert(transactions)
              .values({
                id: crypto.randomUUID(),
                userId,
                categoryId: matchedCategoryId,
                rawEventId,
                incomeScheduleId: null,
                kind: transaction.kind,
                amount: transaction.amount,
                currency: transaction.currency,
                merchant: transaction.merchant,
                postedAt: transaction.postedAt,
                origin: "gmail",
                parserId: plugin.id,
                externalRef: transaction.externalRef,
                scheduledFor: null,
                createdAt: now,
                updatedAt: now,
                deletedAt: null,
                localModifiedAt: null,
              })
              .onConflictDoNothing(),
          );
          continue;
        }

        const nextCategoryId =
          transaction.kind === "transfer"
            ? null
            : (existing.categoryId ?? matchedCategoryId);
        const changed =
          existing.categoryId !== nextCategoryId ||
          existing.kind !== transaction.kind ||
          existing.amount !== transaction.amount ||
          existing.currency !== transaction.currency ||
          existing.merchant !== transaction.merchant ||
          existing.postedAt !== transaction.postedAt ||
          existing.origin !== "gmail" ||
          existing.parserId !== plugin.id ||
          existing.incomeScheduleId !== null ||
          existing.scheduledFor !== null;
        if (changed) {
          updates.push(
            db
              .update(transactions)
              .set({
                kind: transaction.kind,
                amount: transaction.amount,
                currency: transaction.currency,
                merchant: transaction.merchant,
                postedAt: transaction.postedAt,
                origin: "gmail",
                parserId: plugin.id,
                categoryId: nextCategoryId,
                incomeScheduleId: null,
                scheduledFor: null,
                deletedAt: null,
                updatedAt: now,
              })
              .where(
                and(
                  eq(transactions.id, existing.id),
                  eq(transactions.rawEventId, rawEventId),
                  isNull(transactions.localModifiedAt),
                  isNull(transactions.deletedAt),
                ),
              ),
          );
        }
      }

      const markParsed = db
        .update(rawEvents)
        .set({
          status: "parsed",
          parserVersion: plugin.version,
          errorReason: null,
          processedAt: now,
        })
        .where(
          and(
            eq(rawEvents.id, rawEventId),
            eq(rawEvents.parserId, plugin.id),
          ),
        );
      const [firstChange, ...remainingChanges] = [
        ...deletions,
        ...updates,
        ...insertions,
      ];
      if (firstChange) {
        await db.batch([firstChange, ...remainingChanges, markParsed]);
      } else {
        await db.batch([markParsed]);
      }
      return true;
    } catch {
      return false;
    }
  }
}
