import type { CategoryRow, CategoryView } from "./categories.types";

export class CategoriesHelper {
  private constructor() {}

  static toView(row: CategoryRow): CategoryView {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
