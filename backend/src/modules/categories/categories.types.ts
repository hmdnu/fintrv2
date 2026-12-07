import type { categories } from "../../database/schema/categories.schema";

export type CategoryKind = "income" | "expense";

export type CategoryErrorCode =
  | "category_not_found"
  | "category_name_taken"
  | "category_in_use";

export class CategoryFlowError extends Error {
  constructor(readonly code: CategoryErrorCode) {
    super(code);
    this.name = "CategoryFlowError";
  }
}

export interface CategoryView {
  readonly id: string;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly createdAt: string;
}

export type CategoryRow = typeof categories.$inferSelect;
