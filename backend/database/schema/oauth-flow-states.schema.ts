import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const oauthFlowStates = sqliteTable(
  "oauth_flow_states",
  {
    id: text("id").primaryKey(),
    stateHash: text("state_hash").notNull(),
    browserHash: text("browser_hash").notNull(),
    nonce: text("nonce").notNull(),
    codeVerifier: text("code_verifier").notNull(),
    stayLoggedIn: integer("stay_logged_in", { mode: "boolean" })
      .notNull()
      .default(false),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("oauth_flow_states_state_hash_unique").on(table.stateHash),
    index("oauth_flow_states_expiry_idx").on(table.expiresAt),
  ],
);
