import { z } from "zod";
import type { Category, CreateCategoryInput } from "./api";

export const categoryFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a category name")
    .max(128, "Name must be 128 characters or fewer"),
  kind: z.enum(["income", "expense"]),
  merchantRules: z.string(),
});

export type CategoryFormValues = z.infer<typeof categoryFormSchema>;

export function getCategoryFormDefaults(
  category?: Category | null,
): CategoryFormValues {
  if (category) {
    return { name: category.name, kind: category.kind, merchantRules: "" };
  }

  return { name: "", kind: "expense", merchantRules: "" };
}

export function toCategoryInput(
  values: CategoryFormValues,
): CreateCategoryInput {
  const parsed = categoryFormSchema.parse(values);
  return { name: parsed.name, kind: parsed.kind };
}

export function normalizeMerchant(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function parseMerchantRules(value: string): string[] {
  const merchants: string[] = [];
  const seen = new Set<string>();
  for (const [index, line] of value.split("\n").entries()) {
    const merchant = line.trim();
    if (!merchant) continue;
    if (merchant.length > 500) {
      throw new Error(
        `Merchant on line ${index + 1} must be 500 characters or fewer`,
      );
    }
    const normalized = normalizeMerchant(merchant);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    merchants.push(merchant);
  }
  return merchants;
}

export const merchantRuleFormSchema = z.object({
  merchant: z
    .string()
    .trim()
    .min(1, "Enter a merchant")
    .max(500, "Merchant must be 500 characters or fewer"),
});

export type MerchantRuleFormValues = z.infer<
  typeof merchantRuleFormSchema
>;
