import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { categories } from "./schema/categories.schema";
import { gmailCredentials } from "./schema/gmail-credentials.schema";
import { gmailOauthFlowStates } from "./schema/gmail-oauth-flow-states.schema";
import { incomeSchedules } from "./schema/income-schedules.schema";
import { oauthFlowStates } from "./schema/oauth-flow-states.schema";
import { rawEvents } from "./schema/raw-events.schema";
import { sessions } from "./schema/sessions.schema";
import { syncState } from "./schema/sync-state.schema";
import { transactions } from "./schema/transactions.schema";
import { users } from "./schema/users.schema";

const schema = {
  users,
  gmailCredentials,
  gmailOauthFlowStates,
  syncState,
  rawEvents,
  categories,
  incomeSchedules,
  transactions,
  oauthFlowStates,
  sessions,
};

export type Database = DrizzleD1Database<typeof schema>;

export function createDatabase(d1: D1Database): Database {
  return drizzle(d1, { schema });
}
