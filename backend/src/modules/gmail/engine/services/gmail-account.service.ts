import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import { createDatabase } from "../../../../../database/client";
import { gmailCredentials } from "../../../../../database/schema/gmail-credentials.schema";
import { rawEvents } from "../../../../../database/schema/raw-events.schema";
import { syncState } from "../../../../../database/schema/sync-state.schema";
import { transactions } from "../../../../../database/schema/transactions.schema";
import { nowIso } from "../../../../libs/time.lib";
import type { AuthBindings } from "../../../../types/app-env.types";
import {
  gmailAccountStatusSchema,
  gmailCredentialsSchema,
  type GmailCredentialsInput,
} from "../../gmail.dto";
import { GmailError } from "../../gmail-error";
import { GmailCredentialService } from "./gmail-credential.service";
import {
  EMPTY_ACCOUNT_COUNTS,
  gmailSource,
  isUniqueViolation,
  type GmailAccount,
  type GmailAccountCounts,
  type GmailCredentialRow,
} from "./gmail-shared";

export class GmailAccountService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly credentials: GmailCredentialService,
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
    await this.credentials.verifyCredentials(email, appPassword);

    if (await this.findAddressConflict(bindings, email, null)) {
      throw new GmailError("gmail_account_already_linked");
    }

    const accountId = crypto.randomUUID();
    const now = nowIso();
    const appPasswordEnc = await this.credentials.encryptAppPassword(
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
    await this.credentials.verifyCredentials(email, appPassword);

    if (await this.findAddressConflict(bindings, email, accountId)) {
      throw new GmailError("gmail_account_already_linked");
    }

    const appPasswordEnc = await this.credentials.encryptAppPassword(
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
}
