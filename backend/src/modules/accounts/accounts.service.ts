import { and, asc, eq, isNull, ne } from "drizzle-orm";

import type { Database } from "../../database/client";
import { accounts } from "../../database/schema/accounts.schema";
import { isUniqueViolation } from "../../lib/database-errors";
import type {
  CreateAccountInput,
  UpdateAccountInput,
} from "./accounts.dto";
import { AccountsHelper } from "./accounts.helper";
import { AccountFlowError } from "./accounts.types";
import type { AccountRow, AccountView } from "./accounts.types";

export class AccountsService {
  constructor(private readonly db: Database) {}

  async create(
    userId: string,
    input: CreateAccountInput,
  ): Promise<AccountView> {
    await this.assertNameAvailable(userId, input.name);

    const now = new Date();
    let rows: AccountRow[];
    try {
      rows = await this.db
        .insert(accounts)
        .values({
          id: crypto.randomUUID(),
          userId,
          name: input.name,
          kind: input.kind,
          currency: input.currency ?? "IDR",
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AccountFlowError("account_name_taken");
      }
      throw err;
    }

    const row = rows.at(0);
    if (!row) {
      throw new Error("account insert returned no row");
    }

    return AccountsHelper.toView(row);
  }

  async list(userId: string): Promise<AccountView[]> {
    const rows = await this.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)))
      .orderBy(asc(accounts.name), asc(accounts.id));

    return rows.map((row) => AccountsHelper.toView(row));
  }

  async findOne(userId: string, id: string): Promise<AccountView | null> {
    const row = await this.findOwned(userId, id);
    return row ? AccountsHelper.toView(row) : null;
  }

  async findOwned(userId: string, id: string): Promise<AccountRow | undefined> {
    const rows = await this.db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, userId),
          eq(accounts.id, id),
          isNull(accounts.deletedAt),
        ),
      )
      .limit(1);

    return rows.at(0);
  }

  async update(
    userId: string,
    id: string,
    input: UpdateAccountInput,
  ): Promise<AccountView> {
    const existing = await this.findOwned(userId, id);
    if (!existing) {
      throw new AccountFlowError("account_not_found");
    }

    if (input.name !== undefined && input.name !== existing.name) {
      await this.assertNameAvailable(userId, input.name, id);
    }

    const values: Partial<typeof accounts.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.name !== undefined) {
      values.name = input.name;
    }
    if (input.kind !== undefined) {
      values.kind = input.kind;
    }
    if (input.currency !== undefined) {
      values.currency = input.currency;
    }

    let rows: AccountRow[];
    try {
      rows = await this.db
        .update(accounts)
        .set(values)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(accounts.id, id),
            isNull(accounts.deletedAt),
          ),
        )
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AccountFlowError("account_name_taken");
      }
      throw err;
    }

    const row = rows.at(0);
    if (!row) {
      throw new AccountFlowError("account_not_found");
    }

    return AccountsHelper.toView(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const now = new Date();
    const rows = await this.db
      .update(accounts)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(accounts.userId, userId),
          eq(accounts.id, id),
          isNull(accounts.deletedAt),
        ),
      )
      .returning({ id: accounts.id });

    if (rows.length === 0) {
      throw new AccountFlowError("account_not_found");
    }
  }

  private async assertNameAvailable(
    userId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const rows = await this.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, userId),
          eq(accounts.name, name),
          isNull(accounts.deletedAt),
          excludeId === undefined ? undefined : ne(accounts.id, excludeId),
        ),
      )
      .limit(1);

    if (rows.length > 0) {
      throw new AccountFlowError("account_name_taken");
    }
  }
}
