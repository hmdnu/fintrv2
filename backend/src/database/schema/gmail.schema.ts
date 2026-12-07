import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { users } from "./auth.schema";

export const rawEvents = sqliteTable(
  "raw_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["bca", "shopeepay"] }).notNull(),
    externalId: text("external_id").notNull(),
    receivedAt: integer("received_at", { mode: "timestamp_ms" }).notNull(),
    rawEmail: text("raw_email"),
    status: text("status", {
      enum: ["received", "parsed", "quarantined"],
    })
      .notNull()
      .default("received"),
    parserVersion: text("parser_version"),
    errorReason: text("error_reason"),
    processedAt: integer("processed_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("raw_events_user_source_external_id_unique").on(
      table.userId,
      table.source,
      table.externalId,
    ),
    index("raw_events_user_status_idx").on(table.userId, table.status),
    index("raw_events_user_received_at_idx").on(
      table.userId,
      table.receivedAt,
    ),
  ],
);
