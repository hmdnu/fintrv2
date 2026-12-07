import type { AccountRow, AccountView } from "./accounts.types";

export class AccountsHelper {
  private constructor() {}

  static toView(row: AccountRow): AccountView {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      currency: row.currency,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
