import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { accounts } from "./accounts.schema";
import { users } from "./auth.schema";
import { categories } from "./categories.schema";
import { rawEvents } from "./gmail.schema";

export const transferGroups = sqliteTable(
  "transfer_groups",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("transfer_groups_user_id_idx").on(table.userId)],
);

export const transactions = sqliteTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    postedAt: integer("posted_at", { mode: "timestamp_ms" }).notNull(),
    amountIdr: integer("amount_idr").notNull(),
    currency: text("currency").notNull().default("IDR"),
    description: text("description").notNull(),
    merchant: text("merchant"),
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    transferGroupId: text("transfer_group_id").references(
      () => transferGroups.id,
      { onDelete: "set null" },
    ),
    rawEventId: text("raw_event_id").references(() => rawEvents.id, {
      onDelete: "set null",
    }),
    externalRef: text("external_ref"),
    parserVersion: text("parser_version"),
    origin: text("origin", { enum: ["auto", "manual", "imported"] }).notNull(),
    status: text("status", {
      enum: ["parsed", "needs_review", "confirmed", "quarantined"],
    })
      .notNull()
      .default("parsed"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("transactions_user_external_ref_unique").on(
      table.userId,
      table.externalRef,
    ),
    uniqueIndex("transactions_raw_event_id_unique").on(table.rawEventId),
    index("transactions_user_posted_at_idx").on(table.userId, table.postedAt),
    index("transactions_user_account_posted_at_idx").on(
      table.userId,
      table.accountId,
      table.postedAt,
    ),
    index("transactions_user_status_idx").on(table.userId, table.status),
    index("transactions_user_category_id_idx").on(
      table.userId,
      table.categoryId,
    ),
    index("transactions_account_id_idx").on(table.accountId),
    index("transactions_category_id_idx").on(table.categoryId),
    index("transactions_transfer_group_id_idx").on(table.transferGroupId),
  ],
);
