import { and, eq, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { createDatabase } from "../../../../../database/client";
import { categories } from "../../../../../database/schema/categories.schema";
import { merchantRules } from "../../../../../database/schema/merchant-rules.schema";
import { rawEvents } from "../../../../../database/schema/raw-events.schema";
import { transactions } from "../../../../../database/schema/transactions.schema";
import { nowIso } from "../../../../libs/time.lib";
import type { AuthBindings } from "../../../../types/app-env.types";
import { categoryKindSchema } from "../../../categories/categories.dto";
import { createMerchantCategoryMatcher } from "../../../categories/merchant-rule-matcher";
import type {
  EmailParserPlugin,
  ParsedEmailBatch,
} from "../email-parser-plugin";
import type { TransactionRow } from "./gmail-shared";

export class GmailTransactionSyncService {
  constructor(private readonly createDb: typeof createDatabase) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async syncTransactions(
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
                categoryId:
                  transaction.kind === "transfer" ? null : matchedCategoryId,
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

        const existingCategoryId =
          existing.kind === "transfer" ? null : existing.categoryId;
        const nextCategoryId =
          transaction.kind === "transfer"
            ? null
            : (existingCategoryId ?? matchedCategoryId);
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
