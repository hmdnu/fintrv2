import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { gmailCredentials } from "./gmail-credentials.schema";
import { users } from "./users.schema";

export const gmailOauthFlowStates = sqliteTable(
  "gmail_oauth_flow_states",
  {
    id: text("id").primaryKey(),
    stateHash: text("state_hash").notNull(),
    browserHash: text("browser_hash").notNull(),
    nonce: text("nonce").notNull(),
    codeVerifier: text("code_verifier").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    gmailAccountId: text("gmail_account_id").references(
      () => gmailCredentials.id,
      { onDelete: "restrict" },
    ),
    purpose: text("purpose")
      .$type<"connect" | "reconnect">()
      .notNull(),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("gmail_oauth_flow_states_state_hash_unique").on(
      table.stateHash,
    ),
    index("gmail_oauth_flow_states_expiry_idx").on(table.expiresAt),
    index("gmail_oauth_flow_states_user_idx").on(table.userId),
    index("gmail_oauth_flow_states_account_idx").on(table.gmailAccountId),
    check(
      "gmail_oauth_flow_states_purpose_check",
      sql`${table.purpose} in ('connect', 'reconnect')`,
    ),
    check(
      "gmail_oauth_flow_states_account_check",
      sql`(${table.purpose} = 'connect' and ${table.gmailAccountId} is null) or (${table.purpose} = 'reconnect' and ${table.gmailAccountId} is not null)`,
    ),
  ],
);
