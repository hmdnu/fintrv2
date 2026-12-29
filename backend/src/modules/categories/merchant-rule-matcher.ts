export function normalizeMerchant(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export interface MerchantCategoryRule {
  readonly categoryId: string;
  readonly kind: "income" | "expense";
  readonly normalizedMerchant: string;
}

export function createMerchantCategoryMatcher(
  rules: readonly MerchantCategoryRule[],
): (
  kind: "income" | "expense" | "transfer",
  merchant: string | null,
) => string | null {
  const categoryByMerchant = {
    income: new Map<string, string>(),
    expense: new Map<string, string>(),
  };
  for (const rule of rules) {
    categoryByMerchant[rule.kind].set(
      rule.normalizedMerchant,
      rule.categoryId,
    );
  }

  return (kind, merchant) => {
    if (kind === "transfer" || merchant === null) {
      return null;
    }
    return (
      categoryByMerchant[kind].get(normalizeMerchant(merchant)) ?? null
    );
  };
}
