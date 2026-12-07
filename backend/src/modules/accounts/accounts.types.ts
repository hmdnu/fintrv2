import type { accounts } from "../../database/schema/accounts.schema";

export type AccountKind = "bank" | "wallet" | "cash";

export type AccountErrorCode =
  | "account_not_found"
  | "account_name_taken";

export class AccountFlowError extends Error {
  constructor(readonly code: AccountErrorCode) {
    super(code);
    this.name = "AccountFlowError";
  }
}

export interface AccountView {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  readonly currency: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type AccountRow = typeof accounts.$inferSelect;
